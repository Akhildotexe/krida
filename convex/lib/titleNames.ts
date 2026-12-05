import { tmdb } from "../../shared/tmdb";

/** Every name a show goes by, and the year it began: the source list checks a file names this show and not another. */
export type ShowNames = { names: string[]; year?: string };

const LOOKUP_MS = 4000;

/**
 * Comet and other addons search by name, so "Monster" brings back Monster: The Ed Gein Story, Re:Monster and Dahmer
 * (December 2026). The names come from TMDB (alternative titles carry "Shingeki no Kyojin" for Attack on Titan) or
 * Kitsu for a Kitsu id. Nothing when the lookup fails, and then no file is ruled out by its name.
 */
export async function showNamesOf(type: "movie" | "series", videoId: string, name?: string): Promise<ShowNames | undefined> {
  if (type !== "series") return undefined;
  const [id] = videoId.split(":");
  const lookup = id === "kitsu" ? kitsuNames(videoId.split(":")[1]) : id.startsWith("tt") ? tmdbNames(id) : undefined;
  if (!lookup) return undefined;
  const late = new Promise<undefined>((resolve) => {
    const timer = setTimeout(resolve, LOOKUP_MS);
    lookup.then(() => clearTimeout(timer), () => clearTimeout(timer));
  });
  try {
    const found = await Promise.race([lookup, late]);
    if (!found) return undefined;
    const names = [...new Set([name, ...found.names].filter((n): n is string => !!n?.trim()))];
    return { names, year: found.year };
  } catch (error) {
    console.warn(`names of ${videoId}`, error instanceof Error ? error.message : error);
    return undefined;
  }
}

async function tmdbNames(imdbId: string): Promise<ShowNames | undefined> {
  const found = await tmdb<{ tv_results: { id: number }[] }>(`/find/${imdbId}`, { external_source: "imdb_id" });
  const tv = found.tv_results[0];
  if (!tv) return undefined;
  const show = await tmdb<{
    name?: string;
    original_name?: string;
    first_air_date?: string;
    alternative_titles?: { results?: { title: string }[] };
  }>(`/tv/${tv.id}`, { append_to_response: "alternative_titles" });
  const names = [show.name, show.original_name, ...(show.alternative_titles?.results ?? []).map((r) => r.title)];
  return { names: names.filter((n): n is string => !!n), year: show.first_air_date?.slice(0, 4) || undefined };
}

async function kitsuNames(kitsuId: string | undefined): Promise<ShowNames | undefined> {
  if (!kitsuId) return undefined;
  const res = await fetch(`https://kitsu.app/api/edge/anime/${encodeURIComponent(kitsuId)}`);
  if (!res.ok) throw new Error(`Kitsu answered ${res.status}`);
  const body = (await res.json()) as {
    data?: { attributes?: { titles?: Record<string, string | null>; canonicalTitle?: string; abbreviatedTitles?: string[] | null; startDate?: string | null } };
  };
  const a = body.data?.attributes;
  if (!a) return undefined;
  const names = [a.canonicalTitle, ...Object.values(a.titles ?? {}), ...(a.abbreviatedTitles ?? [])];
  return { names: names.filter((n): n is string => !!n), year: a.startDate?.slice(0, 4) || undefined };
}
