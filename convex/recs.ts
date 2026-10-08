import { v } from "convex/values";
import { hiddenBy, unwatchedFor } from "./lib/unwatched";
import { action, internalAction, internalMutation, internalQuery, mutation, type ActionCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { requireProfile } from "./lib/auth";
import { bookRecs } from "./lib/recsJob";
import { normalize, type CatalogItem } from "./catalogs";
import { ensureRatings, similarFor } from "./titles";
import { scoreOf } from "./lib/ratings";
import { mapLimit } from "./lib/tmdb";
import type { Ratings } from "./lib/mdblist";
import { catalogItemValidator, recItemValidator } from "./schema";

/**
 * Netflix-style rows from what each person actually watches.
 *
 * Seeds are titles you watched in Krida (weighted by how recently and how much), titles you saved,
 * and your Simkl library (ratings count most; old history ages slowly). Every candidate is scored on
 * two signals: how much it resembles your seeds (genres, cast, director, writer) and how strongly
 * your seeds' fans also liked it (TMDB recommendations), plus quality (MDBList's score across IMDb,
 * Rotten Tomatoes, Metacritic and Letterboxd) and a little popularity. Rows are then picked so they
 * don't become ten versions of the same thing. Anything you've watched, dropped or rated low stays out.
 */

const DAY = 24 * 60 * 60 * 1000;
const HALF_LIFE_DAYS = 30;
const IMPORTED_HALF_LIFE_DAYS = 365;
const MAX_SEEDS = 30;
const COLLAB_SEEDS = 12;

type Kind = "movie" | "series";
// loved: you loved it in Krida or rated it 9 or 10 on Simkl.
export type Seed = { item: CatalogItem; weight: number; seen: boolean; loved?: boolean };
type RecItem = typeof recItemValidator.type;
// aliases: a seed's IMDb id when Krida knows it by another (anime by Kitsu id), for TMDB lookups.
type Taste = { seeds: Seed[]; exclude: Set<string>; disliked: CatalogItem[]; aliases: Map<string, string> };
type Similar = Map<string, { id: string; type: Kind }[]>;
type Quality = (x: CatalogItem) => number;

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
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

/** "Attack on Titan the Movie: The Last Attack" and "Attack on Titan: Crimson Bow and Arrow" are one franchise. */
const franchise = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9: ]+/g, " ")
    .split(/:| the movie| movie | season \d| part \d| \d+(?:st|nd|rd|th) season/)[0]
    .replace(/\s+/g, " ")
    .trim();

/** One title per franchise, so a row isn't three recap films of the same show. */
function onePerFranchise<T extends { item: CatalogItem }>(ranked: T[], taken = new Set<string>()) {
  return ranked.filter((r) => {
    const key = franchise(r.item.name);
    if (!key || taken.has(key)) return false;
    taken.add(key);
    return true;
  });
}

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

/** 0–1 from MDBList's overall score when we have it, else the catalog's IMDb rating. */
function qualityFrom(ratings: Map<string, Ratings>): Quality {
  return (x) => {
    const score = ratings.get(x.id)?.score;
    if (score) return clamp01((score - 50) / 40);
    return x.rating ? clamp01((x.rating - 5) / 4) : 0.45;
  };
}

function toRec(item: CatalogItem, reason?: string): RecItem {
  const { id, type, name, poster, background, logo, year, description, rating, ratingSource, genres } = item;
  return { id, type, name, poster, background, logo, year, description, rating, ratingSource, genres, reason };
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
    await ctx.runMutation(internal.recs.markRan, {});
    const profiles: { _id: Id<"profiles">; name: string }[] = await ctx.runQuery(internal.recs.profiles, {});
    const basePool = await candidatePool(ctx);
    if (basePool.length === 0) return;
    const tastes = new Map<Id<"profiles">, Taste>();
    const similars = new Map<Id<"profiles">, Similar>();
    const extra = new Map<string, CatalogItem>();
    for (const p of profiles) {
      const taste = await tasteFor(ctx, p._id);
      tastes.set(p._id, taste);
      const collabSeeds = taste.seeds
        .map((s) => ({ id: taste.aliases.get(s.item.id) ?? s.item.id, type: s.item.type }))
        .filter((s) => s.id.startsWith("tt"))
        .slice(0, COLLAB_SEEDS);
      const similar = await similarFor(ctx, collabSeeds);
      similars.set(p._id, similar);
      for (const item of await featuresForMany(ctx, [...similar.values()].flat(), basePool)) extra.set(item.id, item);
    }
    const pool = [...basePool, ...extra.values()];
    const quality = qualityFrom(await ensureRatings(ctx, pool, 8));
    for (const p of profiles) {
      const others = profiles.filter((o) => o._id !== p._id).map((o) => ({ name: o.name, taste: tastes.get(o._id)! }));
      const rows = buildRows(tastes.get(p._id)!, similars.get(p._id)!, pool, others, quality);
      await ctx.runMutation(internal.recs.store, { profileId: p._id, rows });
    }
  },
});

async function candidatePool(ctx: ActionCtx): Promise<CatalogItem[]> {
  const docs: { items: CatalogItem[] }[] = await ctx.runQuery(internal.catalogs.allItems, {});
  const byId = new Map<string, CatalogItem>();
  for (const d of docs)
    for (const item of d.items) {
      // The same title can come from several rows; keep the copy that knows its cast and crew.
      const current = byId.get(item.id);
      if (!current || (current.cast.length === 0 && item.cast.length > 0)) byId.set(item.id, item);
    }
  return [...byId.values()];
}

/** Features for titles that aren't already in the pool (TMDB suggestions), a few at a time. */
async function featuresForMany(ctx: ActionCtx, items: { id: string; type: Kind }[], pool: CatalogItem[]) {
  const have = new Set(pool.map((p) => p.id));
  const wanted = [...new Map(items.filter((i) => !have.has(i.id)).map((i) => [i.id, i])).values()];
  const found = await mapLimit(wanted, 8, (i) => featuresFor(ctx, i.id, i.type));
  return found.filter((x): x is CatalogItem => x !== null);
}

type History = {
  progress: { imdbId: string; type: Kind; position: number; duration: number; finished: boolean; updatedAt: number }[];
  library: { imdbId: string; type: Kind; addedAt: number }[];
  tracked: {
    id: string;
    imdb?: string;
    name: string;
    type: Kind;
    status: "watching" | "plantowatch" | "hold" | "completed" | "dropped";
    rating?: number;
    watchedEpisodes?: number;
    totalEpisodes?: number;
    lastWatchedAt?: number;
    addedAt?: number;
  }[];
  feedback: { id: string; type: Kind; value: "down" | "up" | "love" | null; rating?: number | null; at: number }[];
  viewing: { id: string; type: Kind; name: string; state: "watching" | "rewatching" | "completed" | "plantowatch" | "hold" | "dropped"; at: number }[];
};

async function tasteFor(ctx: ActionCtx, profileId: Id<"profiles">): Promise<Taste> {
  const { progress, library, tracked, feedback, viewing }: History = await ctx.runQuery(internal.recs.history, { profileId });
  const now = Date.now();
  const decay = (t: number, halfLife: number) => Math.pow(0.5, (now - t) / DAY / halfLife);
  const weights = new Map<string, { type: Kind; weight: number; seen: boolean; loved: boolean }>();
  const put = (id: string, type: Kind, weight: number, seen: boolean, loved = false) => {
    const current = weights.get(id);
    // A show counts once, at the strength of its best signal.
    weights.set(id, {
      type,
      weight: Math.max(current?.weight ?? 0, weight),
      seen: seen || !!current?.seen,
      loved: loved || !!current?.loved,
    });
  };
  const exclude = new Set<string>();
  for (const p of progress) {
    const engagement = p.finished ? 1 : Math.min(1, Math.max(0.25, (p.position / Math.max(1, p.duration)) * 1.5));
    put(p.imdbId, p.type, engagement * decay(p.updatedAt, HALF_LIFE_DAYS), true);
    exclude.add(p.imdbId);
  }
  for (const l of library) {
    put(l.imdbId, l.type, 0.5 * decay(l.addedAt, HALF_LIFE_DAYS), false);
    exclude.add(l.imdbId);
  }
  const aliases = new Map<string, string>();
  const names = new Map([...tracked, ...viewing].map((t) => [t.id, t.name]));
  // Thumbs (set here, or following a Simkl rating) speak for a title; the Simkl rating is the fallback.
  const thumbed = new Set(feedback.filter((f) => scoreOf(f) !== null).map((f) => f.id));
  const cleared = new Set(feedback.filter((f) => scoreOf(f) === null).map((f) => f.id));
  for (const row of viewing) {
    exclude.add(row.id);
    if (row.state !== "dropped" && !thumbed.has(row.id))
      put(row.id, row.type, (row.state === "hold" ? 0.25 : 0.5) * decay(row.at, IMPORTED_HALF_LIFE_DAYS), row.state !== "plantowatch");
  }
  for (const t of tracked) {
    exclude.add(t.id);
    if (t.imdb) {
      // The same show by its IMDb id (TMDB suggests it that way) counts as seen too.
      exclude.add(t.imdb);
      aliases.set(t.id, t.imdb);
    }
    if (thumbed.has(t.id)) continue;
    const rating = cleared.has(t.id) ? undefined : t.rating;
    // Dropped, or rated 4 or lower: never a seed.
    if (t.status === "dropped" || (rating !== undefined && rating <= 4)) continue;
    // Unrated: how you watched it is the signal. Finished counts; started long ago and never got
    // far reads as quietly abandoned.
    const abandoned =
      t.status === "watching" &&
      t.lastWatchedAt !== undefined && t.lastWatchedAt < now - 180 * DAY &&
      t.watchedEpisodes !== undefined && t.totalEpisodes !== undefined &&
      t.watchedEpisodes < 0.5 * t.totalEpisodes;
    const base =
      rating !== undefined
        ? Math.min(1, Math.max(0.2, (rating - 4) / 6))
        : abandoned
          ? 0.12
          : { completed: 0.5, watching: 0.55, hold: 0.25, plantowatch: 0.3 }[t.status];
    // Imported history ages slowly, so what you watch in Krida this month still leads.
    const when = t.lastWatchedAt ?? t.addedAt;
    const age = when ? Math.max(0.3, decay(when, IMPORTED_HALF_LIFE_DAYS)) : 0.4;
    put(t.id, t.type, 0.8 * base * age, t.status !== "plantowatch", (rating ?? 0) >= 9);
  }
  // Your own ratings in Krida are the strongest signal, and they fade only slowly.
  const dislikedIds: { id: string; type: Kind }[] = [];
  for (const f of feedback) {
    const rating = scoreOf(f);
    if (rating === null) continue;
    exclude.add(f.id);
    if (rating <= 4) {
      dislikedIds.push({ id: f.id, type: f.type });
      weights.delete(f.id);
      continue;
    }
    put(f.id, f.type, (0.25 + 0.85 * (rating - 5) / 5) * Math.max(0.5, decay(f.at, 180)), true, rating >= 9);
  }
  for (const t of tracked)
    if (!thumbed.has(t.id) && (t.status === "dropped" || (!cleared.has(t.id) && t.rating !== undefined && t.rating <= 4)))
      dislikedIds.push({ id: t.id, type: t.type });
  for (const row of viewing) if (row.state === "dropped") {
    weights.delete(row.id);
    dislikedIds.push({ id: row.id, type: row.type });
  }
  const disliked = (await mapLimit(dislikedIds.slice(0, 15), 8, (d) => featuresFor(ctx, d.id, d.type))).filter(
    (x): x is CatalogItem => x !== null,
  );

  const top = [...weights.entries()].sort((a, b) => b[1].weight - a[1].weight).slice(0, MAX_SEEDS);
  const items = await mapLimit(top, 8, ([id, s]) => featuresFor(ctx, id, s.type));
  const seeds: Seed[] = [];
  top.forEach(([, s], i) => {
    const item = items[i];
    // Simkl's English title beats Kitsu's romaji one in "Because you watched…".
    if (item) seeds.push({ item: { ...item, name: names.get(item.id) ?? item.name }, weight: s.weight, seen: s.seen, loved: s.loved });
  });
  return { seeds, exclude, disliked, aliases };
}

/** Genres, cast and crew for a watched title, from cache or its addon. */
async function featuresFor(ctx: ActionCtx, id: string, type: Kind): Promise<CatalogItem | null> {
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

/** How strongly your seeds' fans point at each title, 0–1, and which seed points hardest. */
function collabScores(seeds: Seed[], similar: Similar, aliases: Map<string, string>) {
  const acc = new Map<string, { value: number; best: Seed; bestValue: number }>();
  for (const s of seeds) {
    (similar.get(aliases.get(s.item.id) ?? s.item.id) ?? []).forEach((c, rank) => {
      const value = s.weight * (1 - rank / 25);
      const cur = acc.get(c.id);
      if (!cur) acc.set(c.id, { value, best: s, bestValue: value });
      else {
        cur.value += value;
        if (value > cur.bestValue) {
          cur.best = s;
          cur.bestValue = value;
        }
      }
    });
  }
  const max = Math.max(1e-9, ...[...acc.values()].map((a) => a.value));
  return new Map([...acc.entries()].map(([id, a]) => [id, { value: a.value / max, best: a.best }]));
}

function buildRows(
  taste: Taste,
  similar: Similar,
  pool: CatalogItem[],
  others: { name: string; taste: Taste }[],
  quality: Quality,
): BuiltRow[] {
  const { seeds, exclude, disliked, aliases } = taste;
  // Close to something you turned down: pushed down the list, not hidden.
  const penalty = (c: CatalogItem) => {
    if (disliked.length === 0) return 0;
    const worst = Math.max(...disliked.map((d) => similarity(d, c)));
    return worst > 0.35 ? 0.3 * worst : 0;
  };
  const seedIds = new Set(seeds.map((s) => s.item.id));
  const fresh = pool.filter((c) => !seedIds.has(c.id) && !exclude.has(c.id));
  const pops = fresh.map((c) => Math.log1p(c.popularity ?? 0));
  const maxPop = Math.max(1, ...pops);
  const popularity = new Map(fresh.map((c, i) => [c.id, pops[i] / maxPop]));
  const rows: BuiltRow[] = [];

  // Taste: the genres you watch most, for the genre rows on the home screen.
  const genreWeight = new Map<string, number>();
  for (const s of seeds) for (const g of s.item.genres) genreWeight.set(g, (genreWeight.get(g) ?? 0) + s.weight);
  const tasteGenres = [...genreWeight.entries()].sort((a, b) => b[1] - a[1]).map(([g]) => g).slice(0, 4);
  rows.push({ kind: "taste", title: "Taste", genres: tasteGenres, items: [] });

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
  const collab = collabScores(seeds, similar, aliases);
  const maxSeed = Math.max(...seeds.map((s) => s.weight));
  const scored = fresh
    .map((item) => {
      const a = affinity(item, seeds);
      const c = collab.get(item.id);
      const score =
        0.45 * a.value * 2.2 +
        0.3 * (c?.value ?? 0) +
        0.15 * quality(item) +
        0.1 * (popularity.get(item.id) ?? 0) -
        penalty(item);
      return { item, a, c, score };
    })
    .sort((x, y) => y.score - x.score);
  // Not more of something you've already watched (recap films, spin-offs): those belong in "Because".
  const watchedFranchises = new Set(seeds.filter((s) => s.seen).map((s) => franchise(s.item.name)));
  const picks = diversify(onePerFranchise(scored, watchedFranchises), 24);
  const reasonUses = new Map<string, number>();
  rows.push({
    kind: "picks",
    title: "Top picks for you",
    items: picks.map(({ item, a, c }) => {
      // Name each seed at most twice, so the reasons don't all read the same.
      const named = (seed: Seed) => {
        const uses = reasonUses.get(seed.item.id) ?? 0;
        if (uses >= 2) return false;
        reasonUses.set(seed.item.id, uses + 1);
        return true;
      };
      if (c && c.value > 0.25 && named(c.best)) return toRec(item, `Fans of ${c.best.item.name} love it`);
      if (a.best && a.best.value > 0.15 * maxSeed && named(a.best.seed)) return toRec(item, `Like ${a.best.seed.item.name}`);
      const shared = a.best ? a.best.seed.item.genres.filter((g) => item.genres.includes(g)).slice(0, 2) : [];
      return toRec(item, shared.length ? shared.join(" · ") : undefined);
    }),
  });
  const topPickIds = new Set(picks.slice(0, 8).map((p) => p.item.id));

  // Because you watched: the strongest recent things you actually watched, as long as they lead
  // somewhere different (a show and its movie would give the same row twice). What the seed's fans
  // also liked leads; resemblance fills in.
  const becauseRows: Set<string>[] = [];
  const usedFranchises = new Set<string>();
  const strong = seeds.filter((x) => x.seen);
  // Loved titles that carry real weight get a row before plainly watched ones.
  const ordered = [
    ...strong.filter((x) => x.loved && x.weight > 0.35 * maxSeed),
    ...strong.filter((x) => !(x.loved && x.weight > 0.35 * maxSeed)),
  ];
  for (const s of ordered) {
    if (becauseRows.length >= 3) break;
    const key = franchise(s.item.name);
    if (usedFranchises.has(key)) continue;
    const fans = new Map((similar.get(aliases.get(s.item.id) ?? s.item.id) ?? []).map((f, i) => [f.id, 1 - i / 25]));
    const ranked = fresh
      .filter((c) => !topPickIds.has(c.id))
      .map((item) => ({ item, sim: similarity(s.item, item), fan: fans.get(item.id) ?? 0 }))
      .filter((r) => r.sim > 0.18 || r.fan > 0)
      .map((r) => ({ ...r, score: 0.5 * r.fan + 0.35 * r.sim + 0.15 * quality(r.item) - penalty(r.item) }))
      .sort((a, b) => b.score - a.score);
    const items = diversify(onePerFranchise(ranked), 20, 0.85).map((r) => toRec(r.item));
    if (items.length < 6) continue;
    const ids = new Set(items.map((i) => i.id));
    const repeats = becauseRows.some((prev) => items.filter((i) => prev.has(i.id)).length > items.length * 0.4);
    if (repeats) continue;
    becauseRows.push(ids);
    usedFranchises.add(key);
    rows.push({
      kind: "because",
      title: `${s.loved ? "Because you loved" : "Because you watched"} ${s.item.name}`,
      seedId: s.item.id,
      items,
    });
  }

  // For you two: where both people's taste agrees, and neither has seen it.
  for (const other of others) {
    if (other.taste.seeds.length === 0) continue;
    const ranked = fresh
      .filter((c) => !other.taste.exclude.has(c.id))
      .map((item) => {
        const mine = affinity(item, seeds);
        const theirs = affinity(item, other.taste.seeds);
        return { item, mine, theirs, score: 0.75 * Math.sqrt(mine.value * theirs.value) * 2.2 + 0.25 * quality(item) };
      })
      .sort((a, b) => b.score - a.score);
    const items = diversify(onePerFranchise(ranked), 20).map((r) =>
      toRec(r.item, togetherReason(other.name, r.mine.best?.value ? r.mine.best.seed : undefined, r.theirs.best?.value ? r.theirs.best.seed : undefined)),
    );
    if (items.length >= 6) rows.push({ kind: "together", title: `For you and ${other.name}`, items });
  }
  return rows;
}

/** Why a title suits you both: the titles of each person's it most resembles. */
export function togetherReason(friend: string, mine?: Seed, theirs?: Seed) {
  if (mine && theirs && mine.item.id === theirs.item.id) {
    const both = mine.loved && theirs.loved ? " you both loved" : mine.seen && theirs.seen ? " you both watched" : "";
    return both ? `Like ${mine.item.name}, which${both}` : `Like ${mine.item.name}`;
  }
  if (mine && theirs) return `Like ${mine.item.name} and ${friend}’s ${theirs.item.name}`;
  if (mine) return `Like ${mine.item.name}`;
  if (theirs) return `Like ${friend}’s ${theirs.item.name}`;
  return undefined;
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
    const tracked = await ctx.db
      .query("tracked")
      .withIndex("by_profile", (q) => q.eq("profileId", profileId).eq("source", "simkl"))
      .collect();
    const feedback = await ctx.db
      .query("feedback")
      .withIndex("by_profile", (q) => q.eq("profileId", profileId))
      .collect();
    const viewing = await ctx.db.query("viewing").withIndex("by_profile", (q) => q.eq("profileId", profileId)).collect();
    // "I didn't watch this" keeps those titles out of your seeds.
    const unwatched = await unwatchedFor(ctx, profileId);
    const kept = <T,>(rows: T[], id: (r: T) => string, at: (r: T) => number | undefined) => rows.filter((r) => !hiddenBy(unwatched, id(r), at(r)));
    return {
      viewing: kept(viewing, (r) => r.id, (r) => r.state === "plantowatch" ? Infinity : r.at).map((row) => ({ id: row.id, type: row.type, name: row.name, state: row.state, at: row.at })),
      feedback: feedback.map((f) => ({ id: f.id, type: f.type, value: f.value, rating: f.rating, at: f.at })),
      progress: kept(progress, (p) => p.media.imdbId, (p) => p.updatedAt).map((p) => ({
        imdbId: p.media.imdbId,
        type: p.media.type,
        position: p.position,
        duration: p.duration,
        finished: p.finished,
        updatedAt: p.updatedAt,
      })),
      library: library.map((l) => ({ imdbId: l.imdbId, type: l.type, addedAt: l.addedAt })),
      tracked: kept(tracked, (t) => t.id, (t) => t.status === "plantowatch" ? Infinity : t.lastWatchedAt).map((t) => ({
        id: t.id,
        imdb: t.imdb,
        name: t.name,
        type: t.type,
        status: t.status,
        rating: t.rating,
        watchedEpisodes: t.watchedEpisodes,
        totalEpisodes: t.totalEpisodes,
        lastWatchedAt: t.lastWatchedAt,
        addedAt: t.addedAt,
      })),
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
    // Unchanged picks aren't rewritten, so Home doesn't fetch the same rows again.
    const same = (o: (typeof old)[number], r: (typeof rows)[number]) =>
      JSON.stringify([o.kind, o.title, o.seedId, o.genres, o.items]) === JSON.stringify([r.kind, r.title, r.seedId, r.genres, r.items]);
    const ordered = [...old].sort((a, b) => a.order - b.order);
    if (ordered.length === rows.length && rows.every((r, i) => same(ordered[i], r))) return;
    for (const o of old) await ctx.db.delete(o._id);
    const now = Date.now();
    for (const [order, r] of rows.entries()) await ctx.db.insert("recs", { profileId, ...r, order, computedAt: now });
  },
});

/** "More like this" for a title page: what its fans also liked (TMDB), then the closest titles in the pool. */
export const moreLikeThis = action({
  args: { token: v.string(), type: v.union(v.literal("movie"), v.literal("series")), id: v.string() },
  handler: async (ctx, { token, type, id }): Promise<RecItem[]> => {
    const profileId = await ctx.runQuery(internal.profiles.validate, { token });
    if (!profileId) return [];
    const target = await featuresFor(ctx, id, type);
    if (!target) return [];
    const fans = id.startsWith("tt") ? ((await similarFor(ctx, [{ id, type }])).get(id) ?? []) : [];
    const basePool = await candidatePool(ctx);
    const pool = [...basePool, ...(await featuresForMany(ctx, fans, basePool))].filter((c) => c.id !== id);
    const fanRank = new Map(fans.map((f, i) => [f.id, 1 - i / 25]));
    const quality = qualityFrom(await ensureRatings(ctx, fans, 1));
    const ranked = pool
      .map((item) => {
        const fan = fanRank.get(item.id) ?? 0;
        const sim = similarity(target, item);
        // Without TMDB's list (anime, or TMDB down) resemblance carries it alone.
        const score = fans.length ? 0.5 * fan + 0.35 * sim + 0.15 * quality(item) : 0.75 * sim + 0.25 * quality(item);
        return { item, fan, sim, score };
      })
      .filter((r) => r.fan > 0 || (fans.length ? r.sim > 0.3 : r.score > 0.25))
      .sort((a, b) => b.score - a.score);
    return diversify(ranked, 18, 0.85).map((r) => toRec(r.item));
  },
});

/** Recompute soon after something changes what someone watches. */
export const refreshSoon = mutation({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    await requireProfile(ctx, token);
    await bookRecs(ctx, 0);
  },
});

/** For actions: book the shared recompute (see `bookRecs`). */
export const book = internalMutation({
  args: { delayMs: v.optional(v.number()) },
  handler: async (ctx, { delayMs }) => await bookRecs(ctx, delayMs),
});

/** A recompute started: the next one waits at least the minimum gap from now. */
export const markRan = internalMutation({
  args: {},
  handler: async (ctx) => {
    const row = await ctx.db.query("jobs").withIndex("by_name", (q) => q.eq("name", "recs")).first();
    if (row) await ctx.db.patch(row._id, { ranAt: Date.now() });
    else await ctx.db.insert("jobs", { name: "recs", ranAt: Date.now() });
  },
});
