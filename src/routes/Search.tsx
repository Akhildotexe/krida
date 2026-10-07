import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import { ClockCounterClockwiseIcon, MagnifyingGlassIcon, XIcon } from "@phosphor-icons/react";
import { searchAll, useAsync, type MetaPreview } from "../lib/cinemeta";
import { PosterCard, TypeBadge } from "../components/artwork";
import { Button, cx, EmptyState, IconButton, Segmented } from "../components/ui";

const RECENT_KEY = "krida.recentSearches";
type Filter = "all" | "movie" | "series";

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
    }, 250);
    return () => clearTimeout(t);
  }, [input, urlQuery, setParams]);

  useEffect(() => {
    if (!urlQuery) inputRef.current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const query = urlQuery.trim();
  const results = useAsync(query.length >= 2 ? `search:${query.toLowerCase()}` : null, () => searchAll(query));

  useEffect(() => {
    if (results.data && results.data.length > 0 && query) add(query);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [results.data]);

  const filtered = useMemo(
    () => (results.data ?? []).filter((m) => filter === "all" || m.type === filter),
    [results.data, filter],
  );
  const counts = useMemo(
    () => ({
      movie: (results.data ?? []).filter((m) => m.type === "movie").length,
      series: (results.data ?? []).filter((m) => m.type === "series").length,
    }),
    [results.data],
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
          placeholder="Movies and shows"
          aria-label="Search movies and shows"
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

      {query.length >= 2 && (results.data?.length ?? 0) > 0 && (
        <Segmented
          label="Filter results"
          value={filter}
          onChange={setFilter}
          options={[
            { value: "all", label: "All", count: results.data!.length },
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
            title="Search for any movie or show"
            description="Type a title. Results come from Cinemeta, the same catalog Stremio uses."
          />
        )
      ) : results.error ? (
        <EmptyState
          title="Search isn’t answering"
          description="Cinemeta didn’t respond. Check your connection and try again."
          action={<Button onClick={() => setParams({ q: query })}>Try again</Button>}
        />
      ) : results.loading ? (
        <ResultsSkeleton />
      ) : filtered.length === 0 ? (
        <EmptyState
          title={`No results for “${query}”`}
          description={
            filter !== "all" && (results.data?.length ?? 0) > 0
              ? `There are ${results.data!.length} results in other types.`
              : "Check the spelling, or try fewer words."
          }
          action={filter !== "all" ? <Button onClick={() => setFilter("all")}>Show all results</Button> : undefined}
        />
      ) : (
        <ResultsGrid items={filtered} />
      )}
    </main>
  );
}

const grid = "grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 xl:grid-cols-7";

function ResultsGrid({ items }: { items: MetaPreview[] }) {
  return (
    <ul className={grid}>
      {items.map((m, i) => (
        <li key={`${m.type}:${m.id}`} className="rise-in" style={{ ["--i" as string]: Math.min(i, 10) }}>
          <PosterCard
            to={`/title/${m.type}/${m.id}`}
            poster={m.poster}
            title={m.name}
            subtitle={m.releaseInfo}
            badge={<TypeBadge type={m.type} />}
          />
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
