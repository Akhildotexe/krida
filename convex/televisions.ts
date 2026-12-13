import { ConvexError, v } from "convex/values";
import { query, type QueryCtx } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";
import { mutation } from "./functions";
import { profileFromToken, randomHex, requireProfile, sha256 } from "./lib/auth";
import { tvCommand, tvPress, tvState } from "./schema";

const tvId = v.id("televisions");
const address = { token: v.string(), id: tvId, run: v.string() };
const receiver = { ...address, secret: v.string() };
const result = v.object({ request: v.string(), ok: v.boolean() });
const summary = {
  id: tvId, name: v.string(), run: v.string(), seen: v.number(), state: tvState,
  result: v.optional(result), beacon: v.string(),
};
const clearShare = { guest: undefined, codeHash: undefined, expires: undefined };
const empty = { page: "Home" };
const live = (tv: Doc<"televisions">) => tv.seen > 0 && Date.now() - tv.seen < 65_000;
const unavailable = () => new ConvexError({ message: "That TV is no longer available." });

type Address = { token: string; id: Doc<"televisions">["_id"]; run: string };
async function fromTv(ctx: QueryCtx, a: Address & { secret: string }) {
  const tv = await ctx.db.get(a.id);
  if (!tv || tv.run !== a.run || tv.install !== await sha256(a.secret) ||
      tv.session !== await sha256(a.token) || tv.profileId !== (await profileFromToken(ctx, a.token))?._id) return null;
  return tv;
}

// A new run invalidates every command and grant from the previous viewer, even on the same install.
export const open = mutation({
  args: { token: v.string(), secret: v.string(), name: v.string() },
  returns: v.object({ id: tvId, run: v.string(), beacon: v.string() }),
  handler: async (ctx, { token, secret, name }) => {
    const profile = await requireProfile(ctx, token);
    if (!/^[a-f0-9]{64}$/.test(secret)) throw unavailable();
    const install = await sha256(secret);
    const old = await ctx.db.query("televisions").withIndex("by_install", q => q.eq("install", install)).unique();
    const run = randomHex(16), beacon = randomHex(16);
    const row = {
      profileId: profile._id, install, session: await sha256(token), run, beacon,
      name: old?.name ?? (name.trim().slice(0, 32) || "Samsung TV"),
      seen: Date.now(), state: empty, seq: 0, presses: [],
    };
    if (old) await ctx.db.replace(old._id, row);
    return { id: old?._id ?? await ctx.db.insert("televisions", row), run, beacon };
  },
});

export const inbox = query({
  args: receiver,
  returns: v.union(v.null(), v.object({
    name: v.string(), presses: v.array(tvPress), guest: v.optional(v.string()), allowed: v.boolean(),
  })),
  handler: async (ctx, args) => {
    const tv = await fromTv(ctx, args);
    if (!tv || !tv.seen) return null;
    return { name: tv.name, presses: tv.presses, guest: tv.guest?.name, allowed: !!tv.guest?.allowed };
  },
});

export const report = mutation({
  args: { ...receiver, state: tvState, through: v.number(), result: v.optional(result), close: v.optional(v.boolean()) },
  returns: v.boolean(),
  handler: async (ctx, args) => {
    const tv = await fromTv(ctx, args);
    if (!tv || !tv.seen) return false;
    if (args.close) {
      await ctx.db.patch(tv._id, { ...clearShare, state: empty, seen: 0, presses: [], result: undefined });
      return true;
    }
    const changed = tv.state.video?.id !== args.state.video?.id;
    await ctx.db.patch(tv._id, {
      ...(changed ? clearShare : {}), state: args.state, seen: Date.now(),
      presses: tv.presses.filter(p => p.seq > args.through && !(changed && p.guest)),
      result: args.result ?? (changed ? undefined : tv.result),
    });
    return true;
  },
});

export const mine = query({
  args: { token: v.string() }, returns: v.array(v.object(summary)),
  handler: async (ctx, { token }) => {
    const profile = await profileFromToken(ctx, token);
    if (!profile) return [];
    const rows = await ctx.db.query("televisions").withIndex("by_profile", q => q.eq("profileId", profile._id))
      .order("desc").take(24);
    return rows.filter(live).map(({ _id: id, name, run, seen, state, beacon, result }) => ({ id, name, run, seen, state, beacon, result }));
  },
});

export const rename = mutation({
  args: { ...address, name: v.string() }, returns: v.null(),
  handler: async (ctx, args) => {
    const tv = await ctx.db.get(args.id);
    if (!tv || tv.run !== args.run || tv.profileId !== (await requireProfile(ctx, args.token))._id) throw unavailable();
    const name = args.name.trim();
    if (!name || name.length > 32) throw new ConvexError({ message: "Choose a shorter room name." });
    await ctx.db.patch(args.id, { name });
    return null;
  },
});

export const press = mutation({
  args: { ...address, video: v.string(), command: tvCommand, request: v.string(), sent: v.number() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { token, command, request, video } = args;
    const profile = await requireProfile(ctx, token);
    const tv = await ctx.db.get(args.id);
    if (!tv || !live(tv) || tv.run !== args.run || Math.abs(Date.now() - args.sent) > 15_000 ||
        video !== (tv.state.video?.id ?? "")) throw unavailable();
    const guest = tv.profileId !== profile._id;
    if (guest && (!video || !tv.guest?.allowed || tv.guest.hash !== await sha256(token) ||
        (command.kind !== "pause" && command.kind !== "seek"))) throw unavailable();
    if (command.kind === "search" && (video || command.text.length > 160)) throw unavailable();
    if (command.kind === "cast" && (!Number.isFinite(command.position) || command.position < 0 ||
        JSON.stringify(command.media).length > 8192)) throw unavailable();
    if (!video && ["pause", "seek", "take", "finish"].includes(command.kind)) throw unavailable();
    if (request.length > 64) throw unavailable();
    const seq = tv.seq + 1;
    const press = { seq, at: Date.now(), request, video, guest, command };
    await ctx.db.patch(tv._id, { seq, presses: [...tv.presses, press].slice(-16) });
    return null;
  },
});

// A code asks for playback controls only. TV sign-in has its own separate approval flow.
export const share = mutation({
  args: { ...receiver, video: v.string(), action: v.union(v.literal("invite"), v.literal("approve"), v.literal("remove")) },
  returns: v.union(v.string(), v.null()),
  handler: async (ctx, args) => {
    const tv = await fromTv(ctx, args);
    if (!tv || !live(tv) || tv.state.video?.id !== args.video) throw unavailable();
    if (args.action === "invite") {
      const code = randomHex(4);
      await ctx.db.patch(tv._id, { ...clearShare, codeHash: await sha256(code), expires: Date.now() + 120_000 });
      return code;
    }
    if (args.action === "approve") {
      if (!tv.guest || !tv.expires || tv.expires <= Date.now()) throw unavailable();
      await ctx.db.patch(tv._id, { guest: { ...tv.guest, allowed: true }, expires: undefined });
    } else {
      await ctx.db.patch(tv._id, { ...clearShare, presses: tv.presses.filter(p => !p.guest) });
    }
    return null;
  },
});

export const join = mutation({
  args: { token: v.string(), code: v.string() },
  returns: v.union(v.null(), v.object({ id: tvId, run: v.string() })),
  handler: async (ctx, { token, code }) => {
    const profile = await requireProfile(ctx, token);
    if (!/^[a-f0-9]{8}$/.test(code)) return null;
    const hash = await sha256(code);
    const tv = await ctx.db.query("televisions").withIndex("by_code", q => q.eq("codeHash", hash)).first();
    if (!tv || !live(tv) || !tv.state.video || tv.profileId === profile._id || !tv.expires || tv.expires <= Date.now()) return null;
    await ctx.db.patch(tv._id, { codeHash: undefined, guest: { hash: await sha256(token), name: profile.name, allowed: false } });
    return { id: tv._id, run: tv.run };
  },
});

export const shared = query({
  args: address,
  returns: v.union(v.null(), v.object({ name: v.string(), seen: v.number(), expires: v.optional(v.number()),
    video: v.optional(v.object({ id: v.string(), title: v.string(), paused: v.boolean(), position: v.number(), duration: v.number() })) })),
  handler: async (ctx, args) => {
    const tv = await ctx.db.get(args.id);
    if (!tv || !live(tv) || tv.run !== args.run || !tv.guest || tv.guest.hash !== await sha256(args.token) ||
        !tv.state.video || !await profileFromToken(ctx, args.token)) return null;
    const { id, media, paused, position, duration } = tv.state.video;
    return { name: tv.name, seen: tv.seen, expires: tv.expires,
      video: tv.guest.allowed ? { id, title: media.name, paused, position, duration } : undefined };
  },
});

export const leave = mutation({
  args: address, returns: v.null(),
  handler: async (ctx, args) => {
    const tv = await ctx.db.get(args.id);
    if (tv && tv.run === args.run && tv.guest?.hash === await sha256(args.token))
      await ctx.db.patch(args.id, { ...clearShare, presses: tv.presses.filter(p => !p.guest) });
    return null;
  },
});
