import { ConvexError, v } from "convex/values";
import { internalMutation, internalQuery, mutation, query, type MutationCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { publicProfile, randomHex, requireProfile } from "./lib/auth";
import { mediaValidator, sourceSummaryValidator } from "./schema";

type Media = NonNullable<Doc<"rooms">["media"]>;

const CLOSE_GRACE_MS = 30_000;
const QUEUE_LIMIT = 50;
/** A party nobody has touched for this long no longer counts as the one you're in. */
const PARTY_TTL_MS = 12 * 60 * 60 * 1000;

async function getRoomOrThrow(ctx: MutationCtx, roomId: Id<"rooms">) {
  const room = await ctx.db.get(roomId);
  if (!room || room.closedAt) throw new ConvexError({ code: "NOT_FOUND", message: "This party has ended" });
  return room;
}

/** Where playback is right now, from the room's last anchor. */
export function currentPosition(room: Doc<"rooms">, now = Date.now()) {
  const p = room.playback;
  return p.playing ? p.position + (now - p.anchorAt) / 1000 : p.position;
}

export function mediaTitle(media: Media) {
  return media.season !== undefined && media.episode !== undefined
    ? `${media.name} S${media.season} E${media.episode}`
    : media.name;
}

async function upsertMember(ctx: MutationCtx, roomId: Id<"rooms">, profileId: Id<"profiles">, watching = true) {
  const now = Date.now();
  const member = await ctx.db
    .query("roomMembers")
    .withIndex("by_room_profile", (q) => q.eq("roomId", roomId).eq("profileId", profileId))
    .first();
  if (member) await ctx.db.patch(member._id, { left: false, lastSeenAt: now, watching });
  else
    await ctx.db.insert("roomMembers", {
      roomId,
      profileId,
      joinedAt: now,
      lastSeenAt: now,
      buffering: false,
      position: 0,
      watching,
      left: false,
    });
}

/** Someone leaving a party behind for good: leave every other party they're still in. */
async function leaveOtherParties(ctx: MutationCtx, profileId: Id<"profiles">, keep: Id<"rooms">) {
  const memberships = await ctx.db
    .query("roomMembers")
    .withIndex("by_profile", (q) => q.eq("profileId", profileId))
    .collect();
  for (const m of memberships) {
    if (m.roomId === keep || m.left) continue;
    await ctx.db.patch(m._id, { left: true, watching: false });
    await ctx.scheduler.runAfter(CLOSE_GRACE_MS, internal.rooms.closeIfEmpty, { roomId: m.roomId });
  }
}

async function event(ctx: MutationCtx, roomId: Id<"rooms">, profileId: Id<"profiles">, body: string) {
  await ctx.db.insert("messages", { roomId, profileId, kind: "event", body, createdAt: Date.now() });
}

async function startJob(
  ctx: MutationCtx,
  room: Doc<"rooms">,
  args: { index?: number; startAt: number; media?: Media; by: Id<"profiles">; autoStreak?: number },
) {
  const media = args.media ?? room.media;
  if (!media) throw new ConvexError({ code: "INVALID", message: "Pick something to watch first" });
  const jobId = (room.jobId ?? 0) + 1;
  const now = Date.now();
  await ctx.db.patch(room._id, {
    ...(args.media ? { media: args.media, streamId: undefined, source: undefined, sourceIndex: undefined } : {}),
    status: "preparing",
    step: "Finding sources…",
    error: undefined,
    jobId,
    requestedBy: args.by,
    autoStreak: args.autoStreak ?? 0,
    lastActiveAt: now,
    playback: {
      ...room.playback,
      playing: false,
      position: args.startAt,
      anchorAt: now,
      seq: room.playback.seq + 1,
      action: "preparing",
      by: args.by,
    },
  });
  await ctx.scheduler.runAfter(0, internal.engine.prepare, {
    roomId: room._id,
    jobId,
    index: args.index,
    startAt: args.startAt,
  });
}

async function newRoom(
  ctx: MutationCtx,
  hostId: Id<"profiles">,
  kind: "solo" | "party",
  media: Media | undefined,
) {
  const now = Date.now();
  return await ctx.db.insert("rooms", {
    hostId,
    kind,
    media,
    queue: [],
    status: media ? "choosing" : "idle",
    playback: { playing: false, position: 0, anchorAt: now, seq: 0 },
    createdAt: now,
    lastActiveAt: now,
    jobId: 0,
  });
}

/** Press Play outside a party: a room just for you, which a friend can still join. */
export const create = mutation({
  args: {
    token: v.string(),
    media: mediaValidator,
    startAt: v.optional(v.number()),
    sourceIndex: v.optional(v.number()),
  },
  handler: async (ctx, { token, media, startAt = 0, sourceIndex }) => {
    const profile = await requireProfile(ctx, token);
    const roomId = await newRoom(ctx, profile._id, "solo", media);
    await upsertMember(ctx, roomId, profile._id);
    await startJob(ctx, (await ctx.db.get(roomId))!, { index: sourceIndex, startAt, by: profile._id });
    return roomId;
  },
});

/** A watch party: starts empty or with something picked, and invites people. */
export const createParty = mutation({
  args: {
    token: v.string(),
    media: v.optional(mediaValidator),
    startAt: v.optional(v.number()),
    inviteIds: v.array(v.id("profiles")),
  },
  handler: async (ctx, { token, media, startAt = 0, inviteIds }) => {
    const profile = await requireProfile(ctx, token);
    const roomId = await newRoom(ctx, profile._id, "party", media);
    await leaveOtherParties(ctx, profile._id, roomId);
    await upsertMember(ctx, roomId, profile._id);
    await event(ctx, roomId, profile._id, "started the party");
    if (media) await startJob(ctx, (await ctx.db.get(roomId))!, { startAt, by: profile._id });
    const now = Date.now();
    for (const toId of inviteIds) {
      if (toId === profile._id) continue;
      await ctx.db.insert("invites", { roomId, fromId: profile._id, toId, status: "pending", createdAt: now });
    }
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
        watching: m.watching ?? true,
        position: m.position,
        isMe: profile._id === me._id,
        // In a party, a skip moves everyone, so it only happens when everyone has it on.
        auto: {
          skipIntro: profile.prefs.skipIntro ?? true,
          skipRecap: profile.prefs.skipRecap ?? true,
          autoNext: profile.prefs.autoNext ?? true,
        },
      });
    }
    const stream = room.streamId ? await ctx.db.get(room.streamId) : null;
    return {
      _id: room._id,
      kind: room.kind ?? "solo",
      hostId: room.hostId,
      media: room.media,
      queue: room.queue ?? [],
      requestedBy: room.requestedBy,
      status: room.status,
      step: room.step,
      error: room.error,
      source: room.source,
      sourceIndex: room.sourceIndex,
      playback: room.playback,
      autoStreak: room.autoStreak ?? 0,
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
            intro: stream.intro,
            recap: stream.recap,
            outro: stream.outro,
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
    const room = await ctx.db.get(roomId);
    if (!room) throw new ConvexError({ code: "NOT_FOUND", message: "This party doesn’t exist" });
    // Coming back to a room that emptied out a moment ago reopens it.
    if (room.closedAt) await ctx.db.patch(roomId, { closedAt: undefined });
    const existing = await ctx.db
      .query("roomMembers")
      .withIndex("by_room_profile", (q) => q.eq("roomId", roomId).eq("profileId", profile._id))
      .first();
    const isNew = !existing || existing.left;
    await upsertMember(ctx, roomId, profile._id);
    // Someone dropping into a solo room turns it into a party.
    const kind = room.kind === "party" || profile._id !== room.hostId ? "party" : "solo";
    if (kind === "party") await leaveOtherParties(ctx, profile._id, roomId);
    await ctx.db.patch(roomId, { kind, lastActiveAt: Date.now() });
    if (isNew && profile._id !== room.hostId) await event(ctx, roomId, profile._id, "joined");
    const invites = await ctx.db
      .query("invites")
      .withIndex("by_room", (q) => q.eq("roomId", roomId))
      .collect();
    for (const i of invites) {
      if (i.toId === profile._id && i.status === "pending") await ctx.db.patch(i._id, { status: "accepted" });
    }
  },
});

export const leave = mutation({
  args: { token: v.string(), roomId: v.id("rooms"), announce: v.optional(v.boolean()) },
  handler: async (ctx, { token, roomId, announce }) => {
    const profile = await requireProfile(ctx, token);
    const room = await ctx.db.get(roomId);
    if (!room || room.closedAt) return;
    const members = await ctx.db
      .query("roomMembers")
      .withIndex("by_room", (q) => q.eq("roomId", roomId))
      .collect();
    for (const m of members) if (m.profileId === profile._id) await ctx.db.patch(m._id, { left: true, watching: false });
    if (announce) await event(ctx, roomId, profile._id, "left the party");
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
    await ctx.db.patch(roomId, {
      closedAt: Date.now(),
      playback: { ...room.playback, playing: false, position: currentPosition(room), anchorAt: Date.now() },
    });
    const invites = await ctx.db
      .query("invites")
      .withIndex("by_room", (q) => q.eq("roomId", roomId))
      .collect();
    for (const i of invites) if (i.status === "pending") await ctx.db.patch(i._id, { status: "cancelled" });
  },
});

export const heartbeat = mutation({
  args: {
    token: v.string(),
    roomId: v.id("rooms"),
    position: v.optional(v.number()),
    buffering: v.optional(v.boolean()),
    // Optional so tabs still running the previous version keep their presence.
    watching: v.optional(v.boolean()),
  },
  handler: async (ctx, { token, roomId, position, buffering, watching = true }) => {
    const profile = await requireProfile(ctx, token);
    const member = await ctx.db
      .query("roomMembers")
      .withIndex("by_room_profile", (q) => q.eq("roomId", roomId).eq("profileId", profile._id))
      .first();
    if (!member || member.left) return;
    await ctx.db.patch(member._id, {
      lastSeenAt: Date.now(),
      watching,
      ...(position !== undefined ? { position } : {}),
      buffering: watching ? (buffering ?? false) : false,
    });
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
      // Someone pausing or seeking is still awake; automatic skips and catching up don't count.
      ...(action === "pause" || action === "seek" ? { autoStreak: 0 } : {}),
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
    const profile = await requireProfile(ctx, token);
    const room = await getRoomOrThrow(ctx, roomId);
    await startJob(ctx, room, { index, startAt: currentPosition(room), by: profile._id });
  },
});

export const retry = mutation({
  args: { token: v.string(), roomId: v.id("rooms") },
  handler: async (ctx, { token, roomId }) => {
    const profile = await requireProfile(ctx, token);
    const room = await getRoomOrThrow(ctx, roomId);
    await startJob(ctx, room, { startAt: currentPosition(room), by: profile._id });
  },
});

/** Switch what everyone is watching. */
export const playNow = mutation({
  args: {
    token: v.string(),
    roomId: v.id("rooms"),
    media: mediaValidator,
    startAt: v.optional(v.number()),
    sourceIndex: v.optional(v.number()),
  },
  handler: async (ctx, { token, roomId, media, startAt = 0, sourceIndex }) => {
    const profile = await requireProfile(ctx, token);
    const room = await getRoomOrThrow(ctx, roomId);
    await upsertMember(ctx, roomId, profile._id);
    await startJob(ctx, room, { media, startAt, index: sourceIndex, by: profile._id });
    if (room.kind === "party") await event(ctx, roomId, profile._id, `put on ${mediaTitle(media)}`);
  },
});

/** Kept for tabs still running the previous version (their "next episode" button). */
export const changeMedia = mutation({
  args: { token: v.string(), roomId: v.id("rooms"), media: mediaValidator, startAt: v.optional(v.number()) },
  handler: async (ctx, { token, roomId, media, startAt = 0 }) => {
    const profile = await requireProfile(ctx, token);
    const room = await getRoomOrThrow(ctx, roomId);
    await startJob(ctx, room, { media, startAt, by: profile._id });
  },
});

/** Auto-advance when something ends. Every client may ask; only the first request for this title wins. */
export const advance = mutation({
  args: {
    token: v.string(),
    roomId: v.id("rooms"),
    fromVideoId: v.string(),
    media: mediaValidator,
    queueItemId: v.optional(v.string()),
    // Started by the Up next countdown rather than a press.
    auto: v.optional(v.boolean()),
  },
  handler: async (ctx, { token, roomId, fromVideoId, media, queueItemId, auto }) => {
    const profile = await requireProfile(ctx, token);
    const room = await getRoomOrThrow(ctx, roomId);
    if (room.media?.videoId !== fromVideoId || room.status !== "ready") return false;
    if (queueItemId) await ctx.db.patch(roomId, { queue: (room.queue ?? []).filter((q) => q.id !== queueItemId) });
    await startJob(ctx, (await ctx.db.get(roomId))!, {
      media,
      startAt: 0,
      by: profile._id,
      autoStreak: auto ? (room.autoStreak ?? 0) + 1 : 0,
    });
    return true;
  },
});

/** Back to picking: stop for everyone and show the lobby. */
export const stop = mutation({
  args: { token: v.string(), roomId: v.id("rooms") },
  handler: async (ctx, { token, roomId }) => {
    const profile = await requireProfile(ctx, token);
    const room = await getRoomOrThrow(ctx, roomId);
    const now = Date.now();
    await ctx.db.patch(roomId, {
      status: "idle",
      media: undefined,
      streamId: undefined,
      source: undefined,
      sourceIndex: undefined,
      step: undefined,
      error: undefined,
      jobId: (room.jobId ?? 0) + 1,
      lastActiveAt: now,
      playback: { playing: false, position: 0, anchorAt: now, seq: room.playback.seq + 1, by: profile._id, action: "stop" },
    });
    await event(ctx, roomId, profile._id, "went back to picking");
  },
});

export const queueAdd = mutation({
  args: { token: v.string(), roomId: v.id("rooms"), media: mediaValidator },
  handler: async (ctx, { token, roomId, media }) => {
    const profile = await requireProfile(ctx, token);
    const room = await getRoomOrThrow(ctx, roomId);
    const queue = room.queue ?? [];
    if (queue.some((q) => q.media.videoId === media.videoId)) return false;
    if (queue.length >= QUEUE_LIMIT) throw new ConvexError({ code: "INVALID", message: "Up next is full" });
    const item = { id: randomHex(6), media, addedBy: profile._id, addedAt: Date.now() };
    await ctx.db.patch(roomId, { queue: [...queue, item], lastActiveAt: Date.now() });
    // Get it ready now, so playing it later starts at once.
    await ctx.scheduler.runAfter(0, internal.engine.warm, { media });
    await event(ctx, roomId, profile._id, `added ${mediaTitle(media)} to Up next`);
    return true;
  },
});

export const queueRemove = mutation({
  args: { token: v.string(), roomId: v.id("rooms"), itemId: v.string() },
  handler: async (ctx, { token, roomId, itemId }) => {
    await requireProfile(ctx, token);
    const room = await getRoomOrThrow(ctx, roomId);
    await ctx.db.patch(roomId, { queue: (room.queue ?? []).filter((q) => q.id !== itemId) });
  },
});

export const queueRestore = mutation({
  args: {
    token: v.string(),
    roomId: v.id("rooms"),
    item: v.object({ id: v.string(), media: mediaValidator, addedBy: v.id("profiles"), addedAt: v.number() }),
    index: v.number(),
  },
  handler: async (ctx, { token, roomId, item, index }) => {
    await requireProfile(ctx, token);
    const room = await getRoomOrThrow(ctx, roomId);
    const queue = (room.queue ?? []).filter((q) => q.id !== item.id);
    queue.splice(Math.min(index, queue.length), 0, item);
    await ctx.db.patch(roomId, { queue });
  },
});

export const queueMove = mutation({
  args: { token: v.string(), roomId: v.id("rooms"), itemId: v.string(), to: v.number() },
  handler: async (ctx, { token, roomId, itemId, to }) => {
    await requireProfile(ctx, token);
    const room = await getRoomOrThrow(ctx, roomId);
    const queue = [...(room.queue ?? [])];
    const from = queue.findIndex((q) => q.id === itemId);
    if (from === -1) return;
    const [item] = queue.splice(from, 1);
    queue.splice(Math.max(0, Math.min(to, queue.length)), 0, item);
    await ctx.db.patch(roomId, { queue });
  },
});

export const queuePlay = mutation({
  args: { token: v.string(), roomId: v.id("rooms"), itemId: v.string() },
  handler: async (ctx, { token, roomId, itemId }) => {
    const profile = await requireProfile(ctx, token);
    const room = await getRoomOrThrow(ctx, roomId);
    const item = (room.queue ?? []).find((q) => q.id === itemId);
    if (!item) return;
    await ctx.db.patch(roomId, { queue: (room.queue ?? []).filter((q) => q.id !== itemId) });
    await startJob(ctx, (await ctx.db.get(roomId))!, { media: item.media, startAt: 0, by: profile._id });
    await event(ctx, roomId, profile._id, `put on ${mediaTitle(item.media)}`);
  },
});

/** Prepare what's likely next (the next episode) while the current one plays. */
export const warm = mutation({
  args: { token: v.string(), media: mediaValidator },
  handler: async (ctx, { token, media }) => {
    await requireProfile(ctx, token);
    await ctx.scheduler.runAfter(0, internal.engine.warm, { media });
  },
});

/** The party I'm in, if any, for the bar that follows me around the app. */
export const mine = query({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    const me = await requireProfile(ctx, token);
    const memberships = await ctx.db
      .query("roomMembers")
      .withIndex("by_profile", (q) => q.eq("profileId", me._id))
      .order("desc")
      .take(20);
    for (const m of memberships) {
      if (m.left) continue;
      const room = await ctx.db.get(m.roomId);
      if (!room || room.closedAt || room.kind !== "party") continue;
      if (Date.now() - room.lastActiveAt > PARTY_TTL_MS) continue;
      const rows = await ctx.db
        .query("roomMembers")
        .withIndex("by_room", (q) => q.eq("roomId", room._id))
        .collect();
      const members = [];
      for (const r of rows) {
        if (r.left) continue;
        const p = await ctx.db.get(r.profileId);
        if (p) members.push({ ...publicProfile(p), lastSeenAt: r.lastSeenAt, watching: r.watching ?? true, isMe: p._id === me._id });
      }
      return {
        _id: room._id,
        media: room.media,
        status: room.status,
        playing: room.playback.playing,
        queueLength: (room.queue ?? []).length,
        members,
      };
    }
    return null;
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
      out.push({
        _id: room._id,
        kind: room.kind ?? "solo",
        media: room.media,
        members: others,
        playing: room.playback.playing,
      });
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
        // Whoever asked for this presses play for everyone once it can play.
        by: room.requestedBy,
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
