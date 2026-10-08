import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router";
import { useMutation } from "convex/react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import type { FunctionReturnType } from "convex/server";
import { BooksIcon, CaretLeftIcon, CaretRightIcon, MagnifyingGlassIcon, PlugsConnectedIcon, SparkleIcon } from "@phosphor-icons/react";
import { api } from "../../convex/_generated/api";
import { useAuthed } from "../lib/session";
import { art } from "../lib/cinemeta";
import { allEntries, libraryFilter, type Sort } from "../lib/library";
import { plural } from "../lib/format";
import { Art } from "../components/artwork";
import { Button, ButtonLink, cx, EmptyState } from "../components/ui";
import { PosterSkeletons, SearchField, SortSelect, WideSkeletons } from "../components/library/shared";
import { UpNext } from "../components/library/UpNext";
import { AllTitles, MyList, Watched } from "../components/library/Watched";
import { ToRate } from "../components/library/ToRate";
import { UnwatchWarnings } from "../components/library/UnwatchWarnings";
import { StatsView } from "../components/library/Stats";
import { Wrapped } from "../components/library/Wrapped";

type Overview = FunctionReturnType<typeof api.library.overview>;
type Backlog = FunctionReturnType<typeof api.library.toRate>;
export type Collection = "all" | "list" | "watching" | "watched" | "rate" | "hold" | "dropped" | "stats";

const COLLECTIONS: Collection[] = ["all", "list", "watching", "watched", "rate", "hold", "dropped", "stats"];
// Addresses from before collections, so old links still land somewhere sensible.
const LEGACY: Record<string, Collection> = { next: "watching" };

const TITLES: Record<Collection, string> = {
  all: "All", list: "My list", watching: "Watching", watched: "Watched", rate: "To rate", hold: "On hold", dropped: "Dropped", stats: "Stats",
};
const NOTES: Partial<Record<Collection, string>> = {
  all: "Everything in your Library, newest first.",
  list: "Saved to watch later, here or on your Simkl watchlist.",
  watching: "What you’re in the middle of. Nearly finished comes first.",
  watched: "Your diary, newest first.",
  rate: "Titles you finished but haven’t scored. Scores sharpen your picks.",
  hold: "Paused for now. Your progress is kept.",
  dropped: "Titles you stopped. They stay out of your picks.",
};

const wide = () => window.matchMedia("(min-width: 768px)");
/** Phones show the list of collections first; wider screens keep it beside the open one. */
function useWide() {
  return useSyncExternalStore((cb) => {
    const m = wide();
    m.addEventListener("change", cb);
    return () => m.removeEventListener("change", cb);
  }, () => wide().matches);
}

export function Library() {
  const { token, me } = useAuthed();
  const data = useQuery(api.library.overview, { token, separateStatuses: true });
  return <LibraryView key={me._id} data={data} />;
}

export function LibraryView({ data }: { data: Overview | undefined }) {
  const { token, me } = useAuthed();
  const isWide = useWide();
  const [params, setParams] = useSearchParams();
  const raw = params.get("tab") ?? "";
  const asked = LEGACY[raw] ?? (COLLECTIONS.includes(raw as Collection) ? (raw as Collection) : null);
  // On a phone, no collection means the list of them; wider screens open My list beside it.
  const current: Collection | null = asked ?? (isWide ? "list" : null);
  // Search and sort belong to the collection they were set in.
  const [queries, setQueries] = useState<Partial<Record<Collection, string>>>({});
  const query = (current && queries[current]) ?? "";
  const setQuery = (q: string) => current && setQueries((v) => ({ ...v, [current]: q }));
  const [sorts, setSorts] = useState<Partial<Record<Collection, Sort>>>({});
  const sort = (current && sorts[current]) ?? "recent";
  const [wrapped, setWrapped] = useState(false);
  const [now] = useState(Date.now);
  const [refreshError, setRefreshError] = useState(false);
  const backlog = useQuery(api.library.toRate, { token });
  const simkl = useQuery(api.simkl.status, { token });
  const result = useQuery(api.wrapped.get, { token, now });
  const refresh = useMutation(api.wrapped.refreshSoon);
  const refreshStats = () => {
    setRefreshError(false);
    void refresh({ token, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }).catch(() => setRefreshError(true));
  };
  useEffect(() => {
    if (current === "stats" || wrapped) void refresh({ token, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }).catch(() => setRefreshError(true));
  }, [current, wrapped, refresh, token]);

  const counts = countsOf(data, backlog);
  const firstRun = counts.all === 0 && backlog !== undefined && backlog.items.length === 0;
  const show = libraryFilter("all", query);
  const noMatch = <EmptyState icon={<MagnifyingGlassIcon />} title={`Nothing here matches “${query.trim()}”`}
    description="Check the spelling, or try fewer words." action={<Button onClick={() => setQuery("")}>Clear search</Button>} />;

  const nav = <CollectionNav current={current} counts={counts} data={data} backlog={backlog} onWrapped={() => setWrapped(true)} />;
  return <main className="flex flex-col px-4 pt-20 pb-16 md:px-12 md:pt-24">
    {firstRun ? <><h1 className="font-display text-display font-semibold md:text-hero">Library</h1><FirstRun simkl={simkl} /></>
      : !current ? <><h1 className="font-display text-display font-semibold">Library</h1>{nav}</>
        : <div className="flex gap-10">
          {isWide && <aside className="sticky top-24 w-52 shrink-0 self-start lg:w-56">{nav}</aside>}
          <div className="min-w-0 flex-1">
            {!isWide && <Link to="/library" className="-ml-2 inline-flex min-h-11 items-center gap-1 rounded-control px-2 text-body font-medium text-fg-muted hover:text-fg">
              <CaretLeftIcon aria-hidden /> Library</Link>}
            {current !== "stats" && <header className="flex flex-wrap items-center justify-between gap-x-6 gap-y-4">
              <div className="min-w-0">
                <h1 className="flex items-baseline gap-3 font-display text-display font-semibold md:text-hero">{TITLES[current]}
                  {counts[current] !== undefined && <span className="font-sans text-subhead font-medium text-fg-faint tabular-nums">{counts[current]!.toLocaleString()}</span>}</h1>
                {NOTES[current] && <p className="mt-2 text-body text-fg-muted">{NOTES[current]}</p>}
              </div>
              {counts[current] ? <div className="flex w-full items-center gap-2 md:w-auto">
                <SearchField value={query} onChange={setQuery} />
                {(current === "all" || current === "list" || current === "watched") && <SortSelect value={sort}
                  options={current === "watched" ? ["recent", "score", "title"] : ["recent", "title"]}
                  onChange={(s) => setSorts((v) => ({ ...v, [current]: s }))} />}
              </div> : null}
            </header>}
            <div className={cx("min-w-0", current !== "stats" && "mt-8")}>
              <CollectionView current={current} data={data} show={show} sort={sort} noMatch={noMatch} result={result}
                refreshError={refreshError} onRefresh={refreshStats} onWrapped={() => setWrapped(true)}
                onRate={() => setParams({ tab: "rate" })} backlog={backlog} />
            </div>
          </div>
        </div>}
    {wrapped && <Wrapped stats={result?.stats} name={me.name} computing={result?.computing} onClose={() => setWrapped(false)} onRefresh={refreshStats} />}
  </main>;
}

type Counts = Record<Collection, number | undefined>;
function countsOf(data: Overview | undefined, backlog: Backlog | undefined): Counts {
  return {
    all: data && allEntries(data).length,
    list: data?.list.length,
    watching: data && data.watching.length + data.rewatching.length,
    watched: data?.watched.length,
    rate: backlog?.items.length,
    hold: data?.hold.length,
    dropped: data?.dropped.length,
    stats: undefined,
  };
}

function CollectionView({ current, data, show, sort, noMatch, result, refreshError, onRefresh, onWrapped, onRate, backlog }: {
  current: Collection; data: Overview | undefined; show: ReturnType<typeof libraryFilter>; sort: Sort; noMatch: ReactNode;
  result: FunctionReturnType<typeof api.wrapped.get> | undefined; refreshError: boolean; onRefresh: () => void; onWrapped: () => void;
  onRate: () => void; backlog: Backlog | undefined;
}) {
  if (current === "stats") return <StatsView result={result} error={refreshError} onRefresh={onRefresh} onWrapped={onWrapped} />;
  if (current === "rate") return <><UnwatchWarnings /><ToRate show={show} noMatch={noMatch} /></>;
  if (data === undefined) return <div aria-busy="true"><p role="status" className="sr-only">Loading your Library…</p>
    {current === "watching" || current === "hold" || current === "dropped" ? <WideSkeletons /> : <PosterSkeletons />}</div>;
  if (current === "watching")
    return <UpNext data={{ ...data, watching: [...data.watching, ...data.rewatching] }} status="watching" show={show} noMatch={noMatch} />;
  if (current === "hold" || current === "dropped") return <UpNext data={data} status={current} show={show} noMatch={noMatch} />;
  if (current === "list") return <MyList data={data} sort={sort} show={show} noMatch={noMatch} />;
  if (current === "all") return <AllTitles data={data} entries={allEntries(data)} sort={sort} show={show} noMatch={noMatch} />;
  return <><UnwatchWarnings /><Watched data={data} sort={sort} show={show} noMatch={noMatch} onRate={onRate}
    toRate={backlog && { count: backlog.items.length, posters: backlog.items.flatMap((i) => i.poster ?? art.poster(i.imdb ?? i.id) ?? []).slice(0, 4) }} /></>;
}

/**
 * The Library's collections, named and counted: a column beside the open one on wide screens, the page
 * itself on phones (with a few posters from each, so the list reads at a glance).
 */
function CollectionNav({ current, counts, data, backlog, onWrapped }: {
  current: Collection | null; counts: Counts; data: Overview | undefined; backlog: Backlog | undefined; onWrapped: () => void;
}) {
  const posters = (c: Collection): string[] => {
    if (!data) return [];
    const list = c === "all" ? allEntries(data) : c === "list" ? data.list : c === "watching" ? [...data.watching, ...data.rewatching]
      : c === "watched" ? data.watched : c === "rate" ? backlog?.items ?? [] : c === "hold" ? data.hold : c === "dropped" ? data.dropped : [];
    return list.slice(0, 3).flatMap((e) => e.poster ?? art.poster(("imdb" in e && e.imdb) || e.id) ?? []);
  };
  const item = (c: Collection) => <CollectionLink key={c} c={c} current={current} count={counts[c]} posters={current ? [] : posters(c)} />;
  const showRate = !!counts.rate;
  const showHold = !!counts.hold || current === "hold";
  const showDropped = !!counts.dropped || current === "dropped";
  return <nav aria-label="Library" className={cx("flex flex-col", !current && "mt-6 gap-6")}>
    <Group>{item("all")}{item("list")}{item("watching")}{item("watched")}{(showRate || current === "rate") && item("rate")}</Group>
    {(showHold || showDropped) && <Group label="Set aside">{showHold && item("hold")}{showDropped && item("dropped")}</Group>}
    <Group label="Your watching">
      {item("stats")}
      <button onClick={onWrapped} className={cx(rowClass(false, !current), "text-left")}>
        <SparkleIcon aria-hidden className="text-[18px] text-fg-faint" /><span className="flex-1">Wrapped</span>
        {!current && <CaretRightIcon aria-hidden className="text-fg-faint" />}
      </button>
    </Group>
  </nav>;
}

function Group({ label, children }: { label?: string; children: ReactNode }) {
  return <div className="flex flex-col max-md:overflow-hidden max-md:rounded-sheet max-md:bg-surface max-md:shadow-raised md:mt-6 md:first:mt-0">
    {label && <h2 className="px-3 pb-1 text-caption font-medium text-fg-faint max-md:pt-3 max-md:pl-4">{label}</h2>}
    {children}
  </div>;
}

const rowClass = (active: boolean, page: boolean) => cx(
  "flex min-h-11 items-center gap-3 font-medium",
  page ? "min-h-16 border-t border-line px-4 py-2 text-subhead first:border-t-0 hover:bg-white/4"
    : cx("rounded-control px-3 text-body", active ? "bg-white/8 text-fg" : "text-fg-muted hover:bg-white/5 hover:text-fg"),
);

function CollectionLink({ c, current, count, posters }: { c: Collection; current: Collection | null; count: number | undefined; posters: string[] }) {
  const page = !current;
  const active = c === current;
  return <Link to={`/library?tab=${c}`} replace={!page} aria-current={active ? "page" : undefined} className={rowClass(active, page)}>
    {page && posters.length > 0 && <span aria-hidden className="flex w-16 shrink-0">
      {posters.map((p) => <Art key={p} src={p} alt="" className="-ml-4 aspect-2/3 w-8 rounded-[6px] shadow-[0_0_0_2px_var(--color-surface)] first:ml-0" />)}
    </span>}
    <span className="flex min-w-0 flex-1 flex-col">
      {TITLES[c]}
      {page && count !== undefined && <span className="text-caption font-normal text-fg-faint tabular-nums">{plural(count, "title", "titles")}</span>}
    </span>
    {!page && count !== undefined && <span className="text-caption text-fg-faint tabular-nums">{count.toLocaleString()}</span>}
    {page && <CaretRightIcon aria-hidden className="text-fg-faint" />}
  </Link>;
}

/** Nothing anywhere yet: one welcome instead of empty collections. */
function FirstRun({ simkl }: { simkl: FunctionReturnType<typeof api.simkl.status> | undefined }) {
  return <div className="mt-10 flex flex-col items-center gap-4 rounded-sheet bg-surface px-6 py-16 text-center shadow-raised md:py-24">
    <BooksIcon aria-hidden className="text-[40px] text-fg-faint" />
    <h2 className="max-w-[24ch] font-display text-display font-semibold">Everything you watch collects here</h2>
    <p className="max-w-[48ch] text-body text-fg-muted">Start something and it waits in Watching. Save titles for later in My list, and score what you finish to sharpen your picks.
      {simkl === null && " Already track what you watch on Simkl? Connect it to bring your whole history in."}</p>
    <div className="mt-2 flex flex-wrap justify-center gap-2">
      <ButtonLink to="/search" variant="primary" icon={<MagnifyingGlassIcon />}>Find something to watch</ButtonLink>
      {simkl === null && <ButtonLink to="/settings" icon={<PlugsConnectedIcon />}>Connect Simkl</ButtonLink>}
    </div>
  </div>;
}
