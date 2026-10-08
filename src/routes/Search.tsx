import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import { useAction } from "convex/react";
import { MagnifyingGlassIcon, XIcon } from "@phosphor-icons/react";
import { api } from "../../convex/_generated/api";
import { formatTags, GENRES, looksLikeTags, parseTags, tagsTitle, type Tags } from "../../convex/lib/tags";
import { useAuthed } from "../lib/session";
import { searchAll, useAsync } from "../lib/cinemeta";
import { Button, cx, EmptyState, IconButton, Kbd, Segmented } from "../components/ui";
import { BrowseAll, RecentLine, TagBar } from "../components/search/Browse";
import {
  BestMatch,
  Delayed,
  PersonRail,
  ResultsGrid,
  ResultsSkeleton,
  TitleRail,
  type Found,
  type Result,
} from "../components/search/Results";
import { alsoMatching, pickTopResult } from "../components/search/topResult";
import { keepLoading } from "../components/search/paging";

const RECENT_KEY = "krida.recentSearches";
type Filter = "all" | "movie" | "series";
const NO_BATCHES: Result[][] = [];

function useRecent() {
  const [recent, setRecent] = useState<string[]>(() => {
    try {
      return JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]");
    } catch {
      return [];
    }
  });
  useEffect(() => localStorage.setItem(RECENT_KEY, JSON.stringify(recent)), [recent]);
  // Searching the latest query again (Back, a refresh) leaves the list as it is.
  const add = useCallback((q: string) => setRecent((list) =>
    list[0]?.toLowerCase() === q.toLowerCase() ? list : [q, ...list.filter((r) => r.toLowerCase() !== q.toLowerCase())].slice(0, 8)), []);
  const clear = useCallback(() => setRecent([]), []);
  return { recent, add, clear };
}

// Going back to a recent search is instant, with every page it had loaded. Statuses on the cards are
// live (useWatchStatus), so a cached search never shows an old one.
const CACHED_QUERIES = 20;
const cache = new Map<string, Promise<Found>>();
function cachePut(key: string, value: Promise<Found>) {
  cache.delete(key);
  cache.set(key, value);
  for (const oldest of cache.keys()) {
    if (cache.size <= CACHED_QUERIES) break;
    cache.delete(oldest);
  }
}
function remember(key: string, load: () => Promise<Found>): Promise<Found> {
  let hit = cache.get(key);
  if (!hit) {
    const loading = load();
    loading.catch(() => cache.get(key) === loading && cache.delete(key));
    hit = loading;
  }
  cachePut(key, hit);
  return hit;
}

/** Search through Krida's server (TMDB, Cinemeta, Kitsu); straight to Cinemeta if the server can't answer. */
function useSearch(query: string) {
  const { token } = useAuthed();
  const run = useAction(api.titles.search);
  const runPage = useAction(api.titles.searchPage);
  const [attempt, setAttempt] = useState(0);
  const key = query.length >= 2 ? `search:${token}:${query.toLowerCase()}:${attempt}` : null;
  const state = useAsync<Found>(key, () =>
    remember(key!, () =>
      run({ token, q: query })
        .then((found) => {
          if (parseTags(query) && !found.tags) throw new Error("Tag search is unavailable");
          return found;
        })
        .catch(async (error: unknown) => {
          // Cinemeta searches names, so it cannot recover a language/genre discovery request.
          if (parseTags(query)) throw error;
          return {
            results: (await searchAll(query)).map((m) => ({ id: m.id, type: m.type, name: m.name, poster: m.poster, year: m.releaseInfo })),
            person: null,
            anime: [],
            genre: null,
          };
        }),
    ),
  );
  // `batches` holds what each later batch added, newest last, so auto-loading can tell when they stop adding anything.
  const [more, setMore] = useState<{ key: string | null; data?: Found; batches: Result[][]; loading: boolean; error?: Error }>({
    key: null,
    batches: [],
    loading: false,
  });
  const lifetime = useRef({ active: true });
  const pending = useRef<object | null>(null);
  useEffect(() => {
    const session = { active: true };
    lifetime.current = session;
    pending.current = null;
    return () => { session.active = false; };
  }, [key]);
  const data = more.key === key && more.data ? more.data : state.data;
  const batches = more.key === key ? more.batches : NO_BATCHES;
  const loadingMore = more.key === key && more.loading;
  const moreError = more.key === key ? more.error : undefined;
  const loadMore = useCallback(async () => {
    if (!key || !data?.nextCursor || pending.current) return;
    const session = lifetime.current;
    const request = {};
    pending.current = request;
    setMore({ key, data, batches, loading: true });
    try {
      const batch = await runPage({ token, q: query, cursor: data.nextCursor });
      if (!session.active) return;
      const seen = new Set([
        ...(data.genre?.results ?? []), ...data.results, ...(data.person?.titles ?? []), ...data.anime,
      ].map((r) => `${r.type}:${r.id}`));
      const added = batch.results.filter((r) => {
        const id = `${r.type}:${r.id}`;
        if (seen.has(id)) return false;
        seen.add(id);
        return true;
      });
      const next: Found = {
        ...data, nextCursor: batch.nextCursor,
        ...(data.tags
          ? { genre: { title: tagsTitle(data.tags), results: [...(data.genre?.results ?? []), ...added] } }
          : { results: [...data.results, ...added] }),
      };
      cachePut(key, Promise.resolve(next));
      setMore({ key, data: next, batches: [...batches, added], loading: false });
    } catch (error) {
      if (session.active) setMore({ key, data, batches, loading: false, error: error instanceof Error ? error : new Error("Couldn't load more titles") });
    } finally {
      if (pending.current === request) pending.current = null;
    }
  }, [key, data, batches, runPage, token, query]);
  return { ...state, data, batches, loadingMore, moreError, loadMore, hasMore: !!data?.nextCursor, retry: () => setAttempt((n) => n + 1) };
}
type SearchState = ReturnType<typeof useSearch>;

/** Focus the search with "/" from anywhere on the page, unless someone is typing somewhere else. */
function useSlashToFocus(input: React.RefObject<HTMLInputElement | null>) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return;
      const target = e.target instanceof HTMLElement ? e.target : null;
      if (target?.closest("input, textarea, select, [contenteditable]") || document.querySelector("dialog[open]")) return;
      e.preventDefault();
      input.current?.focus();
      input.current?.select();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [input]);
}

/** The URL for a query; the Movies/Shows filter stays as it was. */
const paramsFor = (q: string) => (current: URLSearchParams): Record<string, string> => {
  const type = current.get("type");
  return q ? { q, ...(type ? { type } : {}) } : {};
};

export function Search() {
  const [params, setParams] = useSearchParams();
  // Genre links from before tags (?genre=Comedy) read as the same tag.
  const urlQuery = params.get("q") ?? params.get("genre")?.toLowerCase() ?? "";
  // In the URL like the query, so Back and refresh keep it.
  const typeParam = params.get("type");
  const filter: Filter = typeParam === "movie" || typeParam === "series" ? typeParam : "all";
  const [input, setInput] = useState(urlQuery);
  const inputRef = useRef<HTMLInputElement>(null);
  const { recent, add, clear } = useRecent();
  useSlashToFocus(inputRef);

  // A URL update from our own typing must keep the draft's trailing space.
  useEffect(() => setInput((draft) => draft.trim() === urlQuery ? draft : urlQuery), [urlQuery]);

  // Keep the URL in step with typing, so back and refresh land on the same results.
  useEffect(() => {
    const q = input.trim();
    const t = setTimeout(() => {
      if (q !== urlQuery) setParams(paramsFor(q), { replace: true });
    }, 300);
    return () => clearTimeout(t);
  }, [input, urlQuery, setParams]);

  useEffect(() => {
    if (!urlQuery) inputRef.current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const query = urlQuery.trim();
  const browsing = query.length < 2;
  const tags = useMemo(() => parseTags(query), [query]);
  const found = useSearch(query);

  // Once per query, when its first results arrive; later pages don't touch the list.
  const d = found.data;
  const answered = !!d && (d.results.length > 0 || !!d.person || !!d.genre || d.anime.length > 0);
  useEffect(() => {
    if (query && answered) add(query);
  }, [query, answered, add]);

  /** Tiles, chips and the Movies/Shows switch rewrite the query, so typing and tapping are one system. */
  const setQuery = (q: string) => {
    setInput(q);
    setParams(paramsFor(q));
  };
  const setFilter = (type: Filter) =>
    setParams((p) => {
      const next = new URLSearchParams(p);
      if (type === "all") next.delete("type");
      else next.set("type", type);
      return next;
    }, { replace: true });
  const typedTags = parseTags(input);
  const editTags = (edit: (t: Tags) => Tags) => setQuery(formatTags(edit(typedTags ?? { genres: [] })));
  const visible = useCallback((r: Result) => filter === "all" || r.type === filter, [filter]);

  return (
    <main className="flex flex-col gap-8 px-4 pt-20 pb-16 md:px-12 md:pt-24">
      <h1 className="sr-only">Search</h1>
      <div className="flex flex-col gap-3">
        <form
          role="search"
          onSubmit={(e) => {
            e.preventDefault();
            setParams(paramsFor(input.trim()), { replace: true });
            inputRef.current?.blur();
          }}
          className={cx(
            "group/search flex h-15 w-full max-w-5xl items-center gap-3 rounded-full bg-surface pr-2 pl-5 shadow-raised",
            // The field is focused on arrival, so its focus is a lighter fill and edge, not a gold ring.
            // The transparent outline still paints in forced-colors mode.
            "outline-2 outline-transparent focus-within:bg-raised focus-within:ring-1 focus-within:ring-white/25",
          )}
        >
          <MagnifyingGlassIcon size={20} className="shrink-0 text-fg-muted" />
          <input
            ref={inputRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Movies, shows, people, or “telugu comedy”"
            aria-label="Search titles, people, genres and languages"
            aria-keyshortcuts="/"
            enterKeyHint="search"
            autoComplete="off"
            spellCheck={false}
            className="min-w-0 flex-1 bg-transparent text-subhead text-fg outline-hidden placeholder:text-fg-faint"
          />
          {input ? (
            <IconButton
              type="button"
              label="Clear search"
              size="sm"
              onClick={() => {
                setQuery("");
                inputRef.current?.focus();
              }}
            >
              <XIcon />
            </IconButton>
          ) : (
            // A hint for keyboards only: gone on touch screens and once the field has focus.
            <span aria-hidden className="mr-3 pointer-coarse:hidden group-focus-within/search:hidden">
              <Kbd>/</Kbd>
            </span>
          )}
        </form>
        {!input.trim() ? (
          <RecentLine recent={recent} onPick={setQuery} onClear={clear} />
        ) : (
          !browsing && looksLikeTags(input) && <TagBar tags={typedTags} onEdit={editTags} />
        )}
      </div>

      {browsing ? (
        <BrowseAll onEdit={editTags} />
      ) : tags ? (
        <TagResults
          tags={tags}
          found={found}
          onType={(type) => setQuery(formatTags({ ...tags, type: type === "all" ? undefined : type }))}
        />
      ) : (
        <TitleResults query={query} found={found} filter={filter} onFilter={setFilter} />
      )}
      {!browsing && found.data && !found.loading && !found.error && <SearchMore found={found} visible={tags ? undefined : visible} />}
    </main>
  );
}

/** What a tag query found: a heading that says what Krida understood, Movies or Shows, and the grid. */
function TagResults({ tags, found, onType }: { tags: Tags; found: SearchState; onType: (type: Filter) => void }) {
  const items = found.data?.genre?.results;
  // A title that is also named like the tags ("Scary Movie") comes first, in a row of its own. Only
  // from Krida's server: the Cinemeta fallback matches loosely.
  const named = found.data?.tags ? found.data.results : [];
  const order = tags.sort === "best" ? "Highest rated first" : tags.sort === "new" ? "Out in the last 18 months" : "Most popular first";
  return (
    <>
      {named.length > 0 && <TitleRail title="Titles with this name" items={named} />}
      <section className="flex flex-col gap-5">
        <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
          <div className="flex min-w-0 flex-col gap-1">
            <h2 className="text-title font-semibold md:text-display">{tagsTitle(tags)}</h2>
            <p role="status" className="h-5 text-body text-fg-muted">
              {found.error ? "" : found.loading ? "Finding them on TMDB…" : order}
            </p>
          </div>
          <Segmented
            label="Movies or shows"
            value={tags.type ?? "all"}
            onChange={onType}
            options={[
              { value: "all", label: "All" },
              { value: "movie", label: "Movies" },
              { value: "series", label: "Shows" },
            ]}
          />
        </div>
        {found.error ? (
          <EmptyState
            title="Couldn’t load these"
            description="TMDB didn’t answer. Try again in a moment."
            action={<Button onClick={found.retry}>Try again</Button>}
          />
        ) : found.loading || !found.data ? (
          <ResultsSkeleton />
        ) : !items?.length && !found.hasMore ? (
          <EmptyState
            title={`Nothing for “${formatTags(tags)}”`}
            description={
              tags.type === "series" && tags.genres.some((g) => GENRES.find((x) => x.name === g)?.movieOnly)
                ? "TMDB doesn’t sort shows into that genre. Try movies."
                : "That mix is too narrow. Remove a tag and try again."
            }
            action={tags.type ? <Button onClick={() => onType("all")}>Show movies and shows</Button> : undefined}
          />
        ) : (
          <ResultsGrid items={items ?? []} />
        )}
      </section>
    </>
  );
}

/**
 * Title search results. When the search names one title it leads, with what else matches beside it;
 * a broad search is a plain grid, with the person you meant and anime seasons in rows above it.
 */
function TitleResults({
  query,
  found,
  filter,
  onFilter,
}: {
  query: string;
  found: SearchState;
  filter: Filter;
  onFilter: (filter: Filter) => void;
}) {
  const results = found.data?.results;
  const counts = useMemo(
    () => ({
      movie: (results ?? []).filter((m) => m.type === "movie").length,
      series: (results ?? []).filter((m) => m.type === "series").length,
    }),
    [results],
  );
  return (
    <section className="flex flex-col gap-8">
      {/* Held at the filter's height, so results don't move when it arrives. */}
      <div className="flex h-9 items-center">
        {results?.length ? (
          <Segmented
            label="Filter results"
            value={filter}
            onChange={onFilter}
            options={[
              { value: "all", label: "All", count: found.hasMore ? undefined : results.length },
              { value: "movie", label: "Movies", count: found.hasMore ? undefined : counts.movie },
              { value: "series", label: "Shows", count: found.hasMore ? undefined : counts.series },
            ]}
          />
        ) : (
          found.loading && (
            <Delayed>
              <p role="status" className="text-body text-fg-muted">
                Searching TMDB and Cinemeta…
              </p>
            </Delayed>
          )
        )}
      </div>
      {found.error ? (
        <EmptyState
          title="Search isn’t answering"
          description="Neither TMDB nor Cinemeta responded. Check your connection and try again."
          action={<Button onClick={found.retry}>Try again</Button>}
        />
      ) : found.loading || !found.data ? (
        <ResultsSkeleton />
      ) : (
        <TitleMatches query={query} data={found.data} filter={filter} hasMore={found.hasMore} onFilter={onFilter} />
      )}
    </section>
  );
}

function TitleMatches({
  query,
  data,
  filter,
  hasMore,
  onFilter,
}: {
  query: string;
  data: Found;
  filter: Filter;
  hasMore: boolean;
  onFilter: (filter: Filter) => void;
}) {
  const { person, anime, results } = data;
  const all = filter === "all";
  // Later batches only append, so the top result and its namesakes stay put while the grid grows.
  const best = useMemo(() => {
    const top = pickTopResult(query, results, person);
    return top ? { top, also: alsoMatching(query, results, top) } : null;
  }, [query, results, person]);
  const filtered = results.filter((m) => all || m.type === filter);

  if (filtered.length === 0 && !(all && (person || anime.length)) && !hasMore)
    return (
      <EmptyState
        title={`No results for “${query}”`}
        description={
          !all && results.length > 0
            ? `There ${results.length === 1 ? "is 1 result" : `are ${results.length} results`} in other types.`
            : "Check the spelling, try fewer words, or search a genre like “telugu comedy”."
        }
        action={!all ? <Button onClick={() => onFilter("all")}>Show all results</Button> : undefined}
      />
    );

  if (all && best) {
    const shown = new Set([best.top, ...best.also]);
    const rest = results.filter((m) => !shown.has(m));
    return (
      <>
        <BestMatch top={best.top} also={best.also} person={person} />
        {person && <PersonRail person={person} />}
        {anime.length > 0 && <TitleRail title="Anime" items={anime} />}
        {rest.length > 0 && (
          <section className="flex flex-col gap-3">
            <h2 className="text-title font-semibold">More results</h2>
            <ResultsGrid items={rest} />
          </section>
        )}
      </>
    );
  }

  return (
    <>
      {person && all && <PersonRail person={person} />}
      {anime.length > 0 && all && <TitleRail title="Anime" items={anime} />}
      {filtered.length > 0 && (
        <section className="flex flex-col gap-3">
          {all && (person || anime.length > 0) && <h2 className="text-title font-semibold">Titles</h2>}
          <ResultsGrid items={filtered} />
        </section>
      )}
    </>
  );
}

/**
 * The end of the results: loads the next batch as it comes into view, and says what's happening. One
 * observer reports whether the end is near; loading continues only while batches add visible titles
 * (see `keepLoading`), then the button takes over.
 */
function SearchMore({ found, visible }: { found: SearchState; visible?: (r: Result) => boolean }) {
  const sentinel = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  const { hasMore, loadingMore, moreError, loadMore, batches } = found;
  useEffect(() => {
    const el = sentinel.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver((entries) => setNear(entries[entries.length - 1].isIntersecting), {
      rootMargin: "600px 0px",
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const auto = hasMore && keepLoading(batches, visible ?? (() => true));
  // Runs again after every batch (loadMore changes with the data): the next one loads only if the end is still near.
  useEffect(() => {
    if (near && auto && !loadingMore && !moreError) void loadMore();
  }, [near, auto, loadingMore, moreError, loadMore]);
  const count = found.data?.tags ? found.data.genre?.results.length ?? 0 : found.data?.results.length ?? 0;
  const shown = hasMore || count > 0;
  return (
    <div ref={sentinel} className={cx("flex flex-col items-center justify-center gap-3 text-center", shown && "min-h-20")}>
      {shown && (
        <>
          <p role="status" aria-live="polite" className="text-body text-fg-muted">
            {moreError
              ? "Couldn't load more titles. Your results are still here."
              : loadingMore
                ? "Finding more titles…"
                : !hasMore
                  ? "You've reached the end of these results."
                  : auto
                    ? "More titles load as you scroll."
                    : "Fewer matches from here on."}
          </p>
          {hasMore && (
            <Button className="min-h-11" onClick={() => void loadMore()} loading={loadingMore}>
              {moreError ? "Try again" : "Load more titles"}
            </Button>
          )}
        </>
      )}
    </div>
  );
}
