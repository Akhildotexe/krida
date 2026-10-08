import { cx } from "./ui";

export type Scores = { imdb?: number; tomatoes?: number; metacritic?: number; letterboxd?: number; mal?: number };
/** What a card knows about a title's public reception: MDBList's scores, else the catalog's own rating. */
export type ScoreSource = { scores?: Scores; rating?: number; ratingSource?: "tmdb"; anime?: boolean };
export type PublicScore = { key: string; label: string; short: string; value: string };

/**
 * Public scores in one order and one format everywhere: IMDb first (MyAnimeList for anime), then
 * Rotten Tomatoes, Metacritic and Letterboxd. Letterboxd is out of five, as on Letterboxd.
 */
export function publicScores({ scores = {}, rating, ratingSource, anime }: ScoreSource): PublicScore[] {
  const out: PublicScore[] = [];
  const imdb = scores.imdb ?? (ratingSource !== "tmdb" ? rating : undefined);
  const mal = scores.mal ? { key: "mal", label: "MyAnimeList", short: "MAL", value: scores.mal.toFixed(1) } : null;
  if (anime && mal) out.push(mal);
  if (imdb) out.push({ key: "imdb", label: "IMDb", short: "IMDb", value: imdb.toFixed(1) });
  if (scores.tomatoes) out.push({ key: "tomatoes", label: "Rotten Tomatoes", short: "RT", value: `${scores.tomatoes}%` });
  if (scores.metacritic) out.push({ key: "metacritic", label: "Metacritic", short: "MC", value: String(scores.metacritic) });
  if (scores.letterboxd) out.push({ key: "letterboxd", label: "Letterboxd", short: "LB", value: scores.letterboxd.toFixed(1) });
  if (!anime && mal) out.push(mal);
  if (!out.length && rating) out.push({ key: "tmdb", label: "TMDB", short: "TMDB", value: rating.toFixed(1) });
  return out;
}

/**
 * A card's scores, stacked in its corner over the artwork. Labelled by source so they never read as
 * your own score, which is on the rate button.
 */
export function ScoreStack({ source, max = 3, className }: { source: ScoreSource; max?: number; className?: string }) {
  const list = publicScores(source).slice(0, max);
  if (!list.length) return null;
  return (
    <ul className={cx("flex flex-col items-start gap-1", className)} aria-label="Ratings">
      {list.map((s) => (
        <li
          key={s.key}
          title={`${s.label} ${s.value}`}
          className="inline-flex items-baseline gap-1 rounded-full bg-black/65 px-2 py-0.5 text-caption leading-4 backdrop-blur-md"
        >
          <span className="text-fg-muted">{s.short}</span>
          <span className="font-semibold text-fg tabular-nums">{s.value}</span>
        </li>
      ))}
    </ul>
  );
}
