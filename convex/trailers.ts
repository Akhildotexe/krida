import { v } from "convex/values";
import { action } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { imdbTrailers, type ImdbTrailer } from "../shared/imdb";

// About two rows' worth of titles in reach.
const MAX_IDS = 30;

/**
 * IMDb's trailer files for these titles, for Home's muted previews. Not stored: the links expire within a
 * day, and the browser keeps them for the visit. Titles IMDb didn't answer for (it failed) are left out.
 */
export const imdb = action({
  args: { token: v.string(), ids: v.array(v.string()) },
  returns: v.array(v.object({ id: v.string(), files: v.array(v.object({ height: v.number(), url: v.string() })), expires: v.number() })),
  handler: async (ctx, { token, ids }): Promise<ImdbTrailer[]> => {
    const profileId: Id<"profiles"> | null = await ctx.runQuery(internal.profiles.validate, { token });
    if (!profileId) return [];
    return await imdbTrailers([...new Set(ids)].slice(0, MAX_IDS)).catch((error: unknown) => {
      console.warn("imdb trailers failed", error instanceof Error ? error.message : error);
      return [];
    });
  },
});
