import { tmdb, type TmdbItem } from "../../shared/tmdb";

/**
 * What TMDB has for an IMDb id, or null when TMDB answers that it has nothing. A request that fails says nothing about
 * the title, so it's tried again and then throws: a network blip must never read as "this title doesn't exist".
 */
export async function findById(id: string, wait = (ms: number) => new Promise((done) => setTimeout(done, ms))): Promise<{ movie?: TmdbItem; series?: TmdbItem } | null> {
  const ATTEMPTS = 4;
  for (let attempt = 1; ; attempt++) {
    try {
      const body = await tmdb<{ movie_results: TmdbItem[]; tv_results: TmdbItem[] }>(`/find/${id}`, { external_source: "imdb_id" });
      const [movie, series] = [body.movie_results[0], body.tv_results[0]];
      return movie || series ? { movie, series } : null;
    } catch (error) {
      if (attempt >= ATTEMPTS) throw new Error(`TMDB didn't answer for ${id} after ${ATTEMPTS} tries: ${error instanceof Error ? `${error.message} ${String(error.cause ?? "")}` : error}`);
      console.warn(`[picks] retrying ${id}: ${error instanceof Error ? `${error.message} ${String(error.cause ?? "")}` : error}`);
      await wait(attempt * 1000);
    }
  }
}
