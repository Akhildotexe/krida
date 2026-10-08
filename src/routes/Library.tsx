import { useState } from "react";
import { useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { ArrowClockwiseIcon, BookmarkSimpleIcon, CheckCircleIcon, MagnifyingGlassIcon, PauseCircleIcon, PlayCircleIcon, XCircleIcon } from "@phosphor-icons/react";
import { api } from "../../convex/_generated/api";
import { useAuthed } from "../lib/session";
import { art } from "../lib/cinemeta";
import { PosterCard, TypeBadge } from "../components/artwork";
import { CardActions } from "../components/actions";
import { ButtonLink, EmptyState, Segmented, Spinner } from "../components/ui";

type Tab = "all" | "list" | "watching" | "watched" | "rewatching" | "hold" | "dropped";
type Kind = "all" | "movie" | "series";

const EMPTY: Record<Tab, { icon: React.ReactNode; title: string; description: string }> = {
  all: { icon: <BookmarkSimpleIcon />, title: "Your library starts here", description: "Choose a watch status on any title, or connect Simkl in Settings to bring your history here." },
  rewatching: { icon: <ArrowClockwiseIcon />, title: "Nothing you're rewatching", description: "Choose Rewatching on a title to keep it here. Your original watched history is kept." },
  hold: { icon: <PauseCircleIcon />, title: "Nothing on hold", description: "Choose On hold when you want to take a break. Your progress will be kept." },
  dropped: { icon: <XCircleIcon />, title: "Nothing dropped", description: "Titles you mark Dropped, here or on Simkl, show up here." },
  list: {
    icon: <BookmarkSimpleIcon />,
    title: "Nothing saved yet",
    description: "Choose Plan to watch on a title to save it for later. Your Simkl watchlist shows up here too once it’s connected.",
  },
  watching: {
    icon: <PlayCircleIcon />,
    title: "Nothing in progress",
    description: "Shows and movies you’ve started, here or on Simkl, wait here with where you left off.",
  },
  watched: {
    icon: <CheckCircleIcon />,
    title: "Nothing watched yet",
    description: "What you finish here, and everything you’ve marked watched on Simkl, collects here.",
  },
};

/** My list, what you're in the middle of, and what you've watched, from Krida and Simkl together. */
export function Library() {
  const { token } = useAuthed();
  const data = useQuery(api.library.overview, { token, separateStatuses: true });
  return <LibraryView data={data} />;
}

export function LibraryView({ data }: { data: FunctionReturnType<typeof api.library.overview> | undefined }) {
  const [tab, setTab] = useState<Tab>("all");
  const [kind, setKind] = useState<Kind>("all");

  const all = data ? [...new Map([data.list, data.watched, data.hold, data.dropped, data.watching, data.rewatching].flat().map((item) => [item.id, item])).values()].sort((a, b) => b.at - a.at) : [];
  const items = tab === "all" ? all : data?.[tab] ?? [];
  const shown = items.filter((i) => kind === "all" || i.type === kind);
  const label = { all: "your library", list: "My list", watching: "Watching", watched: "Watched", rewatching: "Rewatching", hold: "On hold", dropped: "Dropped" }[tab];

  return (
    <main className="flex flex-col gap-6 px-4 pt-20 pb-16 md:px-12 md:pt-24">
      <h1 className="text-display font-semibold">Library</h1>
      <div className="flex min-w-0 flex-col gap-3">
        <Segmented
          label="Library section"
          value={tab}
          onChange={setTab}
          options={[
            { value: "all", label: "All", count: data ? all.length : undefined },
            { value: "list", label: "My list", count: data?.list.length },
            { value: "watching", label: "Watching", count: data?.watching.length },
            { value: "watched", label: "Watched", count: data?.watched.length },
            { value: "rewatching", label: "Rewatching", count: data?.rewatching.length },
            { value: "hold", label: "On hold", count: data?.hold.length },
            { value: "dropped", label: "Dropped", count: data?.dropped.length },
          ]}
        />
        <Segmented
          label="Type"
          value={kind}
          onChange={setKind}
          options={[
            { value: "all", label: "All" },
            { value: "movie", label: "Movies" },
            { value: "series", label: "Shows" },
          ]}
        />
      </div>

      {data === undefined ? (
        <div className="grid h-64 place-items-center">
          <Spinner className="text-fg-faint" />
        </div>
      ) : shown.length === 0 ? (
        items.length > 0 ? (
          <EmptyState
            title={`No ${kind === "movie" ? "movies" : "shows"} here`}
            description={`Everything in ${label} is the other type.`}
          />
        ) : (
          <EmptyState
            icon={EMPTY[tab].icon}
            title={EMPTY[tab].title}
            description={EMPTY[tab].description}
            action={
              tab === "list" || tab === "all" ? (
                <ButtonLink to="/search" icon={<MagnifyingGlassIcon />}>
                  Find something
                </ButtonLink>
              ) : undefined
            }
          />
        )
      ) : (
        <ul className="grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 xl:grid-cols-7">
          {shown.map((i, n) => (
            <li key={i.id} className="rise-in" style={{ ["--i" as string]: Math.min(n, 10) }}>
              <PosterCard
                to={`/title/${i.type}/${i.id}`}
                poster={i.poster ?? art.poster(i.id)}
                title={i.name}
                subtitle={i.note}
                progress={"progress" in i ? i.progress : undefined}
                badge={kind === "all" ? <TypeBadge type={i.type} /> : undefined}
                actions={<CardActions item={i} undo={tab === "list"} />}
              />
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
