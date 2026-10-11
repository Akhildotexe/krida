import { v, type Infer } from "convex/values";
import { action, internalMutation, internalQuery, type ActionCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { BATCH, mdbBatch, type Ratings } from "../shared/mdblist";
import {
  findByImdb,
  imdbIdFor,
  mapLimit,
  tmdb,
  tmdbImage,
  yearOf,
  type TmdbItem,
  type TmdbType,
} from "../shared/tmdb";
import { titleStatus } from "./lib/watchStatus";
import { youtubeId } from "../shared/youtube";
import { ratingsValidator } from "./schema";
import { parseTags, tagsTitle, type Tags } from "../shared/tags";

/**
 * What TMDB and MDBList know about a title, cached by IMDb id: its TMDB id, every rating, and the
 * titles TMDB's audience also liked (the collaborative half of recommendations).
 */

const DAY = 24 * 60 * 60 * 1000;
const RATINGS_FRESH = 7 * DAY;
const SIMILAR_FRESH = 14 * DAY;
// TMDB adds IMDb ids to new titles later, so a miss is asked about again after a week.
const NO_IMDB_FRESH = 7 * DAY;

type Info = Doc<"titleInfo">;
type Kind = "movie" | "series";
const tmdbTypeOf = (type: Kind): TmdbType => (type === "movie" ? "movie" : "tv");
const kindOf = (t: TmdbType): Kind => (t === "movie" ? "movie" : "series");

export const get = internalQuery({
  args: { imdbIds: v.array(v.string()) },
  handler: async (ctx, { imdbIds }) => {
    const out: Info[] = [];
    for (const imdbId of imdbIds) {
      const row = await ctx.db
        .query("titleInfo")
        .withIndex("by_imdb", (q) => q.eq("imdbId", imdbId))
        .first();
      if (row) out.push(row);
    }
    return out;
  },
});

const similarValidator = v.array(v.object({
  id: v.string(), type: v.union(v.literal("movie"), v.literal("series")),
  lang: v.optional(v.string()), votes: v.optional(v.number()), vote: v.optional(v.number()),
}));
export type SimilarEntry = Infer<typeof similarValidator>[number];

const tmdbItemsValidator = v.array(v.object({ tmdbId: v.number(), tmdbType: v.union(v.literal("movie"), v.literal("tv")) }));

/** Known IMDb ids by TMDB id; with `missesSince`, also null for ones TMDB said had none since then. */
export const byTmdb = internalQuery({
  args: { items: tmdbItemsValidator, missesSince: v.optional(v.number()) },
  handler: async (ctx, { items, missesSince }) => {
    const out: { tmdbId: number; tmdbType: TmdbType; imdbId: string | null }[] = [];
    for (const { tmdbId, tmdbType } of items) {
      const rows = await ctx.db
        .query("titleInfo")
        .withIndex("by_tmdb", (q) => q.eq("tmdbType", tmdbType).eq("tmdbId", tmdbId))
        .take(10);
      const hit = rows.find((r) => r.noImdbAt === undefined);
      if (hit) out.push({ tmdbId, tmdbType, imdbId: hit.imdbId });
      else if (missesSince !== undefined && rows.some((r) => (r.noImdbAt ?? 0) > missesSince)) out.push({ tmdbId, tmdbType, imdbId: null });
    }
    return out;
  },
});

/** Remembers TMDB ids without an IMDb id, one row each, refreshed when asked again. */
export const markNoImdb = internalMutation({
  args: { items: tmdbItemsValidator, at: v.number() },
  handler: async (ctx, { items, at }) => {
    for (const { tmdbId, tmdbType } of items) {
      const rows = await ctx.db
        .query("titleInfo")
        .withIndex("by_tmdb", (q) => q.eq("tmdbType", tmdbType).eq("tmdbId", tmdbId))
        .take(10);
      const miss = rows.find((r) => r.noImdbAt !== undefined);
      if (miss) await ctx.db.patch(miss._id, { noImdbAt: at });
      else await ctx.db.insert("titleInfo", { imdbId: "", tmdbId, tmdbType, noImdbAt: at });
    }
  },
});

export const upsert = internalMutation({
  args: {
    rows: v.array(
      v.object({
        imdbId: v.string(),
        tmdbId: v.optional(v.number()),
        tmdbType: v.optional(v.union(v.literal("movie"), v.literal("tv"))),
        ratings: v.optional(ratingsValidator),
        certification: v.optional(v.string()),
        trailer: v.optional(v.string()),
        lang: v.optional(v.string()),
        poster: v.optional(v.string()),
        background: v.optional(v.string()),
        artAt: v.optional(v.number()),
        ratedAt: v.optional(v.number()),
        similar: v.optional(similarValidator),
        similarAt: v.optional(v.number()),
      }),
    ),
  },
  handler: async (ctx, { rows }) => {
    for (const row of rows) {
      const existing = await ctx.db
        .query("titleInfo")
        .withIndex("by_imdb", (q) => q.eq("imdbId", row.imdbId))
        .first();
      const patch = Object.fromEntries(Object.entries(row).filter(([, value]) => value !== undefined));
      if (existing) await ctx.db.patch(existing._id, patch);
      else await ctx.db.insert("titleInfo", row);
    }
  },
});

// ---------------------------------------------------------------------------------------------
// Id mapping

/** IMDb ids for TMDB results (Krida plays by IMDb id), from cache or TMDB's external ids. */
export async function imdbForTmdb(ctx: ActionCtx, items: { tmdbId: number; tmdbType: TmdbType }[]) {
  const unique = [...new Map(items.map((i) => [`${i.tmdbType}:${i.tmdbId}`, i])).values()];
  const out = new Map<string, string>();
  const cached: { tmdbId: number; tmdbType: TmdbType; imdbId: string | null }[] = await ctx.runQuery(internal.titles.byTmdb, {
    items: unique,
    missesSince: Date.now() - NO_IMDB_FRESH,
  });
  const known = new Set(cached.map((c) => `${c.tmdbType}:${c.tmdbId}`));
  for (const c of cached) if (c.imdbId) out.set(`${c.tmdbType}:${c.tmdbId}`, c.imdbId);
  const missing = unique.filter((i) => !known.has(`${i.tmdbType}:${i.tmdbId}`));
  const found = await mapLimit(missing, 10, async (i) => {
    try {
      return { ...i, imdbId: await imdbIdFor(i.tmdbId, i.tmdbType) };
    } catch {
      // A failed request says nothing about the title; ask again next time.
      return null;
    }
  });
  const rows = found.flatMap((f) => (f?.imdbId ? [{ ...f, imdbId: f.imdbId }] : []));
  const none = found.flatMap((f) => (f && !f.imdbId ? [{ tmdbId: f.tmdbId, tmdbType: f.tmdbType }] : []));
  for (const r of rows) out.set(`${r.tmdbType}:${r.tmdbId}`, r.imdbId);
  if (rows.length) await ctx.runMutation(internal.titles.upsert, { rows });
  if (none.length) await ctx.runMutation(internal.titles.markNoImdb, { items: none, at: Date.now() });
  return out;
}

// ---------------------------------------------------------------------------------------------
// Ratings

/** Cached TMDB and MDBList facts for many titles, read once and shared by `ensureRatings` and `langsFor`. */
export async function infoFor(ctx: ActionCtx, ids: string[]) {
  const imdb = [...new Set(ids.filter((id) => id.startsWith("tt")))];
  const known: Info[] = [];
  for (let i = 0; i < imdb.length; i += 400) known.push(...(await ctx.runQuery(internal.titles.get, { imdbIds: imdb.slice(i, i + 400) })));
  return known;
}

/**
 * MDBList ratings for these titles, fetching the ones that have none or stale ones a batch (one
 * request) at a time. Returns every rating it knows for them, and the YouTube id of each one's trailer.
 */
export async function ensureRatings(ctx: ActionCtx, items: { id: string; type: Kind }[], maxBatches = 6, cached?: Info[]) {
  const imdb = items.filter((i) => i.id.startsWith("tt"));
  const out = new Map<string, Ratings>();
  const trailers = new Map<string, string>();
  const trailer = (imdbId: string, url?: string) => {
    const id = url ? youtubeId(url) : null;
    if (id) trailers.set(imdbId, id);
  };
  const known = cached ?? (await infoFor(ctx, imdb.map((x) => x.id)));
  for (const k of known) {
    if (k.ratings) out.set(k.imdbId, k.ratings);
    trailer(k.imdbId, k.trailer);
  }
  const fresh = new Set(known.filter((k) => k.ratedAt && k.ratedAt > Date.now() - RATINGS_FRESH).map((k) => k.imdbId));
  let batches = 0;
  for (const type of ["movie", "series"] as const) {
    const stale = [...new Set(imdb.filter((i) => i.type === type && !fresh.has(i.id)).map((i) => i.id))];
    for (let i = 0; i < stale.length && batches < maxBatches; i += BATCH, batches++) {
      const batch = stale.slice(i, i + BATCH);
      try {
        const titles = await mdbBatch(type, batch);
        const now = Date.now();
        const byId = new Map(titles.map((t) => [t.imdbId, t]));
        // Titles MDBList doesn't know still get a timestamp, so they aren't asked about every time.
        const rows = batch.map((imdbId) => {
          const t = byId.get(imdbId);
          if (t) out.set(imdbId, t.ratings);
          trailer(imdbId, t?.trailer);
          return {
            imdbId,
            ratedAt: now,
            ratings: t?.ratings ?? {},
            certification: t?.certification,
            trailer: t?.trailer,
            ...(t?.tmdbId ? { tmdbId: t.tmdbId, tmdbType: tmdbTypeOf(type) } : {}),
          };
        });
        for (let j = 0; j < rows.length; j += 100) await ctx.runMutation(internal.titles.upsert, { rows: rows.slice(j, j + 100) });
      } catch (error) {
        console.warn("mdblist batch failed", error instanceof Error ? error.message : error);
        return { ratings: out, trailers };
      }
    }
  }
  return { ratings: out, trailers };
}

const ART_FRESH = 30 * DAY;

/** TMDB's title with exactly this name (and year, when known), when only one fits. */
async function findByName(name: string, year?: string, type?: Kind) {
  const norm = (x: string) => x.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const types: TmdbType[] = type ? [tmdbTypeOf(type)] : ["movie", "tv"];
  for (const t of types) {
    const body = await tmdb<{ results: TmdbItem[] }>(`/search/${t}`, { query: name }).catch(() => null);
    const exact = (body?.results ?? []).filter((r) => r.poster_path && norm(r.title ?? r.name ?? "") === norm(name));
    const y = year?.slice(0, 4);
    const fits = y ? exact.filter((r) => Math.abs(Number(yearOf(r)) - Number(y)) <= 1) : exact;
    if (fits.length === 1 || (y && fits.length > 0))
      return { poster: tmdbImage(fits[0].poster_path, "w500"), background: tmdbImage(fits[0].backdrop_path, "w1280"), lang: fits[0].original_language };
  }
  return null;
}

/**
 * TMDB's artwork for an anime known only by its Kitsu entry (new ones have no IMDb id yet, so no Metahub art).
 * TMDB's search covers alternative titles, so Kitsu's romanized name finds it; it counts only when exactly one
 * animated title from that year comes back.
 */
async function findAnime(name: string, year: string | undefined, type?: Kind) {
  const y = year?.slice(0, 4);
  if (!y) return null;
  const body = await tmdb<{ results: TmdbItem[] }>(`/search/${type === "movie" ? "movie" : "tv"}`, { query: name });
  const fits = body.results.filter((r) => r.genre_ids?.includes(TMDB_ANIMATION) && yearOf(r) === y && (r.backdrop_path || r.poster_path));
  if (fits.length !== 1) return null;
  return { poster: tmdbImage(fits[0].poster_path, "w500") ?? null, background: tmdbImage(fits[0].backdrop_path, "w1280") ?? null };
}
const TMDB_ANIMATION = 16;

/**
 * A poster and backdrop from TMDB for a title whose usual artwork is missing (smaller regional
 * films, new anime), cached so each title is asked about once a month at most. Anime by Kitsu id isn't
 * cached here (titleInfo is keyed by IMDb id and maps TMDB ids back to it); the page keeps it for the visit.
 */
export const artwork = action({
  // The title's name (and year), for TMDB titles not yet linked to their IMDb id.
  args: { token: v.string(), id: v.string(), name: v.optional(v.string()), year: v.optional(v.string()), type: v.optional(v.union(v.literal("movie"), v.literal("series"))) },
  handler: async (ctx, { token, id, name, year, type }): Promise<{ poster: string | null; background: string | null }> => {
    const none = { poster: null, background: null };
    const profileId: Id<"profiles"> | null = await ctx.runQuery(internal.profiles.validate, { token });
    if (!profileId) return none;
    if (id.startsWith("kitsu:")) return (name && (await findAnime(name, year, type).catch(() => null))) || none;
    if (!/^tt\d+$/.test(id)) return none;
    const [row]: Info[] = await ctx.runQuery(internal.titles.get, { imdbIds: [id] });
    if (row?.artAt && Date.now() - row.artAt < ART_FRESH) return { poster: row.poster || null, background: row.background || null };
    const found = (await findByImdb(id).catch(() => null)) ?? (name ? await findByName(name, year, type) : null);
    const art = { poster: found?.poster ?? "", background: found?.background ?? "" };
    // A miss is remembered only once the name was tried too, so a later card with the name still asks.
    if (!found && !name) return none;
    await ctx.runMutation(internal.titles.upsert, {
      rows: [{ imdbId: id, ...art, artAt: Date.now(), ...(found && "tmdbId" in found ? { tmdbId: found.tmdbId, tmdbType: found.tmdbType, lang: found.lang } : {}) }],
    });
    return { poster: art.poster || null, background: art.background || null };
  },
});

/**
 * TMDB's backdrop for an anime the page has matched exactly (ani.zip maps its AniList id to TMDB's). The best
 * voted one without text on it, as Hayase picks, since the title sits over it; else TMDB's default.
 */
export const animeBackdrop = action({
  args: { token: v.string(), tmdbId: v.string(), type: v.union(v.literal("movie"), v.literal("series")) },
  handler: async (ctx, { token, tmdbId, type }): Promise<string | null> => {
    const profileId: Id<"profiles"> | null = await ctx.runQuery(internal.profiles.validate, { token });
    if (!profileId || !/^\d+$/.test(tmdbId)) return null;
    const body = await tmdb<{ backdrop_path?: string | null; images?: { backdrops?: TmdbImage[] } }>(
      `/${tmdbTypeOf(type)}/${tmdbId}`,
      { append_to_response: "images", include_image_language: "null" },
    ).catch(() => null);
    const [best] = (body?.images?.backdrops ?? [])
      .filter((b) => b.aspect_ratio > 1.2)
      .sort((a, b) => b.vote_average - a.vote_average);
    return tmdbImage(best?.file_path ?? body?.backdrop_path, "w1280") ?? null;
  },
});
type TmdbImage = { file_path: string; aspect_ratio: number; vote_average: number };

/** Ratings for a title page. */
export const info = action({
  args: { token: v.string(), type: v.union(v.literal("movie"), v.literal("series")), id: v.string() },
  handler: async (
    ctx,
    { token, type, id },
  ): Promise<{ ratings: Ratings; certification: string | null; trailer: string | null } | null> => {
    const profileId: Id<"profiles"> | null = await ctx.runQuery(internal.profiles.validate, { token });
    if (!profileId || !id.startsWith("tt")) return null;
    await ensureRatings(ctx, [{ id, type }], 1);
    const rows: Info[] = await ctx.runQuery(internal.titles.get, { imdbIds: [id] });
    const row = rows[0];
    if (!row) return null;
    return { ratings: row.ratings ?? {}, certification: row.certification ?? null, trailer: row.trailer ?? null };
  },
});

// ---------------------------------------------------------------------------------------------
// "Fans of this also liked"

/** TMDB's recommendations for each title, as IMDb ids, best first. Cached for two weeks. */
export async function similarFor(ctx: ActionCtx, seeds: { id: string; type: Kind }[]) {
  const out = new Map<string, SimilarEntry[]>();
  const imdb = seeds.filter((s) => s.id.startsWith("tt"));
  if (imdb.length === 0) return out;
  const known: Info[] = await ctx.runQuery(internal.titles.get, { imdbIds: imdb.map((s) => s.id) });
  const byId = new Map(known.map((k) => [k.imdbId, k]));
  const stale: { id: string; type: Kind; info?: Info }[] = [];
  for (const s of imdb) {
    const k = byId.get(s.id);
    // Lists cached before languages were kept are fetched again once, so they can be weighed.
    const complete = k?.similar && (k.similar.length === 0 || k.similar.some((x) => x.lang !== undefined));
    if (complete && k?.similarAt && k.similarAt > Date.now() - SIMILAR_FRESH) out.set(s.id, k.similar!);
    else stale.push({ ...s, info: k });
  }
  await mapLimit(stale, 4, async (s) => {
    try {
      let tmdbId = s.info?.tmdbId;
      let tmdbType = s.info?.tmdbType;
      let lang = s.info?.lang;
      if (!tmdbId || !tmdbType || !lang) {
        const found = await findByImdb(s.id);
        if (!found) return;
        tmdbId = found.tmdbId;
        tmdbType = found.tmdbType;
        lang = found.lang;
      }
      const body = await tmdb<{ results: TmdbItem[] }>(`/${tmdbType}/${tmdbId}/recommendations`);
      const results = body.results.filter((r) => (r.vote_count ?? 0) >= 20).slice(0, 20);
      const t = tmdbType;
      const ids = await imdbForTmdb(ctx, results.map((r) => ({ tmdbId: r.id, tmdbType: t })));
      const similar = results.flatMap((r) => {
        const id = ids.get(`${t}:${r.id}`);
        return id ? [{ id, type: kindOf(t), lang: r.original_language || undefined, votes: r.vote_count, vote: r.vote_average }] : [];
      });
      out.set(s.id, similar);
      await ctx.runMutation(internal.titles.upsert, {
        rows: [{ imdbId: s.id, tmdbId, tmdbType, lang, similar, similarAt: Date.now() }],
      });
    } catch (error) {
      console.warn("tmdb recommendations failed", s.id, error instanceof Error ? error.message : error);
    }
  });
  return out;
}

/**
 * Original languages for titles (anime counts as Japanese), from cache or TMDB once per title. Asks
 * TMDB about at most `limit` unknown titles per call.
 */
export async function langsFor(ctx: ActionCtx, ids: string[], limit = 60, cached?: Info[]) {
  const out = new Map<string, string>();
  const imdb = [...new Set(ids.filter((id) => id.startsWith("tt")))];
  for (const id of ids) if (id.startsWith("kitsu:")) out.set(id, "ja");
  const known = cached ?? (await infoFor(ctx, imdb));
  for (const k of known) if (k.lang) out.set(k.imdbId, k.lang);
  const byId = new Map(known.map((k) => [k.imdbId, k]));
  const missing = imdb.filter((id) => !out.has(id) && !byId.get(id)?.noImdbAt).slice(0, limit);
  const rows = (await mapLimit(missing, 8, async (imdbId) => {
    try {
      const found = await findByImdb(imdbId);
      // An empty language marks "TMDB doesn't know it", so it isn't asked again.
      return { imdbId, lang: found?.lang ?? "", ...(found ? { tmdbId: found.tmdbId, tmdbType: found.tmdbType } : {}) };
    } catch {
      return null;
    }
  })).filter((r) => r !== null);
  for (const r of rows) if (r.lang) out.set(r.imdbId, r.lang);
  for (let i = 0; i < rows.length; i += 100) await ctx.runMutation(internal.titles.upsert, { rows: rows.slice(i, i + 100) });
  return out;
}

// ---------------------------------------------------------------------------------------------
// Search

export type SearchResult = {
  id: string;
  type: Kind;
  name: string;
  poster?: string;
  year?: string;
  rating?: number;
  overview?: string;
  status?: "watched" | "watching" | "saved" | "planned" | "dropped" | "hold" | "rewatching";
  progress?: number;
};

export type SearchPerson = {
  id: number;
  name: string;
  role: string;
  photo?: string;
  titles: SearchResult[];
};

const toResult = (x: TmdbItem, type: Kind, id: string): SearchResult => ({
  id,
  type,
  name: x.title ?? x.name ?? x.original_name ?? "Untitled",
  poster: tmdbImage(x.poster_path, "w342"),
  year: yearOf(x),
  rating: x.vote_count && x.vote_count >= 20 && x.vote_average ? Math.round(x.vote_average * 10) / 10 : undefined,
  overview: x.overview || undefined,
});

/** Cinemeta's search: less precise than TMDB, but it forgives typos ("intersteller"). */
async function cinemetaSearch(query: string): Promise<SearchResult[]> {
  const q = encodeURIComponent(query.toLowerCase());
  const lists = await Promise.all(
    (["movie", "series"] as const).map(async (type) => {
      try {
        const res = await fetch(`https://v3-cinemeta.strem.io/catalog/${type}/top/search=${q}.json`);
        const body = res.ok ? ((await res.json()) as { metas?: any[] }) : {};
        return (body.metas ?? [])
          .filter((m) => typeof m?.id === "string" && m.id.startsWith("tt") && typeof m.name === "string" && m.poster)
          .slice(0, 10)
          .map((m): SearchResult => ({
            id: m.id,
            type,
            name: m.name,
            poster: m.poster,
            year: typeof m.releaseInfo === "string" ? m.releaseInfo : undefined,
            rating: Number.parseFloat(m.imdbRating) || undefined,
          }));
      } catch {
        return [];
      }
    }),
  );
  const out: SearchResult[] = [];
  for (let i = 0; i < 10; i++) for (const list of lists) if (list[i]) out.push(list[i]);
  return out;
}

// ---------------------------------------------------------------------------------------------
// Anime and genres

const KITSU = "https://anime-kitsu.strem.fun";

function kitsuResults(metas: any[]): SearchResult[] {
  return metas
    .filter((m) => typeof m?.id === "string" && m.id.startsWith("kitsu:") && typeof m.name === "string" && m.poster)
    .map((m) => ({
      id: m.id,
      type: m.type === "movie" || m.animeType === "movie" ? ("movie" as const) : ("series" as const),
      name: m.name,
      poster: m.poster,
      year: typeof m.releaseInfo === "string" ? m.releaseInfo : undefined,
      rating: Number.parseFloat(m.imdbRating) || undefined,
    }));
}

async function kitsuCatalog(path: string): Promise<SearchResult[]> {
  try {
    const res = await fetch(`${KITSU}/catalog/anime/${path}.json`);
    return res.ok ? kitsuResults(((await res.json()) as { metas?: any[] }).metas ?? []) : [];
  } catch {
    return [];
  }
}

const simplify = (x: string) => x.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
/** "Scary Movie" for "scary movie": a title that a tag query also names. */
const sameName = (name: string, query: string) => simplify(name).replace(/^the /, "") === simplify(query).replace(/^the /, "");

/** Anime by Kitsu id (each season its own entry, like the anime rows on Home), when the name really matches. */
async function kitsuSearch(query: string): Promise<SearchResult[]> {
  const q = simplify(query);
  const found = await kitsuCatalog(`kitsu-anime-list/search=${encodeURIComponent(query)}`);
  return found.filter((r) => simplify(r.name).includes(q)).slice(0, 18);
}

const TMDB_GENRE: Record<string, { movie?: number; tv?: number }> = {
  Action: { movie: 28, tv: 10759 },
  Adventure: { movie: 12, tv: 10759 },
  Animation: { movie: 16, tv: 16 },
  Anime: { movie: 16, tv: 16 },
  Comedy: { movie: 35, tv: 35 },
  Crime: { movie: 80, tv: 80 },
  Documentary: { movie: 99, tv: 99 },
  Drama: { movie: 18, tv: 18 },
  Family: { movie: 10751, tv: 10751 },
  Fantasy: { movie: 14, tv: 10765 },
  Horror: { movie: 27 },
  Mystery: { movie: 9648, tv: 9648 },
  Romance: { movie: 10749 },
  "Sci-Fi": { movie: 878, tv: 10765 },
  Thriller: { movie: 53 },
  War: { movie: 10752, tv: 10768 },
  Western: { movie: 37, tv: 37 },
};

/** Fewest votes a title needs: [English, any other language]. Regional cinema gets far fewer TMDB votes. */
const VOTE_FLOOR = {
  movie: { popular: [300, 10], best: [1500, 40], new: [30, 3] },
  tv: { popular: [100, 5], best: [400, 20], new: [15, 2] },
} as const;

const searchCursorValidator = v.object({ movie: v.union(v.number(), v.null()), tv: v.union(v.number(), v.null()), multi: v.union(v.number(), v.null()) });
type SearchCursor = Infer<typeof searchCursorValidator>;
type SearchPage = { results: SearchResult[]; nextCursor: SearchCursor | null };
const searchResultValidator = v.object({
  id: v.string(), type: v.union(v.literal("movie"), v.literal("series")), name: v.string(),
  poster: v.optional(v.string()), year: v.optional(v.string()), rating: v.optional(v.number()), overview: v.optional(v.string()),
  status: v.optional(v.union(v.literal("watched"), v.literal("watching"), v.literal("saved"), v.literal("planned"), v.literal("dropped"), v.literal("hold"), v.literal("rewatching"))),
  progress: v.optional(v.number()),
});
const searchPageValidator = v.object({ results: v.array(searchResultValidator), nextCursor: v.union(searchCursorValidator, v.null()) });
const cursorOrEnd = (cursor: SearchCursor) => Object.values(cursor).some((page) => page !== null) ? cursor : null;

/**
 * Two pages from `start`. If the second page fails, the first still counts and the cursor points at
 * the page that failed, so the next batch retries it; a page that did not answer is never skipped.
 */
async function tmdbPages(path: string, params: Record<string, string | number | undefined>, start = 1) {
  if (!Number.isInteger(start) || start < 1 || start > 500) throw new Error("Invalid search page");
  type Page = { results: TmdbItem[]; total_pages: number };
  const first = await tmdb<Page>(path, { ...params, page: start });
  const last = Math.min(first.total_pages, 500);
  const second = start < last ? await tmdb<Page>(path, { ...params, page: start + 1 }).catch(() => null) : null;
  const through = second ? start + 1 : start;
  return { results: [...first.results, ...(second?.results ?? [])], nextPage: through < last ? through + 1 : null };
}

/**
 * Popular, well-rated titles for a set of tags (TMDB discover), movies and shows alternating. Anime on
 * its own comes from Kitsu, a season per entry; with other tags it is Japanese animation on TMDB.
 */
async function discover(ctx: ActionCtx, tags: Tags, cursor?: SearchCursor): Promise<SearchPage> {
  const animeOnly = tags.genres.length === 1 && tags.genres[0] === "Anime" && !tags.language && !tags.years && !tags.sort;
  if (animeOnly) {
    const [popular, rated] = await Promise.all([kitsuCatalog("kitsu-anime-popular"), kitsuCatalog("kitsu-anime-rating")]);
    const seen = new Set<string>();
    const results = [...popular, ...rated]
      .filter((r) => {
        if (seen.has(r.id) || (tags.type && r.type !== tags.type)) return false;
        seen.add(r.id);
        return true;
      })
      .slice(0, 40);
    return { results, nextCursor: null };
  }
  const language = tags.language ?? (tags.genres.includes("Anime") ? "ja" : undefined);
  const regional = !!language && language !== "en";
  const sort = tags.sort ?? "popular";
  const today = new Date().toISOString().slice(0, 10);
  const recent = new Date(Date.now() - 540 * DAY).toISOString().slice(0, 10);
  // A genre TMDB has no TV id for (horror, thriller, romance) means movies only.
  const kinds = (["movie", "tv"] as const).filter(
    (t) => tags.genres.every((g) => TMDB_GENRE[g]?.[t]) && (!tags.type || kindOf(t) === tags.type) && (!cursor || cursor[t] !== null),
  );
  const next: SearchCursor = { movie: null, tv: null, multi: null };
  const failures: unknown[] = [];
  const lists = await Promise.all(
    kinds.map(async (t) => {
      const date = t === "movie" ? "primary_release_date" : "first_air_date";
      const start = cursor?.[t] ?? 1;
      const page = await tmdbPages(`/discover/${t}`, {
        with_genres: [...new Set(tags.genres.map((g) => TMDB_GENRE[g][t]))].join(",") || undefined,
        with_original_language: language,
        sort_by: sort === "best" ? "vote_average.desc" : "popularity.desc",
        "vote_count.gte": VOTE_FLOOR[t][sort][regional ? 1 : 0],
        "vote_average.gte": sort === "best" ? 7 : sort === "new" ? undefined : 6,
        [`${date}.gte`]: tags.years ? `${tags.years.from}-01-01` : sort === "new" ? recent : undefined,
        [`${date}.lte`]: tags.years ? `${tags.years.to}-12-31` : sort === "new" ? today : undefined,
        include_adult: "false",
      }, start).catch((error: unknown) => {
        failures.push(error);
        return null;
      });
      // Movies still show when shows don't answer; the failed kind keeps its cursor for the next batch.
      next[t] = page ? page.nextPage : start;
      return (page?.results ?? []).filter((x) => x.poster_path).map((x) => ({ x, t }));
    }),
  );
  if (kinds.length && failures.length === kinds.length) throw failures[0];
  if (failures.length) console.warn("tmdb discover partly failed", failures[0] instanceof Error ? failures[0].message : failures[0]);
  const mixed: { x: TmdbItem; t: TmdbType }[] = [];
  for (let i = 0; i < Math.max(0, ...lists.map((list) => list.length)); i++) for (const list of lists) if (list[i]) mixed.push(list[i]);
  const map = await imdbForTmdb(ctx, mixed.map(({ x, t }) => ({ tmdbId: x.id, tmdbType: t })));
  const results = mixed.flatMap(({ x, t }) => {
    const id = map.get(`${t}:${x.id}`);
    return id ? [toResult(x, kindOf(t), id)] : [];
  });
  return { results, nextCursor: cursorOrEnd(next) };
}

/** A genre chip on the Search page before tags. Kept for the frontend that's live. */
export const browse = action({
  args: { token: v.string(), genre: v.string(), type: v.optional(v.union(v.literal("movie"), v.literal("series"))) },
  handler: async (ctx, { token, genre, type }): Promise<{ title: string; results: SearchResult[] }> => {
    const profileId: Id<"profiles"> | null = await ctx.runQuery(internal.profiles.validate, { token });
    if (!profileId) return { title: "", results: [] };
    const tags: Tags = { genres: [genre], type };
    const { results } = await discover(ctx, tags);
    const status: Record<string, { status?: SearchResult["status"]; progress?: number }> = await ctx.runQuery(
      internal.titles.statusFor,
      { profileId, ids: results.map((r) => r.id) },
    );
    return { title: tagsTitle(tags), results: results.map((r) => ({ ...r, ...status[r.id] })) };
  },
});

// ---------------------------------------------------------------------------------------------

type SearchOut = {
  results: SearchResult[];
  person: SearchPerson | null;
  anime: SearchResult[];
  /** What a tag query ("telugu comedy") found. Named before tags, when it was one genre. */
  genre: { title: string; results: SearchResult[] } | null;
  tags?: Tags | null;
  nextCursor?: SearchCursor | null;
};

const searchOutValidator = v.object({
  results: v.array(searchResultValidator),
  person: v.union(v.object({ id: v.number(), name: v.string(), role: v.string(), photo: v.optional(v.string()), titles: v.array(searchResultValidator) }), v.null()),
  anime: v.array(searchResultValidator),
  genre: v.union(v.object({ title: v.string(), results: v.array(searchResultValidator) }), v.null()),
  tags: v.optional(v.union(v.object({
    language: v.optional(v.string()), genres: v.array(v.string()), type: v.optional(v.union(v.literal("movie"), v.literal("series"))),
    years: v.optional(v.object({ from: v.number(), to: v.number() })), sort: v.optional(v.union(v.literal("best"), v.literal("new"))),
  }), v.null())),
  nextCursor: v.optional(v.union(searchCursorValidator, v.null())),
});

/** Subsequent batches use the same filters as the opening search, without repeating its extra rails. */
export const searchPage = action({
  args: { token: v.string(), q: v.string(), cursor: searchCursorValidator },
  returns: searchPageValidator,
  handler: async (ctx, { token, q, cursor }): Promise<SearchPage> => {
    const profileId = await ctx.runQuery(internal.profiles.validate, { token });
    if (!profileId) throw new Error("Sign in to keep searching");
    const query = q.trim().slice(0, 100);
    if (query.length < 2) return { results: [], nextCursor: null };
    const tags = parseTags(query);
    let batch: SearchPage;
    if (tags) batch = await discover(ctx, tags, cursor);
    else {
      if (cursor.multi === null) return { results: [], nextCursor: null };
      const page = await tmdbPages("/search/multi", { query, include_adult: "false" }, cursor.multi);
      const titles = page.results.filter((x) =>
        (x.media_type === "movie" || x.media_type === "tv") && x.poster_path && ((x.vote_count ?? 0) >= 10 || (x.popularity ?? 0) >= 8));
      const ids = await imdbForTmdb(ctx, titles.map((x) => ({ tmdbId: x.id, tmdbType: x.media_type as TmdbType })));
      batch = {
        results: titles.flatMap((x) => {
          const t = x.media_type as TmdbType;
          const id = ids.get(`${t}:${x.id}`);
          return id ? [toResult(x, kindOf(t), id)] : [];
        }),
        nextCursor: cursorOrEnd({ movie: null, tv: null, multi: page.nextPage }),
      };
    }
    const status = await ctx.runQuery(internal.titles.statusFor, { profileId, ids: batch.results.map((r) => r.id) });
    return { ...batch, results: batch.results.map((r) => ({ ...r, ...status[r.id] })) };
  },
});

/**
 * Search through TMDB: it ranks by relevance and popularity and finds people, so "nolan" brings up
 * his films; Cinemeta catches typos; Kitsu adds anime seasons; a query made of tags ("telugu
 * comedy", "90s horror movies") browses them, and then only titles named like it come along. Each result says where you stand with it (watched, on your list…).
 */
export const search = action({
  args: { token: v.string(), q: v.string() },
  returns: searchOutValidator,
  handler: async (ctx, { token, q }): Promise<SearchOut> => {
    const empty: SearchOut = { results: [], person: null, anime: [], genre: null };
    const profileId: Id<"profiles"> | null = await ctx.runQuery(internal.profiles.validate, { token });
    if (!profileId) return empty;
    const query = q.trim().slice(0, 100);
    if (query.length < 2) return empty;
    const tags = parseTags(query);

    const noTitles = { results: [] as TmdbItem[], nextPage: null };
    // A tag query only looks for titles of the same name ("Scary Movie", "War"), which TMDB ranks
    // first; one with a language, years, sort or several genres can't be a name, so it skips that.
    const nameable = tags && !tags.language && !tags.years && !tags.sort && tags.genres.length === 1;
    const [primary, fuzzy, anime, discovery] = await Promise.all([
      !tags
        ? tmdbPages("/search/multi", { query, include_adult: "false" }).catch(() => noTitles)
        : nameable
          ? tmdb<{ results: TmdbItem[] }>("/search/multi", { query, include_adult: "false" })
            .then(({ results }) => ({ results, nextPage: null }), () => noTitles)
          : Promise.resolve(noTitles),
      tags ? Promise.resolve([]) : cinemetaSearch(query),
      tags ? Promise.resolve([]) : kitsuSearch(query),
      tags ? discover(ctx, tags) : Promise.resolve({ results: [], nextCursor: null }),
    ]);
    const genreResults = discovery.results;
    const all = primary.results;
    const titles = all.filter(
      (x) =>
        (x.media_type === "movie" || x.media_type === "tv") &&
        x.poster_path &&
        ((x.vote_count ?? 0) >= 10 || (x.popularity ?? 0) >= 8) &&
        (!tags || sameName(x.title ?? x.name ?? "", query)),
    );

    // A person among the first few hits, and well known: show what they're known for.
    let person: SearchPerson | null = null;
    const top = tags ? undefined : all.slice(0, 4).find((x) => x.media_type === "person" && (x.popularity ?? 0) >= 2 && x.profile_path);
    let credits: { item: TmdbItem; tmdbType: TmdbType }[] = [];
    if (top) {
      try {
        const body = await tmdb<{ cast: TmdbItem[]; crew: TmdbItem[] }>(`/person/${top.id}/combined_credits`);
        const directing = top.known_for_department === "Directing" || top.known_for_department === "Writing";
        const pool = directing
          ? body.crew.filter((c) => c.job === "Director" || c.job === "Screenplay" || c.job === "Writer" || c.job === "Creator")
          : body.cast.filter((c) => (c.order ?? 99) < 6 && !(c.media_type === "tv" && (c.episode_count ?? 99) < 3));
        const seen = new Set<string>();
        credits = pool
          .filter((c) => (c.media_type === "movie" || c.media_type === "tv") && c.poster_path && (c.vote_count ?? 0) >= 50)
          .sort((a, b) => (b.vote_count ?? 0) - (a.vote_count ?? 0))
          .filter((c) => {
            const key = `${c.media_type}:${c.id}`;
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
          })
          .slice(0, 18)
          .map((item) => ({ item, tmdbType: item.media_type as TmdbType }));
        person = {
          id: top.id,
          name: top.name ?? "",
          role: directing ? "Director" : top.known_for_department === "Acting" ? "Actor" : (top.known_for_department ?? ""),
          photo: tmdbImage(top.profile_path, "w185"),
          titles: [],
        };
      } catch {
        person = null;
      }
    }

    const ids = await imdbForTmdb(ctx, [
      ...titles.map((x) => ({ tmdbId: x.id, tmdbType: x.media_type as TmdbType })),
      ...credits.map((c) => ({ tmdbId: c.item.id, tmdbType: c.tmdbType })),
    ]);
    const map = (x: TmdbItem, t: TmdbType) => {
      const id = ids.get(`${t}:${x.id}`);
      return id ? toResult(x, kindOf(t), id) : null;
    };
    const dedupe = (list: (SearchResult | null)[]) => {
      const seen = new Set<string>();
      return list.filter((r): r is SearchResult => {
        if (!r || seen.has(r.id)) return false;
        seen.add(r.id);
        return true;
      });
    };
    // TMDB leads; Cinemeta's fuzzier matching fills in, and leads when TMDB found little (a typo).
    const fromTmdb = titles.map((x) => map(x, x.media_type as TmdbType));
    const results = dedupe(fromTmdb.length >= 3 || tags ? [...fromTmdb, ...fuzzy] : [...fuzzy, ...fromTmdb]);
    if (person) person.titles = dedupe(credits.map((c) => map(c.item, c.tmdbType)));
    if (person && person.titles.length < 3) person = null;
    // Their films already have a row; the grid below shows everything else.
    const inPersonRow = new Set(person?.titles.map((t) => t.id) ?? []);
    const others = results.filter((r) => !inPersonRow.has(r.id));
    results.length = 0;
    results.push(...others);

    const status: Record<string, { status?: SearchResult["status"]; progress?: number }> = await ctx.runQuery(
      internal.titles.statusFor,
      { profileId, ids: [...results, ...(person?.titles ?? []), ...anime, ...genreResults].map((r) => r.id) },
    );
    const withStatus = (r: SearchResult) => ({ ...r, ...status[r.id] });
    return {
      results: results.map(withStatus),
      person: person ? { ...person, titles: person.titles.map(withStatus) } : null,
      // Two or more seasons or films make the anime row worth showing.
      anime: anime.length >= 2 ? anime.map(withStatus) : [],
      genre: tags && genreResults.length ? { title: tagsTitle(tags), results: genreResults.map(withStatus) } : null,
      tags,
      nextCursor: tags ? discovery.nextCursor : cursorOrEnd({ movie: null, tv: null, multi: primary.nextPage }),
    };
  },
});

/** Where a profile stands with each title, by the shared rule in lib/watchStatus. */
export const statusFor = internalQuery({
  args: { profileId: v.id("profiles"), ids: v.array(v.string()) },
  handler: async (ctx, { profileId, ids }) => {
    const out: Record<string, { status?: SearchResult["status"]; progress?: number }> = {};
    for (const id of new Set(ids)) {
      const { status, played, latest, local } = await titleStatus(ctx, profileId, id);
      const fraction = played?.type === "movie" && !played.finished && latest ? latest.position / Math.max(1, latest.duration) : undefined;
      // Older search cards tell a chosen Plan to watch from a plain save.
      if (status) out[id] = { status: status === "completed" ? "watched" : status !== "plantowatch" ? status
        : local?.state === "plantowatch" ? "planned" : "saved", progress: fraction };
    }
    return out;
  },
});
