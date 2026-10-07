import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { internal } from "./_generated/api";
import { requireProfile } from "./lib/auth";

/**
 * A profile's own ratings, Netflix-style: Not for me, I like this, Love this. They're the strongest
 * signal the recommender gets: loved titles lead your picks, and anything close to what you turned
 * down sinks.
 */

const valueValidator = v.union(v.literal("down"), v.literal("up"), v.literal("love"));

export const set = mutation({
  args: {
    token: v.string(),
    item: v.object({
      id: v.string(),
      type: v.union(v.literal("movie"), v.literal("series")),
      name: v.string(),
      poster: v.optional(v.string()),
    }),
    // null clears the rating.
    value: v.union(valueValidator, v.null()),
  },
  handler: async (ctx, { token, item, value }) => {
    const me = await requireProfile(ctx, token);
    const existing = await ctx.db
      .query("feedback")
      .withIndex("by_profile_id", (q) => q.eq("profileId", me._id).eq("id", item.id))
      .first();
    if (existing?.value === (value ?? undefined)) return;
    if (existing) await ctx.db.delete(existing._id);
    if (value) await ctx.db.insert("feedback", { profileId: me._id, ...item, value, at: Date.now() });
    // A short wait lets a run of ratings (the starter sheet) land in one recompute.
    await ctx.scheduler.runAfter(8_000, internal.recs.computeAll, {});
  },
});

export const forTitle = query({
  args: { token: v.string(), id: v.string() },
  handler: async (ctx, { token, id }) => {
    const me = await requireProfile(ctx, token);
    const row = await ctx.db
      .query("feedback")
      .withIndex("by_profile_id", (q) => q.eq("profileId", me._id).eq("id", id))
      .first();
    return row?.value ?? null;
  },
});

/**
 * For a profile Krida knows nothing about yet: well-known titles to rate, so picks have something to
 * start from. Movies and shows alternate; ones you've already rated keep their rating.
 */
export const starter = query({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    const me = await requireProfile(ctx, token);
    const rated = new Map(
      (
        await ctx.db
          .query("feedback")
          .withIndex("by_profile", (q) => q.eq("profileId", me._id))
          .collect()
      ).map((f) => [f.id, f.value]),
    );
    // Titles most people have seen, a few from each genre (built with the catalogs).
    const doc = await ctx.db
      .query("catalogCache")
      .withIndex("by_key", (q) => q.eq("key", "tmdb:starter"))
      .first();
    const items = (doc?.items ?? []).map((x) => ({
      id: x.id,
      type: x.type,
      name: x.name,
      poster: x.poster,
      year: x.year,
      value: rated.get(x.id) ?? null,
    }));
    return { items, rated: rated.size };
  },
});

/** How many titles this profile has rated, for Settings. */
export const summary = query({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    const me = await requireProfile(ctx, token);
    const rows = await ctx.db
      .query("feedback")
      .withIndex("by_profile", (q) => q.eq("profileId", me._id))
      .collect();
    return {
      love: rows.filter((r) => r.value === "love").length,
      up: rows.filter((r) => r.value === "up").length,
      down: rows.filter((r) => r.value === "down").length,
    };
  },
});
