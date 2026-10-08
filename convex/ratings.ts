import { ConvexError, v } from "convex/values";
import { paginationOptsValidator, paginationResultValidator } from "convex/server";
import { mutation, query, type MutationCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import { requireProfile } from "./lib/auth";
import { bandOf, scoreOf } from "./lib/ratings";
import { enqueue, withdraw } from "./simkl";
import type { Doc } from "./_generated/dataModel";
import { viewingStateValidator } from "./schema";

const itemValidator = v.object({ id: v.string(), type: v.union(v.literal("movie"), v.literal("series")),
  name: v.string(), poster: v.optional(v.string()) });

export const save = mutation({
  args: { token: v.string(), item: itemValidator, rating: v.optional(v.union(v.number(), v.null())),
    season: v.optional(v.number()), episode: v.optional(v.number()), state: v.optional(viewingStateValidator) },
  returns: v.null(),
  handler: async (ctx, { token, item, rating, season, episode, state }) => {
    const me = await requireProfile(ctx, token);
    if (rating !== undefined && rating !== null && (!Number.isInteger(rating) || rating < 1 || rating > 10))
      throw new ConvexError("Choose a whole-number rating from 1 to 10.");
    if ((season !== undefined && (!Number.isInteger(season) || season < 0 || season > 1000)) ||
      (episode !== undefined && (!Number.isInteger(episode) || episode < 1 || episode > 10000 || season === undefined)) ||
      (item.type === "movie" && (season !== undefined || (state !== undefined && state !== "completed"))))
      throw new ConvexError("That season, episode or watch status is not valid for this title.");
    if (!/^tt\d+$|^kitsu:\d+$/.test(item.id)) throw new ConvexError("This title does not have a supported ID yet.");
    const now = Date.now();
    const tracked = await ctx.db.query("tracked").withIndex("by_profile_id", (q) => q.eq("profileId", me._id).eq("id", item.id)).first();
    const viewing = await ctx.db.query("viewing").withIndex("by_title", (q) => q.eq("profileId", me._id).eq("id", item.id)).first();
    const priorState = viewing?.state ?? simklState(tracked?.status);
    const nextState = item.type === "movie" ? "completed" : state ?? priorState;
    if (rating !== undefined) {
      if (season !== undefined) {
        const row = await ctx.db.query("partRatings").withIndex("by_part", (q) =>
          q.eq("profileId", me._id).eq("id", item.id).eq("season", season).eq("episode", episode)).first();
        if (row) await ctx.db.patch(row._id, { rating, at: now });
        else await ctx.db.insert("partRatings", { profileId: me._id, id: item.id, season, episode, rating, at: now });
        if (rating !== null && nextState !== "rewatching")
          await enqueue(ctx, me._id, "watched", { ...item, season, episode });
      } else {
        const row = await ctx.db.query("feedback").withIndex("by_profile_id", (q) => q.eq("profileId", me._id).eq("id", item.id)).first();
        const shown = row ? scoreOf(row) : tracked?.rating ?? null;
        const doc = { profileId: me._id, ...item, value: bandOf(rating), rating, at: now };
        if (row) await ctx.db.replace(row._id, doc);
        else await ctx.db.insert("feedback", doc);
        if (shown !== rating || await ctx.db.query("syncOutbox").withIndex("by_key", (q) =>
          q.eq("profileId", me._id).eq("key", `rate:${item.id}`)).first())
          await enqueue(ctx, me._id, "rate", { ...item, rating: rating ?? 0 });
        if (rating !== null && item.type === "movie" && tracked?.status !== "completed" && !viewing)
          await enqueue(ctx, me._id, "watched", item);
      }
    }
    // Clearing a score never removes watch history. Status is an independent choice.
    if (state !== undefined || rating !== undefined && rating !== null) {
      const doc = { profileId: me._id, ...item, state: nextState, at: now };
      if (viewing) await ctx.db.replace(viewing._id, doc);
      else await ctx.db.insert("viewing", doc);
      if (item.type === "series" && state !== undefined && state !== priorState) {
        if (state === "completed") await enqueue(ctx, me._id, "watched", { ...item, status: "completed" });
        else if (state === "watching" || state === "dropped") await enqueue(ctx, me._id, "status", { ...item, status: state });
      }
    }
    await refreshPicks(ctx, me);
    return null;
  },
});

/** One pending recompute per profile, even when the starter sheet sends many ratings. */
async function refreshPicks(ctx: MutationCtx, me: Doc<"profiles">) {
  const job = me.recsJobId ? await ctx.db.system.get(me.recsJobId) : null;
  if (job?.state.kind !== "pending") {
    const recsJobId = await ctx.scheduler.runAfter(8_000, internal.recs.computeAll, {});
    await ctx.db.patch(me._id, { recsJobId });
  }
}

/** Where Krida stands with a title when the profile never set a status here: what Simkl says. */
const simklState = (status?: Doc<"tracked">["status"]) =>
  status === "completed" || status === "dropped" ? status : "watching";

// The Home row key (catalogs.home).
const STILL_WATCHING = "simkl:watching";
const moveValidator = v.union(v.literal("finished"), v.literal("stopped"), v.literal("hidden"));
const previousValidator = v.union(v.object({ state: viewingStateValidator, at: v.number() }), v.null());

/**
 * Still watching on Home: finished it, stopped watching, or just hide it from the row. Finished and
 * stopped are watch statuses that reach Simkl; hiding stays in Krida. Returns what Undo needs.
 */
export const moveOn = mutation({
  args: { token: v.string(), item: itemValidator, move: moveValidator },
  returns: previousValidator,
  handler: async (ctx, { token, item, move }) => {
    const me = await requireProfile(ctx, token);
    if (move === "hidden") {
      const hidden = await ctx.db.query("rowHidden").withIndex("by_row", (q) =>
        q.eq("profileId", me._id).eq("row", STILL_WATCHING).eq("id", item.id)).first();
      if (!hidden) await ctx.db.insert("rowHidden", { profileId: me._id, row: STILL_WATCHING, id: item.id, at: Date.now() });
      return null;
    }
    if (item.type !== "series") throw new ConvexError("Only shows can be finished or stopped from here.");
    const viewing = await ctx.db.query("viewing").withIndex("by_title", (q) => q.eq("profileId", me._id).eq("id", item.id)).first();
    const state = move === "finished" ? "completed" : "dropped";
    const doc = { profileId: me._id, ...item, state, at: Date.now() } as const;
    if (viewing) await ctx.db.replace(viewing._id, doc);
    else await ctx.db.insert("viewing", doc);
    if (viewing?.state !== state) {
      if (move === "finished") await enqueue(ctx, me._id, "watched", { ...item, status: "completed" });
      else await enqueue(ctx, me._id, "status", { ...item, status: "dropped" });
    }
    await refreshPicks(ctx, me);
    return viewing ? { state: viewing.state, at: viewing.at } : null;
  },
});

export const undoMoveOn = mutation({
  args: { token: v.string(), item: itemValidator, move: moveValidator, previous: previousValidator },
  returns: v.null(),
  handler: async (ctx, { token, item, move, previous }) => {
    const me = await requireProfile(ctx, token);
    if (move === "hidden") {
      const hidden = await ctx.db.query("rowHidden").withIndex("by_row", (q) =>
        q.eq("profileId", me._id).eq("row", STILL_WATCHING).eq("id", item.id)).first();
      if (hidden) await ctx.db.delete(hidden._id);
      return null;
    }
    const viewing = await ctx.db.query("viewing").withIndex("by_title", (q) => q.eq("profileId", me._id).eq("id", item.id)).first();
    if (previous) {
      const doc = { profileId: me._id, ...item, ...previous };
      if (viewing) await ctx.db.replace(viewing._id, doc);
      else await ctx.db.insert("viewing", doc);
    } else if (viewing) await ctx.db.delete(viewing._id);
    // Usually the change is still waiting in the outbox. If Simkl already has it, move the show back
    // to watching there; a finish also marked every episode watched, and Simkl keeps those plays.
    const key = move === "finished" ? `watched:${item.id}::` : `status:${item.id}`;
    if (!(await withdraw(ctx, me._id, key))) await enqueue(ctx, me._id, "status", { ...item, status: "watching" });
    await refreshPicks(ctx, me);
    return null;
  },
});

export const details = query({
  args: { token: v.string(), id: v.string() },
  returns: v.object({ rating: v.union(v.number(), v.null()), state: viewingStateValidator,
    parts: v.array(v.object({ season: v.number(), episode: v.optional(v.number()), rating: v.union(v.number(), v.null()) })),
    sync: v.union(v.literal("disconnected"), v.literal("reconnect"), v.literal("on"), v.literal("off")), syncError: v.optional(v.string()) }),
  handler: async (ctx, { token, id }) => {
    const me = await requireProfile(ctx, token);
    const row = await ctx.db.query("feedback").withIndex("by_profile_id", (q) => q.eq("profileId", me._id).eq("id", id)).first();
    const tracked = await ctx.db.query("tracked").withIndex("by_profile_id", (q) => q.eq("profileId", me._id).eq("id", id)).first();
    const viewing = await ctx.db.query("viewing").withIndex("by_title", (q) => q.eq("profileId", me._id).eq("id", id)).first();
    const parts = await ctx.db.query("partRatings").withIndex("by_title", (q) => q.eq("profileId", me._id).eq("id", id)).collect();
    const connection = await ctx.db.query("connections").withIndex("by_profile", (q) => q.eq("profileId", me._id).eq("provider", "simkl")).first();
    const sync: "disconnected" | "reconnect" | "on" | "off" = !connection ? "disconnected" : connection.needsReconnect ? "reconnect" : connection.writeBack ? "on" : "off";
    return { rating: row ? scoreOf(row) : tracked?.rating ?? null, syncError: row?.syncError ?? viewing?.syncError,
      state: viewing?.state ?? simklState(tracked?.status),
      parts: parts.map(({ season, episode, rating }) => ({ season, episode, rating })),
      sync };
  },
});

export const mine = query({
  args: { token: v.string(), source: v.union(v.literal("krida"), v.literal("simkl")), paginationOpts: paginationOptsValidator },
  returns: paginationResultValidator(v.object({ id: v.string(), rating: v.union(v.number(), v.null()) })),
  handler: async (ctx, { token, source, paginationOpts }) => {
    const me = await requireProfile(ctx, token);
    if (source === "simkl") {
      const result = await ctx.db.query("tracked").withIndex("by_profile", (q) => q.eq("profileId", me._id)).paginate(paginationOpts);
      return { ...result, page: result.page.filter((r) => r.rating !== undefined).map((r) => ({ id: r.id, rating: r.rating ?? null })) };
    }
    const result = await ctx.db.query("feedback").withIndex("by_profile", (q) => q.eq("profileId", me._id)).paginate(paginationOpts);
    return { ...result, page: result.page.map((r) => ({ id: r.id, rating: scoreOf(r) })) };
  },
});
