import { v } from "convex/values";
import { action, internalQuery } from "./_generated/server";
import { internal } from "./_generated/api";
import { internalMutation } from "./functions";
import { embeddable, fullUploads, searchYouTube, type Upload } from "./lib/youtube";
import { findByImdb, tmdb } from "../shared/tmdb";
import { youtubeUploadValidator } from "./schema";

/*
 * Watch on YouTube: a film with nothing on TorBox and no copy anyone shares is often up in full on its label's
 * channel. The title page asks for it; the player plays it in YouTube's own player, synced like any other.
 */

/** An upload found is looked for again after this (taken down, made private); none found, after a day. */
const FOUND_FOR_MS = 7 * 24 * 60 * 60 * 1000;
const NONE_FOR_MS = 24 * 60 * 60 * 1000;

/** The film's full-length upload YouTube lets Krida play, or null. Films only: shows are rarely up whole. */
export const find = action({
  args: { token: v.string(), imdbId: v.string() },
  returns: v.union(youtubeUploadValidator, v.null()),
  handler: async (ctx, { token, imdbId }): Promise<Upload | null> => {
    await ctx.runQuery(internal.downloads.member, { token });
    const known = await ctx.runQuery(internal.youtube.known, { imdbId });
    if (known && Date.now() - known.checkedAt < (known.upload ? FOUND_FOR_MS : NONE_FOR_MS)) return known.upload ?? null;
    const upload = await look(imdbId).catch((error) => {
      console.warn(`youtube ${imdbId}`, error instanceof Error ? error.message : error);
      return undefined;
    });
    await ctx.runMutation(internal.youtube.remember, { imdbId, upload });
    return upload ?? null;
  },
});

async function look(imdbId: string): Promise<Upload | undefined> {
  const found = await findByImdb(imdbId);
  if (!found || found.tmdbType !== "movie") return undefined;
  const film = await tmdb<{ title: string; runtime?: number; release_date?: string }>(`/movie/${found.tmdbId}`);
  if (!film.runtime) return undefined;
  const year = film.release_date?.slice(0, 4) ?? "";
  const uploads = await searchYouTube(`${film.title} ${year} full movie`);
  for (const upload of fullUploads(uploads, { name: film.title, minutes: film.runtime, language: found.lang }).slice(0, 4))
    if (await embeddable(upload.videoId)) return upload;
  return undefined;
}

export const known = internalQuery({
  args: { imdbId: v.string() },
  handler: (ctx, { imdbId }) => ctx.db.query("youtubeUploads").withIndex("by_imdb", (q) => q.eq("imdbId", imdbId)).unique(),
});

export const remember = internalMutation({
  args: { imdbId: v.string(), upload: v.optional(youtubeUploadValidator) },
  handler: async (ctx, { imdbId, upload }) => {
    const row = await ctx.db.query("youtubeUploads").withIndex("by_imdb", (q) => q.eq("imdbId", imdbId)).unique();
    const fields = { upload, checkedAt: Date.now() };
    if (row) await ctx.db.patch(row._id, fields);
    else await ctx.db.insert("youtubeUploads", { imdbId, ...fields });
  },
});
