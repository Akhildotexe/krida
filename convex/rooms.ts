import { ConvexError, v } from "convex/values";
import { internalMutation, internalQuery, mutation, query, type MutationCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { publicProfile, requireProfile } from "./lib/auth";
import { mediaValidator, sourceSummaryValidator } from "./schema";

export const ONLINE_MS = 20_000;

async function getRoomOrThrow(ctx: MutationCtx, roomId: Id<"rooms">) {
  const room = await ctx.db.get(roomId);
  if (!room || room.closedAt) throw new ConvexError({ code: "NOT_FOUND", message: "This room has ended" });
  return room;
}

/** Where playback is right now, from the room's last anchor. */
export function currentPosition(room: Doc<"rooms">, now = Date.now()) {
  const p = room.playback;
  return p.playing ? p.position + (now - p.anchorAt) / 1000 : p.position;
}

async function upsertMember(ctx: MutationCtx, roomId: Id<"rooms">, profileId: Id<"profiles">) {
  const now = Date.now();
  const member = await ctx.db
    .query("roomMembers")
    .withIndex("by_room_profile", (q) => q.eq("roomId", roomId).eq("profileId", profileId))
    .first();
  if (member) await ctx.db.patch(member._id, { left: false, lastSeenAt: now });
  else
    await ctx.db.insert("roomMembers", {
      roomId,
      profileId,
      joinedAt: now,
      lastSeenAt: now,
      buffering: false,
      position: 0,
      left: false,
    });
}

async function startJob(
  ctx: MutationCtx,
  room: Doc<"rooms">,
  args: { index?: number; startAt: number; media?: Doc<"rooms">["media"] },
) {
  const jobId = (room.jobId ?? 0) + 1;
  const now = Date.now();
  await ctx.db.patch(room._id, {
    ...(args.media ? { media: args.media, streamId: undefined, source: undefined, sourceIndex: undefined } : {}),
    status: "preparing",
    step: "Finding sources…",
    error: undefined,
    jobId,
    lastActiveAt: now,
    playback: {
      ...room.playback,
      playing: false,
      position: args.startAt,
      anchorAt: now,
      seq: room.playback.seq + 1,
      action: "preparing",
    },
  });
  await ctx.scheduler.runAfter(0, internal.engine.prepare, {
    roomId: room._id,
    jobId,
    index: args.index,
    startAt: args.startAt,
  });
}

export const create = mutation({
  args: {
    token: v.string(),
    media: mediaValidator,
    startAt: v.optional(v.number()),
    sourceIndex: v.optional(v.number()),
  },
  handler: async (ctx, { token, media, startAt = 0, sourceIndex }) => {
    const profile = await requireProfile(ctx, token);
    const now = Date.now();
    const roomId = await ctx.db.insert("rooms", {
      hostId: profile._id,
      media,
      status: "choosing",
      playback: { playing: false, position: startAt, anchorAt: now, seq: 0 },
      createdAt: now,
      lastActiveAt: now,
      jobId: 0,
    });
    await upsertMember(ctx, roomId, profile._id);
    await startJob(ctx, (await ctx.db.get(roomId))!, { index: sourceIndex, startAt });
    return roomId;
  },
});

export const get = query({
  args: { token: v.string(), roomId: v.id("rooms") },
  handler: async (ctx, { token, roomId }) => {
    const me = await requireProfile(ctx, token);
    const room = await ctx.db.get(roomId);
    if (!room) return null;
    const memberRows = await ctx.db
      .query("roomMembers")
      .withIndex("by_room", (q) => q.eq("roomId", roomId))
      .collect();
    const members = [];
    for (const m of memberRows) {
      if (m.left) continue;
      const profile = await ctx.db.get(m.profileId);
      if (!profile) continue;
      members.push({
        ...publicProfile(profile),
        lastSeenAt: m.lastSeenAt,
        buffering: m.buffering,
        position: m.position,
        isMe: profile._id === me._id,
      });
    }
    const stream = room.streamId ? await ctx.db.get(room.streamId) : null;
    return {
      _id: room._id,
      hostId: room.hostId,
      media: room.media,
      status: room.status,
      step: room.step,
      error: room.error,
      source: room.source,
      sourceIndex: room.sourceIndex,
      playback: room.playback,
      closedAt: room.closedAt,
      members,
      stream: stream
        ? {
            _id: stream._id,
            duration: stream.duration,
            width: stream.width,
            height: stream.height,
            videoCodec: stream.videoCodec,
            size: stream.size,
            osHash: stream.osHash,
            audios: stream.audios,
          }
        : null,
    };
  },
});

export const join = mutation({
  args: { token: v.string(), roomId: v.id("rooms") },
  handler: async (ctx, { token, roomId }) => {
    const profile = await requireProfile(ctx, token);
    const room = await getRoomOrThrow(ctx, roomId);
    await upsertMember(ctx, roomId, profile._id);
    const invites = await ctx.db
      .query("invites")
      .withIndex("by_room", (q) => q.eq("roomId", roomId))
      .collect();
    for (const i of invites) {
      if (i.toId === profile._id && i.status === "pending") await ctx.db.patch(i._id, { status: "accepted" });
    }
    await ctx.db.patch(room._id, { lastActiveAt: Date.now() });
  },
});

export const leave = mutation({
  args: { token: v.string(), roomId: v.id("rooms") },
  handler: async (ctx, { token, roomId }) => {
    const profile = await requireProfile(ctx, token);
    const room = await ctx.db.get(roomId);
    if (!room || room.closedAt) return;
    const members = await ctx.db
      .query("roomMembers")
      .withIndex("by_room", (q) => q.eq("roomId", roomId))
      .collect();
    for (const m of members) if (m.profileId === profile._id) await ctx.db.patch(m._id, { left: true });
    const stillHere = members.filter((m) => m.profileId !== profile._id && !m.left);
    if (stillHere.length === 0) {
      // A refresh or a quick back-and-forth shouldn't end the room; close it only if nobody returns.
      await ctx.scheduler.runAfter(CLOSE_GRACE_MS, internal.rooms.closeIfEmpty, { roomId });
    } else if (room.playback.playing) {
      // Freeze the shared clock where it is, so nobody's position jumps when one person leaves.
      await ctx.db.patch(roomId, {
        playback: { ...room.playback, position: currentPosition(room), anchorAt: Date.now() },
      });
    }
  },
});

const CLOSE_GRACE_MS = 30_000;

export const closeIfEmpty = internalMutation({
  args: { roomId: v.id("rooms") },
  handler: async (ctx, { roomId }) => {
    const room = await ctx.db.get(roomId);
    if (!room || room.closedAt) return;
    const members = await ctx.db
      .query("roomMembers")
      .withIndex("by_room", (q) => q.eq("roomId", roomId))
      .collect();
    if (members.some((m) => !m.left)) return;
    await ctx.db.patch(roomId, { closedAt: Date.now(), playback: { ...room.playback, playing: false, position: currentPosition(room), anchorAt: Date.now() } });
    const invites = await ctx.db
      .query("invites")
      .withIndex("by_room", (q) => q.eq("roomId", roomId))
      .collect();
    for (const i of invites) if (i.status === "pending") await ctx.db.patch(i._id, { status: "cancelled" });
  },
});

export const heartbeat = mutation({
  args: { token: v.string(), roomId: v.id("rooms"), position: v.number(), buffering: v.boolean() },
  handler: async (ctx, { token, roomId, position, buffering }) => {
    const profile = await requireProfile(ctx, token);
    const member = await ctx.db
      .query("roomMembers")
      .withIndex("by_room_profile", (q) => q.eq("roomId", roomId).eq("profileId", profile._id))
      .first();
    if (!member) return;
    await ctx.db.patch(member._id, { lastSeenAt: Date.now(), position, buffering, left: false });
  },
});

export const control = mutation({
  args: {
    token: v.string(),
    roomId: v.id("rooms"),
    playing: v.boolean(),
    position: v.number(),
    action: v.string(),
  },
  handler: async (ctx, { token, roomId, playing, position, action }) => {
    const profile = await requireProfile(ctx, token);
    const room = await getRoomOrThrow(ctx, roomId);
    const now = Date.now();
    await ctx.db.patch(roomId, {
      lastActiveAt: now,
      playback: {
        playing,
        position: Math.max(0, position),
        anchorAt: now,
        seq: room.playback.seq + 1,
        by: profile._id,
        action,
      },
    });
  },
});

/** Server time, for clients to measure their clock offset. A mutation so it is never cached. */
export const clock = mutation({
  args: {},
  handler: async () => Date.now(),
});

export const chooseSource = mutation({
  args: { token: v.string(), roomId: v.id("rooms"), index: v.number() },
  handler: async (ctx, { token, roomId, index }) => {
    await requireProfile(ctx, token);
    const room = await getRoomOrThrow(ctx, roomId);
    await startJob(ctx, room, { index, startAt: currentPosition(room) });
  },
});

export const retry = mutation({
  args: { token: v.string(), roomId: v.id("rooms") },
  handler: async (ctx, { token, roomId }) => {
    await requireProfile(ctx, token);
    const room = await getRoomOrThrow(ctx, roomId);
    await startJob(ctx, room, { startAt: currentPosition(room) });
  },
});

export const changeMedia = mutation({
  args: { token: v.string(), roomId: v.id("rooms"), media: mediaValidator, startAt: v.optional(v.number()) },
  handler: async (ctx, { token, roomId, media, startAt = 0 }) => {
    await requireProfile(ctx, token);
    const room = await getRoomOrThrow(ctx, roomId);
    await startJob(ctx, room, { media, startAt });
  },
});

/** Rooms someone else is in right now, so the other profile can drop in. */
export const live = query({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    const me = await requireProfile(ctx, token);
    const since = Date.now() - 6 * 60 * 60 * 1000;
    const rooms = await ctx.db
      .query("rooms")
      .withIndex("by_lastActive", (q) => q.gt("lastActiveAt", since))
      .order("desc")
      .take(20);
    const out = [];
    for (const room of rooms) {
      if (room.closedAt) continue;
      const members = await ctx.db
        .query("roomMembers")
        .withIndex("by_room", (q) => q.eq("roomId", room._id))
        .collect();
      const present = members.filter((m) => !m.left);
      if (present.some((m) => m.profileId === me._id)) continue;
      const others = [];
      for (const m of present) {
        const p = await ctx.db.get(m.profileId);
        if (p) others.push({ ...publicProfile(p), lastSeenAt: m.lastSeenAt });
      }
      if (others.length === 0) continue;
      out.push({ _id: room._id, media: room.media, members: others, playing: room.playback.playing });
    }
    return out;
  },
});

// ---------- internal, used by the engine ----------

export const getInternal = internalQuery({
  args: { roomId: v.id("rooms") },
  handler: async (ctx, { roomId }) => await ctx.db.get(roomId),
});

export const setStep = internalMutation({
  args: { roomId: v.id("rooms"), jobId: v.number(), step: v.string() },
  handler: async (ctx, { roomId, jobId, step }) => {
    const room = await ctx.db.get(roomId);
    if (!room || room.jobId !== jobId) return false;
    await ctx.db.patch(roomId, { step });
    return true;
  },
});

export const setReady = internalMutation({
  args: {
    roomId: v.id("rooms"),
    jobId: v.number(),
    streamId: v.id("streams"),
    sourceIndex: v.number(),
    source: sourceSummaryValidator,
  },
  handler: async (ctx, { roomId, jobId, streamId, sourceIndex, source }) => {
    const room = await ctx.db.get(roomId);
    if (!room || room.jobId !== jobId) return;
    const now = Date.now();
    await ctx.db.patch(roomId, {
      status: "ready",
      step: undefined,
      error: undefined,
      streamId,
      sourceIndex,
      source,
      lastActiveAt: now,
      playback: {
        ...room.playback,
        playing: false,
        anchorAt: now,
        seq: room.playback.seq + 1,
        action: "ready",
        by: undefined,
      },
    });
  },
});

export const setError = internalMutation({
  args: { roomId: v.id("rooms"), jobId: v.number(), error: v.string() },
  handler: async (ctx, { roomId, jobId, error }) => {
    const room = await ctx.db.get(roomId);
    if (!room || room.jobId !== jobId) return;
    await ctx.db.patch(roomId, { status: "error", step: undefined, error });
  },
});
