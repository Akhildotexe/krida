import { useEffect, useState } from "react";
import { useSearchParams } from "react-router";
import { useMutation } from "convex/react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import type { FunctionReturnType } from "convex/server";
import { BooksIcon, MagnifyingGlassIcon, PlugsConnectedIcon, SparkleIcon } from "@phosphor-icons/react";
import { api } from "../../convex/_generated/api";
import { useAuthed } from "../lib/session";
import { art } from "../lib/cinemeta";
import { libraryFilter, type Kind, type Sort } from "../lib/library";
import { Art } from "../components/artwork";
import { Button, ButtonLink, EmptyState } from "../components/ui";
import { Chips, KindFilter, LibraryTabs, PosterSkeletons, SearchField, SortSelect, WideSkeletons } from "../components/library/shared";
import { UpNext, type Status } from "../components/library/UpNext";
import { MyList, Watched } from "../components/library/Watched";
import { ToRate } from "../components/library/ToRate";
import { UnwatchWarnings } from "../components/library/UnwatchWarnings";
import { StatsView } from "../components/library/Stats";
import { Wrapped } from "../components/library/Wrapped";

type Overview = FunctionReturnType<typeof api.library.overview>;
// "rate" is the To rate view inside Watched. It keeps its own address so older links still land on it.
type Tab = "next" | "list" | "watched" | "rate" | "stats";
const tabs: Tab[] = ["next", "list", "watched", "rate", "stats"];

export function Library() {
  const { token, me } = useAuthed();
  const data = useQuery(api.library.overview, { token, separateStatuses: true });
  return <LibraryView key={me._id} data={data} />;
}

/** The art behind the header: what you're watching now, or what you finished last. */
function washOf(data: Overview | undefined) {
  if (!data) return undefined;
  const pick = [...data.watching, ...data.rewatching, ...data.watched].find((e) => (e.imdb ?? e.id).startsWith("tt"));
  return pick ? art.backgroundLarge(pick.imdb ?? pick.id) : undefined;
}

export function LibraryView({ data }: { data: Overview | undefined }) {
  const { token, me } = useAuthed();
  const [params, setParams] = useSearchParams();
  const requested = params.get("tab") as Tab;
  const tab = tabs.includes(requested) ? requested : "next";
  const section = tab === "rate" ? "watched" : tab;
  const setTab = (next: Tab) => setParams({ tab: next }, { replace: true });
  const [kind, setKind] = useState<Kind>("all");
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<Status>("watching");
  const [listSort, setListSort] = useState<Sort>("recent");
  const [watchedSort, setWatchedSort] = useState<Sort>("recent");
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
    if (tab === "stats" || wrapped) void refresh({ token, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }).catch(() => setRefreshError(true));
  }, [tab, wrapped, refresh, token]);

  const total = data ? new Set([data.watched, data.watching, data.list, data.rewatching, data.hold, data.dropped].flat().map((i) => i.id)).size : undefined;
  const firstRun = total === 0 && backlog !== undefined && backlog.items.length === 0;
  const show = libraryFilter(kind, query);
  const wash = washOf(data);
  const clear = () => { setQuery(""); setKind("all"); };
  const noMatch = <EmptyState icon={<MagnifyingGlassIcon />}
    title={query.trim() ? `Nothing here matches “${query.trim()}”` : `No ${kind === "movie" ? "movies" : "shows"} here`}
    description={query.trim() ? `Check the spelling, or try fewer words.${kind !== "all" ? " Only " + (kind === "movie" ? "movies" : "shows") + " are showing." : ""}` : "Switch to All to see everything in this section."}
    action={<Button onClick={clear}>{query.trim() && kind !== "all" ? "Clear search and type" : query.trim() ? "Clear search" : "Show all types"}</Button>} />;

  return <main className="relative isolate flex flex-col px-4 pt-20 pb-16 md:px-12 md:pt-24">
    {wash && <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-[360px] overflow-hidden md:h-[440px]">
      <Art src={wash} alt="" className="absolute inset-0 bg-transparent opacity-40" imgClassName="saturate-[0.85]" />
      <div className="absolute inset-0 bg-linear-to-b from-page/40 via-page/70 to-page" />
      <div className="absolute inset-0 bg-linear-to-r from-page/80 to-transparent" />
    </div>}
    <header className="flex items-center justify-between gap-4">
      <h1 className="font-display text-display font-semibold md:text-hero">Library</h1>
      {!firstRun && <Button variant="ghost" icon={<SparkleIcon />} onClick={() => setWrapped(true)}>Your Wrapped</Button>}
    </header>

    {firstRun ? <FirstRun simkl={simkl} /> : <>
      <div className="mt-4 border-b border-line md:mt-6">
        <LibraryTabs value={section} onChange={setTab} options={[
          { value: "next", label: "Up next", count: data ? data.watching.length + data.rewatching.length : undefined },
          { value: "list", label: "My list", count: data?.list.length },
          { value: "watched", label: "Watched", count: data?.watched.length },
          { value: "stats", label: "Stats", count: null },
        ]} />
      </div>
      {section !== "stats" && <div className="mt-6 flex flex-wrap items-center gap-x-4 gap-y-3">
        {section === "watched" && <Chips label="Watched view" value={tab} onChange={setTab} options={[
          { value: "watched", label: "Diary" },
          { value: "rate", label: "To rate", count: backlog?.items.length },
        ]} />}
        {section === "next" && <Chips label="Watch status" value={status} onChange={setStatus} options={(["watching", "rewatching", "hold", "dropped"] as const).map((s) => ({
          value: s, label: { watching: "Watching", rewatching: "Rewatching", hold: "On hold", dropped: "Dropped" }[s], count: data?.[s].filter(show).length,
        }))} />}
        <div className="flex w-full min-w-0 flex-wrap items-center gap-2 sm:flex-nowrap md:ml-auto md:w-auto">
          <SearchField value={query} onChange={setQuery} />
          <KindFilter value={kind} onChange={setKind} />
          {tab === "list" && <SortSelect value={listSort} options={["recent", "title"]} onChange={setListSort} />}
          {tab === "watched" && <SortSelect value={watchedSort} options={["recent", "score", "title"]} onChange={setWatchedSort} />}
        </div>
      </div>}
      <div role="tabpanel" id={`library-panel-${section}`} aria-labelledby={`library-tab-${section}`} className="mt-8 min-w-0">
        {tab === "stats" ? <StatsView result={result} error={refreshError} onRefresh={refreshStats} onWrapped={() => setWrapped(true)} />
          : tab === "rate" ? <><UnwatchWarnings /><ToRate show={show} noMatch={noMatch} /></>
            : data === undefined ? <div aria-busy="true"><p role="status" className="sr-only">Loading your Library…</p>
              {tab === "next" ? <WideSkeletons /> : <>{tab === "watched" && <div className="skeleton mb-4 h-6 w-40 rounded-full" />}<PosterSkeletons /></>}</div>
              : tab === "next" ? <UpNext data={data} status={status} show={show} noMatch={noMatch} />
                : tab === "list" ? <MyList data={data} sort={listSort} show={show} noMatch={noMatch} />
                  : <><UnwatchWarnings /><Watched data={data} sort={watchedSort} show={show} noMatch={noMatch} onRate={() => setTab("rate")}
                    toRate={backlog && { count: backlog.items.length, posters: backlog.items.flatMap((i) => i.poster ?? art.poster(i.imdb ?? i.id) ?? []).slice(0, 4) }} /></>}
      </div>
    </>}
    {wrapped && <Wrapped stats={result?.stats} name={me.name} computing={result?.computing} onClose={() => setWrapped(false)} onRefresh={refreshStats} />}
  </main>;
}

/** Nothing anywhere yet: one welcome instead of four empty tabs. */
function FirstRun({ simkl }: { simkl: FunctionReturnType<typeof api.simkl.status> | undefined }) {
  return <div className="mt-10 flex flex-col items-center gap-4 rounded-sheet bg-surface px-6 py-16 text-center shadow-raised md:py-24">
    <BooksIcon aria-hidden className="text-[40px] text-fg-faint" />
    <h2 className="max-w-[24ch] font-display text-display font-semibold">Everything you watch collects here</h2>
    <p className="max-w-[48ch] text-body text-fg-muted">Start something and it waits in Up next. Save titles for later in My list, and score what you finish to sharpen your picks.
      {simkl === null && " Already track what you watch on Simkl? Connect it to bring your whole history in."}</p>
    <div className="mt-2 flex flex-wrap justify-center gap-2">
      <ButtonLink to="/search" variant="primary" icon={<MagnifyingGlassIcon />}>Find something to watch</ButtonLink>
      {simkl === null && <ButtonLink to="/settings" icon={<PlugsConnectedIcon />}>Connect Simkl</ButtonLink>}
    </div>
  </div>;
}
