import { useState } from "react";
import type { FunctionReturnType } from "convex/server";
import { BookmarkSimpleIcon, CheckCircleIcon, MagnifyingGlassIcon } from "@phosphor-icons/react";
import type { api } from "../../../convex/_generated/api";
import { art } from "../../lib/cinemeta";
import { type Kind, monthName, titleLink } from "../../lib/library";
import { plural } from "../../lib/format";
import { PosterCard } from "../artwork";
import { CardActions } from "../actions";
import { Button, ButtonLink, EmptyState } from "../ui";
import { ScoreBadge, SectionHead } from "./shared";

type Overview = FunctionReturnType<typeof api.library.overview>;
type Entry = Overview["watched"][number];

const grid = "grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 xl:grid-cols-8";
const card = (e: Entry, undo?: boolean) => (
  <li key={e.id} className="min-w-0">
    <PosterCard to={titleLink(e)} poster={e.poster ?? art.poster(e.id)} title={e.name}
      badge={e.rating ? <ScoreBadge score={e.rating} /> : undefined}
      actions={<CardActions item={{ id: e.id, type: e.type, name: e.name, poster: e.poster, year: e.year }} undo={undo} />} />
  </li>
);

/**
 * Everything you've watched, as a diary: one group per month. Days when dozens of titles were logged at once
 * (a Simkl import) get their own group, since that's when they were logged, not watched.
 */
export function Watched({ data, kind, unrated, onRate }: { data: Overview; kind: Kind; unrated?: number; onRate: () => void }) {
  const [shown, setShown] = useState(6);
  const list = data.watched.filter((e) => kind === "all" || e.type === kind);
  if (list.length === 0) return <EmptyState icon={<CheckCircleIcon />} title="Nothing watched yet"
    description="What you finish here, and everything you’ve marked watched on Simkl, collects here." />;
  const perDay = new Map<string, number>();
  for (const e of data.watched) if (e.at) perDay.set(new Date(e.at).toDateString(), (perDay.get(new Date(e.at).toDateString()) ?? 0) + 1);
  const groups: { key: string; title: string; note?: string; items: Entry[] }[] = [];
  for (const e of list) {
    const d = new Date(e.at);
    const bulk = e.at > 0 && (perDay.get(d.toDateString()) ?? 0) >= 20;
    const key = !e.at ? "undated" : bulk ? `bulk-${d.getFullYear()}-${d.getMonth()}` : `${d.getFullYear()}-${d.getMonth()}`;
    let group = groups.find((g) => g.key === key);
    if (!group) {
      group = { key, items: [], title: !e.at ? "Earlier" : bulk ? `Logged on Simkl, ${monthName(d.getMonth())} ${d.getFullYear()}` : `${monthName(d.getMonth())} ${d.getFullYear()}`,
        note: bulk ? "Added in one go, so these dates are when they were logged" : undefined };
      groups.push(group);
    }
    group.items.push(e);
  }
  return (
    <div className="flex flex-col gap-10">
      {!!unrated && <p className="-mb-4 text-body text-fg-muted">
        {plural(unrated, "title here has", "titles here have")} no score yet. <button onClick={onRate} className="font-medium text-fg underline decoration-white/30 underline-offset-4 hover:decoration-white">Rate them</button>
      </p>}
      {groups.slice(0, shown).map((g) => (
        <section key={g.key} className="flex flex-col gap-3">
          <SectionHead title={g.title} note={g.note ?? `${plural(g.items.length, "title", "titles")}`} />
          <ul className={grid}>{g.items.map((e) => card(e))}</ul>
        </section>
      ))}
      {groups.length > shown && <Button className="self-start" onClick={() => setShown((n) => n + 6)}>Show earlier months</Button>}
    </div>
  );
}

export function MyList({ data, kind }: { data: Overview; kind: Kind }) {
  const list = data.list.filter((e) => kind === "all" || e.type === kind);
  if (list.length === 0) return <EmptyState icon={<BookmarkSimpleIcon />} title="Nothing saved yet"
    description="Choose Plan to watch from + on a title to save it for later. Your Simkl watchlist shows up here too once it’s connected."
    action={<ButtonLink to="/search" icon={<MagnifyingGlassIcon />}>Find something</ButtonLink>} />;
  return <ul className={grid}>{list.map((e) => card(e, true))}</ul>;
}
