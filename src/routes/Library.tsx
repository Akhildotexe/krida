import { useEffect, useState } from "react";
import { useSearchParams } from "react-router";
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { SparkleIcon } from "@phosphor-icons/react";
import { api } from "../../convex/_generated/api";
import { useAuthed } from "../lib/session";
import type { Kind } from "../lib/library";
import { Button } from "../components/ui";
import { KindFilter, LibraryTabs } from "../components/library/shared";
import { UpNext } from "../components/library/UpNext";
import { MyList, Watched } from "../components/library/Watched";
import { ToRate } from "../components/library/ToRate";
import { UnwatchWarnings } from "../components/library/UnwatchWarnings";
import { StatsView } from "../components/library/Stats";
import { Wrapped } from "../components/library/Wrapped";

type Tab = "next" | "list" | "watched" | "rate" | "stats";
const tabs: Tab[] = ["next", "list", "watched", "rate", "stats"];
export function Library() {
  const { token, me } = useAuthed();
  const data = useQuery(api.library.overview, { token, separateStatuses: true });
  return <LibraryView key={me._id} data={data} />;
}
export function LibraryView({ data }: { data: FunctionReturnType<typeof api.library.overview> | undefined }) {
  const { token, me } = useAuthed();
  const [params, setParams] = useSearchParams();
  const requested = params.get("tab") as Tab;
  const tab = tabs.includes(requested) ? requested : "next";
  const setTab = (next: Tab) => setParams({ tab: next }, { replace: true });
  const [kind, setKind] = useState<Kind>("all");
  const [wrapped, setWrapped] = useState(false);
  const [now] = useState(Date.now);
  const [refreshError, setRefreshError] = useState(false);
  const backlog = useQuery(api.library.toRate, { token });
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
  return <main className="mx-auto flex max-w-[1600px] flex-col gap-7 px-4 pt-20 pb-16 md:px-12 md:pt-24">
    <header className="flex flex-wrap items-end justify-between gap-5">
      <div><p className="mb-2 text-caption text-fg-faint">{me.name}'s collection</p>
        <h1 className="font-display text-display font-semibold">Your Library</h1>
        <p className="mt-2 text-body text-fg-muted">{total === undefined ? "Gathering your titles…" : total ? `${total.toLocaleString()} titles. The ones you finish, the ones you return to, and what comes next.` : "A place for everything you watch."}</p></div>
      <Button icon={<SparkleIcon />} onClick={() => setWrapped(true)}>Your Wrapped</Button>
    </header>
    <LibraryTabs value={tab} onChange={setTab} options={[
      { value: "next", label: "Up next", count: data ? data.watching.length + data.rewatching.length : undefined },
      { value: "list", label: "My list", count: data?.list.length }, { value: "watched", label: "Watched", count: data?.watched.length },
      { value: "rate", label: "To rate", count: backlog?.items.length }, { value: "stats", label: "Stats" },
    ]} />
    {tab !== "stats" && <div className="self-start"><KindFilter value={kind} onChange={setKind} /></div>}
    <div role="tabpanel" id={`library-panel-${tab}`} aria-labelledby={`library-tab-${tab}`} className="min-w-0">
      {tab === "stats" ? <StatsView result={result} error={refreshError} onRefresh={refreshStats} onWrapped={() => setWrapped(true)} />
        : tab === "rate" ? <><UnwatchWarnings /><ToRate kind={kind} /></>
          : data === undefined ? <div aria-busy="true" className="space-y-5"><p role="status" className="text-body text-fg-muted">Loading your Library…</p><div className="grid grid-cols-2 gap-4 md:grid-cols-4">{Array.from({ length: 4 }, (_, i) => <div key={i} className="skeleton aspect-video rounded-card" />)}</div></div>
            : tab === "next" ? <UpNext data={data} kind={kind} /> : tab === "list" ? <MyList data={data} kind={kind} />
              : <Watched data={data} kind={kind} unrated={backlog?.items.length} onRate={() => setTab("rate")} />}
    </div>
    {wrapped && <Wrapped stats={result?.stats} name={me.name} computing={result?.computing} onClose={() => setWrapped(false)} onRefresh={refreshStats} />}
  </main>;
}
