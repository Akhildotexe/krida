import { useState } from "react";
import { useQuery } from "convex/react";
import { BookmarkSimpleIcon, ClockCounterClockwiseIcon, MagnifyingGlassIcon } from "@phosphor-icons/react";
import { api } from "../../convex/_generated/api";
import { useAuthed } from "../lib/session";
import { art } from "../lib/cinemeta";
import { episodeLabel } from "../lib/format";
import { PosterCard, TypeBadge } from "../components/artwork";
import { ButtonLink, EmptyState, Segmented, Spinner } from "../components/ui";

type Tab = "list" | "history";
type Kind = "all" | "movie" | "series";

export function Library() {
  const { token } = useAuthed();
  const list = useQuery(api.library.list, { token });
  const history = useQuery(api.progress.history, { token });
  const [tab, setTab] = useState<Tab>("list");
  const [kind, setKind] = useState<Kind>("all");

  const items =
    tab === "list"
      ? (list ?? []).map((i) => ({
          key: i._id,
          type: i.type,
          imdbId: i.imdbId,
          name: i.name,
          poster: i.poster,
          subtitle: i.year,
          progress: undefined as number | undefined,
        }))
      : (history ?? []).map((r) => ({
          key: r._id,
          type: r.media.type,
          imdbId: r.media.imdbId,
          name: r.media.name,
          poster: r.media.poster,
          subtitle:
            r.media.type === "series"
              ? `${episodeLabel(r.media.season, r.media.episode)}${r.finished ? " · Watched" : ""}`
              : r.finished
                ? "Watched"
                : r.media.year,
          progress: r.finished ? undefined : r.position / r.duration,
        }));
  const shown = items.filter((i) => kind === "all" || i.type === kind);
  const loading = tab === "list" ? list === undefined : history === undefined;

  return (
    <main className="flex flex-col gap-6 px-4 pt-20 pb-16 md:px-12 md:pt-24">
      <h1 className="text-display font-semibold">Library</h1>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Segmented
          label="Library section"
          value={tab}
          onChange={setTab}
          options={[
            { value: "list", label: "My list", count: list?.length },
            { value: "history", label: "History", count: history?.length },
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

      {loading ? (
        <div className="grid h-64 place-items-center">
          <Spinner className="text-fg-faint" />
        </div>
      ) : shown.length === 0 ? (
        items.length > 0 ? (
          <EmptyState
            title={`No ${kind === "movie" ? "movies" : "shows"} here`}
            description={`Everything in ${tab === "list" ? "My list" : "History"} is the other type.`}
          />
        ) : tab === "list" ? (
          <EmptyState
            icon={<BookmarkSimpleIcon />}
            title="Nothing saved yet"
            description="Tap + on any title to keep it here for later."
            action={
              <ButtonLink to="/search" icon={<MagnifyingGlassIcon />}>
                Find something
              </ButtonLink>
            }
          />
        ) : (
          <EmptyState
            icon={<ClockCounterClockwiseIcon />}
            title="No history yet"
            description="What you watch shows up here, with where you left off."
          />
        )
      ) : (
        <ul className="grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 xl:grid-cols-7">
          {shown.map((i, n) => (
            <li key={i.key} className="rise-in" style={{ ["--i" as string]: Math.min(n, 10) }}>
              <PosterCard
                to={`/title/${i.type}/${i.imdbId}`}
                poster={i.poster ?? art.poster(i.imdbId)}
                title={i.name}
                subtitle={i.subtitle}
                progress={i.progress}
                badge={kind === "all" ? <TypeBadge type={i.type} /> : undefined}
              />
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
