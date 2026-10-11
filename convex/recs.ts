import { ConvexError, v } from "convex/values";
import { hiddenBy, unwatchedFor } from "./lib/unwatched";
import { action, internalAction, internalMutation, internalQuery, mutation, query, type ActionCtx, type MutationCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { publicProfile, requireProfile } from "./lib/auth";
import { bookRecs } from "./lib/recsJob";
import { languageRows, normalize, scoresFrom, type CatalogItem } from "./catalogs";
import { ensureRatings, infoFor, langsFor, similarFor, type SimilarEntry } from "./titles";
import { scoreOf } from "./lib/ratings";
import { mapLimit } from "../shared/tmdb";
import type { Ratings } from "../shared/mdblist";
import { catalogItemValidator, recItemValidator, seedValidator, tasteValidator } from "./schema";

/**
 * Netflix-style rows from what each person actually watches.
 *
 * Seeds are titles you watched in Krida (weighted by how recently and how much), titles you saved,
 * and your Simkl library (ratings count most; old history ages slowly). Every candidate is scored on
 * how strongly your seeds' fans also liked it (TMDB recommendations), how much it resembles your seeds
 * (genres, cast, director, writer), quality (MDBList's score across IMDb, Rotten Tomatoes, Metacritic
 * and Letterboxd) and a little popularity. That is then weighed by fit: the languages you watch in
 * (anime and Indian films are their own worlds), the era you watch from, and the mix of anime, films
 * and shows you watch. Weak titles never make a row. Rows are picked so they don't become ten
 * versions of the same thing. Anything you've watched, dropped or rated low stays out.
 */

const DAY = 24 * 60 * 60 * 1000;
const HALF_LIFE_DAYS = 30;
const IMPORTED_HALF_LIFE_DAYS = 365;
const MAX_SEEDS = 30;
const COLLAB_SEEDS = 20;
// Public ratings (IMDb scale) below which a title never makes a row, and the bar for Top picks.
const FLOOR = 6.0;
const PICKS_FLOOR = 6.5;

type Kind = "movie" | "series";
// loved: you loved it in Krida or rated it 9 or 10 on Simkl.
export type Seed = { item: CatalogItem; weight: number; seen: boolean; loved?: boolean };
type RecItem = typeof recItemValidator.type;
// aliases: a seed's IMDb id when Krida knows it by another (anime by Kitsu id), for TMDB lookups.
// seenFranchises: every franchise you've watched any of, so Top picks aren't its spin-offs.
type Taste = { seeds: Seed[]; exclude: Set<string>; disliked: CatalogItem[]; aliases: Map<string, string>; seenFranchises: Set<string> };
type Similar = Map<string, SimilarEntry[]>;
type Quality = (x: CatalogItem) => number;
type Format = "anime" | "movie" | "series";
/** What every profile's rows share: quality, public rating, original language and card scores per title. */
type Facts = {
  quality: Quality;
  rated: (x: CatalogItem) => number | undefined;
  langOf: (x: CatalogItem) => string | undefined;
  scores: (id: string) => RecItem["scores"];
  trailer: (id: string) => string | undefined;
};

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

const INDIAN = new Set(["te", "ta", "ml", "kn", "hi", "mr", "bn", "pa"]);

/**
 * The world a title belongs to for taste: anime, Indian cinema (people who watch Telugu films watch
 * Tamil and Malayalam ones too, often dubbed), or its original language.
 */
export function cultureOf(x: { id: string; genres: string[] }, lang: string | undefined) {
  if (x.id.startsWith("kitsu:") || (lang === "ja" && x.genres.includes("Animation"))) return "anime";
  if (lang && INDIAN.has(lang)) return "indian";
  return lang || undefined;
}

const formatOf = (x: CatalogItem, culture: string | undefined): Format => (culture === "anime" ? "anime" : x.type);
const yearOf = (x: { year?: string }) => {
  const y = Number.parseInt(x.year ?? "", 10);
  return Number.isFinite(y) ? y : undefined;
};

/** How well a title fits a set of seeds by language and era, 0.3–1 (unknown counts as a fair fit). */
function fitFor(seeds: Seed[], langOf: Facts["langOf"]) {
  const cultures = new Map<string, number>();
  const formats = new Map<Format, number>();
  let total = 0;
  for (const s of seeds) {
    const c = cultureOf(s.item, langOf(s.item));
    formats.set(formatOf(s.item, c), (formats.get(formatOf(s.item, c)) ?? 0) + s.weight);
    total += s.weight;
    if (c) cultures.set(c, (cultures.get(c) ?? 0) + s.weight);
  }
  const top = Math.max(1e-9, ...cultures.values());
  const lang = (x: CatalogItem) => {
    const c = cultureOf(x, langOf(x));
    if (!c || cultures.size === 0) return 0.8;
    return 0.3 + 0.7 * Math.min(1, ((cultures.get(c) ?? 0) / top) * 1.5);
  };
  // The year most of what you watch is newer than: much older titles drift down.
  const years = seeds.flatMap((s) => (yearOf(s.item) ? [{ y: yearOf(s.item)!, w: s.weight }] : [])).sort((a, b) => a.y - b.y);
  let acc = 0;
  const half = years.reduce((n, x) => n + x.w, 0) * 0.15;
  const floorYear = years.find((x) => (acc += x.w) >= half)?.y;
  const era = (x: CatalogItem) => {
    const y = yearOf(x);
    if (!y || !floorYear || y >= floorYear - 3) return 1;
    return Math.max(0.4, 1 - (floorYear - 3 - y) * 0.03);
  };
  const share = new Map([...formats.entries()].map(([f, w]) => [f, w / Math.max(1e-9, total)]));
  return { fit: (x: CatalogItem) => lang(x) * era(x), share, cultures: [...cultures.entries()].sort((a, b) => b[1] - a[1]) };
}

/** 0–1 from MDBList's overall score when we have it, else the catalog's IMDb rating. */
function qualityFrom(ratings: Map<string, Ratings>): Quality {
  return (x) => {
    const score = ratings.get(x.id)?.score;
    if (score) return clamp01((score - 50) / 40);
    return x.rating ? clamp01((x.rating - 5) / 4) : 0.45;
  };
}

function toRec(item: CatalogItem, reason?: string, scores?: RecItem["scores"], trailer?: string): RecItem {
  const { id, type, name, poster, background, logo, year, description, rating, ratingSource, genres } = item;
  return { id, type, name, poster, background, logo, year, description, rating, ratingSource, genres, reason, scores, trailer };
}

/**
 * Greedy pick that trades a little score for variety (maximal marginal relevance). `allowed` can
 * refuse a candidate given what's been picked so far (a quota per format).
 */
function diversify<T extends { item: CatalogItem; score: number }>(ranked: T[], count: number, lambda = 0.75, allowed?: (x: T, picked: T[]) => boolean) {
  const picked: T[] = [];
  const pool = [...ranked];
  while (picked.length < count && pool.length) {
    let best = -1;
    let bestValue = -Infinity;
    for (let i = 0; i < Math.min(pool.length, 120); i++) {
      if (allowed && !allowed(pool[i], picked)) continue;
      const redundancy = picked.length ? Math.max(...picked.map((p) => jaccard(p.item.genres, pool[i].item.genres))) : 0;
      const value = lambda * pool[i].score - (1 - lambda) * redundancy;
      if (value > bestValue) {
        bestValue = value;
        best = i;
      }
    }
    if (best < 0) break;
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
    const { pool: basePool, keys } = await candidatePool(ctx);
    if (basePool.length === 0) return;
    const tastes = new Map<Id<"profiles">, Taste>();
    for (const p of profiles) tastes.set(p._id, await tasteFor(ctx, p._id));
    const imdbOf = (id: string, taste: Taste) => taste.aliases.get(id) ?? id;
    const seedIds = [...tastes.values()].flatMap((t) => t.seeds.map((s) => imdbOf(s.item.id, t)));
    const seedLangs = await langsFor(ctx, seedIds, 120);
    const seedLang = (taste: Taste) => (x: CatalogItem) => x.lang ?? seedLangs.get(imdbOf(x.id, taste));

    // Each language someone watches brings its own well-voted titles, fetched once and kept fresh by the catalog refresh.
    const wanted = new Set<string>();
    for (const t of tastes.values())
      for (const [c, w] of fitFor(t.seeds, seedLang(t)).cultures.map(([c, w], _, all) => [c, w / all.reduce((n, x) => n + x[1], 0)] as const))
        if (w >= 0.08 && c !== "en") wanted.add(c);
    const langs = [...wanted].flatMap((c) => (c === "indian" ? indianLangs(tastes, seedLang) : [c]));
    const missing = langs.filter((l) => !keys.has(`tmdb:lang:${l}:movie`));
    const fetched = missing.length ? await languageRows(ctx, missing.slice(0, 4)) : [];

    const similars = new Map<Id<"profiles">, Similar>();
    const extra = new Map<string, CatalogItem>();
    const pool0 = merge(basePool, fetched);
    for (const p of profiles) {
      const taste = tastes.get(p._id)!;
      const collabSeeds = taste.seeds
        .map((s) => ({ id: imdbOf(s.item.id, taste), type: s.item.type }))
        .filter((s) => s.id.startsWith("tt"))
        .slice(0, COLLAB_SEEDS);
      const similar = await similarFor(ctx, collabSeeds);
      similars.set(p._id, similar);
      for (const item of await featuresForMany(ctx, [...similar.values()].flat().filter((x) => (x.vote ?? 10) >= FLOOR), pool0)) extra.set(item.id, item);
    }
    const pool = [...pool0, ...extra.values()];
    const known = await infoFor(ctx, pool.map((x) => x.id));
    const { ratings, trailers } = await ensureRatings(ctx, pool, 8, known);
    const poolLangs = await langsFor(ctx, pool.filter((x) => !x.lang).map((x) => x.id), 150, known);
    const simLang = new Map([...similars.values()].flatMap((m) => [...m.values()].flat()).flatMap((x) => (x.lang ? [[x.id, x.lang] as const] : [])));
    const facts: Facts = {
      quality: qualityFrom(ratings),
      rated: (x) => {
        const r = ratings.get(x.id);
        return r?.imdb ?? (r?.score ? r.score / 10 : undefined) ?? x.rating;
      },
      langOf: (x) => x.lang ?? simLang.get(x.id) ?? poolLangs.get(x.id) ?? seedLangs.get(x.id),
      scores: (id) => scoresFrom(ratings.get(id)),
      trailer: (id) => trailers.get(id),
    };
    for (const p of profiles) {
      const others = profiles.filter((o) => o._id !== p._id).map((o) => ({ name: o.name, taste: tastes.get(o._id)! }));
      const rows = buildRows(tastes.get(p._id)!, similars.get(p._id)!, pool, others, facts);
      await ctx.runMutation(internal.recs.store, { profileId: p._id, rows });
    }
  },
});

/** The Indian languages someone watches most, for their candidate rows. */
function indianLangs(tastes: Map<Id<"profiles">, Taste>, seedLang: (t: Taste) => (x: CatalogItem) => string | undefined) {
  const weights = new Map<string, number>();
  for (const t of tastes.values())
    for (const s of t.seeds) {
      const l = seedLang(t)(s.item);
      if (l && INDIAN.has(l)) weights.set(l, (weights.get(l) ?? 0) + s.weight);
    }
  return [...weights.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([l]) => l);
}

/** Titles from several sources, once each, keeping the copy that knows its cast and crew. */
function merge(...lists: CatalogItem[][]) {
  const byId = new Map<string, CatalogItem>();
  for (const list of lists)
    for (const item of list) {
      const current = byId.get(item.id);
      if (!current || (current.cast.length === 0 && item.cast.length > 0)) byId.set(item.id, { ...item, lang: item.lang ?? current?.lang });
    }
  return [...byId.values()];
}

async function candidatePool(ctx: ActionCtx) {
  const docs: { key: string; items: CatalogItem[] }[] = await ctx.runQuery(internal.catalogs.allItems, {});
  return { pool: merge(...docs.map((d) => d.items)), keys: new Set(docs.map((d) => d.key)) };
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
  const seenFranchises = new Set(
    [...tracked.filter((t) => t.status !== "plantowatch"), ...viewing.filter((v) => v.state !== "plantowatch")].map((t) => franchise(t.name)),
  );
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
  for (const s of seeds) if (s.seen) seenFranchises.add(franchise(s.item.name));
  return { seeds, exclude, disliked, aliases, seenFranchises };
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
  seed?: typeof seedValidator.type;
  genres?: string[];
  langs?: string[];
  items: RecItem[];
};

/**
 * How much to trust one of TMDB's "fans also liked" for a seed. For a regional film TMDB's audience
 * is thin, and its list drifts to unrelated foreign titles; those barely count.
 */
function fanTrust(seedLang: string | undefined, c: SimilarEntry) {
  let trust = c.vote !== undefined && c.vote < FLOOR ? 0.4 : 1;
  if (seedLang && seedLang !== "en" && c.lang && c.lang !== seedLang && !(INDIAN.has(seedLang) && INDIAN.has(c.lang))) trust *= 0.25;
  return trust;
}

/** How strongly your seeds' fans point at each title, 0–1, and which seed points hardest. */
function collabScores(seeds: Seed[], similar: Similar, aliases: Map<string, string>, langOf: Facts["langOf"]) {
  const acc = new Map<string, { value: number; best: Seed; bestValue: number }>();
  for (const s of seeds) {
    const lang = langOf(s.item);
    (similar.get(aliases.get(s.item.id) ?? s.item.id) ?? []).forEach((c, rank) => {
      const value = s.weight * (1 - rank / 25) * fanTrust(lang, c);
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
  facts: Facts,
): BuiltRow[] {
  const { seeds, exclude, disliked, aliases, seenFranchises } = taste;
  const { quality, rated, langOf } = facts;
  const rec = (item: CatalogItem, reason?: string) => toRec(item, reason, facts.scores(item.id), facts.trailer(item.id));
  // Close to something you turned down: pushed down the list, not hidden.
  const penalty = (c: CatalogItem) => {
    if (disliked.length === 0) return 0;
    const worst = Math.max(...disliked.map((d) => similarity(d, c)));
    return worst > 0.35 ? 0.3 * worst : 0;
  };
  const above = (floor: number) => (c: CatalogItem) => {
    const r = rated(c);
    return r === undefined || r >= floor;
  };
  const seedIds = new Set(seeds.map((s) => s.item.id));
  const fresh = pool.filter((c) => !seedIds.has(c.id) && !exclude.has(c.id) && above(FLOOR)(c));
  const pops = fresh.map((c) => Math.log1p(c.popularity ?? 0));
  const maxPop = Math.max(1, ...pops);
  const popularity = new Map(fresh.map((c, i) => [c.id, pops[i] / maxPop]));
  const { fit, share, cultures } = fitFor(seeds, langOf);
  const rows: BuiltRow[] = [];

  // Taste: the genres you watch most, for the genre rows on the home screen, and the languages, for candidates.
  const genreWeight = new Map<string, number>();
  for (const s of seeds) for (const g of s.item.genres) genreWeight.set(g, (genreWeight.get(g) ?? 0) + s.weight);
  const tasteGenres = [...genreWeight.entries()].sort((a, b) => b[1] - a[1]).map(([g]) => g).slice(0, 4);
  const cultureTotal = cultures.reduce((n, [, w]) => n + w, 0);
  const indian = new Map<string, number>();
  for (const s of seeds) {
    const l = langOf(s.item);
    if (l && INDIAN.has(l)) indian.set(l, (indian.get(l) ?? 0) + s.weight);
  }
  // Indian cinema is asked for by its languages, the ones you watch most.
  const langs = cultures
    .filter(([, w]) => w / cultureTotal >= 0.08)
    .flatMap(([c]) => (c === "indian" ? [...indian.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([l]) => l) : [c]))
    .slice(0, 5);
  rows.push({ kind: "taste", title: "Taste", genres: tasteGenres, langs, items: [] });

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
      .filter(above(PICKS_FLOOR))
      .map((item) => ({ item, score: 0.6 * quality(item) + 0.4 * (popularity.get(item.id) ?? 0) }))
      .sort((a, b) => b.score - a.score);
    rows.push({ kind: "picks", title: "Top picks to start with", items: diversify(ranked, 24).map((r) => rec(r.item)) });
    return rows;
  }
  const collab = collabScores(seeds, similar, aliases, langOf);
  const maxSeed = Math.max(...seeds.map((s) => s.weight));
  const scored = fresh
    .filter(above(PICKS_FLOOR))
    .map((item) => {
      const a = affinity(item, seeds);
      const c = collab.get(item.id);
      const score =
        (0.4 * (c?.value ?? 0) + 0.3 * Math.min(1, a.value * 2.2) + 0.2 * quality(item) + 0.1 * (popularity.get(item.id) ?? 0)) *
          fit(item) -
        penalty(item);
      return { item, a, c, score };
    })
    .sort((x, y) => y.score - x.score);
  // Anime, films and shows in about the mix you watch them, with room either way.
  const quota = (f: Format) => Math.max(3, Math.ceil(24 * (share.get(f) ?? 0)) + 3);
  const formatCount = (picked: { item: CatalogItem }[], f: Format) =>
    picked.filter((p) => formatOf(p.item, cultureOf(p.item, langOf(p.item))) === f).length;
  // Not more of something you've already watched (recap films, spin-offs): those belong in "Because".
  const picks = diversify(onePerFranchise(scored, new Set(seenFranchises)), 24, 0.75, (x, picked) => {
    const f = formatOf(x.item, cultureOf(x.item, langOf(x.item)));
    return formatCount(picked, f) < quota(f);
  });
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
      if (c && c.value > 0.25 && named(c.best)) return rec(item, `Fans of ${c.best.item.name} love it`);
      if (a.best && a.best.value > 0.15 * maxSeed && named(a.best.seed)) return rec(item, `Like ${a.best.seed.item.name}`);
      const shared = a.best ? a.best.seed.item.genres.filter((g) => item.genres.includes(g)).slice(0, 2) : [];
      return rec(item, shared.length ? shared.join(" · ") : undefined);
    }),
  });
  const topPickIds = new Set(picks.slice(0, 8).map((p) => p.item.id));

  // Because you watched: the strongest recent things you actually watched, as long as they lead
  // somewhere different (a show and its movie would give the same row twice). What the seed's fans
  // also liked leads; resemblance fills in, mostly from the seed's own world (a Kannada film's row
  // is Indian cinema, not any action film).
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
    const seedLang = langOf(s.item);
    const seedCulture = cultureOf(s.item, seedLang);
    const fans = new Map((similar.get(aliases.get(s.item.id) ?? s.item.id) ?? []).map((f, i) => [f.id, (1 - i / 25) * fanTrust(seedLang, f)]));
    const world = (c: CatalogItem) => {
      const culture = cultureOf(c, langOf(c));
      if (!seedCulture || seedCulture === "en") return culture && culture !== "en" ? 0.85 : 1;
      if (!culture) return 0.6;
      return culture === seedCulture ? 1 : 0.45;
    };
    const ranked = fresh
      .filter((c) => !topPickIds.has(c.id))
      .map((item) => ({ item, sim: similarity(s.item, item), fan: fans.get(item.id) ?? 0 }))
      .filter((r) => r.sim > 0.18 || r.fan > 0.1)
      .map((r) => ({ ...r, score: (0.5 * r.fan + 0.3 * r.sim + 0.2 * quality(r.item)) * world(r.item) * fit(r.item) - penalty(r.item) }))
      .sort((a, b) => b.score - a.score);
    const items = diversify(onePerFranchise(ranked), 20, 0.85).map((r) => rec(r.item));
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
      seed: { id: s.item.id, name: s.item.name, loved: !!s.loved, type: s.item.type, poster: s.item.poster },
      items,
    });
  }

  // For you two: where both people's taste agrees, and neither has seen it.
  for (const other of others) {
    if (other.taste.seeds.length === 0) continue;
    const theirFit = fitFor(other.taste.seeds, langOf).fit;
    const ranked = fresh
      .filter((c) => !other.taste.exclude.has(c.id) && above(PICKS_FLOOR)(c))
      .map((item) => {
        const mine = affinity(item, seeds);
        const theirs = affinity(item, other.taste.seeds);
        const both = Math.sqrt(fit(item) * theirFit(item));
        return { item, mine, theirs, score: (0.75 * Math.sqrt(mine.value * theirs.value) * 2.2 + 0.25 * quality(item)) * both };
      })
      .sort((a, b) => b.score - a.score);
    const items = diversify(onePerFranchise(ranked), 20).map((r) =>
      rec(r.item, togetherReason(other.name, r.mine.best?.value ? r.mine.best.seed : undefined, r.theirs.best?.value ? r.theirs.best.seed : undefined)),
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
  handler: async (ctx) => (await ctx.db.query("profiles").collect()).filter((p) => p.expiresAt === undefined)
    .map((p) => ({ _id: p._id, name: p.name })),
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

const builtRowValidator = v.object({
  kind: v.union(v.literal("picks"), v.literal("because"), v.literal("together"), v.literal("taste")),
  title: v.string(),
  seedId: v.optional(v.string()),
  seed: v.optional(seedValidator),
  genres: v.optional(v.array(v.string())),
  langs: v.optional(v.array(v.string())),
  items: v.array(recItemValidator),
});
type Built = typeof builtRowValidator.type;

/** JSON with keys in a fixed order, so a stored row compares equal to the same row built again. */
const stable = (x: unknown): string =>
  Array.isArray(x) ? `[${x.map(stable).join(",")}]`
    : x && typeof x === "object" ? `{${Object.keys(x).filter((k) => (x as Record<string, unknown>)[k] !== undefined).sort()
      .map((k) => `${JSON.stringify(k)}:${stable((x as Record<string, unknown>)[k])}`).join(",")}}`
      : JSON.stringify(x);

/**
 * Replaces a profile's rows. Unchanged picks aren't rewritten, so Home doesn't fetch the same rows again; only the taste
 * row's time (and digest) moves, which says when they were last worked out.
 */
async function storeRows(ctx: MutationCtx, profileId: Id<"profiles">, rows: Built[], digest?: string) {
  const old = (await ctx.db.query("recs").withIndex("by_profile", (q) => q.eq("profileId", profileId)).collect()).sort((a, b) => a.order - b.order);
  const now = Date.now();
  const fields = (r: Built) => stable([r.kind, r.title, r.seedId, r.seed, r.genres, r.langs, r.items]);
  if (old.length === rows.length && rows.every((r, i) => fields(old[i]) === fields(r))) {
    const taste = old.find((o) => o.kind === "taste");
    if (taste) await ctx.db.patch(taste._id, { computedAt: now, digest });
    return;
  }
  for (const o of old) await ctx.db.delete(o._id);
  for (const [order, r] of rows.entries()) await ctx.db.insert("recs", { profileId, ...r, order, computedAt: now, ...(r.kind === "taste" ? { digest } : {}) });
}

export const store = internalMutation({
  args: { profileId: v.id("profiles"), rows: v.array(builtRowValidator) },
  handler: async (ctx, { profileId, rows }) => await storeRows(ctx, profileId, rows),
});

/**
 * Saves the rows the recommender worked out for this profile (POST /api/recs) and the taste they came from, which the
 * others' "For you and…" rows use.
 */
export const save = mutation({
  args: { token: v.string(), rows: v.array(builtRowValidator), taste: tasteValidator, digest: v.string() },
  returns: v.null(),
  handler: async (ctx, { token, rows, taste, digest }) => {
    const me = await requireProfile(ctx, token);
    if (rows.length > 12 || rows.some((r) => r.items.length > 30)) throw new ConvexError("Too many rows");
    await storeRows(ctx, me._id, rows, digest);
    const kept = await ctx.db.query("tastes").withIndex("by_profile", (q) => q.eq("profileId", me._id)).first();
    if (kept?.digest === digest) return null;
    if (kept) await ctx.db.replace(kept._id, { profileId: me._id, taste, digest, at: Date.now() });
    else await ctx.db.insert("tastes", { profileId: me._id, taste, digest, at: Date.now() });
    return null;
  },
});

/** The other profiles' tastes, for this profile's "For you and…" rows. Asked once per recompute. */
export const others = query({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    const me = await requireProfile(ctx, token);
    const out = [];
    for (const p of await ctx.db.query("profiles").collect()) {
      if (p._id === me._id || p.expiresAt !== undefined) continue;
      const kept = await ctx.db.query("tastes").withIndex("by_profile", (q) => q.eq("profileId", p._id)).first();
      if (kept) out.push({ name: p.name, taste: kept.taste });
    }
    return out;
  },
});

/** A personal row on Home: why it's there, and for "Because you watched" and "For you and…" whose taste it comes from. */
export type PersonalRow = {
  key: string;
  title: string;
  style: "poster";
  /** Why the row is here, in one quiet line under the title's baseline. */
  subtitle?: string;
  seed?: typeof seedValidator.type;
  people?: ReturnType<typeof publicProfile>[];
  items: RecItem[];
};

/**
 * This profile's rows on Home (the catalog rows come from /api/rows), and what decides the rest: the genres it
 * watches most, its own row order, and whether Krida has anything to go on yet. It reads only this profile's
 * picks, so it runs again when they're recomputed, never on playback.
 */
export const rows = query({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    const me = await requireProfile(ctx, token);
    const recs = await ctx.db.query("recs").withIndex("by_profile", (q) => q.eq("profileId", me._id)).collect();
    const profiles = await ctx.db.query("profiles").collect();
    const rows: PersonalRow[] = [];
    for (const r of recs.filter((r) => r.kind !== "taste").sort((a, b) => a.order - b.order)) {
      if (r.items.length < 4) continue;
      // The first "For you and…" keeps the plain key (saved row orders use it); any more get their own.
      const key = r.kind === "because" || (r.kind === "together" && rows.some((x) => x.key === "together")) ? `${r.kind}:${r.order}` : r.kind;
      const row: PersonalRow = { key, title: r.title, style: "poster", items: r.items };
      if (r.kind === "picks") row.subtitle = r.title === "Top picks for you" ? "From what you watch and rate" : "Well rated and popular right now";
      if (r.kind === "together") {
        // Rows only carry the friend's name, in their title.
        const friend = profiles.find((p) => p._id !== me._id && r.title === `For you and ${p.name}`);
        if (friend) row.people = [publicProfile(me), publicProfile(friend)];
        row.subtitle = "From what you both watch and rate";
      }
      if (r.kind === "because") row.seed = r.seed;
      rows.push(row);
    }
    // Nothing to go on yet (no history, ratings or Simkl): Home invites this profile to change that. The
    // connection is read only then: Simkl sends write to it, and that shouldn't re-run Home.
    const personal = recs.some((r) => r.kind === "picks" && r.title === "Top picks for you");
    const simkl = personal ? null : await ctx.db
      .query("connections")
      .withIndex("by_profile", (q) => q.eq("profileId", me._id).eq("provider", "simkl"))
      .first();
    const tasteRow = recs.find((r) => r.kind === "taste");
    return {
      rows,
      // The genres this profile watches most, for the genre rows; null until picks have learned them.
      taste: tasteRow?.genres ?? null,
      // When these were worked out, and from which taste, so the browser knows when to work them out again.
      computedAt: tasteRow?.computedAt ?? 0,
      digest: tasteRow?.digest ?? null,
      hidden: me.prefs.hiddenRows ?? [],
      order: me.prefs.rowOrder ?? [],
      coldStart: !personal && !simkl,
    };
  },
});

// "More like this" is the same for everyone, and computing it reads every catalog row.
const MORE_LIKE_FRESH = 7 * DAY;

/** "More like this" for a title page: what its fans also liked (TMDB), then the closest titles in the pool. */
export const moreLikeThis = action({
  args: { token: v.string(), type: v.union(v.literal("movie"), v.literal("series")), id: v.string() },
  handler: async (ctx, { token, type, id }): Promise<RecItem[]> => {
    const profileId = await ctx.runQuery(internal.profiles.validate, { token });
    if (!profileId) return [];
    const cached: { items: RecItem[]; at: number } | null = await ctx.runQuery(internal.recs.cachedMoreLike, { id });
    if (cached && Date.now() - cached.at < MORE_LIKE_FRESH) return cached.items;
    const target = await featuresFor(ctx, id, type);
    if (!target) return [];
    const fans = id.startsWith("tt") ? ((await similarFor(ctx, [{ id, type }])).get(id) ?? []) : [];
    const { pool: basePool } = await candidatePool(ctx);
    const pool = [...basePool, ...(await featuresForMany(ctx, fans, basePool))].filter((c) => c.id !== id);
    const targetLang = target.lang ?? (await langsFor(ctx, [id], 1)).get(id);
    const fanRank = new Map(fans.map((f, i) => [f.id, (1 - i / 25) * fanTrust(targetLang, f)]));
    const fanLang = new Map(fans.flatMap((f) => (f.lang ? [[f.id, f.lang] as const] : [])));
    const { ratings } = await ensureRatings(ctx, fans, 1);
    const quality = qualityFrom(ratings);
    const world = cultureOf(target, targetLang);
    const sameWorld = (c: CatalogItem) => {
      const culture = cultureOf(c, c.lang ?? fanLang.get(c.id));
      if (!world || world === "en" || !culture) return world && world !== "en" && !culture ? 0.6 : 1;
      return culture === world ? 1 : 0.45;
    };
    const ranked = pool
      .filter((item) => {
        const r = ratings.get(item.id)?.imdb ?? item.rating;
        return r === undefined || r >= FLOOR;
      })
      .map((item) => {
        const fan = fanRank.get(item.id) ?? 0;
        const sim = similarity(target, item);
        // Without TMDB's list (anime, or TMDB down) resemblance carries it alone.
        const base = fans.length ? 0.5 * fan + 0.35 * sim + 0.15 * quality(item) : 0.75 * sim + 0.25 * quality(item);
        return { item, fan, sim, score: base * sameWorld(item) };
      })
      .filter((r) => r.fan > 0.1 || (fans.length ? r.sim > 0.3 : r.score > 0.25))
      .sort((a, b) => b.score - a.score);
    const picked = diversify(ranked, 18, 0.85).map((r) => r.item);
    const { ratings: scores, trailers } = await ensureRatings(ctx, picked, 1);
    const items = picked.map((item) => toRec(item, undefined, scoresFrom(scores.get(item.id)), trailers.get(item.id)));
    await ctx.runMutation(internal.recs.putMoreLike, { id, items });
    return items;
  },
});

export const cachedMoreLike = internalQuery({
  args: { id: v.string() },
  handler: async (ctx, { id }) => await ctx.db.query("moreLike").withIndex("by_title", (q) => q.eq("id", id)).first(),
});

export const putMoreLike = internalMutation({
  args: { id: v.string(), items: v.array(recItemValidator) },
  handler: async (ctx, { id, items }) => {
    const row = await ctx.db.query("moreLike").withIndex("by_title", (q) => q.eq("id", id)).first();
    if (row) await ctx.db.patch(row._id, { items, at: Date.now() });
    else await ctx.db.insert("moreLike", { id, items, at: Date.now() });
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

/** The languages anyone's picks draw candidates from (Indian cinema as its languages), for the catalog refresh. */
export const cultures = internalQuery({
  args: {},
  returns: v.array(v.string()),
  handler: async (ctx) => {
    const out = new Set<string>();
    for (const r of await ctx.db.query("recs").collect()) if (r.kind === "taste") for (const l of r.langs ?? []) out.add(l);
    return [...out].filter((l) => l !== "en").slice(0, 6);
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
