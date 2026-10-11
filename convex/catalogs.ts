import { v } from "convex/values";
import { internalAction, internalMutation, internalQuery, mutation, query, type ActionCtx, type QueryCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { publicProfile, requireProfile } from "./lib/auth";
import { aioManifestBase } from "./lib/providers";
import { findByImdb, genreNames, mapLimit, tmdb, tmdbImage, yearOf, type TmdbItem, type TmdbType } from "../shared/tmdb";
import { ensureRatings, imdbForTmdb } from "./titles";
import type { Ratings } from "../shared/mdblist";
import { isPreview } from "./preview";
import { catalogItemValidator, recItemValidator } from "./schema";

export type CatalogItem = Doc<"catalogCache">["items"][number];
type RecItem = typeof recItemValidator.type;

const CINEMETA = "https://v3-cinemeta.strem.io";
/** Genres offered as rows. The recommender picks which ones each person sees. */
export const GENRES = [
  "Action",
  "Adventure",
  "Animation",
  "Comedy",
  "Crime",
  "Documentary",
  "Drama",
  "Family",
  "Fantasy",
  "Horror",
  "Mystery",
  "Romance",
  "Sci-Fi",
  "Thriller",
];

const list = (value: unknown, max: number): string[] =>
  Array.isArray(value) ? value.filter((x): x is string => typeof x === "string").slice(0, max) : [];

/** A Stremio meta (from any addon) reduced to what rows and the recommender need. */
export function normalize(meta: any): CatalogItem | null {
  if (!meta || typeof meta.id !== "string" || typeof meta.name !== "string") return null;
  const type = meta.type === "movie" || meta.animeType === "movie" ? "movie" : "series";
  const rating = Number.parseFloat(meta.imdbRating);
  const popularity = Number(meta.popularity);
  const description = typeof meta.description === "string" ? meta.description.slice(0, 280) : undefined;
  return {
    id: meta.id,
    type,
    name: meta.name,
    poster: typeof meta.poster === "string" ? meta.poster : undefined,
    background: typeof meta.background === "string" ? meta.background : undefined,
    logo: typeof meta.logo === "string" ? meta.logo : undefined,
    year: typeof meta.releaseInfo === "string" ? meta.releaseInfo : meta.year ? String(meta.year) : undefined,
    description,
    rating: Number.isFinite(rating) && rating > 0 ? rating : undefined,
    popularity: Number.isFinite(popularity) && popularity > 0 ? popularity : undefined,
    genres: list(meta.genres ?? meta.genre, 6),
    cast: list(meta.cast, 5),
    director: list(meta.director, 2),
    writer: list(meta.writer, 2),
  };
}

async function fetchMetas(url: string) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${res.status} from ${new URL(url).host}`);
  const body = (await res.json()) as { metas?: unknown[] };
  return (body.metas ?? []).map(normalize).filter((x): x is CatalogItem => x !== null);
}

type Entry = { key: string; title: string; type: "movie" | "series"; source: string; url: string };

/** Every row source: the catalogs your AIOStreams exposes, plus Cinemeta popular and genre rows. */
async function entries(): Promise<Entry[]> {
  const out: Entry[] = [];
  try {
    const base = await aioManifestBase();
    const manifest = (await (await fetch(`${base}/manifest.json`)).json()) as { catalogs?: any[] };
    for (const c of manifest.catalogs ?? []) {
      // Catalogs that only answer a search can't be shown as rows.
      if ((c.extra ?? []).some((e: any) => e.isRequired && e.name !== "skip")) continue;
      const type = c.type === "movie" ? "movie" : "series";
      out.push({
        key: `aio:${c.id}:${c.type}`,
        title: String(c.name ?? c.id),
        type,
        source: c.type === "anime" ? "anime" : "aio",
        url: `${base}/catalog/${c.type}/${encodeURIComponent(c.id)}.json`,
      });
    }
  } catch (error) {
    console.warn("AIOStreams catalogs unavailable", error instanceof Error ? error.message : error);
  }
  for (const type of ["movie", "series"] as const) {
    out.push({
      key: `cinemeta:top:${type}`,
      title: type === "movie" ? "Popular movies" : "Popular shows",
      type,
      source: "cinemeta",
      url: `${CINEMETA}/catalog/${type}/top.json`,
    });
    for (const genre of GENRES) {
      // Top rated rather than popular, so genre rows don't repeat the Popular rows.
      out.push({
        key: `cinemeta:genre:${type}:${genre}`,
        title: `Top-rated ${genre.toLowerCase()} ${type === "movie" ? "movies" : "shows"}`.replace("sci-fi", "sci-fi"),
        type,
        source: "genre",
        url: `${CINEMETA}/catalog/${type}/imdbRating/genre=${encodeURIComponent(genre)}.json`,
      });
    }
  }
  return out;
}

/** TMDB's trending titles this week, in Krida's terms (IMDb ids, Cinemeta genre names). */
/** TMDB results in Krida's terms (IMDb ids, Cinemeta genre names); ones without an IMDb id are dropped. */
async function fromTmdb(ctx: ActionCtx, results: { r: TmdbItem; t: TmdbType }[]): Promise<CatalogItem[]> {
  const ids = await imdbForTmdb(ctx, results.map(({ r, t }) => ({ tmdbId: r.id, tmdbType: t })));
  const out: CatalogItem[] = [];
  for (const { r, t } of results) {
    const id = ids.get(`${t}:${r.id}`);
    if (!id || !r.poster_path || out.some((o) => o.id === id)) continue;
    out.push({
      id,
      type: t === "movie" ? "movie" : "series",
      name: r.title ?? r.name ?? "Untitled",
      poster: tmdbImage(r.poster_path, "w500"),
      background: tmdbImage(r.backdrop_path, "w1280"),
      year: yearOf(r),
      description: r.overview ? r.overview.slice(0, 280) : undefined,
      rating: r.vote_average && (r.vote_count ?? 0) >= 20 ? Math.round(r.vote_average * 10) / 10 : undefined,
      ratingSource: "tmdb",
      popularity: r.popularity,
      lang: r.original_language || undefined,
      votes: r.vote_count,
      genres: genreNames(r.genre_ids),
      cast: [],
      director: [],
      writer: [],
    });
  }
  return out;
}

/**
 * Netflix's own weekly global Top 10 (English and non-English lists merged by views), matched to
 * IMDb through TMDB search. It fills the daily list when the addon couldn't match all ten.
 */
async function netflixWeekly(ctx: ActionCtx, type: "movie" | "series"): Promise<CatalogItem[]> {
  const res = await fetch("https://www.netflix.com/tudum/top10/data/all-weeks-global.tsv");
  if (!res.ok) throw new Error(`${res.status} from netflix.com`);
  const [header, ...lines] = (await res.text()).split(/\r?\n/).map((l) => l.split("\t"));
  const col = (name: string) => header.indexOf(name);
  const [week, category, title, views] = [col("week"), col("category"), col("show_title"), col("weekly_views")];
  const kind = type === "movie" ? "Films" : "TV";
  const rows = lines.filter((l) => l[category]?.startsWith(kind));
  const latest = rows.reduce((max, l) => (l[week] > max ? l[week] : max), "");
  const names = [...new Set(rows.filter((l) => l[week] === latest).sort((a, b) => Number(b[views]) - Number(a[views])).map((l) => l[title]))];
  const t: TmdbType = type === "movie" ? "movie" : "tv";
  const found = await mapLimit(names.slice(0, 20), 5, async (query) => {
    const body = await tmdb<{ results: TmdbItem[] }>(`/search/${t}`, { query }).catch(() => ({ results: [] as TmdbItem[] }));
    return body.results[0];
  });
  return await fromTmdb(ctx, found.filter((r): r is TmdbItem => !!r).map((r) => ({ r, t })));
}

/** TMDB's discover filters for a "culture" the recommender tracks: a language, or anime. */
const discoverFor = (culture: string) =>
  culture === "anime" ? { with_original_language: "ja", with_genres: 16 } : { with_original_language: culture, without_genres: 16 };

/**
 * Well-voted and recent popular titles in each language someone watches, as candidates for their
 * picks (never shown as rows). Catalog rows are mostly English, so a Telugu film fan would
 * otherwise only ever be offered what TMDB's audience pairs with Telugu films.
 */
export async function languageRows(ctx: ActionCtx, cultures: string[]): Promise<CatalogItem[]> {
  const year = new Date().getUTCFullYear();
  const all: CatalogItem[] = [];
  for (const culture of cultures)
    for (const type of ["movie", "series"] as const) {
      const t: TmdbType = type === "movie" ? "movie" : "tv";
      const dateKey = t === "movie" ? "primary_release_date.gte" : "first_air_date.gte";
      const ask = (params: Record<string, string | number>) =>
        tmdb<{ results: TmdbItem[] }>(`/discover/${t}`, { ...discoverFor(culture), include_adult: "false", ...params })
          .then((b) => b.results)
          .catch(() => [] as TmdbItem[]);
      const lists = await Promise.all([
        ...[1, 2, 3].map((page) => ask({ sort_by: "vote_count.desc", "vote_average.gte": 6.5, [dateKey]: `${year - 25}-01-01`, page })),
        ...[1, 2].map((page) => ask({ sort_by: "popularity.desc", "vote_count.gte": 25, "vote_average.gte": 6.3, [dateKey]: `${year - 4}-01-01`, page })),
      ]);
      const items = (await fromTmdb(ctx, lists.flat().map((r) => ({ r, t })))).slice(0, 100);
      all.push(...items);
      if (items.length)
        await ctx.runMutation(internal.catalogs.put, {
          key: `tmdb:lang:${culture}:${type}`,
          title: `${culture} ${type}`,
          type,
          source: "lang",
          url: "",
          items,
        });
    }
  return all;
}

/** TMDB's trending titles this week. */
async function tmdbTrending(ctx: ActionCtx, type: "movie" | "series"): Promise<CatalogItem[]> {
  const t: TmdbType = type === "movie" ? "movie" : "tv";
  const pages = await Promise.all([1, 2].map((page) => tmdb<{ results: TmdbItem[] }>(`/trending/${t}/week`, { page })));
  return await fromTmdb(ctx, pages.flatMap((p) => p.results.map((r) => ({ r, t }))));
}

/**
 * For a new profile to rate: the titles most people have seen (most votes on TMDB), a few from each
 * genre so every rating says something different about taste.
 */
async function tmdbStarter(ctx: ActionCtx): Promise<CatalogItem[]> {
  const genres: { t: TmdbType; id: number; take: number }[] = [
    ...[28, 35, 18, 878, 80, 16, 27, 10749, 53, 14, 12, 10751].map((id) => ({ t: "movie" as const, id, take: 3 })),
    ...[10759, 35, 18, 10765, 80, 16, 9648].map((id) => ({ t: "tv" as const, id, take: 2 })),
  ];
  const lists = await Promise.all(
    genres.map(async ({ t, id, take }) => {
      const body = await tmdb<{ results: TmdbItem[] }>(`/discover/${t}`, {
        with_genres: id,
        sort_by: "vote_count.desc",
        include_adult: "false",
      }).catch(() => ({ results: [] as TmdbItem[] }));
      return body.results.slice(0, take + 2).map((r) => ({ r, t }));
    }),
  );
  const mixed: { r: TmdbItem; t: TmdbType }[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < 5; i++)
    for (const list of lists) {
      const x = list[i];
      if (!x || seen.has(`${x.t}:${x.r.id}`)) continue;
      seen.add(`${x.t}:${x.r.id}`);
      mixed.push(x);
    }
  return (await fromTmdb(ctx, mixed)).slice(0, 40);
}

export const refresh = internalAction({
  // Set by the cron. A fresh preview still fills its rows once, through `warmup`.
  args: { scheduled: v.optional(v.boolean()) },
  handler: async (ctx, { scheduled }) => {
    if (scheduled && isPreview()) return;
    for (const type of ["movie", "series"] as const) {
      try {
        const items = await tmdbTrending(ctx, type);
        const title = type === "movie" ? "Trending movies this week" : "Trending shows this week";
        const key = `tmdb:trending:${type}`;
        if (items.length && (await ctx.runMutation(internal.catalogs.put, { key, title, type, source: "tmdb", url: "", items })))
          await decorateRow(ctx, key, items, title);
      } catch (error) {
        console.warn(`tmdb trending ${type} failed`, error instanceof Error ? error.message : error);
      }
    }
    try {
      const items = await tmdbStarter(ctx);
      if (items.length)
        await ctx.runMutation(internal.catalogs.put, {
          key: "tmdb:starter",
          title: "Titles to rate",
          type: "movie",
          source: "starter",
          url: "",
          items,
        });
    } catch (error) {
      console.warn("tmdb starter failed", error instanceof Error ? error.message : error);
    }
    try {
      await languageRows(ctx, await ctx.runQuery(internal.recs.cultures, {}));
    } catch (error) {
      console.warn("language rows failed", error instanceof Error ? error.message : error);
    }
    const all = await entries();
    for (let i = 0; i < all.length; i += 6) {
      await Promise.all(
        all.slice(i, i + 6).map(async (e) => {
          try {
            let items = (await fetchMetas(e.url)).slice(0, 60);
            // Ten places, always: the addon drops titles it can't match, so Netflix's weekly list fills in.
            if (/netflix-top10/.test(e.key) && items.length < 10) {
              const weekly = await netflixWeekly(ctx, e.type).catch(() => []);
              items = [...items, ...weekly.filter((w) => !items.some((i) => i.id === w.id))].slice(0, 10);
            }
            if (items.length && (await ctx.runMutation(internal.catalogs.put, { ...e, items })))
              await decorateRow(ctx, e.key, items, e.title);
          } catch (error) {
            console.warn(`catalog ${e.key} failed`, error instanceof Error ? error.message : error);
          }
        }),
      );
    }
    await ctx.runMutation(internal.recs.book, { delayMs: 0 });
  },
});

// Changing this decorates every row again at the next refresh (2: trailers).
const DECORATION = 2;

/** A cheap digest of a row's items; the week number makes every row refresh its scores weekly. */
function digestOf(items: CatalogItem[]) {
  let h = 2166136261;
  const text = JSON.stringify(items) + Math.floor(Date.now() / (7 * 24 * 60 * 60 * 1000)) + DECORATION;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return (h >>> 0).toString(36) + ":" + items.length;
}

const isTop10 = (title: string) => /top ?10/i.test(title);

/** What a row on Home needs of a title. Only a Top 10's titles can lead the hero, so only they keep a synopsis. */
function slim(c: { title: string; items: CatalogItem[] }): RecItem[] {
  const top10 = isTop10(c.title);
  return c.items.slice(0, top10 ? 10 : 24).map(({ id, type, name, poster, background, logo, year, description, rating, ratingSource, genres }) => ({
    id, type, name, poster, year, rating, ratingSource, genres: genres.slice(0, 3),
    ...(top10 ? { background, logo, description } : {}),
  }));
}

/** Stores a fetched row. Returns false when nothing changed since the last refresh (only its time moves). */
export const put = internalMutation({
  args: {
    key: v.string(),
    title: v.string(),
    type: v.union(v.literal("movie"), v.literal("series")),
    source: v.string(),
    url: v.string(),
    items: v.array(catalogItemValidator),
  },
  returns: v.boolean(),
  handler: async (ctx, { key, title, type, source, items }) => {
    const now = Date.now();
    const digest = digestOf(items);
    const row = await ctx.db.query("catalogRows").withIndex("by_key", (q) => q.eq("key", key)).first();
    if (row?.cacheId && row.digest === digest) {
      await ctx.db.patch(row._id, { fetchedAt: now, title });
      return false;
    }
    const doc = { key, title, type, source, items, fetchedAt: now };
    let cacheId = row?.cacheId;
    if (cacheId) await ctx.db.replace(cacheId, doc);
    else {
      // First refresh since rows were split out: the one time the full row is looked up by key.
      const existing = await ctx.db.query("catalogCache").withIndex("by_key", (q) => q.eq("key", key)).first();
      if (existing) await ctx.db.replace(existing._id, doc);
      cacheId = existing?._id ?? (await ctx.db.insert("catalogCache", doc));
    }
    const shown = { key, title, type, source, items: slim(doc), fetchedAt: now, cacheId, digest };
    if (row) await ctx.db.replace(row._id, shown);
    else await ctx.db.insert("catalogRows", shown);
    return true;
  },
});

/** Scores, trailers and missing posters for a row's titles, found after it changed. */
export const decorate = internalMutation({
  args: {
    key: v.string(),
    scores: v.array(v.object({ id: v.string(), scores: recItemValidator.fields.scores })),
    posters: v.array(v.object({ id: v.string(), poster: v.string(), background: v.optional(v.string()) })),
    trailers: v.optional(v.array(v.object({ id: v.string(), trailer: v.string() }))),
  },
  handler: async (ctx, { key, scores, posters, trailers = [] }) => {
    const row = await ctx.db.query("catalogRows").withIndex("by_key", (q) => q.eq("key", key)).first();
    if (!row) return;
    const s = new Map(scores.map((x) => [x.id, x.scores]));
    const p = new Map(posters.map((x) => [x.id, x]));
    const t = new Map(trailers.map((x) => [x.id, x.trailer]));
    await ctx.db.patch(row._id, {
      items: row.items.map((i) => ({
        ...i,
        scores: s.get(i.id) ?? i.scores,
        trailer: t.get(i.id) ?? i.trailer,
        poster: i.poster ?? p.get(i.id)?.poster,
        background: i.background ?? (row.items.length <= 10 ? p.get(i.id)?.background : undefined),
      })),
    });
  },
});

/** The public scores a card shows, from MDBList's ratings. */
export function scoresFrom(r: Ratings | undefined): RecItem["scores"] {
  if (!r) return undefined;
  const { imdb, tomatoes, metacritic, letterboxd, mal } = r;
  return imdb || tomatoes || metacritic || letterboxd || mal ? { imdb, tomatoes, metacritic, letterboxd, mal } : undefined;
}

/** After a row changed: MDBList scores for its titles, and TMDB artwork for the ones the addon gave none. */
async function decorateRow(ctx: ActionCtx, key: string, items: CatalogItem[], title: string) {
  const shown = items.slice(0, isTop10(title) ? 10 : 24);
  const { ratings, trailers: found } = await ensureRatings(ctx, shown, 1);
  const scores = shown.flatMap((i) => {
    const s = scoresFrom(ratings.get(i.id));
    return s ? [{ id: i.id, scores: s }] : [];
  });
  const trailers = shown.flatMap((i) => {
    const trailer = found.get(i.id);
    return trailer ? [{ id: i.id, trailer }] : [];
  });
  const posters = (await mapLimit(shown.filter((i) => !i.poster && i.id.startsWith("tt")), 4, async (i) => {
    const found = await findByImdb(i.id).catch(() => null);
    if (found?.poster) return { id: i.id, poster: found.poster, background: found.background };
    // TMDB doesn't know every special by IMDb id ("…: Holidays"): its name, then the show it belongs to.
    for (const query of [...new Set([i.name, i.name.split(":")[0].trim()])]) {
      const body = await tmdb<{ results: TmdbItem[] }>(`/search/${i.type === "movie" ? "movie" : "tv"}`, { query }).catch(() => null);
      const hit = body?.results.find((r) => r.poster_path);
      const poster = tmdbImage(hit?.poster_path, "w500");
      if (poster) return { id: i.id, poster, background: tmdbImage(hit?.backdrop_path, "w1280") };
    }
    return null;
  })).filter((x) => x !== null);
  if (scores.length || posters.length || trailers.length) await ctx.runMutation(internal.catalogs.decorate, { key, scores, posters, trailers });
}

/** Every cached title, for the recommender's candidate pool. */
export const allItems = internalQuery({
  args: {},
  handler: async (ctx) => {
    const docs = await ctx.db.query("catalogCache").collect();
    return docs.map((d) => ({ key: d.key, source: d.source, items: d.items }));
  },
});

// ---------------------------------------------------------------------------------------------
// The home screen

/** Friendlier names for well-known catalogs; anything else keeps the name AIOStreams gives it. */
function rowTitle(c: { key: string; title: string; type: "movie" | "series"; source: string }, all: { title: string; source: string }[]) {
  const kind = c.type === "movie" ? "movies" : "shows";
  if (/netflix-top10/.test(c.key)) return `Top 10 ${kind} on Netflix`;
  if (/anilist_trending/.test(c.key)) return "Trending anime";
  if (/anilist_popular-this-season/.test(c.key)) return "This season’s anime";
  if (/anilist_all-time/.test(c.key)) return "All-time favourite anime";
  if (/\.nfx:/.test(c.key)) return `Popular ${kind} on Netflix`;
  if (/\.dnp:/.test(c.key)) return `Popular ${kind} on Disney+`;
  const both = all.filter((o) => o.source === c.source && o.title === c.title).length > 1;
  return both ? `${c.title} · ${kind}` : c.title;
}

export type Row = {
  key: string;
  title: string;
  style: "poster" | "top10";
  /** Why the row is here, in one quiet line under the title's baseline. */
  subtitle?: string;
  /** When a catalog row was last fetched; the client says "Updated 3 h ago" (queries can't read the clock). */
  updatedAt?: number;
  /** "Because you watched" rows: the title they grow from, shown as the row's first tile. */
  seed?: { id: string; name: string; loved: boolean; type?: "movie" | "series"; poster?: string };
  /** "For you and…" rows: both people, so the row can show whose taste it joins. */
  people?: ReturnType<typeof publicProfile>[];
  items: RecItem[];
};

type Shown = { key: string; title: string; type: "movie" | "series"; source: string; items: RecItem[]; fetchedAt: number };

/**
 * Catalog and recommendation rows for Home. It reads only slim rows and this profile's picks, so it
 * runs again when those change (a refresh, a recompute), never on playback ticks.
 */
async function catalogRowsFor(ctx: QueryCtx, me: Doc<"profiles">) {
  const recs = await ctx.db
    .query("recs")
    .withIndex("by_profile", (q) => q.eq("profileId", me._id))
    .collect();
  const learned = recs.find((r) => r.kind === "taste")?.genres;
  const taste = learned ?? ["Drama", "Comedy", "Action"];
  const sourced = async (source: string) => await ctx.db.query("catalogRows").withIndex("by_source", (q) => q.eq("source", source)).collect();
  let lookup = async (key: string): Promise<Shown | null> =>
    await ctx.db.query("catalogRows").withIndex("by_key", (q) => q.eq("key", key)).first();
  let shown: Shown[] = [...(await sourced("aio")), ...(await sourced("anime")), ...(await sourced("tmdb"))];
  // Before the first refresh that writes slim rows (a fresh deploy): the full rows, slimmed here.
  if (shown.length === 0 && !(await ctx.db.query("catalogRows").first())) {
    const full = (await ctx.db.query("catalogCache").collect()).map((c) => ({ ...c, items: slim(c) }));
    shown = full.filter((c) => c.source === "aio" || c.source === "anime" || c.source === "tmdb");
    lookup = async (key) => full.find((c) => c.key === key) ?? null;
  }
  const profiles = await ctx.db.query("profiles").collect();

  const rows: Row[] = [];
  for (const r of recs.filter((r) => r.kind !== "taste").sort((a, b) => a.order - b.order)) {
    if (r.items.length < 4) continue;
    // The first "For you and…" keeps the plain key (saved row orders use it); any more get their own.
    const key =
      r.kind === "because" || (r.kind === "together" && rows.some((x) => x.key === "together"))
        ? `${r.kind}:${r.order}`
        : r.kind;
    const row: Row = { key, title: r.title, style: "poster", items: r.items };
    if (r.kind === "picks")
      row.subtitle = r.title === "Top picks for you" ? "From what you watch and rate" : "Well rated and popular right now";
    if (r.kind === "together") {
      // Rows only carry the friend's name, in their title.
      const friend = profiles.find((p) => p._id !== me._id && r.title === `For you and ${p.name}`);
      if (friend) row.people = [publicProfile(me), publicProfile(friend)];
      row.subtitle = "From what you both watch and rate";
    }
    const because = r.kind === "because" ? /^Because you (loved|watched) (.+)$/.exec(r.title) : null;
    if (because && r.seedId) {
      const seedId = r.seedId;
      const meta = await ctx.db
        .query("metaCache")
        .withIndex("by_item_id", (q) => q.eq("item.id", seedId))
        .first();
      row.seed = { id: seedId, name: because[2], loved: because[1] === "loved", type: meta?.item.type, poster: meta?.item.poster };
    }
    rows.push(row);
  }
  const recRows = rows.length;

  for (const c of shown)
    rows.push({
      key: c.key,
      title: rowTitle(c, shown),
      style: isTop10(c.title) ? "top10" : "poster",
      updatedAt: c.fetchedAt,
      items: c.items,
    });
  // Genre rows follow taste: the genres this person watches most, alternating movies and shows.
  for (const [i, genre] of taste.slice(0, 3).entries()) {
    const type = i % 2 === 0 ? "series" : "movie";
    const c = (await lookup(`cinemeta:genre:${type}:${genre}`)) ?? (await lookup(`cinemeta:genre:movie:${genre}`));
    if (c)
      rows.push({
        key: `genre:${i}`,
        title: c.title,
        // Only a claim about taste when it was learned, not the default genres.
        subtitle: learned ? "One of the genres you watch most" : undefined,
        style: "poster",
        items: c.items,
      });
  }
  let popular = false;
  for (const type of ["movie", "series"] as const) {
    const c = await lookup(`cinemeta:top:${type}`);
    if (c) rows.push({ key: `popular:${type}`, title: c.title, style: "poster", updatedAt: c.fetchedAt, items: c.items });
    popular ||= !!c;
  }

  // Nothing to go on yet (no history, ratings or Simkl): Home invites this profile to change that. The
  // connection is read only then: Simkl sends write to it, and that shouldn't re-run Home.
  const personal = recs.some((r) => r.kind === "picks" && r.title === "Top picks for you");
  const simkl = personal ? null : await ctx.db
    .query("connections")
    .withIndex("by_profile", (q) => q.eq("profileId", me._id).eq("provider", "simkl"))
    .first();
  return {
    rows,
    // Simkl rows (`mine`) go after this many rows, where they sat when Home was one query.
    recRows,
    hidden: me.prefs.hiddenRows ?? [],
    order: me.prefs.rowOrder ?? [],
    empty: shown.length === 0 && !popular,
    coldStart: !personal && !simkl,
  };
}

/** From Simkl: shows you're partway through elsewhere, and your plan-to-watch list. */
async function simklRowsFor(ctx: QueryCtx, me: Doc<"profiles">) {
  const tracked = async (status: "watching" | "plantowatch") =>
    await ctx.db
      .query("tracked")
      .withIndex("by_status", (q) => q.eq("profileId", me._id).eq("status", status))
      .take(300);
  const trackedItem = (t: Doc<"tracked">, reason?: string) => ({
    id: t.id,
    type: t.type,
    name: t.name,
    // IMDb titles use the same artwork as every other row; anime brings Simkl's.
    poster: t.id.startsWith("tt") ? undefined : t.poster,
    year: t.year,
    genres: [] as string[],
    reason,
  });
  const started = new Set<string>();
  for (const p of await ctx.db
    .query("progress")
    .withIndex("by_profile_updated", (q) => q.eq("profileId", me._id))
    .order("desc")
    .take(200))
    started.add(p.media.imdbId);
  // A status set here (watched, on hold, dropped…) moves the show out now, not after the Simkl round trip.
  const movedOn = new Set((await ctx.db.query("viewing").withIndex("by_profile", (q) => q.eq("profileId", me._id)).collect())
    .filter((v) => v.state !== "watching" && v.state !== "rewatching").map((v) => v.id));
  const rows: Row[] = [];
  const watching = (await tracked("watching"))
    // Played or moved on under the anime's IMDb id counts too (lib/titleIds).
    .filter((t) => ![t.id, t.imdb].some((id) => id && (started.has(id) || movedOn.has(id))) && t.type === "series")
    .sort((a, b) => (b.lastWatchedAt ?? 0) - (a.lastWatchedAt ?? 0))
    .slice(0, 24);
  if (watching.length >= 2)
    rows.push({
      key: "simkl:watching",
      title: "Still watching",
      subtitle: "Partway through on Simkl",
      style: "poster",
      items: watching.map((t) =>
        trackedItem(t, t.watchedEpisodes && t.totalEpisodes ? `${t.watchedEpisodes} of ${t.totalEpisodes} episodes` : t.year),
      ),
    });
  const planned = (await tracked("plantowatch"))
    .filter((t) => !started.has(t.id))
    .sort((a, b) => (b.addedAt ?? 0) - (a.addedAt ?? 0))
    .slice(0, 24);
  if (planned.length >= 2)
    rows.push({ key: "simkl:planned", title: "On your Simkl watchlist", style: "poster", items: planned.map((t) => trackedItem(t)) });
  return rows;
}

/** What the others have been watching lately. */
async function friendRowsFor(ctx: QueryCtx, me: Doc<"profiles">) {
  const friends = [];
  for (const other of await ctx.db.query("profiles").collect()) {
    if (other._id === me._id || other.expiresAt !== undefined) continue;
    const progress = await ctx.db
      .query("progress")
      .withIndex("by_profile_updated", (q) => q.eq("profileId", other._id))
      .order("desc")
      .take(60);
    const seen = new Set<string>();
    const items = [];
    for (const p of progress) {
      if (seen.has(p.media.imdbId)) continue;
      seen.add(p.media.imdbId);
      items.push({
        id: p.media.imdbId,
        type: p.media.type,
        name: p.media.name,
        poster: p.media.poster,
        background: p.media.background,
        logo: p.media.logo,
        year: p.media.year,
        genres: [] as string[],
        reason: p.finished ? "Finished" : p.media.season !== undefined ? `On S${p.media.season} E${p.media.episode}` : "Watching",
      });
    }
    if (items.length) friends.push({ key: `friend:${other._id}`, title: `${other.name} has been watching`, style: "poster" as const, items: items.slice(0, 20), profile: publicProfile(other) });
  }
  return friends;
}

/** Home's catalog and recommendation rows (`mine` and `friends` hold the live ones). */
export const rows = query({
  args: { token: v.string() },
  handler: async (ctx, { token }) => await catalogRowsFor(ctx, await requireProfile(ctx, token)),
});

/** Home's rows from this profile's Simkl library. */
export const mine = query({
  args: { token: v.string() },
  handler: async (ctx, { token }) => await simklRowsFor(ctx, await requireProfile(ctx, token)),
});

/** Home's "<friend> has been watching" rows. */
export const friends = query({
  args: { token: v.string() },
  handler: async (ctx, { token }) => await friendRowsFor(ctx, await requireProfile(ctx, token)),
});

/** Every Home row in one answer, for tabs still running the version from before Home was split. */
export const home = query({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    const me = await requireProfile(ctx, token);
    const { recRows, rows, ...rest } = await catalogRowsFor(ctx, me);
    return {
      ...rest,
      rows: [...rows.slice(0, recRows), ...(await simklRowsFor(ctx, me)), ...rows.slice(recRows)],
      friends: await friendRowsFor(ctx, me),
    };
  },
});

/** The home screen calls this when it finds nothing cached yet (a fresh deployment). */
export const warmup = mutation({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    await requireProfile(ctx, token);
    const any = (await ctx.db.query("catalogRows").first()) ?? (await ctx.db.query("catalogCache").first());
    if (!any) await ctx.scheduler.runAfter(0, internal.catalogs.refresh, {});
  },
});
