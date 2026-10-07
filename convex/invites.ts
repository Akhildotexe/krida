import { ConvexError, v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { publicProfile, requireProfile } from "./lib/auth";

const INVITE_TTL_MS = 3 * 60 * 60 * 1000;

export const send = mutation({
  args: { token: v.string(), roomId: v.id("rooms"), toId: v.id("profiles") },
  handler: async (ctx, { token, roomId, toId }) => {
    const me = await requireProfile(ctx, token);
    if (toId === me._id) throw new ConvexError({ code: "INVALID", message: "You're already here" });
    const room = await ctx.db.get(roomId);
    if (!room || room.closedAt) throw new ConvexError({ code: "NOT_FOUND", message: "This room has ended" });
    // One live invite per person: a newer one replaces older ones.
    const pending = await ctx.db
      .query("invites")
      .withIndex("by_to_status", (q) => q.eq("toId", toId).eq("status", "pending"))
      .collect();
    for (const i of pending) if (i.fromId === me._id) await ctx.db.patch(i._id, { status: "cancelled" });
    // Inviting someone into a room you were watching alone makes it a party.
    if (room.kind !== "party") await ctx.db.patch(roomId, { kind: "party" });
    await ctx.db.insert("invites", { roomId, fromId: me._id, toId, status: "pending", createdAt: Date.now() });
  },
});

export const mine = query({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    const me = await requireProfile(ctx, token);
    const pending = await ctx.db
      .query("invites")
      .withIndex("by_to_status", (q) => q.eq("toId", me._id).eq("status", "pending"))
      .collect();
    const out = [];
    for (const i of pending) {
      if (Date.now() - i.createdAt > INVITE_TTL_MS) continue;
      const room = await ctx.db.get(i.roomId);
      const from = await ctx.db.get(i.fromId);
      if (!room || room.closedAt || !from) continue;
      out.push({
        _id: i._id,
        roomId: i.roomId,
        createdAt: i.createdAt,
        media: room.media,
        playing: room.status === "ready" || room.status === "preparing",
        from: publicProfile(from),
      });
    }
    return out.sort((a, b) => b.createdAt - a.createdAt);
  },
});

/** Invites I sent for a room, so the inviter can see "waiting for …". */
export const forRoom = query({
  args: { token: v.string(), roomId: v.id("rooms") },
  handler: async (ctx, { token, roomId }) => {
    await requireProfile(ctx, token);
    const invites = await ctx.db
      .query("invites")
      .withIndex("by_room", (q) => q.eq("roomId", roomId))
      .collect();
    return invites
      .filter((i) => i.status === "pending" || i.status === "declined")
      .map((i) => ({ _id: i._id, toId: i.toId, status: i.status, createdAt: i.createdAt }));
  },
});

export const respond = mutation({
  args: { token: v.string(), inviteId: v.id("invites"), accept: v.boolean() },
  handler: async (ctx, { token, inviteId, accept }) => {
    const me = await requireProfile(ctx, token);
    const invite = await ctx.db.get(inviteId);
    if (!invite || invite.toId !== me._id) return;
    await ctx.db.patch(inviteId, { status: accept ? "accepted" : "declined" });
  },
});
