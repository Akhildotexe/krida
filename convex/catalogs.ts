import { v } from "convex/values";
import { internalAction, internalMutation, internalQuery, mutation, query, type ActionCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { publicProfile, requireProfile } from "./lib/auth";
import { aioManifestBase } from "./lib/providers";
import { genreNames, tmdb, tmdbImage, yearOf, type TmdbItem, type TmdbType } from "./lib/tmdb";
import { imdbForTmdb } from "./titles";
import { isPreview } from "./preview";
import { catalogItemValidator } from "./schema";

export type CatalogItem = Doc<"catalogCache">["items"][number];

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
      genres: genreNames(r.genre_ids),
      cast: [],
      director: [],
      writer: [],
    });
  }
  return out;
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
        if (items.length)
          await ctx.runMutation(internal.catalogs.put, {
            key: `tmdb:trending:${type}`,
            title: type === "movie" ? "Trending movies this week" : "Trending shows this week",
            type,
            source: "tmdb",
            url: "",
            items,
          });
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
    const all = await entries();
    for (let i = 0; i < all.length; i += 6) {
      await Promise.all(
        all.slice(i, i + 6).map(async (e) => {
          try {
            const items = (await fetchMetas(e.url)).slice(0, 60);
            if (items.length) await ctx.runMutation(internal.catalogs.put, { ...e, items });
          } catch (error) {
            console.warn(`catalog ${e.key} failed`, error instanceof Error ? error.message : error);
          }
        }),
      );
    }
    await ctx.scheduler.runAfter(0, internal.recs.computeAll, {});
  },
});

export const put = internalMutation({
  args: {
    key: v.string(),
    title: v.string(),
    type: v.union(v.literal("movie"), v.literal("series")),
    source: v.string(),
    url: v.string(),
    items: v.array(catalogItemValidator),
  },
  handler: async (ctx, { key, title, type, source, items }) => {
    const existing = await ctx.db
      .query("catalogCache")
      .withIndex("by_key", (q) => q.eq("key", key))
      .first();
    const doc = { key, title, type, source, items, fetchedAt: Date.now() };
    if (existing) await ctx.db.replace(existing._id, doc);
    else await ctx.db.insert("catalogCache", doc);
  },
});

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
  if (/netflix-top10/.test(c.key)) return `Top 10 ${kind} on Netflix today`;
  if (/anilist_trending/.test(c.key)) return "Trending anime";
  if (/anilist_popular-this-season/.test(c.key)) return "This season’s anime";
  if (/anilist_all-time/.test(c.key)) return "All-time favourite anime";
  if (/\.nfx:/.test(c.key)) return `Popular ${kind} on Netflix`;
  if (/\.dnp:/.test(c.key)) return `Popular ${kind} on Disney+`;
  const both = all.filter((o) => o.source === c.source && o.title === c.title).length > 1;
  return both ? `${c.title} · ${kind}` : c.title;
}

const display = ({ id, type, name, poster, background, logo, year, description, rating, ratingSource, genres }: CatalogItem) => ({
  id,
  type,
  name,
  poster,
  background,
  logo,
  year,
  description,
  rating,
  ratingSource,
  genres,
});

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
  items: {
    id: string;
    type: "movie" | "series";
    name: string;
    poster?: string;
    background?: string;
    logo?: string;
    year?: string;
    description?: string;
    rating?: number;
    ratingSource?: "tmdb";
    genres: string[];
    reason?: string;
  }[];
};

/**
 * Rows for the home screen, in this profile's order, minus the ones it hid. Continue watching, My list
 * and live parties come from their own queries; their keys still take part in ordering.
 */
export const home = query({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    const me = await requireProfile(ctx, token);
    const recs = await ctx.db
      .query("recs")
      .withIndex("by_profile", (q) => q.eq("profileId", me._id))
      .collect();
    const learned = recs.find((r) => r.kind === "taste")?.genres;
    const taste = learned ?? ["Drama", "Comedy", "Action"];
    const cached = await ctx.db.query("catalogCache").collect();
    const byKey = new Map(cached.map((c) => [c.key, c]));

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
    // From Simkl: shows you're partway through elsewhere, and your plan-to-watch list.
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
    const watching = (await tracked("watching"))
      .filter((t) => !started.has(t.id) && !movedOn.has(t.id) && t.type === "series")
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

    for (const c of cached) {
      if (c.source !== "aio" && c.source !== "anime" && c.source !== "tmdb") continue;
      const top10 = /top ?10/i.test(c.title);
      rows.push({
        key: c.key,
        title: rowTitle(c, cached),
        style: top10 ? "top10" : "poster",
        updatedAt: c.fetchedAt,
        items: c.items.slice(0, top10 ? 10 : 24).map(display),
      });
    }
    // Genre rows follow taste: the genres this person watches most, alternating movies and shows.
    taste.slice(0, 3).forEach((genre, i) => {
      const type = i % 2 === 0 ? "series" : "movie";
      const c = byKey.get(`cinemeta:genre:${type}:${genre}`) ?? byKey.get(`cinemeta:genre:movie:${genre}`);
      if (c)
        rows.push({
          key: `genre:${i}`,
          title: c.title,
          // Only a claim about taste when it was learned, not the default genres.
          subtitle: learned ? "One of the genres you watch most" : undefined,
          style: "poster",
          items: c.items.slice(0, 24).map(display),
        });
    });
    for (const type of ["movie", "series"] as const) {
      const c = byKey.get(`cinemeta:top:${type}`);
      if (c)
        rows.push({ key: `popular:${type}`, title: c.title, style: "poster", updatedAt: c.fetchedAt, items: c.items.slice(0, 24).map(display) });
    }

    // What the others have been watching lately.
    const friends = [];
    for (const other of profiles) {
      if (other._id === me._id) continue;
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

    // Nothing to go on yet (no history, ratings or Simkl): Home invites this profile to change that.
    const simkl = await ctx.db
      .query("connections")
      .withIndex("by_profile", (q) => q.eq("profileId", me._id).eq("provider", "simkl"))
      .first();
    const personal = recs.some((r) => r.kind === "picks" && r.title === "Top picks for you");
    return {
      rows,
      friends,
      hidden: me.prefs.hiddenRows ?? [],
      order: me.prefs.rowOrder ?? [],
      empty: cached.length === 0,
      coldStart: !personal && !simkl,
    };
  },
});

/** The home screen calls this when it finds nothing cached yet (a fresh deployment). */
export const warmup = mutation({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    await requireProfile(ctx, token);
    const any = await ctx.db.query("catalogCache").first();
    if (!any) await ctx.scheduler.runAfter(0, internal.catalogs.refresh, {});
  },
});
