import { useState } from "react";
import type { FunctionReturnType } from "convex/server";
import { MagnifyingGlassIcon, PauseCircleIcon, PlayCircleIcon, XCircleIcon, ArrowClockwiseIcon } from "@phosphor-icons/react";
import type { api } from "../../../convex/_generated/api";
import { type Kind, shortDate, titleLink } from "../../lib/library";
import { CardActions } from "../actions";
import { ButtonLink, EmptyState } from "../ui";
import { Chips, SectionHead, WideCard } from "./shared";

type Overview = FunctionReturnType<typeof api.library.overview>;
type Entry = Overview["watching"][number];
type Status = "watching" | "rewatching" | "hold" | "dropped";

const EMPTY: Record<Status, { icon: React.ReactNode; title: string; description: string }> = {
  watching: { icon: <PlayCircleIcon />, title: "Nothing in progress", description: "Shows and movies you’ve started, here or on Simkl, wait here with where you left off." },
  rewatching: { icon: <ArrowClockwiseIcon />, title: "Nothing you’re rewatching", description: "Choose Rewatching on a title to keep it here. Your original watched history is kept." },
  hold: { icon: <PauseCircleIcon />, title: "Nothing on hold", description: "Choose On hold when you want to take a break. Your progress is kept." },
  dropped: { icon: <XCircleIcon />, title: "Nothing dropped", description: "Titles you mark Dropped, here or on Simkl, show up here." },
};

const leftLabel = (n: number) => `${n} ${n === 1 ? "episode" : "episodes"} left`;

/** What you're in the middle of. Nearly finished comes first: it's the strongest reason to press Play. */
export function UpNext({ data, kind }: { data: Overview; kind: Kind }) {
  const [status, setStatus] = useState<Status>("watching");
  const of = (s: Status) => data[s].filter((e) => kind === "all" || e.type === kind);
  const list = of(status);
  const almost = status === "watching" ? list.filter((e) => e.left !== undefined && e.left <= 3).slice(0, 4) : [];
  const rest = list.filter((e) => !almost.includes(e));
  const card = (e: Entry, near: boolean) => (
    <li key={e.id} className="min-w-0">
      <WideCard to={titleLink(e)} id={e.id} imdb={e.imdb} poster={e.poster} title={e.name}
        left={near ? e.left : undefined} progress={e.progress}
        subtitle={near ? `${leftLabel(e.left!)} · since ${shortDate(e.at)}` : e.left !== undefined && !e.note?.startsWith("Next") ? leftLabel(e.left) : e.note}
        actions={<CardActions item={{ id: e.id, type: e.type, name: e.name, poster: e.poster, year: e.year }} />} />
    </li>
  );
  const grid = "grid grid-cols-1 gap-x-4 gap-y-6 min-[480px]:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4";
  return (
    <div className="flex flex-col gap-6">
      <Chips label="Watch status" value={status} onChange={setStatus} options={[
        { value: "watching", label: "Watching", count: of("watching").length },
        { value: "rewatching", label: "Rewatching", count: of("rewatching").length },
        { value: "hold", label: "On hold", count: of("hold").length },
        { value: "dropped", label: "Dropped", count: of("dropped").length },
      ]} />
      {list.length === 0 ? (
        <EmptyState icon={EMPTY[status].icon} title={EMPTY[status].title} description={EMPTY[status].description}
          action={status === "watching" ? <ButtonLink to="/search" icon={<MagnifyingGlassIcon />}>Find something</ButtonLink> : undefined} />
      ) : <>
        {almost.length > 0 && <section className="flex flex-col gap-3">
          <SectionHead title="Almost done" note="Three episodes or fewer to go" />
          <ul className={grid}>{almost.map((e) => card(e, true))}</ul>
        </section>}
        {rest.length > 0 && <section className="flex flex-col gap-3">
          {almost.length > 0 && <SectionHead title="Watching" note="Most recent first" />}
          <ul className={grid}>{rest.map((e) => card(e, false))}</ul>
        </section>}
      </>}
    </div>
  );
}

