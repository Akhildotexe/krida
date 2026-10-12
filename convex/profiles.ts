import { ConvexError, v } from "convex/values";
import { internalQuery, query, type MutationCtx } from "./_generated/server";
import { internalMutation, mutation } from "./functions";
import { prefsValidator } from "./schema";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { assertSafeTarget } from "./lib/deployment";
import { mergePrefs, prefsPatchValidator } from "./lib/prefs";
import {
  hashPassword,
  profileFromToken,
  publicProfile,
  randomHex,
  requireProfile,
  safeEqual,
  sha256,
} from "./lib/auth";

const MAX_ATTEMPTS = 5;
const LOCK_MS = 5 * 60 * 1000;
export const TEMPORARY_PROFILE_TTL_MS = 24 * 60 * 60 * 1000;

export const inviteTemporary = mutation({
  args: { token: v.string(), roomId: v.id("rooms"), name: v.string() },
  handler: async (ctx, { token, roomId, name }) => {
    const me = await requireProfile(ctx, token);
    const room = await ctx.db.get(roomId);
    if (!room || room.closedAt) throw new ConvexError({ code: "NOT_FOUND", message: "This party has ended" });
    if (room.hostId !== me._id || me.expiresAt !== undefined)
      throw new ConvexError({ code: "FORBIDDEN", message: "Only the host can add temporary profiles" });
    const trimmed = name.trim();
    if (!trimmed || trimmed.length > 24)
      throw new ConvexError({ code: "INVALID", message: "Enter a name with 1 to 24 characters" });
    const invites = await ctx.db.query("temporaryInvites").withIndex("by_room", (q) => q.eq("roomId", roomId)).collect();
    if (invites.filter((i) => i.expiresAt > Date.now()).length >= 8)
      throw new ConvexError({ code: "LIMIT", message: "This party already has 8 temporary profiles" });
    const code = randomHex(32);
    const expiresAt = Date.now() + TEMPORARY_PROFILE_TTL_MS;
    const inviteId = await ctx.db.insert("temporaryInvites", {
      roomId, name: trimmed, hue: (me.hue + 137 * (invites.length + 1)) % 360,
      tokenHash: await sha256(code), expiresAt,
    });
    await ctx.db.patch(roomId, { kind: "party" });
    await ctx.scheduler.runAt(expiresAt, internal.profiles.expireTemporary, { inviteId });
    return { code, expiresAt };
  },
});

export const temporaryInvite = query({
  args: { code: v.string() },
  handler: async (ctx, { code }) => {
    const tokenHash = await sha256(code);
    const invite = await ctx.db.query("temporaryInvites").withIndex("by_tokenHash", (q) => q.eq("tokenHash", tokenHash)).unique();
    if (!invite || invite.profileId || invite.expiresAt <= Date.now()) return null;
    const room = await ctx.db.get(invite.roomId);
    const host = room && await ctx.db.get(room.hostId);
    if (!room || room.closedAt || !host) return null;
    return { name: invite.name, hue: invite.hue, host: host.name, expiresAt: invite.expiresAt };
  },
});

export const joinTemporary = mutation({
  args: { code: v.string() },
  handler: async (ctx, { code }) => {
    const tokenHash = await sha256(code);
    const invite = await ctx.db.query("temporaryInvites").withIndex("by_tokenHash", (q) => q.eq("tokenHash", tokenHash)).unique();
    if (!invite || invite.profileId || invite.expiresAt <= Date.now())
      throw new ConvexError({ code: "INVALID", message: "This link has expired or was already used. Ask the host for a new one." });
    const room = await ctx.db.get(invite.roomId);
    if (!room || room.closedAt) throw new ConvexError({ code: "NOT_FOUND", message: "This party has ended" });
    const profileId = await ctx.db.insert("profiles", {
      name: invite.name, hue: invite.hue, expiresAt: invite.expiresAt,
      passwordHash: randomHex(32), salt: randomHex(16), order: 1000, failedAttempts: 0,
      prefs: { audioLang: "eng", sounds: true },
    });
    const token = randomHex(32);
    await ctx.db.insert("sessions", { profileId, tokenHash: await sha256(token), createdAt: Date.now() });
    await ctx.db.patch(invite._id, { profileId });
    // Membership is committed with the session, so a reload can still find the party.
    await ctx.db.insert("roomMembers", {
      roomId: room._id, profileId, joinedAt: Date.now(), lastSeenAt: Date.now(),
      buffering: false, position: 0, watching: true, left: false,
    });
    await ctx.db.insert("messages", { roomId: room._id, profileId, kind: "event", body: "joined", createdAt: Date.now() });
    await ctx.db.patch(room._id, { lastActiveAt: Date.now() });
    return { token, roomId: room._id };
  },
});

export const expireTemporary = internalMutation({
  args: { inviteId: v.id("temporaryInvites") },
  handler: async (ctx, { inviteId }) => {
    const invite = await ctx.db.get(inviteId);
    if (!invite || invite.expiresAt > Date.now()) return;
    if (invite.profileId) await removeProfile(ctx, invite.profileId);
    await ctx.db.delete(inviteId);
    await ctx.scheduler.runAfter(0, internal.rooms.closeIfEmpty, { roomId: invite.roomId });
  },
});

export const list = query({
  args: {},
  handler: async (ctx) => {
    const profiles = await ctx.db.query("profiles").collect();
    return profiles.filter((p) => p.expiresAt === undefined || p.expiresAt > Date.now())
      .sort((a, b) => a.order - b.order).map(publicProfile);
  },
});

export const me = query({
  args: { token: v.optional(v.string()) },
  handler: async (ctx, { token }) => {
    const profile = await profileFromToken(ctx, token);
    if (!profile) return null;
    return { ...publicProfile(profile), prefs: profile.prefs };
  },
});

export const signIn = mutation({
  args: { profileId: v.id("profiles"), password: v.string() },
  handler: async (ctx, { profileId, password }) => {
    const profile = await ctx.db.get(profileId);
    if (!profile) throw new ConvexError({ code: "NOT_FOUND", message: "That profile no longer exists" });
    if (profile.expiresAt !== undefined)
      throw new ConvexError({ code: "INVALID", message: "Use your temporary profile's join link" });
    const now = Date.now();
    if (profile.lockedUntil && profile.lockedUntil > now) {
      const minutes = Math.ceil((profile.lockedUntil - now) / 60000);
      throw new ConvexError({
        code: "LOCKED",
        message: `Too many wrong passwords. Try again in ${minutes} min.`,
      });
    }
    const hash = await hashPassword(password, profile.salt);
    if (!safeEqual(hash, profile.passwordHash)) {
      const failedAttempts = profile.failedAttempts + 1;
      const locked = failedAttempts >= MAX_ATTEMPTS;
      await ctx.db.patch(profileId, {
        failedAttempts: locked ? 0 : failedAttempts,
        lockedUntil: locked ? now + LOCK_MS : undefined,
      });
      // Returned, not thrown: a thrown error would roll back the attempt counter.
      return { ok: false as const, message: "Wrong password. Check it and try again." };
    }
    await ctx.db.patch(profileId, { failedAttempts: 0, lockedUntil: undefined });
    const token = randomHex(32);
    await ctx.db.insert("sessions", { profileId, tokenHash: await sha256(token), createdAt: now });
    return { ok: true as const, token };
  },
});

export const signOut = mutation({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    const tokenHash = await sha256(token);
    const session = await ctx.db
      .query("sessions")
      .withIndex("by_tokenHash", (q) => q.eq("tokenHash", tokenHash))
      .unique();
    if (session) await ctx.db.delete(session._id);
  },
});

export const update = mutation({
  args: {
    token: v.string(),
    name: v.optional(v.string()),
    hue: v.optional(v.number()),
    // The whole object, replaced: what tabs opened before `prefsPatch` send.
    prefs: v.optional(
      prefsValidator,
    ),
    // Only the settings that changed, merged into the stored ones, so two quick changes can't undo each other.
    // `subLang: null` turns subtitles off.
    prefsPatch: v.optional(prefsPatchValidator),
  },
  handler: async (ctx, { token, name, hue, prefs, prefsPatch }) => {
    const profile = await requireProfile(ctx, token);
    const patch: Record<string, unknown> = {};
    if (name !== undefined) {
      const trimmed = name.trim();
      if (!trimmed) throw new ConvexError({ code: "INVALID", message: "Enter a name" });
      if (trimmed.length > 24) throw new ConvexError({ code: "INVALID", message: "Use 24 characters or fewer" });
      patch.name = trimmed;
    }
    if (hue !== undefined) patch.hue = ((Math.round(hue) % 360) + 360) % 360;
    if (prefs) patch.prefs = prefs;
    if (prefsPatch) patch.prefs = mergePrefs(prefs ?? profile.prefs, prefsPatch);
    await ctx.db.patch(profile._id, patch);
  },
});

export const changePassword = mutation({
  args: { token: v.string(), current: v.string(), next: v.string() },
  handler: async (ctx, { token, current, next }) => {
    const profile = await requireProfile(ctx, token);
    const hash = await hashPassword(current, profile.salt);
    if (!safeEqual(hash, profile.passwordHash)) {
      return { ok: false as const, field: "current" as const, message: "Your current password is wrong" };
    }
    if (next.length < 6) {
      return { ok: false as const, field: "next" as const, message: "Use at least 6 characters" };
    }
    const salt = randomHex(16);
    await ctx.db.patch(profile._id, { salt, passwordHash: await hashPassword(next, salt) });
    // Sign out every other device that used the old password.
    const keep = await sha256(token);
    const sessions = await ctx.db
      .query("sessions")
      .withIndex("by_profile", (q) => q.eq("profileId", profile._id))
      .collect();
    for (const s of sessions) if (s.tokenHash !== keep) await ctx.db.delete(s._id);
    return { ok: true as const };
  },
});

export const validate = internalQuery({
  args: { token: v.optional(v.string()) },
  handler: async (ctx, { token }) => {
    const profile = await profileFromToken(ctx, token);
    return profile?._id ?? null;
  },
});

export const prefsOf = internalQuery({
  args: { profileId: v.id("profiles") },
  handler: async (ctx, { profileId }) => (await ctx.db.get(profileId))?.prefs ?? null,
});

export const seed = internalMutation({
  args: {
    profiles: v.array(v.object({ name: v.string(), hue: v.number(), password: v.string() })),
  },
  handler: async (ctx, { profiles }) => {
    const existing = await ctx.db.query("profiles").first();
    if (existing) throw new Error("Profiles already exist");
    let order = 0;
    for (const p of profiles) {
      const salt = randomHex(16);
      await ctx.db.insert("profiles", {
        name: p.name,
        hue: p.hue,
        salt,
        passwordHash: await hashPassword(p.password, salt),
        order: order++,
        failedAttempts: 0,
        prefs: { audioLang: "eng", subLang: undefined, sounds: true },
      });
    }
  },
});

export const resetPassword = internalMutation({
  args: { name: v.string(), password: v.string(), confirmProd: v.optional(v.boolean()) },
  handler: async (ctx, { name, password, confirmProd }) => {
    assertSafeTarget("profiles:resetPassword", confirmProd);
    const profile = (await ctx.db.query("profiles").collect()).find((p) => p.name === name);
    if (!profile) throw new Error("No such profile");
    const salt = randomHex(16);
    await ctx.db.patch(profile._id, {
      salt,
      passwordHash: await hashPassword(password, salt),
      failedAttempts: 0,
      lockedUntil: undefined,
    });
  },
});

/** Adds one more profile (from the CLI). */
export const add = internalMutation({
  args: { name: v.string(), hue: v.number(), password: v.string() },
  handler: async (ctx, { name, hue, password }) => {
    const all = await ctx.db.query("profiles").collect();
    if (all.some((p) => p.name === name)) throw new Error("A profile with that name exists");
    const salt = randomHex(16);
    return await ctx.db.insert("profiles", {
      name,
      hue,
      salt,
      passwordHash: await hashPassword(password, salt),
      order: Math.max(-1, ...all.map((p) => p.order)) + 1,
      failedAttempts: 0,
      prefs: { audioLang: "eng", subLang: undefined, sounds: true },
    });
  },
});

/** Removes a profile and everything that belongs only to it (from the CLI). */
export const remove = internalMutation({
  args: { name: v.string(), confirmProd: v.optional(v.boolean()) },
  handler: async (ctx, { name, confirmProd }) => {
    assertSafeTarget("profiles:remove", confirmProd);
    const profile = (await ctx.db.query("profiles").collect()).find((p) => p.name === name);
    if (!profile) throw new Error("No such profile");
    await removeProfile(ctx, profile._id);
  },
});

async function removeProfile(ctx: MutationCtx, id: Id<"profiles">) {
  const owned = [
    ...(await ctx.db.query("sessions").withIndex("by_profile", (q) => q.eq("profileId", id)).collect()),
    ...(await ctx.db.query("library").withIndex("by_profile", (q) => q.eq("profileId", id)).collect()),
    ...(await ctx.db.query("progress").withIndex("by_profile_updated", (q) => q.eq("profileId", id)).collect()),
    ...(await ctx.db.query("feedback").withIndex("by_profile", (q) => q.eq("profileId", id)).collect()),
    ...(await ctx.db.query("viewing").withIndex("by_profile", (q) => q.eq("profileId", id)).collect()),
    ...(await ctx.db.query("partRatings").withIndex("by_profile", (q) => q.eq("profileId", id)).collect()),
    ...(await ctx.db.query("recs").withIndex("by_profile", (q) => q.eq("profileId", id)).collect()),
    ...(await ctx.db.query("tastes").withIndex("by_profile", (q) => q.eq("profileId", id)).collect()),
    ...(await ctx.db.query("connections").withIndex("by_profile", (q) => q.eq("profileId", id)).collect()),
    ...(await ctx.db.query("tracked").withIndex("by_profile", (q) => q.eq("profileId", id)).collect()),
    ...(await ctx.db.query("syncOutbox").withIndex("by_profile", (q) => q.eq("profileId", id)).collect()),
    ...(await ctx.db.query("wrapped").withIndex("by_profile", (q) => q.eq("profileId", id)).collect()),
    ...(await ctx.db.query("unwatched").withIndex("by_title", (q) => q.eq("profileId", id)).collect()),
    ...(await ctx.db.query("roomMembers").withIndex("by_profile", (q) => q.eq("profileId", id)).collect()),
  ];
  for (const doc of owned) await ctx.db.delete(doc._id);
  // Last: deleting its rows above noted those changes too.
  for (const doc of await ctx.db.query("changes").withIndex("by_profile_at", (q) => q.eq("profileId", id)).collect()) await ctx.db.delete(doc._id);
  await ctx.db.delete(id);
}
