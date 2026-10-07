import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "convex/react";
import { AnimatePresence, motion } from "motion/react";
import { CheckIcon, ListPlusIcon, MagnifyingGlassIcon, PlayIcon, StarIcon, XIcon } from "@phosphor-icons/react";
import { api } from "../../convex/_generated/api";
import { useAuthed } from "../lib/session";
import {
  art,
  episodeTitle,
  getMeta,
  nextEpisode,
  searchAll,
  useAsync,
  type MediaType,
  type Meta,
  type Video,
} from "../lib/cinemeta";
import { episodeLabel, timeLeft } from "../lib/format";
import { mediaFor, type Media } from "../lib/play";
import { Art, TypeBadge } from "../components/artwork";
import { Sheet } from "../components/sheet";
import { Button, cx, EmptyState, IconButton, Spinner } from "../components/ui";

export type Pick = { type: MediaType; id: string };

/**
 * Find something for the party without leaving it: search, or pick from what you were already
 * watching and what you saved.
 */
export function Finder({ onPick, autoFocus }: { onPick: (pick: Pick) => void; autoFocus?: boolean }) {
  const { token } = useAuthed();
  const [input, setInput] = useState("");
  const [query, setQuery] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const continueRows = useQuery(api.progress.continueWatching, { token });
  const myList = useQuery(api.library.list, { token });

  useEffect(() => {
    const t = setTimeout(() => setQuery(input.trim()), 250);
    return () => clearTimeout(t);
  }, [input]);
  useEffect(() => {
    if (autoFocus) inputRef.current?.focus();
  }, [autoFocus]);

  const results = useAsync(query.length >= 2 ? `search:${query.toLowerCase()}` : null, () => searchAll(query));

  return (
    <div className="@container flex flex-col gap-6">
      <form
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          setQuery(input.trim());
          inputRef.current?.blur();
        }}
        className="flex h-12 items-center gap-3 rounded-full bg-white/8 pr-1.5 pl-4 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent"
      >
        <MagnifyingGlassIcon size={18} className="shrink-0 text-fg-muted" />
        <input
          ref={inputRef}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Search movies and shows"
          aria-label="Search movies and shows"
          enterKeyHint="search"
          autoComplete="off"
          spellCheck={false}
          className="min-w-0 flex-1 bg-transparent text-subhead text-fg outline-none placeholder:text-fg-faint"
        />
        {input && (
          <IconButton
            type="button"
            size="sm"
            label="Clear search"
            onClick={() => {
              setInput("");
              inputRef.current?.focus();
            }}
          >
            <XIcon />
          </IconButton>
        )}
      </form>

      {query.length >= 2 ? (
        results.loading ? (
          <div className="grid h-40 place-items-center">
            <Spinner className="text-fg-faint" />
          </div>
        ) : results.error ? (
          <EmptyState title="Search isn’t answering" description="Cinemeta didn’t respond. Try again in a moment." />
        ) : (results.data?.length ?? 0) === 0 ? (
          <EmptyState title={`No results for “${query}”`} description="Check the spelling, or try fewer words." />
        ) : (
          <ul className="grid grid-cols-3 gap-x-3 gap-y-4 @lg:grid-cols-4 @2xl:grid-cols-5 @4xl:grid-cols-6">
            {results.data!.map((m, i) => (
              <li key={`${m.type}:${m.id}`} className="rise-in" style={{ ["--i" as string]: Math.min(i, 10) }}>
                <button onClick={() => onPick({ type: m.type, id: m.id })} className="group press-soft flex w-full flex-col gap-1.5 text-left">
                  <div className="relative w-full">
                    <Art
                      src={m.poster}
                      alt=""
                      fallbackTitle={m.name}
                      className="aspect-2/3 w-full rounded-[10px] img-outline group-hover:brightness-110"
                    />
                    <div className="absolute top-1.5 left-1.5">
                      <TypeBadge type={m.type} />
                    </div>
                  </div>
                  <span className="min-w-0 px-0.5">
                    <span className="block truncate text-body font-medium">{m.name}</span>
                    <span className="block truncate text-caption text-fg-faint">{m.releaseInfo}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )
      ) : (
        <div className="flex flex-col gap-6">
          {continueRows && continueRows.length > 0 && (
            <section className="flex flex-col gap-2">
              <h3 className="text-body font-medium text-fg-muted">Pick up where you left off</h3>
              <ul className="grid gap-1 @xl:grid-cols-2">
                {continueRows.slice(0, 8).map((r) => (
                  <li key={r._id}>
                    <button
                      onClick={() => onPick({ type: r.media.type, id: r.media.imdbId })}
                      className="flex w-full items-center gap-3 rounded-control p-1.5 text-left hover:bg-white/6"
                    >
                      <Art
                        src={r.media.background ?? art.background(r.media.imdbId)}
                        alt=""
                        fallbackTitle={r.media.name}
                        className="aspect-video w-24 shrink-0 rounded-[8px] img-outline"
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-body font-medium">{r.media.name}</span>
                        <span className="block truncate text-caption text-fg-faint">
                          {r.media.type === "series" ? `${episodeLabel(r.media.season, r.media.episode)} · ` : ""}
                          {r.finished ? "Finished" : timeLeft(r.position, r.duration)}
                        </span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {myList && myList.length > 0 && (
            <section className="flex flex-col gap-2">
              <h3 className="text-body font-medium text-fg-muted">From your list</h3>
              <ul className="grid grid-cols-3 gap-3 @lg:grid-cols-4 @2xl:grid-cols-6">
                {myList.slice(0, 12).map((item) => (
                  <li key={item._id}>
                    <button
                      onClick={() => onPick({ type: item.type, id: item.imdbId })}
                      className="group press-soft flex w-full flex-col gap-1.5 text-left"
                    >
                      <Art
                        src={item.poster ?? art.poster(item.imdbId)}
                        alt=""
                        fallbackTitle={item.name}
                        className="aspect-2/3 w-full rounded-[10px] img-outline group-hover:brightness-110"
                      />
                      <span className="block truncate px-0.5 text-body font-medium">{item.name}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {continueRows?.length === 0 && myList?.length === 0 && (
            <p className="text-body text-fg-faint">Search for anything above. Titles you save or start show up here too.</p>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * One title, picked from inside a party: play it for everyone now, or line it up. Shows get their
 * episode list, each with the same two choices.
 */
export function TitleSheet({
  pick,
  onClose,
  onPlay,
  onQueue,
  queuedIds,
  playLabel = "Play now",
}: {
  pick: Pick | null;
  onClose: () => void;
  onPlay: (media: Media, startAt?: number) => void;
  onQueue: (media: Media) => void;
  queuedIds: Set<string>;
  playLabel?: string;
}) {
  const meta = useAsync(pick ? `meta:${pick.type}:${pick.id}` : null, () => getMeta(pick!.type, pick!.id));
  return (
    <Sheet
      open={!!pick}
      onClose={onClose}
      title={meta.data?.name ?? "Loading…"}
      description={meta.data ? <MetaLine meta={meta.data} /> : undefined}
    >
      {meta.error ? (
        <EmptyState title="Couldn’t load this title" description="Cinemeta didn’t answer. Try again." />
      ) : !meta.data ? (
        <div className="grid h-48 place-items-center">
          <Spinner className="text-fg-faint" />
        </div>
      ) : (
        <TitleSheetBody
          key={meta.data.id}
          meta={meta.data}
          onPlay={onPlay}
          onQueue={onQueue}
          queuedIds={queuedIds}
          playLabel={playLabel}
        />
      )}
    </Sheet>
  );
}

function MetaLine({ meta }: { meta: Meta }) {
  const facts = [meta.releaseInfo ?? meta.year, meta.runtime, ...(meta.genres ?? meta.genre ?? []).slice(0, 2)].filter(Boolean);
  return (
    <span className="flex flex-wrap items-center gap-x-2">
      {meta.imdbRating && (
        <span className="inline-flex items-center gap-1 text-fg">
          <StarIcon weight="fill" className="text-accent" /> <span className="tabular-nums">{meta.imdbRating}</span>
        </span>
      )}
      {facts.join(" · ")}
    </span>
  );
}

function TitleSheetBody({
  meta,
  onPlay,
  onQueue,
  queuedIds,
  playLabel,
}: {
  meta: Meta;
  onPlay: (media: Media, startAt?: number) => void;
  onQueue: (media: Media) => void;
  queuedIds: Set<string>;
  playLabel: string;
}) {
  const { token } = useAuthed();
  const progress = useQuery(api.progress.forTitle, { token, imdbId: meta.id });

  // What the big button plays: resume, the next episode, or the start.
  const target = useMemo(() => {
    const latest = progress?.[0];
    if (meta.type === "movie") return { video: undefined as Video | undefined, startAt: latest && !latest.finished ? latest.position : 0 };
    const episodes = (meta.videos ?? []).filter((v) => v.season > 0);
    if (latest) {
      const current = episodes.find((v) => v.id === latest.videoId);
      if (current && !latest.finished) return { video: current, startAt: latest.position };
      const next = nextEpisode(meta, latest.videoId);
      if (next) return { video: next, startAt: 0 };
    }
    return { video: episodes[0], startAt: 0 };
  }, [meta, progress]);

  const primary = mediaFor(meta, target.video);
  const resuming = target.startAt > 60;
  const label =
    meta.type === "movie"
      ? resuming
        ? "Resume"
        : playLabel
      : `${resuming ? "Resume" : "Play"} ${episodeLabel(target.video?.season, target.video?.episode)}`;

  return (
    <div className="flex flex-col gap-6">
      <div className="relative overflow-hidden rounded-card">
        <Art src={meta.background ?? art.background(meta.id)} alt="" className="aspect-video w-full img-outline" />
      </div>
      {meta.description && <p className="line-clamp-4 text-body text-fg-muted">{meta.description}</p>}
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" icon={<PlayIcon weight="fill" />} onClick={() => onPlay(primary, target.startAt)}>
          {label}
        </Button>
        <QueueButton queued={queuedIds.has(primary.videoId)} onQueue={() => onQueue(primary)} withLabel />
      </div>
      {meta.type === "series" && (
        <EpisodePicker
          meta={meta}
          initialSeason={target.video?.season}
          progress={progress}
          queuedIds={queuedIds}
          onPlay={(v, startAt) => onPlay(mediaFor(meta, v), startAt)}
          onQueue={(v) => onQueue(mediaFor(meta, v))}
        />
      )}
    </div>
  );
}

export function QueueButton({
  queued,
  onQueue,
  withLabel,
  size = "md",
}: {
  queued: boolean;
  onQueue: () => void;
  withLabel?: boolean;
  size?: "md" | "lg";
}) {
  const icon = (
    <span className="relative grid size-[1em] place-items-center">
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.span
          key={queued ? "in" : "add"}
          initial={{ opacity: 0, scale: 0.25, filter: "blur(4px)" }}
          animate={{ opacity: 1, scale: 1, filter: "blur(0px)" }}
          exit={{ opacity: 0, scale: 0.25, filter: "blur(4px)" }}
          transition={{ type: "spring", duration: 0.3, bounce: 0 }}
          className="grid place-items-center"
        >
          {queued ? <CheckIcon weight="bold" /> : <ListPlusIcon />}
        </motion.span>
      </AnimatePresence>
    </span>
  );
  if (withLabel)
    return (
      <Button size={size} icon={icon} onClick={queued ? undefined : onQueue} aria-disabled={queued || undefined}>
        {queued ? "In Up next" : "Add to Up next"}
      </Button>
    );
  return (
    <IconButton
      size="sm"
      label={queued ? "Already in Up next" : "Add to Up next"}
      onClick={queued ? undefined : onQueue}
      className={cx(queued && "text-accent")}
    >
      {icon}
    </IconButton>
  );
}

function EpisodePicker({
  meta,
  initialSeason,
  progress,
  queuedIds,
  onPlay,
  onQueue,
}: {
  meta: Meta;
  initialSeason?: number;
  progress: { videoId: string; position: number; duration: number; finished: boolean }[] | undefined;
  queuedIds: Set<string>;
  onPlay: (video: Video, startAt?: number) => void;
  onQueue: (video: Video) => void;
}) {
  const seasons = useMemo(() => {
    const list = [...new Set((meta.videos ?? []).map((v) => v.season))].sort((a, b) => a - b);
    return [...list.filter((s) => s > 0), ...list.filter((s) => s === 0)];
  }, [meta.videos]);
  const [season, setSeason] = useState(initialSeason ?? seasons[0] ?? 1);
  const byVideo = useMemo(() => new Map((progress ?? []).map((p) => [p.videoId, p])), [progress]);
  const episodes = (meta.videos ?? []).filter((v) => v.season === season);

  return (
    <section className="flex flex-col gap-3">
      <div role="tablist" aria-label="Seasons" className="-mx-1 flex gap-1 overflow-x-auto px-1 scrollbar-none">
        {seasons.map((s) => (
          <button
            key={s}
            role="tab"
            aria-selected={s === season}
            onClick={() => setSeason(s)}
            className={cx(
              "press h-8 shrink-0 rounded-full px-3 text-body font-medium",
              s === season ? "bg-fg text-page" : "text-fg-muted hover:bg-white/8 hover:text-fg",
            )}
          >
            {s === 0 ? "Specials" : `Season ${s}`}
          </button>
        ))}
      </div>
      <ol className="-mx-2 flex flex-col">
        {episodes.map((v) => {
          const row = byVideo.get(v.id);
          const upcoming = v.released ? new Date(v.released).getTime() > Date.now() : false;
          return (
            <li key={v.id} className="flex items-center gap-1 rounded-control pr-1 hover:bg-white/6">
              <button
                disabled={upcoming}
                onClick={() => onPlay(v, row && !row.finished ? row.position : 0)}
                className="flex min-w-0 flex-1 items-center gap-3 p-2 text-left disabled:opacity-40"
                aria-label={`Play ${episodeLabel(v.season, v.episode)}, ${episodeTitle(v)}`}
              >
                <span className="relative w-24 shrink-0">
                  <Art src={v.thumbnail ?? art.background(meta.id)} alt="" className="aspect-video w-full rounded-[6px] img-outline" />
                  {row && !row.finished && (
                    <span className="absolute inset-x-1 bottom-1 h-0.5 overflow-hidden rounded-full bg-black/50">
                      <span className="block h-full bg-accent" style={{ width: `${(row.position / row.duration) * 100}%` }} />
                    </span>
                  )}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-body font-medium">
                    <span className="text-fg-faint tabular-nums">{v.episode}.</span> {episodeTitle(v)}
                  </span>
                  <span className="block truncate text-caption text-fg-faint">
                    {upcoming ? "Not out yet" : row?.finished ? "Watched" : row ? timeLeft(row.position, row.duration) : (v.overview ?? "")}
                  </span>
                </span>
              </button>
              {!upcoming && <QueueButton queued={queuedIds.has(v.id)} onQueue={() => onQueue(v)} />}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
