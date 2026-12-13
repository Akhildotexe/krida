import { ConvexError, v } from "convex/values";
import { internalQuery, query, type MutationCtx, type QueryCtx } from "./_generated/server";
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
// A PIN has 10,000 values, so it gets the same five tries and a longer wait, and works only on a trusted device.
const PIN = /^\d{4}$/;
const PIN_MAX_ATTEMPTS = 5;
export const PIN_LOCK_MS = 15 * 60 * 1000;
const NO_PIN = { pinHash: undefined, pinFailedAttempts: undefined, pinLockedUntil: undefined };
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
      .sort((a, b) => a.order - b.order).map((p) => ({ ...publicProfile(p), hasPin: p.pinHash !== undefined, sharedViewer: p.sharedViewer }));
  },
});

export const me = query({
  args: { token: v.optional(v.string()) },
  handler: async (ctx, { token }) => {
    const profile = await profileFromToken(ctx, token);
    if (!profile) return null;
    return { ...publicProfile(profile), hasPin: profile.pinHash !== undefined, prefs: profile.prefs, owner: profile.owner === true, sharedViewer: profile.sharedViewer };
  },
});

export const signIn = mutation({
  // `deviceToken`: the one this browser was given before, so it keeps a single one.
  args: { profileId: v.id("profiles"), password: v.string(), deviceToken: v.optional(v.string()) },
  handler: async (ctx, { profileId, password, deviceToken }) => {
    const profile = await ctx.db.get(profileId);
    if (!profile) throw new ConvexError({ code: "NOT_FOUND", message: "That profile no longer exists" });
    if (profile.expiresAt !== undefined)
      throw new ConvexError({ code: "INVALID", message: "Use your temporary profile's join link" });
    const now = Date.now();
    if (profile.sharedViewer) {
      const known = await findDevice(ctx, deviceToken);
      if (!known || !deviceToken || password !== "")
        throw new ConvexError({ code: "UNTRUSTED", message: "Sign in with a personal profile and password once on this device." });
      await ctx.db.patch(known._id, { lastUsedAt: now });
      return { ok: true as const, token: await startSession(ctx, profileId, now), deviceToken };
    }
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
    const token = await startSession(ctx, profileId, now);
    return { ok: true as const, token, deviceToken: await trustDevice(ctx, deviceToken, now) };
  },
});

/** Signs in with a profile's 4-digit PIN, only from a browser that signed in with a password before. */
export const signInWithPin = mutation({
  args: { profileId: v.id("profiles"), pin: v.string(), deviceToken: v.string() },
  handler: async (ctx, { profileId, pin, deviceToken }) => {
    const device = await findDevice(ctx, deviceToken);
    if (!device)
      throw new ConvexError({ code: "UNTRUSTED", message: "Sign in with your password once on this device to use your PIN" });
    if (!PIN.test(pin)) throw new ConvexError({ code: "INVALID", message: "Enter 4 digits" });
    const profile = await ctx.db.get(profileId);
    if (!profile) throw new ConvexError({ code: "NOT_FOUND", message: "That profile no longer exists" });
    if (profile.sharedViewer || profile.expiresAt !== undefined || profile.pinHash === undefined)
      throw new ConvexError({ code: "NO_PIN", message: "This profile has no PIN. Use your password." });
    const now = Date.now();
    if (profile.pinLockedUntil && profile.pinLockedUntil > now) {
      const minutes = Math.ceil((profile.pinLockedUntil - now) / 60000);
      throw new ConvexError({ code: "LOCKED", message: `Too many wrong PINs. Try again in ${minutes} min, or use your password.` });
    }
    const hash = await hashPassword(pin, profile.salt);
    if (!safeEqual(hash, profile.pinHash)) {
      const pinFailedAttempts = (profile.pinFailedAttempts ?? 0) + 1;
      const locked = pinFailedAttempts >= PIN_MAX_ATTEMPTS;
      await ctx.db.patch(profileId, {
        pinFailedAttempts: locked ? 0 : pinFailedAttempts,
        pinLockedUntil: locked ? now + PIN_LOCK_MS : undefined,
      });
      // Returned, not thrown: a thrown error would roll back the attempt counter.
      return {
        ok: false as const,
        message: locked ? "Too many wrong PINs. Try again in 15 min, or use your password." : "Wrong PIN. Try again.",
      };
    }
    await ctx.db.patch(profileId, { pinFailedAttempts: 0, pinLockedUntil: undefined });
    await ctx.db.patch(device._id, { lastUsedAt: now });
    return { ok: true as const, token: await startSession(ctx, profileId, now) };
  },
});

async function startSession(ctx: MutationCtx, profileId: Id<"profiles">, now: number) {
  const token = randomHex(32);
  await ctx.db.insert("sessions", { profileId, tokenHash: await sha256(token), createdAt: now });
  return token;
}

async function findDevice(ctx: QueryCtx, deviceToken: string | undefined) {
  if (!deviceToken) return null;
  const tokenHash = await sha256(deviceToken);
  return await ctx.db.query("devices").withIndex("by_tokenHash", (q) => q.eq("tokenHash", tokenHash)).unique();
}

/** The token this browser keeps for PIN sign-ins: the one it sent while that's still known, else a new one. */
async function trustDevice(ctx: MutationCtx, sent: string | undefined, now: number) {
  const known = await findDevice(ctx, sent);
  if (sent && known) {
    await ctx.db.patch(known._id, { lastUsedAt: now });
    return sent;
  }
  const deviceToken = randomHex(32);
  await ctx.db.insert("devices", { tokenHash: await sha256(deviceToken), createdAt: now, lastUsedAt: now });
  return deviceToken;
}

// The QR is a public request identifier. Only the initiating TV gets the separate redemption proof.
const TV_LOGIN_MS = 3 * 60_000;
async function tvRequest(ctx: QueryCtx, code: string) {
  if (!/^[a-f0-9]{40}$/.test(code)) return null;
  const hash = await sha256(code);
  const request = await ctx.db.query("tvLogins").withIndex("by_code", q => q.eq("codeHash", hash)).unique();
  return request && request.expiresAt > Date.now() ? request : null;
}

export const beginTvLogin = mutation({
  args: { profileId: v.id("profiles") },
  handler: async (ctx, { profileId }) => {
    const profile = await ctx.db.get(profileId);
    const now = Date.now();
    if (!profile || profile.sharedViewer || profile.expiresAt !== undefined || (profile.lockedUntil ?? 0) > now) return null;
    const pending = await ctx.db.query("tvLogins")
      .withIndex("by_profile", q => q.eq("profileId", profileId).gt("expiresAt", now)).take(8);
    if (pending.length >= 8) return null;
    const code = randomHex(20);
    const proof = randomHex(32);
    const id = await ctx.db.insert("tvLogins", {
      profileId, codeHash: await sha256(code), proofHash: await sha256(proof), expiresAt: now + TV_LOGIN_MS,
    });
    await ctx.scheduler.runAfter(TV_LOGIN_MS, internal.profiles.expireTvLogin, { id });
    return { code, proof };
  },
});

export const expireTvLogin = internalMutation({
  args: { id: v.id("tvLogins") },
  handler: async (ctx, { id }) => {
    if (await ctx.db.get(id)) await ctx.db.delete(id);
  },
});

export const tvLoginStatus = query({
  args: { code: v.string(), token: v.optional(v.string()) },
  handler: async (ctx, { code, token }) => {
    const request = await tvRequest(ctx, code);
    if (!request) return "expired";
    if (token !== undefined && (await profileFromToken(ctx, token))?._id !== request.profileId) return "mismatch";
    return request.approvedBy ? "approved" : "waiting";
  },
});

export const approveTvLogin = mutation({
  args: { code: v.string(), token: v.string() },
  handler: async (ctx, { code, token }) => {
    const request = await tvRequest(ctx, code);
    if (!request || request.approvedBy) return false;
    const hash = await sha256(token);
    const session = await ctx.db.query("sessions").withIndex("by_tokenHash", q => q.eq("tokenHash", hash)).unique();
    if (!session || session.profileId !== request.profileId) return false;
    await ctx.db.patch(request._id, { approvedBy: session._id });
    return true;
  },
});

export const finishTvLogin = mutation({
  args: { code: v.string(), proof: v.string(), deviceToken: v.optional(v.string()), cancel: v.optional(v.boolean()) },
  handler: async (ctx, { code, proof, deviceToken, cancel }) => {
    const request = await tvRequest(ctx, code);
    if (!request || proof.length !== 64 || !safeEqual(request.proofHash, await sha256(proof))) return null;
    if (cancel) { await ctx.db.delete(request._id); return null; }
    if (!request.approvedBy) return null;
    await ctx.db.delete(request._id);
    const session = await ctx.db.get(request.approvedBy);
    const profile = await ctx.db.get(request.profileId);
    const now = Date.now();
    if (!profile || session?.profileId !== profile._id || profile.sharedViewer ||
        profile.expiresAt !== undefined || (profile.lockedUntil ?? 0) > now) return null;
    return { ok: true, token: await startSession(ctx, profile._id, now), deviceToken: await trustDevice(ctx, deviceToken, now) };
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
    if (profile.sharedViewer && name !== undefined)
      throw new ConvexError({ code: "FORBIDDEN", message: "Shared profiles keep their names." });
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
    if (profile.sharedViewer) throw new ConvexError({ code: "FORBIDDEN", message: "Shared profiles don't use a password" });
    const hash = await hashPassword(current, profile.salt);
    if (!safeEqual(hash, profile.passwordHash)) {
      return { ok: false as const, field: "current" as const, message: "Your current password is wrong" };
    }
    if (next.length < 6) {
      return { ok: false as const, field: "next" as const, message: "Use at least 6 characters" };
    }
    const salt = randomHex(16);
    // The PIN was hashed with the old salt, so it goes with the old password.
    await ctx.db.patch(profile._id, { salt, passwordHash: await hashPassword(next, salt), ...NO_PIN });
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

export const setPin = mutation({
  args: { token: v.string(), pin: v.string() },
  handler: async (ctx, { token, pin }) => {
    const profile = await requireProfile(ctx, token);
    if (profile.sharedViewer) throw new ConvexError({ code: "FORBIDDEN", message: "Shared profiles don't use a PIN" });
    if (profile.expiresAt !== undefined)
      throw new ConvexError({ code: "FORBIDDEN", message: "Temporary profiles can't have a PIN" });
    if (!PIN.test(pin)) return { ok: false as const, message: "Use exactly 4 digits" };
    await ctx.db.patch(profile._id, { pinHash: await hashPassword(pin, profile.salt), pinFailedAttempts: 0, pinLockedUntil: undefined });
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
    if (profile.sharedViewer) throw new Error("Shared profiles don't use a password");
    const salt = randomHex(16);
    await ctx.db.patch(profile._id, {
      salt,
      passwordHash: await hashPassword(password, salt),
      failedAttempts: 0,
      lockedUntil: undefined,
      // Hashed with the old salt, so it can't be checked any more.
      ...NO_PIN,
    });
  },
});

/** Sets a profile's PIN from the CLI. */
export const setPinFor = internalMutation({
  args: { name: v.string(), pin: v.string(), confirmProd: v.optional(v.boolean()) },
  handler: async (ctx, { name, pin, confirmProd }) => {
    assertSafeTarget("profiles:setPinFor", confirmProd);
    if (!PIN.test(pin)) throw new Error("A PIN is exactly 4 digits");
    const profile = (await ctx.db.query("profiles").collect()).find((p) => p.name === name);
    if (!profile) throw new Error("No such profile");
    if (profile.sharedViewer) throw new Error("Shared profiles don't use a PIN");
    await ctx.db.patch(profile._id, { pinHash: await hashPassword(pin, profile.salt), pinFailedAttempts: 0, pinLockedUntil: undefined });
  },
});

// Never convert a personal account by name, even if somebody renames one before setup.
export const addSharedViewers = internalMutation({
  args: {},
  handler: async (ctx) => {
    const profiles = await ctx.db.query("profiles").collect();
    let order = Math.max(-1, ...profiles.filter(p => !p.expiresAt).map(p => p.order)) + 1;
    const added: string[] = [];
    for (const viewer of [
      { name: "Changal", hue: 46, sharedViewer: "family" },
      { name: "Guest", hue: 252, sharedViewer: "guest" },
    ] as const) {
      if (profiles.some(p => p.sharedViewer === viewer.sharedViewer)) continue;
      if (profiles.some(p => p.name.trim().toLowerCase() === viewer.name.toLowerCase()))
        throw new Error("A personal profile already uses that name");
      await ctx.db.insert("profiles", {
        ...viewer, order: order++, passwordHash: randomHex(32), salt: randomHex(16), failedAttempts: 0,
        prefs: { audioLang: "eng", sounds: true, private: true }, prepare: false,
      });
      added.push(viewer.name);
    }
    return added;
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
    ...(await ctx.db.query("aiWrapped").withIndex("by_profile", (q) => q.eq("profileId", id)).collect()),
    ...(await ctx.db.query("unwatched").withIndex("by_title", (q) => q.eq("profileId", id)).collect()),
    ...(await ctx.db.query("roomMembers").withIndex("by_profile", (q) => q.eq("profileId", id)).collect()),
  ];
  for (const doc of owned) await ctx.db.delete(doc._id);
  // Last: deleting its rows above noted those changes too.
  for (const doc of await ctx.db.query("changes").withIndex("by_profile_at", (q) => q.eq("profileId", id)).collect()) await ctx.db.delete(doc._id);
  await ctx.db.delete(id);
}
