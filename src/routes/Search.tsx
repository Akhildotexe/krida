import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import { useAction } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { ClockCounterClockwiseIcon, MagnifyingGlassIcon, XIcon } from "@phosphor-icons/react";
import { api } from "../../convex/_generated/api";
import { useAuthed } from "../lib/session";
import { searchAll, useAsync } from "../lib/cinemeta";
import { Art, PosterCard, StatusBadge } from "../components/artwork";
import { Rail } from "../components/rail";
import { Button, cx, EmptyState, IconButton, Segmented } from "../components/ui";

const RECENT_KEY = "krida.recentSearches";
type Filter = "all" | "movie" | "series";
type Found = FunctionReturnType<typeof api.titles.search>;
type Result = Found["results"][number];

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

// Going back to a search is instant.
const searchCache = new Map<string, Promise<Found>>();

/** TMDB search through Krida's server (it knows people and forgives typos); Cinemeta if that fails. */
function useSearch(query: string) {
  const { token } = useAuthed();
  const run = useAction(api.titles.search);
  const key = query.length >= 2 ? `tmdb:${query.toLowerCase()}` : null;
  return useAsync<Found>(key, () => {
    let hit = searchCache.get(key!);
    if (!hit) {
      hit = run({ token, q: query })
        .then((found) => {
          if (found.results.length === 0 && !found.person) throw new Error("empty");
          return found;
        })
        .catch(async () => ({
          results: (await searchAll(query)).map((m) => ({
            id: m.id,
            type: m.type,
            name: m.name,
            poster: m.poster,
            year: m.releaseInfo,
          })),
          person: null,
        }));
      searchCache.set(key!, hit);
      hit.catch(() => searchCache.delete(key!));
    }
    return hit;
  });
}

export function Search() {
  const [params, setParams] = useSearchParams();
  const urlQuery = params.get("q") ?? "";
  const [input, setInput] = useState(urlQuery);
  const [filter, setFilter] = useState<Filter>("all");
  const inputRef = useRef<HTMLInputElement>(null);
  const { recent, add, clear } = useRecent();

  // Keep the URL in step with typing, so back and refresh land on the same results.
  useEffect(() => {
    const q = input.trim();
    const t = setTimeout(() => {
      if (q !== urlQuery) setParams(q ? { q } : {}, { replace: true });
    }, 300);
    return () => clearTimeout(t);
  }, [input, urlQuery, setParams]);

  useEffect(() => {
    if (!urlQuery) inputRef.current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const query = urlQuery.trim();
  const found = useSearch(query);
  const results = found.data?.results;
  const person = found.data?.person ?? null;

  useEffect(() => {
    if (query && ((results?.length ?? 0) > 0 || person)) add(query);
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
          placeholder="Movies, shows and people"
          aria-label="Search movies, shows and people"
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

      {query.length >= 2 && (results?.length ?? 0) > 0 && (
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

      {query.length < 2 ? (
        recent.length > 0 ? (
          <section className="flex max-w-2xl flex-col gap-2">
            <div className="flex items-center justify-between">
              <h2 className="text-body font-medium text-fg-muted">Recent searches</h2>
              <Button variant="ghost" className="h-8 px-3" onClick={clear}>
                Clear
              </Button>
            </div>
            <ul className="flex flex-col">
              {recent.map((r) => (
                <li key={r}>
                  <button
                    onClick={() => setInput(r)}
                    className="flex h-11 w-full items-center gap-3 rounded-control px-3 text-left text-subhead text-fg-muted hover:bg-white/6 hover:text-fg"
                  >
                    <ClockCounterClockwiseIcon size={18} className="shrink-0 text-fg-faint" />
                    <span className="truncate">{r}</span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ) : (
          <EmptyState
            icon={<MagnifyingGlassIcon />}
            title="Search for any movie, show or person"
            description="Type a title, or an actor or director to see what they’re known for."
          />
        )
      ) : found.error ? (
        <EmptyState
          title="Search isn’t answering"
          description="Neither TMDB nor Cinemeta responded. Check your connection and try again."
          action={<Button onClick={() => setParams({ q: query })}>Try again</Button>}
        />
      ) : found.loading ? (
        <ResultsSkeleton />
      ) : filtered.length === 0 && !person ? (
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
        <>
          {person && filter === "all" && (
            <div className="-mx-4 md:-mx-12">
              <Rail
                title={
                  <span className="flex items-center gap-3">
                    <Art
                      src={person.photo}
                      alt=""
                      className="size-10 shrink-0 rounded-full img-outline"
                      imgClassName="object-[center_20%]"
                    />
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
            </div>
          )}
          {filtered.length > 0 && (
            <section className="flex flex-col gap-3">
              {person && filter === "all" && <h2 className="text-title font-semibold">Titles</h2>}
              <ResultsGrid items={filtered} />
            </section>
          )}
        </>
      )}
    </main>
  );
}

const grid = "grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 xl:grid-cols-7";

function ResultCard({ item: m }: { item: Result }) {
  const kind = m.type === "movie" ? "Movie" : "Show";
  return (
    <PosterCard
      to={`/title/${m.type}/${m.id}`}
      poster={m.poster}
      title={m.name}
      subtitle={[m.year, kind].filter(Boolean).join(" · ")}
      badge={m.status ? <StatusBadge status={m.status} /> : undefined}
      progress={m.progress}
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
