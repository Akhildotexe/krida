// The one command Claude may run during a picks run: looks titles up by name, so a pick is a title that exists and has
// its real id. Run from the taste repo as ./lookup "Heat (1995)" "Frieren (2023)".
import { mapLimit, tmdb, type TmdbItem, type TmdbType } from "../../shared/tmdb.ts";
import { imdbForTmdb, ratingsFor, scoresFrom } from "../../server/titles.ts";
import { genreNames, tmdbImage, yearOf } from "../../shared/tmdb.ts";

const parse = (query: string) => {
  const m = /^(.*?)\s*\((\d{4})\)\s*$/.exec(query);
  return m ? { name: m[1]!, year: m[2]! } : { name: query, year: undefined };
};

async function lookup(query: string) {
  const { name, year } = parse(query);
  const { results } = await tmdb<{ results: (TmdbItem & { media_type?: string })[] }>("/search/multi", { query: name, include_adult: "false" });
  const close = (r: TmdbItem) => !year || Math.abs(Number(yearOf(r)) - Number(year)) <= 1;
  const hits = results.filter((r) => (r.media_type === "movie" || r.media_type === "tv") && close(r)).slice(0, 3);
  const ids = await imdbForTmdb(hits.map((r) => ({ tmdbId: r.id, tmdbType: r.media_type as TmdbType })));
  const found = hits.flatMap((r) => {
    const id = ids.get(`${r.media_type}:${r.id}`);
    return id ? [{ r, id, type: r.media_type === "movie" ? ("movie" as const) : ("series" as const) }] : [];
  });
  const { ratings } = await ratingsFor(found, 1);
  return {
    query,
    matches: found.map(({ r, id, type }) => ({
      id, type, name: r.title ?? r.name, year: yearOf(r), lang: r.original_language, genres: genreNames(r.genre_ids),
      votes: r.vote_count, scores: scoresFrom(ratings.get(id)), synopsis: r.overview?.slice(0, 300), poster: tmdbImage(r.poster_path, "w342"),
    })),
  };
}

const answers = await mapLimit(process.argv.slice(2), 6, (q) => lookup(q).catch((error) => ({ query: q, matches: [], error: String(error) })));
for (const a of answers) console.log(JSON.stringify(a));
