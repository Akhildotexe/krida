import { v } from "convex/values";
import { action, internalAction, internalMutation, internalQuery, mutation, type ActionCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { requireProfile } from "./lib/auth";
import { normalize, type CatalogItem } from "./catalogs";
import { catalogItemValidator, recItemValidator } from "./schema";

/**
 * Netflix-style rows from what each person actually watches.
 *
 * Seeds are titles you watched (weighted by how recently and how much) and titles you saved. Every
 * candidate in the catalog pool is scored by how much it resembles your seeds (genres, cast,
 * director, writer), plus a little quality and popularity, then picked so a row doesn't become ten
 * versions of the same thing. "Because you watched" rows use a single seed; "For you two" needs both
 * people's taste to agree.
 */

const DAY = 24 * 60 * 60 * 1000;
const HALF_LIFE_DAYS = 30;

type Seed = { item: CatalogItem; weight: number; seen: boolean };
type RecItem = typeof recItemValidator.type;

const jaccard = (a: string[], b: string[]) => {
  if (!a.length || !b.length) return 0;
  const sa = new Set(a);
  const inter = b.filter((x) => sa.has(x)).length;
  return inter / (a.length + b.length - inter);
};
const overlap = (a: string[], b: string[]) => {
  if (!a.length || !b.length) return 0;
  const sa = new Set(a);
  return Math.min(1, b.filter((x) => sa.has(x)).length / 2);
};

/** How alike two titles are, 0–1. Animation vs live action matters more than any one genre. */
function similarity(a: CatalogItem, b: CatalogItem) {
  const animated = (x: CatalogItem) => x.genres.includes("Animation") || x.id.startsWith("kitsu:");
  const sameKind = animated(a) === animated(b) ? 1 : 0.4;
  const score =
    0.5 * jaccard(a.genres, b.genres) +
    0.25 * overlap(a.cast, b.cast) +
    0.15 * overlap(a.director, b.director) +
    0.1 * overlap(a.writer, b.writer);
  return score * sameKind;
}

const quality = (x: CatalogItem) => (x.rating ? Math.min(1, Math.max(0, (x.rating - 5) / 4)) : 0.45);

function toRec(item: CatalogItem, reason?: string): RecItem {
  const { id, type, name, poster, background, logo, year, description, rating, genres } = item;
  return { id, type, name, poster, background, logo, year, description, rating, genres, reason };
}

/** Greedy pick that trades a little score for variety (maximal marginal relevance). */
function diversify<T extends { item: CatalogItem; score: number }>(ranked: T[], count: number, lambda = 0.75) {
  const picked: T[] = [];
  const pool = [...ranked];
  while (picked.length < count && pool.length) {
    let best = 0;
    let bestValue = -Infinity;
    for (let i = 0; i < Math.min(pool.length, 120); i++) {
      const redundancy = picked.length ? Math.max(...picked.map((p) => jaccard(p.item.genres, pool[i].item.genres))) : 0;
      const value = lambda * pool[i].score - (1 - lambda) * redundancy;
      if (value > bestValue) {
        bestValue = value;
        best = i;
      }
    }
    picked.push(pool.splice(best, 1)[0]);
  }
  return picked;
}

// ---------------------------------------------------------------------------------------------

export const computeAll = internalAction({
  args: {},
  handler: async (ctx) => {
    const profiles: { _id: Id<"profiles">; name: string }[] = await ctx.runQuery(internal.recs.profiles, {});
    const pool = await candidatePool(ctx);
    if (pool.length === 0) return;
    const seedsByProfile = new Map<Id<"profiles">, Seed[]>();
    for (const p of profiles) seedsByProfile.set(p._id, await seedsFor(ctx, p._id));
    for (const p of profiles) {
      const others = profiles.filter((o) => o._id !== p._id);
      const rows = buildRows(seedsByProfile.get(p._id)!, pool, others.map((o) => ({ name: o.name, seeds: seedsByProfile.get(o._id)! })));
      await ctx.runMutation(internal.recs.store, { profileId: p._id, rows });
    }
  },
});

async function candidatePool(ctx: ActionCtx): Promise<CatalogItem[]> {
  const docs: { items: CatalogItem[] }[] = await ctx.runQuery(internal.catalogs.allItems, {});
  const byId = new Map<string, CatalogItem>();
  for (const d of docs) for (const item of d.items) if (!byId.has(item.id)) byId.set(item.id, item);
  return [...byId.values()];
}

async function seedsFor(ctx: ActionCtx, profileId: Id<"profiles">): Promise<Seed[]> {
  const { progress, library }: { progress: { imdbId: string; type: "movie" | "series"; position: number; duration: number; finished: boolean; updatedAt: number }[]; library: { imdbId: string; type: "movie" | "series"; addedAt: number }[] } = await ctx.runQuery(internal.recs.history, { profileId });
  const now = Date.now();
  const decay = (t: number) => Math.pow(0.5, (now - t) / DAY / HALF_LIFE_DAYS);
  const weights = new Map<string, { type: "movie" | "series"; weight: number; seen: boolean }>();
  for (const p of progress) {
    const engagement = p.finished ? 1 : Math.min(1, Math.max(0.25, (p.position / Math.max(1, p.duration)) * 1.5));
    const w = engagement * decay(p.updatedAt);
    const current = weights.get(p.imdbId);
    // A show counts once, at the strength of its best episode.
    weights.set(p.imdbId, { type: p.type, weight: Math.max(current?.weight ?? 0, w), seen: true });
  }
  for (const l of library) {
    const current = weights.get(l.imdbId);
    if (!current) weights.set(l.imdbId, { type: l.type, weight: 0.5 * decay(l.addedAt), seen: false });
  }
  const seeds: Seed[] = [];
  for (const [id, s] of [...weights.entries()].sort((a, b) => b[1].weight - a[1].weight).slice(0, 25)) {
    const item = await featuresFor(ctx, id, s.type);
    if (item) seeds.push({ item, weight: s.weight, seen: s.seen });
  }
  return seeds;
}

/** Genres, cast and crew for a watched title, from cache or its addon. */
async function featuresFor(ctx: ActionCtx, id: string, type: "movie" | "series"): Promise<CatalogItem | null> {
  const cached: { item: CatalogItem; fetchedAt: number } | null = await ctx.runQuery(internal.recs.cachedMeta, { id });
  if (cached && Date.now() - cached.fetchedAt < 30 * DAY) return cached.item;
  const url = id.startsWith("kitsu:")
    ? `https://anime-kitsu.strem.fun/meta/${type}/${encodeURIComponent(id)}.json`
    : `https://v3-cinemeta.strem.io/meta/${type}/${encodeURIComponent(id)}.json`;
  try {
    const res = await fetch(url);
    if (!res.ok) return cached?.item ?? null;
    const item = normalize((await res.json()).meta);
    if (item) await ctx.runMutation(internal.recs.putMeta, { item });
    return item;
  } catch {
    return cached?.item ?? null;
  }
}

type BuiltRow = {
  kind: "picks" | "because" | "together" | "taste";
  title: string;
  seedId?: string;
  genres?: string[];
  items: RecItem[];
};

function buildRows(seeds: Seed[], pool: CatalogItem[], others: { name: string; seeds: Seed[] }[]): BuiltRow[] {
  const seenIds = new Set(seeds.filter((s) => s.seen).map((s) => s.item.id));
  const seedIds = new Set(seeds.map((s) => s.item.id));
  const fresh = pool.filter((c) => !seedIds.has(c.id));
  const pops = fresh.map((c) => Math.log1p(c.popularity ?? 0));
  const maxPop = Math.max(1, ...pops);
  const popularity = new Map(fresh.map((c, i) => [c.id, pops[i] / maxPop]));
  const rows: BuiltRow[] = [];

  // Taste: the genres you watch most, for the genre rows on the home screen.
  const genreWeight = new Map<string, number>();
  for (const s of seeds) for (const g of s.item.genres) genreWeight.set(g, (genreWeight.get(g) ?? 0) + s.weight);
  const taste = [...genreWeight.entries()].sort((a, b) => b[1] - a[1]).map(([g]) => g).slice(0, 4);
  rows.push({ kind: "taste", title: "Taste", genres: taste, items: [] });

  const affinity = (c: CatalogItem, from: Seed[]) => {
    let total = 0;
    let weight = 0;
    let best: { seed: Seed; value: number } | null = null;
    for (const s of from) {
      const sim = similarity(s.item, c);
      total += s.weight * sim;
      weight += s.weight;
      if (!best || s.weight * sim > best.value) best = { seed: s, value: s.weight * sim };
    }
    return { value: weight ? total / weight : 0, best };
  };

  // Top picks
  if (seeds.length === 0) {
    // Nothing watched yet: the best-rated popular titles.
    const ranked = fresh
      .map((item) => ({ item, score: 0.6 * quality(item) + 0.4 * (popularity.get(item.id) ?? 0) }))
      .sort((a, b) => b.score - a.score);
    rows.push({ kind: "picks", title: "Top picks to start with", items: diversify(ranked, 24).map((r) => toRec(r.item)) });
    return rows;
  }
  const scored = fresh
    .map((item) => {
      const a = affinity(item, seeds);
      return { item, a, score: 0.65 * a.value * 2.2 + 0.2 * quality(item) + 0.15 * (popularity.get(item.id) ?? 0) };
    })
    .sort((x, y) => y.score - x.score);
  const picks = diversify(scored, 24);
  rows.push({
    kind: "picks",
    title: "Top picks for you",
    items: picks.map(({ item, a }) => {
      const strong = a.best && a.best.value > 0.15 * Math.max(...seeds.map((s) => s.weight));
      const shared = a.best ? a.best.seed.item.genres.filter((g) => item.genres.includes(g)).slice(0, 2) : [];
      return toRec(item, strong && a.best ? `Like ${a.best.seed.item.name}` : shared.length ? shared.join(" · ") : undefined);
    }),
  });
  const topPickIds = new Set(picks.slice(0, 8).map((p) => p.item.id));

  // Because you watched: the two strongest recent things you actually watched, as long as they lead
  // somewhere different (a show and its movie would give the same row twice).
  const becauseRows: Set<string>[] = [];
  for (const s of seeds.filter((x) => x.seen)) {
    if (becauseRows.length >= 2) break;
    const ranked = fresh
      .filter((c) => !topPickIds.has(c.id))
      .map((item) => ({ item, sim: similarity(s.item, item) }))
      .filter((r) => r.sim > 0.18)
      .map((r) => ({ ...r, score: 0.75 * r.sim + 0.25 * quality(r.item) }))
      .sort((a, b) => b.score - a.score);
    const items = diversify(ranked, 20, 0.85).map((r) => toRec(r.item));
    if (items.length < 6) continue;
    const ids = new Set(items.map((i) => i.id));
    const repeats = becauseRows.some((prev) => items.filter((i) => prev.has(i.id)).length > items.length * 0.4);
    if (repeats) continue;
    becauseRows.push(ids);
    rows.push({ kind: "because", title: `Because you watched ${s.item.name}`, seedId: s.item.id, items });
  }

  // For you two: where both people's taste agrees, and neither has seen it.
  for (const other of others) {
    if (other.seeds.length === 0) continue;
    const theirSeen = new Set(other.seeds.filter((s) => s.seen).map((s) => s.item.id));
    const ranked = fresh
      .filter((c) => !theirSeen.has(c.id) && !seenIds.has(c.id))
      .map((item) => {
        const mine = affinity(item, seeds).value;
        const theirs = affinity(item, other.seeds).value;
        return { item, score: 0.75 * Math.sqrt(mine * theirs) * 2.2 + 0.25 * quality(item) };
      })
      .sort((a, b) => b.score - a.score);
    const items = diversify(ranked, 20).map((r) => toRec(r.item));
    if (items.length >= 6) rows.push({ kind: "together", title: `For you and ${other.name}`, items });
  }
  return rows;
}

// ---------------------------------------------------------------------------------------------

export const profiles = internalQuery({
  args: {},
  handler: async (ctx) => (await ctx.db.query("profiles").collect()).map((p) => ({ _id: p._id, name: p.name })),
});

export const history = internalQuery({
  args: { profileId: v.id("profiles") },
  handler: async (ctx, { profileId }) => {
    const progress = await ctx.db
      .query("progress")
      .withIndex("by_profile_updated", (q) => q.eq("profileId", profileId))
      .order("desc")
      .take(300);
    const library = await ctx.db
      .query("library")
      .withIndex("by_profile", (q) => q.eq("profileId", profileId))
      .collect();
    return {
      progress: progress.map((p) => ({
        imdbId: p.media.imdbId,
        type: p.media.type,
        position: p.position,
        duration: p.duration,
        finished: p.finished,
        updatedAt: p.updatedAt,
      })),
      library: library.map((l) => ({ imdbId: l.imdbId, type: l.type, addedAt: l.addedAt })),
    };
  },
});

export const cachedMeta = internalQuery({
  args: { id: v.string() },
  handler: async (ctx, { id }) =>
    await ctx.db
      .query("metaCache")
      .withIndex("by_item_id", (q) => q.eq("item.id", id))
      .first(),
});

export const putMeta = internalMutation({
  args: { item: catalogItemValidator },
  handler: async (ctx, { item }) => {
    const existing = await ctx.db
      .query("metaCache")
      .withIndex("by_item_id", (q) => q.eq("item.id", item.id))
      .first();
    if (existing) await ctx.db.replace(existing._id, { item, fetchedAt: Date.now() });
    else await ctx.db.insert("metaCache", { item, fetchedAt: Date.now() });
  },
});

export const store = internalMutation({
  args: {
    profileId: v.id("profiles"),
    rows: v.array(
      v.object({
        kind: v.union(v.literal("picks"), v.literal("because"), v.literal("together"), v.literal("taste")),
        title: v.string(),
        seedId: v.optional(v.string()),
        genres: v.optional(v.array(v.string())),
        items: v.array(recItemValidator),
      }),
    ),
  },
  handler: async (ctx, { profileId, rows }) => {
    const old = await ctx.db
      .query("recs")
      .withIndex("by_profile", (q) => q.eq("profileId", profileId))
      .collect();
    for (const o of old) await ctx.db.delete(o._id);
    const now = Date.now();
    for (const [order, r] of rows.entries()) await ctx.db.insert("recs", { profileId, ...r, order, computedAt: now });
  },
});

/** "More like this" for a title page: the closest titles in the catalog pool. */
export const moreLikeThis = action({
  args: { token: v.string(), type: v.union(v.literal("movie"), v.literal("series")), id: v.string() },
  handler: async (ctx, { token, type, id }): Promise<RecItem[]> => {
    const profileId = await ctx.runQuery(internal.profiles.validate, { token });
    if (!profileId) return [];
    const target = await featuresFor(ctx, id, type);
    if (!target) return [];
    const pool = (await candidatePool(ctx)).filter((c) => c.id !== id);
    const ranked = pool
      .map((item) => ({ item, score: 0.75 * similarity(target, item) + 0.25 * quality(item) }))
      .filter((r) => r.score > 0.25)
      .sort((a, b) => b.score - a.score);
    return diversify(ranked, 18, 0.85).map((r) => toRec(r.item));
  },
});

/** Recompute soon after something changes what someone watches. */
export const refreshSoon = mutation({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    await requireProfile(ctx, token);
    await ctx.scheduler.runAfter(0, internal.recs.computeAll, {});
  },
});
