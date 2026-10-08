import { useMemo, type ReactNode } from "react";
import { Link } from "react-router";
import { useQuery } from "convex-helpers/react/cache/hooks";
import { ClockCounterClockwiseIcon, XIcon } from "@phosphor-icons/react";
import { api } from "../../../convex/_generated/api";
import { DECADES, decadeLabel, GENRES, LANGUAGES, languageName, type Tags } from "../../../convex/lib/tags";
import { useAuthed } from "../../lib/session";
import { art } from "../../lib/cinemeta";
import { Art } from "../artwork";
import { cx } from "../ui";
import { ART_FALLBACK, Delayed } from "./Results";

type Edit = (edit: (t: Tags) => Tags) => void;

/** One title per genre that everyone recognises from a single frame. Artwork comes from metahub, like every backdrop. */
const GENRE_ART: [genre: string, imdbId: string][] = [
  ["Action", "tt0468569"],
  ["Comedy", "tt0386676"],
  ["Horror", "tt7784604"],
  ["Sci-Fi", "tt0816692"],
  ["Romance", "tt5311514"],
  ["Thriller", "tt6751668"],
  ["Crime", "tt0903747"],
  ["Fantasy", "tt0944947"],
  ["Anime", "tt2560140"],
  ["Drama", "tt7660850"],
  ["Mystery", "tt5753856"],
  ["Documentary", "tt5491994"],
];

/** The languages the two of them watch in, written in their own script, each with a faint hue of its own. */
const LANGUAGE_TILES = [
  { code: "te", script: "తెలుగు", hue: 40 },
  { code: "hi", script: "हिन्दी", hue: 60 },
  { code: "ta", script: "தமிழ்", hue: 25 },
  { code: "ml", script: "മലയാളം", hue: 150 },
  { code: "ko", script: "한국어", hue: 250 },
  { code: "ja", script: "日本語", hue: 350 },
];

const toggleGenre = (g: string) => (t: Tags) => ({
  ...t,
  genres: t.genres.includes(g) ? t.genres.filter((x) => x !== g) : [...t.genres, g],
});
const toggleLanguage = (code: string) => (t: Tags) => ({ ...t, language: t.language === code ? undefined : code });
const toggleDecade = (from: number) => (t: Tags) => ({
  ...t,
  years: t.years?.from === from && t.years.to === from + 9 ? undefined : { from, to: from + 9 },
});

export function Chip({
  on,
  onClick,
  label,
  className,
  children,
}: {
  on?: boolean;
  onClick: () => void;
  label?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <button
      aria-label={label}
      onClick={onClick}
      className={cx(
        "press inline-flex h-11 shrink-0 items-center gap-2 rounded-full px-3.5 text-body font-medium md:h-9",
        on ? "bg-fg text-page" : "bg-white/6 text-fg-muted hover:bg-white/10 hover:text-fg",
        className,
      )}
    >
      {children}
    </button>
  );
}

/** Recent searches as one quiet line under the field. */
export function RecentLine({ recent, onPick, onClear }: { recent: string[]; onPick: (q: string) => void; onClear: () => void }) {
  if (recent.length === 0) return null;
  const link = "inline-flex h-11 shrink-0 items-center gap-1.5 rounded-full px-3 text-body hover:bg-white/6 hover:text-fg md:h-9";
  return (
    <div
      role="group"
      aria-label="Recent searches"
      className="-mx-4 flex max-w-5xl items-center overflow-x-auto px-4 scrollbar-none scroll-fade-x md:mx-0 md:px-2"
    >
      {recent.map((r) => (
        <button key={r} onClick={() => onPick(r)} className={cx(link, "max-w-64 text-fg-muted")}>
          <ClockCounterClockwiseIcon aria-hidden className="shrink-0 text-fg-faint" />
          <span className="truncate">{r}</span>
        </button>
      ))}
      <button onClick={onClear} aria-label="Clear recent searches" className={cx(link, "text-fg-faint")}>
        Clear
      </button>
    </div>
  );
}

/**
 * Before typing: genres and languages to tap, decades, and what's trending. Tapping writes the tag into
 * the search ("telugu" then "comedy" reads "telugu comedy"), exactly as if it were typed.
 */
export function BrowseAll({ onEdit }: { onEdit: Edit }) {
  return (
    <div className="flex flex-col gap-10">
      <section aria-labelledby="browse-genres" className="flex flex-col gap-3">
        <h2 id="browse-genres" className="text-title font-semibold">
          Browse by genre
        </h2>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {GENRE_ART.map(([genre, id]) => (
            <button
              key={genre}
              onClick={() => onEdit(toggleGenre(genre))}
              className="group/tile press-soft relative aspect-video overflow-hidden rounded-card text-left"
            >
              <Art
                src={art.background(id)}
                alt=""
                className={cx("absolute inset-0", ART_FALLBACK)}
                imgClassName="saturate-[.85] group-hover/tile:brightness-110"
              />
              <span aria-hidden className="absolute inset-0 bg-linear-200 from-transparent from-30% to-page/90" />
              <span aria-hidden className="absolute inset-0 rounded-[inherit] img-outline" />
              <span className="absolute right-3 bottom-2.5 left-3.5 truncate font-display text-title font-semibold text-fg">
                {genre}
              </span>
            </button>
          ))}
        </div>
      </section>

      <section aria-labelledby="browse-languages" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-baseline gap-x-3">
          <h2 id="browse-languages" className="text-title font-semibold">
            Languages
          </h2>
          <p className="text-body text-fg-faint">Tap two to mix them, like Telugu + Comedy</p>
        </div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {LANGUAGE_TILES.map(({ code, script, hue }) => (
            <button
              key={code}
              onClick={() => onEdit(toggleLanguage(code))}
              // Each language's hue is data, like a profile's: set inline over the surface token.
              style={{ backgroundImage: `radial-gradient(120% 90% at 100% 0%, oklch(0.5 0.08 ${hue} / 0.28), transparent 60%)` }}
              className="press-soft flex h-21 min-w-0 flex-col justify-between rounded-card bg-surface px-3.5 py-3 text-left shadow-raised hover:bg-raised"
            >
              <span lang={code} className="truncate text-display font-medium text-fg">
                {script}
              </span>
              <span className="text-caption text-fg-faint">{languageName(code)}</span>
            </button>
          ))}
        </div>
        <div role="group" aria-label="Decade" className="-mx-4 mt-1 flex gap-2 overflow-x-auto px-4 scrollbar-none md:mx-0 md:px-0">
          {DECADES.map((from) => (
            <Chip key={from} onClick={() => onEdit(toggleDecade(from))}>
              {decadeLabel(from)}
            </Chip>
          ))}
        </div>
      </section>

      <Trending />
    </div>
  );
}

/** TMDB's trending movies and shows, interleaved, as a short ranked list. */
function Trending() {
  const { token } = useAuthed();
  const home = useQuery(api.catalogs.rows, { token });
  const items = useMemo(() => {
    const rows = (home?.rows ?? []).filter((r) => r.key.startsWith("tmdb:trending:"));
    const out: (typeof rows)[number]["items"] = [];
    for (let i = 0; out.length < 10 && rows.some((r) => r.items[i]); i++)
      for (const row of rows) if (row.items[i] && out.length < 10 && !out.some((x) => x.id === row.items[i].id)) out.push(row.items[i]);
    return out;
  }, [home]);
  if (home && items.length === 0) return null;
  const list = "grid md:grid-flow-col md:grid-cols-2 md:grid-rows-5 md:gap-x-10";
  return (
    <section aria-labelledby="browse-trending" className="flex flex-col gap-3">
      <h2 id="browse-trending" className="text-title font-semibold">
        Trending this week
      </h2>
      {!home ? (
        <Delayed>
          <ul aria-hidden className={list}>
            {Array.from({ length: 10 }).map((_, i) => (
              <li key={i} className="flex h-18 items-center gap-3.5 border-b border-line">
                <span className="w-6 shrink-0" />
                <div className="skeleton aspect-2/3 w-10 shrink-0 rounded-[8px]" />
                <div className="skeleton h-4 w-1/2 rounded-full" />
              </li>
            ))}
          </ul>
        </Delayed>
      ) : (
        <ol className={list}>
          {items.map((item, i) => (
            <li key={item.id} className="border-b border-line">
              <Link
                to={`/title/${item.type}/${item.id}`}
                className="-mx-2 flex h-18 items-center gap-3.5 rounded-control px-2 hover:bg-white/6"
              >
                <span aria-hidden className="w-6 shrink-0 text-right font-display text-title text-fg-faint tabular-nums">
                  {i + 1}
                </span>
                <Art
                  src={item.poster ?? art.poster(item.id)}
                  alt=""
                  className={cx("aspect-2/3 w-10 shrink-0 rounded-[8px] img-outline", ART_FALLBACK)}
                />
                <span className="min-w-0">
                  <span className="block truncate font-medium text-fg" title={item.name}>
                    {item.name}
                  </span>
                  <span className="block truncate text-caption text-fg-faint">
                    {[item.year, item.type === "movie" ? "Movie" : "Show"].filter(Boolean).join(" · ")}
                  </span>
                </span>
              </Link>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

/**
 * While tags are in the search: each one as a chip that removes it, then one swipeable strip to add
 * more. Only one language and one decade apply, so tapping another swaps it.
 */
export function TagBar({ tags, onEdit }: { tags: Tags | null; onEdit: Edit }) {
  const active: { key: string; label: string; remove: (t: Tags) => Tags }[] = [];
  if (tags?.sort) active.push({ key: "sort", label: tags.sort === "best" ? "Best" : "New", remove: (t) => ({ ...t, sort: undefined }) });
  if (tags?.years) {
    const { from, to } = tags.years;
    active.push({ key: "years", label: from === to ? String(from) : decadeLabel(from), remove: (t) => ({ ...t, years: undefined }) });
  }
  if (tags?.language) active.push({ key: "language", label: languageName(tags.language), remove: toggleLanguage(tags.language) });
  for (const g of tags?.genres ?? []) active.push({ key: g, label: g, remove: toggleGenre(g) });

  const divider = <span aria-hidden className="mx-1 h-5 w-px shrink-0 self-center bg-line" />;
  return (
    <div className="flex flex-col gap-3">
      {active.length > 0 && (
        <div role="group" aria-label="Your tags" className="flex flex-wrap gap-2">
          {active.map((a) => (
            <Chip key={a.key} on onClick={() => onEdit(a.remove)} label={`Remove ${a.label}`} className="pr-2.5">
              {a.label}
              <XIcon aria-hidden weight="bold" className="text-page/60" />
            </Chip>
          ))}
        </div>
      )}
      <div
        role="group"
        aria-label="Add a tag"
        className="-mx-4 flex gap-2 overflow-x-auto px-4 scrollbar-none scroll-fade-x md:-mx-12 md:px-12"
      >
        {LANGUAGES.slice(0, 6)
          .filter((l) => l.code !== tags?.language)
          .map((l) => (
            <Chip key={l.code} onClick={() => onEdit(toggleLanguage(l.code))}>
              {l.name}
            </Chip>
          ))}
        {divider}
        {GENRES.filter((g) => !tags?.genres.includes(g.name)).map((g) => (
          <Chip key={g.name} onClick={() => onEdit(toggleGenre(g.name))}>
            {g.name}
          </Chip>
        ))}
        {divider}
        {DECADES.filter((from) => !(tags?.years?.from === from && tags.years.to === from + 9)).map((from) => (
          <Chip key={from} onClick={() => onEdit(toggleDecade(from))}>
            {decadeLabel(from)}
          </Chip>
        ))}
      </div>
    </div>
  );
}
