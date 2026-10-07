import { ConvexError, v } from "convex/values";
import { action, internalMutation, internalQuery, type ActionCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import { fetchSources, SourceError, type RawSource } from "./lib/providers";
import { parseSource } from "./lib/parse";

const FRESH_MS = 20 * 60 * 1000;

export const getList = internalQuery({
  args: { key: v.string() },
  handler: async (ctx, { key }) =>
    await ctx.db
      .query("sourceLists")
      .withIndex("by_key", (q) => q.eq("key", key))
      .first(),
});

export const putList = internalMutation({
  args: {
    key: v.string(),
    items: v.array(
      v.object({
        url: v.string(),
        name: v.string(),
        description: v.string(),
        filename: v.optional(v.string()),
        size: v.optional(v.number()),
      }),
    ),
  },
  handler: async (ctx, { key, items }) => {
    const existing = await ctx.db
      .query("sourceLists")
      .withIndex("by_key", (q) => q.eq("key", key))
      .collect();
    for (const e of existing) await ctx.db.delete(e._id);
    await ctx.db.insert("sourceLists", { key, items, fetchedAt: Date.now() });
  },
});

export const listKey = (type: string, videoId: string) => `${type}:${videoId}`;

export async function loadSources(
  ctx: ActionCtx,
  type: string,
  videoId: string,
  { force = false } = {},
): Promise<RawSource[]> {
  const key = listKey(type, videoId);
  if (!force) {
    const cached = await ctx.runQuery(internal.sources.getList, { key });
    if (cached && Date.now() - cached.fetchedAt < FRESH_MS) return cached.items;
  }
  const items = await fetchSources(type, videoId);
  await ctx.runMutation(internal.sources.putList, { key, items });
  return items;
}

export const list = action({
  args: {
    token: v.string(),
    type: v.union(v.literal("movie"), v.literal("series")),
    videoId: v.string(),
    refresh: v.optional(v.boolean()),
  },
  handler: async (ctx, { token, type, videoId, refresh }) => {
    const profileId = await ctx.runQuery(internal.profiles.validate, { token });
    if (!profileId) throw new ConvexError({ code: "UNAUTHENTICATED", message: "Sign in to continue" });
    try {
      const items = await loadSources(ctx, type, videoId, { force: refresh });
      // Only display fields leave the server; the playback URLs carry account credentials.
      return items.map((s, index) => ({ index, ...parseSource(s.name, s.description, s.filename, s.size) }));
    } catch (error) {
      console.error("sources.list failed", error);
      const message = error instanceof SourceError ? error.message : "Couldn't load sources. Try again.";
      throw new ConvexError({ code: "SOURCES", message });
    }
  },
});
