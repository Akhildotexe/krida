import { ConvexError, v } from "convex/values";
import { paginationOptsValidator, paginationResultValidator } from "convex/server";
import { mutation, query } from "./_generated/server";
import { internal } from "./_generated/api";
import { requireProfile } from "./lib/auth";
import { bandOf, scoreOf } from "./lib/ratings";
import { enqueue } from "./simkl";
import { viewingStateValidator } from "./schema";
import { changeStatus } from "./library";
import { invalidateStats } from "./lib/statsCache";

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
      (item.type === "movie" && season !== undefined))
      throw new ConvexError("That season, episode or watch status is not valid for this title.");
    if (!/^tt\d+$|^kitsu:\d+$/.test(item.id)) throw new ConvexError("This title does not have a supported ID yet.");
    const now = Date.now();
    await invalidateStats(ctx, me._id);
    const tracked = await ctx.db.query("tracked").withIndex("by_profile_id", (q) => q.eq("profileId", me._id).eq("id", item.id)).first();
    const viewing = await ctx.db.query("viewing").withIndex("by_title", (q) => q.eq("profileId", me._id).eq("id", item.id)).first();
    // Scoring a movie or a season means you watched it. Scoring a whole show you don't track doesn't start it.
    const priorState = viewing?.state ?? tracked?.status ?? (season !== undefined ? "watching" : undefined);
    const nextState = state ?? (item.type === "movie" && !viewing ? "completed" : priorState);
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
    if (state !== undefined) await changeStatus(ctx, me, item, state);
    else if (rating !== undefined && rating !== null && nextState !== undefined && !viewing &&
      (item.type === "movie" ? tracked?.status !== "completed" : !tracked && season !== undefined)) {
      // A score does not change the date or ownership of an existing watch status.
      await ctx.db.insert("viewing", { profileId: me._id, ...item, state: nextState, at: now });
    }
    const job = me.recsJobId ? await ctx.db.system.get(me.recsJobId) : null;
    if (job?.state.kind !== "pending") {
      const recsJobId = await ctx.scheduler.runAfter(8_000, internal.recs.computeAll, {});
      await ctx.db.patch(me._id, { recsJobId });
    }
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
      state: viewing?.state ?? tracked?.status ?? "watching",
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
