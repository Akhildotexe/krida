import { useState, type ReactNode } from "react";
import type { FunctionReturnType } from "convex/server";
import { BookmarkSimpleIcon, CheckCircleIcon, MagnifyingGlassIcon, StarIcon } from "@phosphor-icons/react";
import type { api } from "../../../convex/_generated/api";
import { art } from "../../lib/cinemeta";
import { factsOf, monthName, sortBy, titleLink, type Sort } from "../../lib/library";
import { plural } from "../../lib/format";
import { Art, PosterCard } from "../artwork";
import { CardActions } from "../actions";
import { Button, ButtonLink, EmptyState } from "../ui";
import { POSTER_GRID, ScoreBadge, SectionHead } from "./shared";

type Overview = FunctionReturnType<typeof api.library.overview>;
type Entry = Overview["watched"][number];
type ListEntry = Overview["list"][number];

const card = (e: Entry | ListEntry, undo?: boolean) => (
  <li key={e.id} className="min-w-0">
    <PosterCard to={titleLink(e)} poster={e.poster ?? art.poster(e.id)} title={e.name} subtitle={factsOf(e)}
      badge={"rating" in e && e.rating ? <ScoreBadge score={e.rating} /> : undefined}
      actions={<CardActions item={{ id: e.id, type: e.type, name: e.name, poster: e.poster, year: e.year }} undo={undo} />} />
  </li>
);

/** A long flat list grows in steps, so a library of hundreds stays quick to open. */
function Paged<T>({ items, render, step = 60 }: { items: T[]; render: (i: T) => ReactNode; step?: number }) {
  const [shown, setShown] = useState(step);
  return <>
    <ul className={POSTER_GRID}>{items.slice(0, shown).map(render)}</ul>
    {items.length > shown && <Button className="self-start" onClick={() => setShown((n) => n + step * 2)}>
      Show {Math.min(step * 2, items.length - shown).toLocaleString()} more
    </Button>}
  </>;
}

/** The rating backlog, as one quiet line above the diary instead of a second list. */
function RatePrompt({ count, posters, onRate }: { count: number; posters: string[]; onRate: () => void }) {
  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-3 rounded-card bg-surface p-4 shadow-raised sm:flex-nowrap sm:pr-5">
      <div aria-hidden className="flex shrink-0">
        {posters.slice(0, 4).map((p) => <Art key={p} src={p} alt="" className="-ml-3 aspect-2/3 w-9 rounded-[6px] shadow-[0_0_0_2px_var(--color-surface)] first:ml-0" />)}
      </div>
      <div className="min-w-0 flex-1">
        <p className="text-body font-medium">{plural(count, "title is", "titles are")} waiting for your score</p>
        <p className="text-caption text-fg-faint">Scores sharpen your picks. One tap each.</p>
      </div>
      <Button icon={<StarIcon />} onClick={onRate} className="max-sm:w-full">Rate them</Button>
    </div>
  );
}

/**
 * Everything you've watched, as a diary: one group per month. Days when dozens of titles were logged at once
 * (a Simkl import) get their own group, since that's when they were logged, not watched.
 */
export function Watched({ data, sort, show, noMatch, toRate, onRate }: {
  data: Overview; sort: Sort; show: (e: Entry) => boolean; noMatch: ReactNode;
  toRate?: { count: number; posters: string[] }; onRate: () => void;
}) {
  const [months, setMonths] = useState(6);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const list = data.watched.filter(show);
  if (data.watched.length === 0) return <EmptyState icon={<CheckCircleIcon />} title="Nothing watched yet"
    description="What you finish here, and everything you’ve marked watched on Simkl, collects here." />;
  const perDay = new Map<string, number>();
  for (const e of data.watched) if (e.at) perDay.set(new Date(e.at).toDateString(), (perDay.get(new Date(e.at).toDateString()) ?? 0) + 1);
  const groups: { key: string; title: string; note?: string; bulk: boolean; items: Entry[] }[] = [];
  const perMonthBulk = (at: number) => {
    const d = new Date(at);
    return list.filter((x) => x.at && new Date(x.at).getMonth() === d.getMonth() && new Date(x.at).getFullYear() === d.getFullYear() &&
      (perDay.get(new Date(x.at).toDateString()) ?? 0) >= 20).length;
  };
  for (const e of list) {
    const d = new Date(e.at);
    const bulk = e.at > 0 && (perDay.get(d.toDateString()) ?? 0) >= 20;
    const key = !e.at ? "undated" : bulk ? `bulk-${d.getFullYear()}-${d.getMonth()}` : `${d.getFullYear()}-${d.getMonth()}`;
    let group = groups.find((g) => g.key === key);
    if (!group) {
      group = { key, items: [], bulk, title: !e.at ? "Earlier" : `${monthName(d.getMonth())} ${d.getFullYear()}`,
        note: bulk ? `${plural(perMonthBulk(e.at), "title", "titles")} imported from Simkl` : undefined };
      groups.push(group);
    }
    group.items.push(e);
  }
  return (
    <div className="flex flex-col gap-10">
      {!!toRate?.count && <RatePrompt count={toRate.count} posters={toRate.posters} onRate={onRate} />}
      {list.length === 0 ? noMatch : sort !== "recent" ? <Paged items={sortBy(list, sort)} render={(e) => card(e)} /> : <>
        {groups.slice(0, months).map((g) => {
          const cap = g.bulk ? 12 : 30;
          const items = open[g.key] ? g.items : g.items.slice(0, cap);
          return (
            <section key={g.key} className="flex flex-col gap-4">
              <SectionHead title={g.title} note={g.note ?? plural(g.items.length, "title", "titles")} />
              <ul className={POSTER_GRID}>{items.map((e) => card(e))}</ul>
              {g.items.length > items.length && <Button variant="ghost" className="-ml-3 self-start"
                onClick={() => setOpen((o) => ({ ...o, [g.key]: true }))}>Show all {g.items.length.toLocaleString()}</Button>}
            </section>
          );
        })}
        {groups.length > months && <Button className="self-start" onClick={() => setMonths((n) => n + 6)}>Show earlier months</Button>}
      </>}
    </div>
  );
}

type AnyEntry = Overview["watching"][number] | Entry | ListEntry;
// What a title is to you, under its poster in All.
const STATUS = (data: Overview) => {
  const of = new Map<string, string>();
  for (const [key, label] of [["watched", "Watched"], ["dropped", "Dropped"], ["hold", "On hold"], ["list", "In My list"], ["rewatching", "Rewatching"], ["watching", "Watching"]] as const)
    for (const e of data[key]) of.set(e.id, label);
  return of;
};

/** Everything in one grid, each with where it stands. */
export function AllTitles({ data, entries, sort, show, noMatch }: { data: Overview; entries: AnyEntry[]; sort: Sort; show: (e: AnyEntry) => boolean; noMatch: ReactNode }) {
  if (entries.length === 0) return <EmptyState icon={<BookmarkSimpleIcon />} title="Nothing here yet" description="Titles you start, save or finish collect here." />;
  const status = STATUS(data);
  const list = sortBy([...entries].filter(show).sort((a, b) => b.at - a.at), sort);
  return list.length === 0 ? noMatch : <div className="flex flex-col gap-6"><Paged items={list} render={(e) => (
    <li key={e.id} className="min-w-0">
      <PosterCard to={titleLink(e)} poster={e.poster ?? art.poster(e.id)} title={e.name} subtitle={[status.get(e.id), e.year?.slice(0, 4)].filter(Boolean).join(" · ")}
        badge={"rating" in e && e.rating ? <ScoreBadge score={e.rating} /> : undefined}
        actions={<CardActions item={{ id: e.id, type: e.type, name: e.name, poster: e.poster, year: e.year }} />} />
    </li>
  )} /></div>;
}

export function MyList({ data, sort, show, noMatch }: { data: Overview; sort: Sort; show: (e: ListEntry) => boolean; noMatch: ReactNode }) {
  if (data.list.length === 0) return <EmptyState icon={<BookmarkSimpleIcon />} title="Nothing saved yet"
    description="Choose Plan to watch from + on a title to save it for later. Your Simkl watchlist shows up here too once it’s connected."
    action={<ButtonLink to="/search" icon={<MagnifyingGlassIcon />}>Find something to watch</ButtonLink>} />;
  const list = data.list.filter(show);
  return list.length === 0 ? noMatch : <div className="flex flex-col gap-6"><Paged items={sortBy(list, sort)} render={(e) => card(e, true)} /></div>;
}
