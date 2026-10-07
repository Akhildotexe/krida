import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import { useAction, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { ClockCounterClockwiseIcon, MagnifyingGlassIcon, XIcon } from "@phosphor-icons/react";
import { api } from "../../convex/_generated/api";
import { useAuthed } from "../lib/session";
import { art, searchAll, useAsync } from "../lib/cinemeta";
import { Art, PosterCard, StatusBadge } from "../components/artwork";
import { CardActions } from "../components/actions";
import { useSaved } from "../lib/mine";
import { Rail } from "../components/rail";
import { Button, cx, EmptyState, IconButton, Segmented } from "../components/ui";

const RECENT_KEY = "krida.recentSearches";
type Filter = "all" | "movie" | "series";
type Found = FunctionReturnType<typeof api.titles.search>;
type Browsed = FunctionReturnType<typeof api.titles.browse>;
type Result = Found["results"][number];

const GENRES = [
  "Action",
  "Comedy",
  "Drama",
  "Sci-Fi",
  "Thriller",
  "Horror",
  "Romance",
  "Crime",
  "Fantasy",
  "Mystery",
  "Animation",
  "Anime",
  "Documentary",
  "Family",
];

function useRecent() {
  const [recent, setRecent] = useState<string[]>(() => {
    try {
      return JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]");
    } catch {
      return [];
    }
  });
  const save = (next: string[]) => {
    setRecent(next);
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  };
  return {
    recent,
    add: (q: string) => save([q, ...recent.filter((r) => r.toLowerCase() !== q.toLowerCase())].slice(0, 8)),
    clear: () => save([]),
  };
}

// Going back to a search or a genre is instant.
const cache = new Map<string, Promise<unknown>>();
function remember<T>(key: string, load: () => Promise<T>): Promise<T> {
  let hit = cache.get(key) as Promise<T> | undefined;
  if (!hit) {
    hit = load();
    cache.set(key, hit);
    hit.catch(() => cache.delete(key));
  }
  return hit;
}

/** Search through Krida's server (TMDB, Cinemeta, Kitsu); straight to Cinemeta if the server can't answer. */
function useSearch(query: string) {
  const { token } = useAuthed();
  const run = useAction(api.titles.search);
  const key = query.length >= 2 ? `search:${query.toLowerCase()}` : null;
  return useAsync<Found>(key, () =>
    remember(key!, () =>
      run({ token, q: query })
        .then((found) => {
          if (found.results.length === 0 && !found.person && !found.genre && found.anime.length === 0) throw new Error("empty");
          return found;
        })
        .catch(async () => ({
          results: (await searchAll(query)).map((m) => ({ id: m.id, type: m.type, name: m.name, poster: m.poster, year: m.releaseInfo })),
          person: null,
          anime: [],
          genre: null,
        })),
    ),
  );
}

function useBrowse(genre: string | null, type: Filter) {
  const { token } = useAuthed();
  const run = useAction(api.titles.browse);
  const key = genre ? `browse:${genre}:${type}` : null;
  return useAsync<Browsed>(key, () =>
    remember(key!, () => run({ token, genre: genre!, type: type === "all" ? undefined : type })),
  );
}

export function Search() {
  const [params, setParams] = useSearchParams();
  const urlQuery = params.get("q") ?? "";
  const genre = params.get("genre");
  const [input, setInput] = useState(urlQuery);
  const [filter, setFilter] = useState<Filter>("all");
  const inputRef = useRef<HTMLInputElement>(null);
  const { recent, add, clear } = useRecent();

  // Keep the URL in step with typing, so back and refresh land on the same results.
  useEffect(() => {
    const q = input.trim();
    const t = setTimeout(() => {
      if (q !== urlQuery) setParams(q ? { q } : genre ? { genre } : {}, { replace: true });
    }, 300);
    return () => clearTimeout(t);
  }, [input, urlQuery, genre, setParams]);

  useEffect(() => {
    if (!urlQuery && !genre) inputRef.current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const query = urlQuery.trim();
  const found = useSearch(query);
  const results = found.data?.results;

  useEffect(() => {
    const d = found.data;
    if (query && d && (d.results.length > 0 || d.person || d.genre || d.anime.length)) add(query);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [found.data]);

  const filtered = useMemo(() => (results ?? []).filter((m) => filter === "all" || m.type === filter), [results, filter]);
  const counts = useMemo(
    () => ({
      movie: (results ?? []).filter((m) => m.type === "movie").length,
      series: (results ?? []).filter((m) => m.type === "series").length,
    }),
    [results],
  );

  return (
    <main className="flex flex-col gap-6 px-4 pt-20 pb-16 md:px-12 md:pt-24">
      <form
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          setParams(input.trim() ? { q: input.trim() } : {}, { replace: true });
          inputRef.current?.blur();
        }}
        className="flex h-14 w-full max-w-2xl items-center gap-3 rounded-full bg-white/8 pr-2 pl-5 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent"
      >
        <MagnifyingGlassIcon size={20} className="shrink-0 text-fg-muted" />
        <input
          ref={inputRef}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Movies, shows, people, genres"
          aria-label="Search movies, shows, people and genres"
          enterKeyHint="search"
          autoComplete="off"
          spellCheck={false}
          className="min-w-0 flex-1 bg-transparent text-subhead text-fg outline-none placeholder:text-fg-faint"
        />
        {input && (
          <IconButton
            type="button"
            label="Clear search"
            size="sm"
            onClick={() => {
              setInput("");
              inputRef.current?.focus();
            }}
          >
            <XIcon />
          </IconButton>
        )}
      </form>

      {query.length < 2 ? (
        <Browse genre={genre} onGenre={(g) => setParams(g ? { genre: g } : {}, { replace: false })} recent={recent} onRecent={setInput} onClearRecent={clear} />
      ) : (
        <>
          {(results?.length ?? 0) > 0 && (
            <Segmented
              label="Filter results"
              value={filter}
              onChange={setFilter}
              options={[
                { value: "all", label: "All", count: results!.length },
                { value: "movie", label: "Movies", count: counts.movie },
                { value: "series", label: "Shows", count: counts.series },
              ]}
            />
          )}
          {found.error ? (
            <EmptyState
              title="Search isn’t answering"
              description="Neither TMDB nor Cinemeta responded. Check your connection and try again."
              action={<Button onClick={() => setParams({ q: query })}>Try again</Button>}
            />
          ) : found.loading || !found.data ? (
            <ResultsSkeleton />
          ) : filtered.length === 0 && !found.data.person && !found.data.genre && found.data.anime.length === 0 ? (
            <EmptyState
              title={`No results for “${query}”`}
              description={
                filter !== "all" && (results?.length ?? 0) > 0
                  ? `There are ${results!.length} results in other types.`
                  : "Check the spelling, or try fewer words."
              }
              action={filter !== "all" ? <Button onClick={() => setFilter("all")}>Show all results</Button> : undefined}
            />
          ) : (
            <Found data={found.data} filtered={filtered} filter={filter} />
          )}
        </>
      )}
    </main>
  );
}

/** Search results: the genre and the person you meant first, anime seasons, then every title. */
function Found({ data, filtered, filter }: { data: Found; filtered: Result[]; filter: Filter }) {
  const { person, genre, anime } = data;
  const all = filter === "all";
  return (
    <>
      {genre && all && (
        <FullBleed>
          <Rail title={genre.title}>
            {genre.results.map((m) => (
              <ResultCard key={m.id} item={m} />
            ))}
          </Rail>
        </FullBleed>
      )}
      {person && all && (
        <FullBleed>
          <Rail
            title={
              <span className="flex items-center gap-3">
                <Art src={person.photo} alt="" className="size-10 shrink-0 rounded-full img-outline" imgClassName="object-[center_20%]" />
                <span className="min-w-0">
                  <span className="block truncate">{person.name}</span>
                  <span className="block text-body font-normal text-fg-muted">{person.role}</span>
                </span>
              </span>
            }
          >
            {person.titles.map((m) => (
              <ResultCard key={m.id} item={m} />
            ))}
          </Rail>
        </FullBleed>
      )}
      {anime.length > 0 && all && (
        <FullBleed>
          <Rail title="Anime">
            {anime.map((m) => (
              <ResultCard key={m.id} item={m} />
            ))}
          </Rail>
        </FullBleed>
      )}
      {filtered.length > 0 && (
        <section className="flex flex-col gap-3">
          {all && (person || genre || anime.length > 0) && <h2 className="text-title font-semibold">Titles</h2>}
          <ResultsGrid items={filtered} />
        </section>
      )}
    </>
  );
}

/** Nothing typed: genres to browse, recent searches, and what's trending. */
function Browse({
  genre,
  onGenre,
  recent,
  onRecent,
  onClearRecent,
}: {
  genre: string | null;
  onGenre: (genre: string | null) => void;
  recent: string[];
  onRecent: (q: string) => void;
  onClearRecent: () => void;
}) {
  const { token } = useAuthed();
  const [type, setType] = useState<Filter>("all");
  const browsed = useBrowse(genre, genre === "Anime" ? "all" : type);
  const home = useQuery(api.catalogs.home, genre ? "skip" : { token });
  const trending = (home?.rows ?? []).filter((r) => r.key.startsWith("tmdb:trending:"));

  return (
    <>
      <div role="list" aria-label="Browse by genre" className="flex flex-wrap gap-2">
        {GENRES.map((g) => {
          const on = g === genre;
          return (
            <button
              key={g}
              role="listitem"
              aria-pressed={on}
              onClick={() => onGenre(on ? null : g)}
              className={cx(
                "h-9 rounded-full px-4 text-body font-medium",
                on ? "bg-fg text-page" : "bg-white/8 text-fg-muted hover:bg-white/12 hover:text-fg",
              )}
            >
              {g}
            </button>
          );
        })}
      </div>

      {genre ? (
        <section className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-title font-semibold">{browsed.data?.title ?? genre}</h2>
            {genre !== "Anime" && (
              <Segmented
                label="Movies or shows"
                value={type}
                onChange={setType}
                options={[
                  { value: "all", label: "All" },
                  { value: "movie", label: "Movies" },
                  { value: "series", label: "Shows" },
                ]}
              />
            )}
          </div>
          {browsed.error ? (
            <EmptyState title="Couldn’t load this genre" description="TMDB didn’t answer. Try again in a moment." />
          ) : !browsed.data ? (
            <ResultsSkeleton />
          ) : browsed.data.results.length === 0 ? (
            <EmptyState title={`Nothing in ${genre} for that type`} description="Try All, or another genre." />
          ) : (
            <ResultsGrid items={browsed.data.results} />
          )}
        </section>
      ) : (
        <>
          {recent.length > 0 && (
            <section className="flex max-w-2xl flex-col gap-2">
              <div className="flex items-center justify-between">
                <h2 className="text-body font-medium text-fg-muted">Recent searches</h2>
                <Button variant="ghost" className="h-8 px-3" onClick={onClearRecent}>
                  Clear
                </Button>
              </div>
              <ul className="flex flex-col">
                {recent.map((r) => (
                  <li key={r}>
                    <button
                      onClick={() => onRecent(r)}
                      className="flex h-11 w-full items-center gap-3 rounded-control px-3 text-left text-subhead text-fg-muted hover:bg-white/6 hover:text-fg"
                    >
                      <ClockCounterClockwiseIcon size={18} className="shrink-0 text-fg-faint" />
                      <span className="truncate">{r}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {trending.map((row) => (
            <FullBleed key={row.key}>
              <Rail title={row.title}>
                {row.items.map((item) => (
                  <PosterCard
                    key={item.id}
                    to={`/title/${item.type}/${item.id}`}
                    poster={item.poster ?? art.poster(item.id)}
                    title={item.name}
                    subtitle={item.year}
                    actions={<CardActions item={item} />}
                  />
                ))}
              </Rail>
            </FullBleed>
          ))}
        </>
      )}
    </>
  );
}

/** Rails bring their own page padding. */
const FullBleed = ({ children }: { children: React.ReactNode }) => <div className="-mx-4 md:-mx-12">{children}</div>;

const grid = "grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 xl:grid-cols-7";

function ResultCard({ item: m }: { item: Result }) {
  // Results don't update on their own, so My list, which can change from this card, is read live.
  const saved = useSaved(m.id);
  const status =
    saved === undefined || (m.status && m.status !== "saved" && m.status !== "planned")
      ? m.status
      : saved
        ? "saved"
        : m.status === "planned"
          ? "planned"
          : undefined;
  return (
    <PosterCard
      to={`/title/${m.type}/${m.id}`}
      poster={m.poster}
      title={m.name}
      subtitle={[m.year, m.type === "movie" ? "Movie" : "Show"].filter(Boolean).join(" · ")}
      badge={status ? <StatusBadge status={status} /> : undefined}
      progress={m.progress}
      actions={<CardActions item={m} />}
    />
  );
}

function ResultsGrid({ items }: { items: Result[] }) {
  return (
    <ul className={grid}>
      {items.map((m, i) => (
        <li key={`${m.type}:${m.id}`} className="rise-in" style={{ ["--i" as string]: Math.min(i, 10) }}>
          <ResultCard item={m} />
        </li>
      ))}
    </ul>
  );
}

function ResultsSkeleton() {
  // Shown only if the wait is long enough to notice.
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setVisible(true), 300);
    return () => clearTimeout(t);
  }, []);
  return (
    <ul className={cx(grid, !visible && "invisible")} aria-hidden>
      {Array.from({ length: 14 }).map((_, i) => (
        <li key={i} className="flex flex-col gap-2">
          <div className="skeleton aspect-2/3 rounded-card" />
          <div className="skeleton h-4 w-3/4 rounded-full" />
        </li>
      ))}
    </ul>
  );
}
