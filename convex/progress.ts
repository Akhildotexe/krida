import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { requireProfile } from "./lib/auth";
import { internal } from "./_generated/api";
import { mediaValidator } from "./schema";
import { enqueue } from "./simkl";
import { changeStatus } from "./library";

const FINISHED_RATIO = 0.93;

export const save = mutation({
  args: { token: v.string(), media: mediaValidator, position: v.number(), duration: v.number() },
  handler: async (ctx, { token, media, position, duration }) => {
    const profile = await requireProfile(ctx, token);
    if (!(duration > 0) || !(position >= 0)) return;
    const finished = position / duration >= FINISHED_RATIO;
    const existing = await ctx.db
      .query("progress")
      .withIndex("by_profile_video", (q) =>
        q.eq("profileId", profile._id).eq("media.videoId", media.videoId),
      )
      .first();
    const row = { media, position, duration, finished, hidden: false, updatedAt: Date.now() };
    if (existing) await ctx.db.patch(existing._id, row);
    else await ctx.db.insert("progress", { profileId: profile._id, ...row });
    const viewing = await ctx.db.query("viewing").withIndex("by_title", (q) => q.eq("profileId", profile._id).eq("id", media.imdbId)).first();
    const rewatching = viewing?.state === "rewatching";
    const item = { id: media.imdbId, type: media.type, name: media.name, poster: media.poster, year: media.year };
    if (finished && media.type === "movie" && viewing && viewing.state !== "completed") {
      if (rewatching) await ctx.db.patch(viewing._id, { state: "completed", at: Date.now(), syncedAt: undefined });
      else await changeStatus(ctx, profile, item, "completed");
    } else if (!finished && viewing && ["plantowatch", "hold", "dropped"].includes(viewing.state))
      await changeStatus(ctx, profile, item, "watching");
    // Starting or finishing something changes what we'd recommend.
    if (!existing || (finished && !existing.finished)) {
      await ctx.scheduler.runAfter(15_000, internal.recs.computeAll, {});
    }
    // Finished here: it goes to Simkl's history with the next batch, if this profile connected it.
    if (finished && !existing?.finished && !rewatching)
      await enqueue(ctx, profile._id, "watched", {
        id: media.imdbId,
        type: media.type,
        name: media.name,
        year: media.year,
        season: media.season,
        episode: media.episode,
      });
  },
});

/** Most recent row per title, newest first. Finished episodes are kept so the client can offer the next one. */
export const continueWatching = query({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    const profile = await requireProfile(ctx, token);
    const rows = await ctx.db
      .query("progress")
      .withIndex("by_profile_updated", (q) => q.eq("profileId", profile._id))
      .order("desc")
      .take(200);
    const seen = new Set<string>();
    const out = [];
    for (const r of rows) {
      if (seen.has(r.media.imdbId)) continue;
      seen.add(r.media.imdbId);
      if (r.hidden) continue;
      if (r.finished && r.media.type === "movie") continue;
      out.push(r);
      if (out.length >= 20) break;
    }
    return out;
  },
});

export const history = query({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    const profile = await requireProfile(ctx, token);
    const rows = await ctx.db
      .query("progress")
      .withIndex("by_profile_updated", (q) => q.eq("profileId", profile._id))
      .order("desc")
      .take(200);
    const seen = new Set<string>();
    return rows.filter((r) => {
      if (seen.has(r.media.imdbId)) return false;
      seen.add(r.media.imdbId);
      return true;
    });
  },
});

export const forTitle = query({
  args: { token: v.string(), imdbId: v.string() },
  handler: async (ctx, { token, imdbId }) => {
    const profile = await requireProfile(ctx, token);
    const rows = await ctx.db
      .query("progress")
      .withIndex("by_profile_imdb", (q) => q.eq("profileId", profile._id).eq("media.imdbId", imdbId))
      .order("desc")
      .collect();
    return rows.map((r) => ({
      videoId: r.media.videoId,
      season: r.media.season,
      episode: r.media.episode,
      position: r.position,
      duration: r.duration,
      finished: r.finished,
      updatedAt: r.updatedAt,
    }));
  },
});

export const setHidden = mutation({
  args: { token: v.string(), imdbId: v.string(), hidden: v.boolean() },
  handler: async (ctx, { token, imdbId, hidden }) => {
    const profile = await requireProfile(ctx, token);
    const rows = await ctx.db
      .query("progress")
      .withIndex("by_profile_imdb", (q) => q.eq("profileId", profile._id).eq("media.imdbId", imdbId))
      .collect();
    for (const r of rows) await ctx.db.patch(r._id, { hidden });
  },
});
