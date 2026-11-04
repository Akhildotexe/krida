// A phone as the TV's remote. A TV running Krida registers itself as a screen of the profile signed in on it and
// reports what it shows; a phone signed in to the same profile sees it and sends it presses. Each press writes the
// screen's row, which re-runs two small queries (the TV's and the phone's), so nothing here polls.
import { ConvexError, v } from "convex/values";
import { query } from "./_generated/server";
import type { Id } from "./_generated/dataModel";
import { mutation } from "./functions";
import { profileFromToken, requireProfile } from "./lib/auth";
import { screenCommandValidator, screenStateValidator } from "./schema";

/** How many presses a screen keeps: more than a thumb sends between two updates of the TV's query. */
const KEEP = 12;
/** A TV reports at least this often while it's on; a phone shows one heard from within twice that as on. */
export const HEARTBEAT_MS = 60_000;

const idle = { path: "/", title: "Krida", watching: false };

/** A TV registers, once per install (`screenId` is kept on the TV), and again after its profile changes. */
export const register = mutation({
  args: { token: v.string(), screenId: v.optional(v.id("screens")), name: v.string() },
  handler: async (ctx, { token, screenId, name }) => {
    const profile = await requireProfile(ctx, token);
    const now = Date.now();
    const known = screenId ? await ctx.db.get(screenId) : null;
    if (known && known.profileId === profile._id) {
      await ctx.db.patch(known._id, { name, lastSeen: now });
      return known._id;
    }
    // A screen another profile signed in on starts over, so the old profile's phone loses it.
    if (known) await ctx.db.delete(known._id);
    return await ctx.db.insert("screens", { profileId: profile._id, name, lastSeen: now, state: idle, commands: [] });
  },
});

/** The TV's side: the presses waiting for it. */
export const commands = query({
  args: { token: v.string(), screenId: v.id("screens") },
  handler: async (ctx, { token, screenId }) => {
    const screen = await ownScreen(ctx, token, screenId);
    return screen ? screen.commands : null;
  },
});

/** The TV says what it shows, and that it's still on. */
export const report = mutation({
  args: { token: v.string(), screenId: v.id("screens"), state: screenStateValidator },
  handler: async (ctx, { token, screenId, state }) => {
    const screen = await ownScreen(ctx, token, screenId);
    if (!screen) return;
    await ctx.db.patch(screenId, { state, lastSeen: Date.now() });
  },
});

/** The phone's side: this profile's TVs, with what each shows and whether it's on. */
export const mine = query({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    const profile = await profileFromToken(ctx, token);
    if (!profile) return [];
    const screens = await ctx.db
      .query("screens")
      .withIndex("by_profile", (q) => q.eq("profileId", profile._id))
      .collect();
    return screens.map(({ _id, name, lastSeen, state }) => ({ _id, name, lastSeen, state }));
  },
});

/** A press from the phone, for one of this profile's TVs. */
export const send = mutation({
  args: { token: v.string(), screenId: v.id("screens"), command: screenCommandValidator },
  handler: async (ctx, { token, screenId, command }) => {
    const screen = await ownScreen(ctx, token, screenId);
    if (!screen) throw new ConvexError({ code: "NOT_FOUND", message: "That TV isn't signed in to your profile any more" });
    const seq = (screen.commands.at(-1)?.seq ?? 0) + 1;
    await ctx.db.patch(screenId, { commands: [...screen.commands, { seq, command }].slice(-KEEP) });
  },
});

async function ownScreen(ctx: Parameters<typeof profileFromToken>[0], token: string, screenId: Id<"screens">) {
  const profile = await profileFromToken(ctx, token);
  const screen = await ctx.db.get(screenId);
  return profile && screen && screen.profileId === profile._id ? screen : null;
}
