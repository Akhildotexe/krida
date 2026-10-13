import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useAction } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import {
  ArrowClockwiseIcon,
  ArrowDownIcon,
  ArrowUpIcon,
  CaretDownIcon,
  CheckIcon,
  FilmSlateIcon,
  PlayIcon,
  SparkleIcon,
  SubtitlesIcon,
  WarningCircleIcon,
} from "@phosphor-icons/react";
import { api } from "../../../convex/_generated/api";
import { currentScreen } from "../../lib/screen";
import { useAuthed } from "../../lib/session";
import { episodeLabel, formatSize, plural } from "../../lib/format";
import { errorMessage, type Media } from "./play";
import { Sheet } from "../../components/sheet";
import { Button, cx, EmptyState, Segmented, Spinner } from "../../components/ui";

type SourceList = FunctionReturnType<typeof api.sources.listRanked>;
export type SourceOption = SourceList["options"][number];
export type SourcesState = { key?: string; data?: SourceList; error?: string; loading: boolean };

/** `onPick` gets the file's list position and its key; send both, the position alone can point elsewhere once the
 * list is fetched again. */
type Pick = (index: number, key: string) => void;
/** What is playing: by key when the stream has one, else by list position (streams prepared before keys). */
type Current = { currentIndex?: number; currentKey?: string };

export function SourcesSheet({
  media,
  onClose,
  onPick,
  currentIndex,
  currentKey,
}: {
  media: Media | null;
  onClose: () => void;
  onPick: Pick;
} & Current) {
  const { token } = useAuthed();
  const list = useAction(api.sources.listRanked);
  const [state, setState] = useState<SourcesState>({ loading: false });
  const key = media ? `${media.type}:${media.videoId}` : undefined;

  const load = (refresh = false) => {
    if (!media || !key) return;
    setState({ key, loading: true });
    list({
      token,
      type: media.type,
      videoId: media.videoId,
      name: media.name,
      season: media.season,
      episode: media.episode,
      refresh,
      screen: currentScreen(),
    }).then(
      (data) => setState({ key, data, loading: false }),
      (error) => setState({ key, error: errorMessage(error, "Couldn't load sources. Try again."), loading: false }),
    );
  };

  useEffect(() => {
    if (key && state.key !== key) load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const subtitle = media?.episodeTitle ? `${media.name} · ${episodeLabel(media.season, media.episode)}` : media?.name;

  return (
    <Sheet
      open={!!media}
      onClose={onClose}
      scroll={false}
      title="Choose a source"
      description={<span className="block truncate">{subtitle}</span>}
      descriptionAction={
        state.data && (
          <button
            onClick={() => load(true)}
            className="relative inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-1 text-caption text-fg-faint after:absolute after:-inset-2.5 hover:bg-white/8 hover:text-fg"
          >
            <ArrowClockwiseIcon /> Refresh
          </button>
        )
      }
    >
      <SourcesPanel
        key={state.key}
        state={state}
        art={media?.background}
        currentIndex={currentIndex}
        currentKey={currentKey}
        onPick={onPick}
        onRetry={() => load(true)}
      />
    </Sheet>
  );
}

/** Everything inside the sheet, driven only by props. */
export function SourcesPanel({
  state,
  art,
  currentIndex,
  currentKey,
  onPick,
  onRetry,
}: {
  state: SourcesState;
  /** The title's backdrop, behind Krida's pick. */
  art?: string;
  onPick: Pick;
  onRetry: () => void;
} & Current) {
  if (state.loading || (!state.data && !state.error)) return <Loading />;
  if (state.error) {
    return (
      <EmptyState
        className="flex-1 pb-28"
        icon={<WarningCircleIcon />}
        title="Couldn’t load sources"
        description={state.error}
        action={<Button onClick={onRetry}>Try again</Button>}
      />
    );
  }
  if (state.data!.options.length === 0) {
    return (
      <EmptyState
        className="flex-1 pb-28"
        icon={<FilmSlateIcon />}
        title="No sources found"
        description="Nothing cached on TorBox matches this yet. New releases can take a day to show up."
      />
    );
  }
  return (
    <SourceList data={state.data!} art={art} currentIndex={currentIndex} currentKey={currentKey} onPick={onPick} />
  );
}

// ---------- labels

const RES_ORDER = ["2160p", "1440p", "1080p", "720p", "SD"];
const resKey = (o: SourceOption) => o.resolution ?? "other";
const resLabel = (r?: string) => (r === "2160p" ? "4K" : (r ?? "Unknown"));
/** Sharpest first; files without a listed resolution last. */
const resRank = (o: SourceOption) => {
  const i = RES_ORDER.indexOf(o.resolution ?? "");
  return i < 0 ? RES_ORDER.length : i;
};
const hdrName = (o: SourceOption) => (o.hdr.includes("DV") ? "Dolby Vision" : o.hdr[0]);
const hdrTag = (o: SourceOption) => (o.hdr.includes("DV") ? "DV" : o.hdr.length ? "HDR" : undefined);
const GROUPS = ["Multi", "Dual Audio", "Dubbed"];
const realLanguages = (o: SourceOption) => o.languages.filter((l) => !GROUPS.includes(l));

function audioLabel(o: SourceOption) {
  const real = realLanguages(o);
  if (real.length === 0) {
    if (o.languages.includes("Dual Audio")) return "Dual audio";
    if (o.languages.includes("Multi")) return "Several languages";
    return undefined;
  }
  return real.length <= 2 ? real.join(", ") : `${real.slice(0, 2).join(", ")} +${real.length - 2}`;
}

function subsLabel(o: SourceOption) {
  if (o.subtitles.length === 0) return undefined;
  if (o.subtitles.length === 1) return o.subtitles[0];
  return `${o.subtitles[0]} +${o.subtitles.length - 1}`;
}

/** The fullest sound a file has, e.g. "5.1" when it also has a stereo track. */
const widestChannels = (o: SourceOption) =>
  o.channels.reduce<string | undefined>((a, b) => (a === undefined || parseFloat(b) > parseFloat(a) ? b : a), undefined);

/** Subtitle languages listed in a file's details before "and N more". */
const SUBS_SHOWN = 6;

const mbps = (n: number) => `${n >= 10 ? Math.round(n) : n.toFixed(1)} Mbps`;

function mismatchLabel(m: string) {
  if (m === "OAD") return "Looks like an OAD";
  if (m === "Special") return "Looks like a special";
  if (m === "Spin-off") return "Looks like a spin-off";
  if (m === "Opening or ending") return "Looks like an opening or ending";
  return `Looks like ${m.startsWith("Final") ? "the " : ""}${m}`;
}

/** How a file copes with TorBox's conversion: a word for the pick, a sentence for the details, bars in the list. */
const SPEED: Record<SourceOption["speed"], { bars: number; word: string; note: string; text: string }> = {
  smooth: { bars: 3, word: "Smooth", note: "Plays smoothly", text: "Converts faster than playback." },
  slow: {
    bars: 2,
    word: "Slow start",
    note: "Slow to start",
    text: "Converts just ahead of playback, so the first seconds can stall.",
  },
  buffer: { bars: 1, word: "May buffer", note: "May buffer", text: "Converts slower than playback, so expect pauses." },
  unknown: { bars: 0, word: "Unknown", note: "Speed unknown", text: "Unknown: only the season pack’s size is listed." },
};

/** One line on why the pick is the pick, from the same facts the list shows. */
function pickReason(pick: SourceOption, options: SourceOption[]) {
  if (pick.speed === "slow") return "The best file found, though the first seconds can stall.";
  if (pick.speed === "buffer") return "The best file found, though it may pause while it converts.";
  if (pick.speed === "unknown") return "The best file found.";
  const sharper = options.filter((o) => !o.mismatch && resRank(o) < resRank(pick));
  if (sharper.length === 0) return "The sharpest file that plays without stalling.";
  if (sharper.some((o) => o.speed === "smooth")) return "The best file that plays without stalling.";
  const top = RES_ORDER[Math.min(...sharper.map(resRank))];
  return `The best file that plays without stalling. The ${resLabel(top)} ones can stall.`;
}

// ---------- list

type SortKey = "best" | "quality" | "speed" | "size";
/** 1 puts the best, smoothest or largest first; -1 turns the column around. */
type Sort = { key: SortKey; dir: 1 | -1 };
const BEST: Sort = { key: "best", dir: 1 };
/** A header sorts by its column, a second click turns it around, a third goes back to best first. */
const nextSort = (sort: Sort, key: SortKey): Sort =>
  sort.key !== key ? { key, dir: 1 } : sort.dir === 1 ? { key, dir: -1 } : BEST;
const ORDER_TEXT: Record<Exclude<SortKey, "best">, [string, string]> = {
  quality: ["sharpest first", "lowest first"],
  speed: ["smoothest first", "slowest first"],
  size: ["largest first", "smallest first"],
};

function compare({ key, dir }: Sort) {
  return (a: SourceOption, b: SourceOption) => {
    const by =
      key === "quality" ? (resRank(a) - resRank(b)) * dir
      : key === "speed" ? (SPEED[b.speed].bars - SPEED[a.speed].bars) * dir
      : key === "size" ?
        // Files without a size stay last either way.
        a.size === undefined || b.size === undefined ? Number(a.size === undefined) - Number(b.size === undefined)
        : (b.size - a.size) * dir
      : 0;
    return by || b.score - a.score;
  };
}

/** The four columns every row lines up on, so a file is found by scanning one: quality, audio, speed, size. */
const COLS =
  "grid grid-cols-[76px_minmax(0,1fr)_40px_64px] items-center gap-x-3 max-sm:grid-cols-[60px_minmax(0,1fr)_32px_56px] max-sm:gap-x-2";

const ANY = "any";

function SourceList({
  data,
  art,
  currentIndex,
  currentKey,
  onPick,
}: {
  data: SourceList;
  art?: string;
  onPick: Pick;
} & Current) {
  const { options } = data;
  const [res, setRes] = useState("all");
  const [audio, setAudio] = useState(ANY);
  const [sort, setSort] = useState<Sort>(BEST);
  const [open, setOpen] = useState<number | null>(null);
  const [showOdd, setShowOdd] = useState(false);
  // A tab picked at the clipped edge scrolls fully into view.
  const resTabs = useRef<HTMLDivElement>(null);
  useEffect(() => {
    resTabs.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({
      block: "nearest",
      inline: "nearest",
      behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
    });
  }, [res]);

  const isCurrent = (o: SourceOption) =>
    currentKey !== undefined
      ? o.keys.includes(currentKey)
      : currentIndex !== undefined && o.indices.includes(currentIndex);
  const pick = options.find((o) => o.index === data.pick);

  const resolutions = useMemo(() => {
    const counts = new Map<string, number>();
    for (const o of options) counts.set(resKey(o), (counts.get(resKey(o)) ?? 0) + 1);
    return [...RES_ORDER, "other"]
      .filter((r) => counts.has(r))
      .map((r) => ({ value: r, label: resLabel(r === "other" ? undefined : r), count: counts.get(r)! }));
  }, [options]);

  const audioChoices = useMemo(() => {
    const counts = new Map<string, number>();
    for (const o of options) for (const l of new Set(realLanguages(o))) counts.set(l, (counts.get(l) ?? 0) + 1);
    return [...counts].sort((a, b) => b[1] - a[1]).map(([value, count]) => ({ value, count }));
  }, [options]);

  const matches = options.filter(
    (o) =>
      (res === "all" || resKey(o) === res) &&
      (audio === ANY ||
        o.languages.includes(audio) ||
        (o.languages.includes("Dual Audio") && (audio === "English" || audio === "Japanese"))),
  );
  const sorted = [...matches].sort(compare(sort));
  const likely = sorted.filter((o) => !o.mismatch || isCurrent(o));
  const odd = sorted.filter((o) => o.mismatch && !isCurrent(o));

  const row = (o: SourceOption) => (
    <SourceRow
      key={o.index}
      option={o}
      current={isCurrent(o)}
      open={open === o.index}
      onToggle={() => setOpen(open === o.index ? null : o.index)}
      onPick={() => onPick(o.index, o.key)}
    />
  );

  return (
    // The pick, the tabs and the column headers stay put; only the rows under them scroll.
    <div className="flex min-h-0 flex-1 flex-col">
      {pick && (
        <PickCard
          option={pick}
          art={art}
          reason={pickReason(pick, options)}
          current={isCurrent(pick)}
          onPick={() => onPick(pick.index, pick.key)}
        />
      )}

      {resolutions.length > 1 && (
        <div ref={resTabs} className="flex shrink-0 flex-col pt-4">
          <Segmented
            label="Filter by resolution"
            value={res}
            onChange={setRes}
            // Scrolls under the pane's edge, where it fades, with the tabs on the content's edge.
            className="-mx-6 px-6 scroll-px-6"
            options={[{ value: "all", label: "All", count: options.length }, ...resolutions]}
          />
        </div>
      )}

      {/* On the rows' columns: the same padding, grid and caret slot. */}
      <div className={cx("-mx-2 flex shrink-0 pl-2", resolutions.length > 1 ? "mt-2" : "mt-4")}>
        <div className={cx(COLS, "min-w-0 flex-1 pr-3 max-sm:pr-2")}>
          <SortHeader label="Quality" column="quality" sort={sort} onSort={setSort} className="justify-self-start" />
          <AudioMenu value={audio} onChange={setAudio} choices={audioChoices} />
          <SortHeader label="Speed" column="speed" sort={sort} onSort={setSort} className="justify-self-center" />
          <SortHeader label="Size" column="size" sort={sort} onSort={setSort} className="justify-self-end" />
        </div>
        <span className="w-8 shrink-0" />
      </div>

      <div className="-mx-6 min-h-0 flex-1 overflow-y-auto overscroll-contain px-6 scroll-fade-y">
        {likely.length === 0 && odd.length === 0 ? (
          <EmptyState
            title="No files match"
            description={`Nothing here has ${[
              audio !== ANY && `${audio} audio`,
              res !== "all" && (res === "other" ? "without a listed resolution" : `in ${resLabel(res)}`),
            ]
              .filter(Boolean)
              .join(", ")}.`}
            action={
              <Button
                onClick={() => {
                  setAudio(ANY);
                  setRes("all");
                }}
              >
                Clear filters
              </Button>
            }
          />
        ) : (
          <>
            <ul className="-mx-2 flex flex-col">{likely.map(row)}</ul>
            {odd.length > 0 && (
              <>
                <button
                  onClick={() => setShowOdd(!showOdd)}
                  aria-expanded={showOdd}
                  className="-mx-2 mt-2 flex h-10 items-center gap-2 rounded-control px-2 text-left text-caption text-fg-faint hover:bg-white/6 hover:text-fg"
                >
                  <CaretDownIcon className={cx("transition-transform duration-150 ease-out", showOdd && "rotate-180")} />
                  {showOdd ? "Hide" : "Show"} {plural(odd.length, "file", "files")} that look like another episode
                </button>
                {showOdd && <ul className="-mx-2 flex flex-col">{odd.map(row)}</ul>}
              </>
            )}
            {audio !== ANY && (
              <p className="mt-4 text-caption text-fg-faint">
                {plural(matches.length, "file matches", "files match")} out of {options.length}.
              </p>
            )}
          </>
        )}
      </div>
    </div>
  );
}

// ---------- pieces

/** The pick's own shape and the rows' columns while the list loads, so nothing jumps when it arrives. */
function Loading() {
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <section className="flex h-44 shrink-0 flex-col justify-between rounded-menu bg-surface p-4 shadow-[inset_0_1px_0_oklch(1_0_0/0.1)]">
        <p className="flex items-center gap-1.5 text-caption font-medium text-fg-faint">
          <SparkleIcon weight="fill" aria-hidden />
          Krida’s pick
        </p>
        <p className="flex items-center gap-2.5 text-body text-fg-muted">
          <Spinner />
          Asking AIOStreams for cached sources…
        </p>
        <div className="h-13 rounded-control bg-white/4" />
      </section>
      <div className="mt-6 flex flex-col">
        {[96, 72, 120, 64, 88, 104].map((width, i) => (
          // Ends where a row's columns end, before its caret.
          <div key={i} className={cx(COLS, "min-h-12 pr-9 max-sm:pr-8")}>
            <span className="flex flex-col gap-1.5">
              <span className="skeleton h-3 w-9 rounded-sm" />
              <span className="skeleton h-2.5 w-12 rounded-sm" />
            </span>
            <span className="flex flex-col gap-1.5">
              <span className="skeleton h-3 rounded-sm" style={{ width }} />
              <span className="skeleton h-2.5 w-18 rounded-sm" />
            </span>
            <span className="skeleton h-3 w-3 justify-self-center rounded-sm" />
            <span className="skeleton h-3 w-12 justify-self-end rounded-sm" />
          </div>
        ))}
      </div>
    </div>
  );
}

/** What's on now: a small lit drop, since the accent alone is the same white as the text. */
function PlayingTag() {
  return <span className="lens inline-flex h-6 shrink-0 items-center rounded-full px-2.5 text-caption font-medium text-fg">Playing</span>;
}

/** The title's backdrop shows on the right and fades out under the words and the facts. */
const PICK_SCRIM =
  "linear-gradient(90deg, var(--color-surface) 28%, oklch(0.18 0.007 60 / 0.72) 58%, oklch(0.18 0.007 60 / 0.3))," +
  "linear-gradient(0deg, var(--color-surface) 22%, oklch(0.18 0.007 60 / 0) 62%)";

function PickCard({
  option: o,
  art,
  reason,
  current,
  onPick,
}: {
  option: SourceOption;
  art?: string;
  reason: string;
  current: boolean;
  onPick: () => void;
}) {
  const [artFailed, setArtFailed] = useState(false);
  const picture = [o.resolution && resLabel(o.resolution), hdrName(o)].filter(Boolean).join(" ");
  const facts = [
    // Channels only with one language: "English, Italian 5.1" reads as if only Italian had it.
    ["Audio", [audioLabel(o) ?? "Not listed", realLanguages(o).length <= 1 && widestChannels(o)].filter(Boolean).join(" ")],
    ["Subtitles", subsLabel(o) ?? "None"],
    ["Playback", SPEED[o.speed].word],
    ["Size", formatSize(o.size) ?? "Unknown"],
  ].filter((fact): fact is [string, string] => !!fact[1]);
  return (
    <section aria-label="Krida’s pick" className="relative isolate shrink-0 overflow-hidden rounded-menu bg-surface">
      {art && !artFailed && (
        <img
          src={art}
          alt=""
          decoding="async"
          onError={() => setArtFailed(true)}
          className="absolute inset-0 -z-10 size-full object-cover object-[70%_30%]"
        />
      )}
      <div aria-hidden className="absolute inset-0 -z-10" style={{ background: PICK_SCRIM }} />
      <div className="p-4">
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <p className="flex items-center gap-1.5 text-caption font-medium text-fg">
              <SparkleIcon weight="fill" aria-hidden />
              Krida’s pick
            </p>
            <p className="mt-1.5 truncate text-title font-semibold">
              {picture || o.quality || <span className="font-normal text-fg-muted">Format not listed</span>}
              {picture && o.quality && <span className="font-normal text-fg-muted"> · {o.quality}</span>}
            </p>
            <p className="mt-0.5 text-body text-pretty text-fg-muted">{reason}</p>
          </div>
          {current ? (
            <span className="mt-1">
              <PlayingTag />
            </span>
          ) : (
            <Button
              variant="primary"
              icon={<PlayIcon weight="fill" />}
              onClick={onPick}
              className="shadow-[0_0_28px_-6px_oklch(1_0_0/0.45)]"
            >
              Play
            </Button>
          )}
        </div>
        {/* The gaps between the cells are the dividers. Each cell is as wide as its value, so a long language list
            takes the room short sizes leave; on phones they sit two by two. */}
        <dl className="mt-3.5 flex gap-px overflow-hidden rounded-control bg-white/8 max-sm:grid max-sm:grid-cols-2">
          {facts.map(([label, value]) => (
            <div key={label} className="min-w-0 flex-auto bg-page/85 px-3 py-2">
              <dt className="text-caption text-fg-faint">{label}</dt>
              <dd className="truncate text-body font-medium tabular-nums" title={value}>
                {value}
              </dd>
            </div>
          ))}
        </dl>
      </div>
      {/* The rim sits over the artwork, which would cover an inset shadow on the card itself. */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 rounded-[inherit] shadow-[inset_0_1px_0_oklch(1_0_0/0.14),inset_0_0_0_1px_oklch(1_0_0/0.07)]"
      />
    </section>
  );
}

const BARS = [5, 9, 13];

/**
 * How well a file keeps up in the browser, as signal bars, so the column compares at a glance. Only a file that may
 * buffer gets a color: that one is a warning. The playing file's bars move instead.
 */
function SpeedMeter({ speed, playing }: { speed: SourceOption["speed"]; playing: boolean }) {
  if (!playing && speed === "unknown") {
    return (
      <span title={SPEED.unknown.note} className="text-caption text-fg-faint">
        <span aria-hidden>–</span>
        <span className="sr-only">{SPEED.unknown.note}</span>
      </span>
    );
  }
  const { bars, note } = SPEED[speed];
  const label = playing ? "Playing" : note;
  return (
    <span role="img" aria-label={label} title={label} className="flex h-3.25 items-end gap-0.5">
      {BARS.map((height, i) => (
        <span
          key={height}
          style={playing ? { height: 13, animationDelay: `${-0.35 * i}s` } : { height }}
          className={cx(
            "w-0.75 rounded-full",
            playing ? "origin-bottom animate-[playing-bar_1s_ease-in-out_infinite_alternate] bg-fg motion-reduce:animate-none"
            : i >= bars ? "bg-white/16"
            : bars === 3 ? "bg-fg"
            : bars === 2 ? "bg-fg-muted"
            : "bg-warning",
          )}
        />
      ))}
    </span>
  );
}

function SortHeader({
  label,
  column,
  sort,
  onSort,
  className,
}: {
  label: string;
  column: Exclude<SortKey, "best">;
  sort: Sort;
  onSort: (sort: Sort) => void;
  className?: string;
}) {
  const on = sort.key === column;
  const state = on ? `${label}, ${ORDER_TEXT[column][sort.dir === 1 ? 0 : 1]}` : `Sort by ${label.toLowerCase()}`;
  return (
    <button
      onClick={() => onSort(nextSort(sort, column))}
      aria-label={state}
      title={state}
      className={cx(
        // Taller to the touch than it looks.
        "relative -mx-2 inline-flex h-8 items-center gap-0.5 rounded-full px-2 text-caption font-medium whitespace-nowrap after:absolute after:-inset-y-1.5 after:inset-x-0",
        on ? "text-fg" : "text-fg-faint hover:bg-white/6 hover:text-fg",
        className,
      )}
    >
      {label}
      {on && (sort.dir === 1 ? <ArrowDownIcon aria-hidden className="size-3" /> : <ArrowUpIcon aria-hidden className="size-3" />)}
    </button>
  );
}

function SourceRow({
  option: o,
  current,
  open,
  onToggle,
  onPick,
}: {
  option: SourceOption;
  current: boolean;
  open: boolean;
  onToggle: () => void;
  onPick: () => void;
}) {
  const audio = audioLabel(o);
  const subs = subsLabel(o);
  const kind = [hdrTag(o), o.upscale && "AI upscale", o.quality ?? o.codec].filter(Boolean).join(" · ");
  const detailsId = `source-${o.index}`;

  // Two lines, each column the same thing on every row: the picture, what it sounds like, how it plays, its size.
  // Codecs, bitrates and where it was found are in the details.
  return (
    // Open, the row and its details are one card, so it's clear which file they describe.
    <li className={cx("rounded-card", open && "bg-white/4")}>
      <div className={cx("flex rounded-card", current ? "lens" : "hover:bg-white/6")}>
        <button
          onClick={onPick}
          aria-current={current || undefined}
          className={cx(COLS, "press-soft min-h-12 min-w-0 flex-1 py-2 pr-3 pl-2 text-left max-sm:pr-2")}
        >
          <span className="flex min-w-0 flex-col">
            <span className={cx("text-body font-semibold", o.resolution === "2160p" ? "text-fg" : "text-fg-muted")}>
              {o.resolution ? resLabel(o.resolution) : (
                <span title="Resolution not listed" className="font-normal text-fg-faint">
                  <span aria-hidden>–</span>
                  <span className="sr-only">Resolution not listed</span>
                </span>
              )}
            </span>
            {kind && <span className="truncate text-caption text-fg-faint">{kind}</span>}
          </span>
          <span className="flex min-w-0 flex-col">
            <span className="truncate text-body text-fg" title={o.languages.join(", ")}>
              {audio ?? <span className="text-fg-faint">Audio not listed</span>}
            </span>
            {o.mismatch ? (
              <span className="truncate text-caption font-medium text-danger">{mismatchLabel(o.mismatch)}</span>
            ) : (
              <span className="flex min-w-0 items-center gap-1 text-caption text-fg-faint" title={o.subtitles.join(", ")}>
                <SubtitlesIcon className="shrink-0" aria-label="Subtitles" />
                <span className="truncate">{subs ?? "None"}</span>
              </span>
            )}
          </span>
          <span className="justify-self-center">
            <SpeedMeter speed={o.speed} playing={current} />
          </span>
          <span className="text-right text-body text-fg-muted tabular-nums">
            {o.size ? formatSize(o.size) : (
              <span title="Size unknown" className="text-fg-faint">
                <span aria-hidden>–</span>
                <span className="sr-only">Size unknown</span>
              </span>
            )}
          </span>
        </button>
        <button
          onClick={onToggle}
          aria-expanded={open}
          aria-controls={detailsId}
          aria-label="Details"
          className="grid w-8 shrink-0 place-items-center self-stretch rounded-card text-fg-faint hover:text-fg"
        >
          <CaretDownIcon className={cx("transition-transform duration-150 ease-out", open && "rotate-180")} />
        </button>
      </div>
      {open && <SourceDetails id={detailsId} option={o} current={current} onPick={onPick} />}
    </li>
  );
}

function SourceDetails({
  id,
  option: o,
  current,
  onPick,
}: {
  id: string;
  option: SourceOption;
  current: boolean;
  onPick: () => void;
}) {
  const video = [
    resLabel(o.resolution),
    o.codec,
    o.tenBit && "10-bit",
    ...o.hdr,
    o.bitrate && mbps(o.bitrate),
    o.upscale && "AI upscale",
  ]
    .filter(Boolean)
    .join(" · ");
  const [allSubs, setAllSubs] = useState(false);
  // Packs can list thirty subtitle languages; a few, then the rest on request, keep the details scannable.
  const subsShown = allSubs || o.subtitles.length <= SUBS_SHOWN + 1 ? o.subtitles : o.subtitles.slice(0, SUBS_SHOWN);
  const audio = [realLanguages(o).join(", "), o.audio.join(", "), o.channels.join(", ")].filter(Boolean).join(" · ");
  const found = `${o.foundOn.join(", ")}${o.indices.length > 1 ? ` · ${plural(o.indices.length, "copy", "copies")}` : ""}`;
  // Rows without a value are left out.
  const rows: [string, ReactNode][] = [
    ["Episode", o.mismatch && mismatchLabel(o.mismatch)],
    ["Video", video],
    ["Audio", audio || "Not listed"],
    [
      "Subtitles",
      o.subtitles.length === 0 ? (
        "None listed"
      ) : (
        <>
          {subsShown.join(", ")}
          {/* The same button stays to fold the list back, so focus isn't dropped when it opens. */}
          {o.subtitles.length > SUBS_SHOWN + 1 && (
            <>
              {" "}
              <button
                aria-expanded={allSubs}
                onClick={() => setAllSubs(!allSubs)}
                className="relative font-medium text-fg underline decoration-fg-faint underline-offset-2 after:absolute after:-inset-2 hover:decoration-fg"
              >
                {allSubs ? "Show fewer" : `and ${o.subtitles.length - SUBS_SHOWN} more`}
              </button>
            </>
          )}
        </>
      ),
    ],
    [
      "In the browser",
      <>
        H.264 with stereo sound. {SPEED[o.speed].text}
        {o.dvOnly && " Dolby Vision without HDR10, so colors can look off."}
        {!o.dvOnly && o.hdr.length > 0 &&
          (currentScreen() === "hdr"
            ? " HDR is kept in 8-bit, so dark scenes can band."
            : " This screen isn’t showing HDR, so it plays darker than an SDR copy.")}
      </>,
    ],
    [
      "Size",
      <span key="size" className="tabular-nums">
        {o.size ? formatSize(o.size) : "Unknown"}
        {o.packSize && ` from a ${formatSize(o.packSize)} pack`}
      </span>,
    ],
    ["Release group", o.group],
    ["Service", o.service],
    ["Found on", found],
    ["File", <span key="file" className="[overflow-wrap:anywhere]">{o.filename ?? "Unknown"}</span>],
  ];
  return (
    // On the audio column's edge (row padding 8 + quality 76 + gap 12); phones keep the width for the values.
    <div id={id} className="flex flex-col gap-3 px-2 pt-2 pb-3 sm:pl-24">
      <dl className="grid grid-cols-[96px_1fr] gap-x-3 gap-y-2 text-caption">
        {rows.filter(([, value]) => value).map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-fg-faint">{label}</dt>
            <dd className="text-fg-muted">{value}</dd>
          </div>
        ))}
      </dl>
      {!current && (
        <Button icon={<PlayIcon weight="fill" />} onClick={onPick} className="self-start">
          Play this source
        </Button>
      )}
    </div>
  );
}

// ---------- audio menu

/** The Audio column's header: filters the list by audio language. */
function AudioMenu({
  value,
  onChange,
  choices,
}: {
  value: string;
  onChange: (value: string) => void;
  choices: { value: string; count: number }[];
}) {
  const [open, setOpen] = useState(false);
  // Opens upward when the screen ends before the menu would.
  const [up, setUp] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const all = [{ value: ANY, label: "Any audio", count: undefined }, ...choices.map((c) => ({ ...c, label: c.value }))];
  const active = value !== ANY;
  const items = () => [...(menu.current?.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]') ?? [])];

  useEffect(() => {
    if (!open) return;
    // Focus moves in, onto the current choice.
    (items().find((b) => b.getAttribute("aria-checked") === "true") ?? items()[0])?.focus();
    const onDown = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [open]);

  const close = () => {
    setOpen(false);
    trigger.current?.focus();
  };
  const show = () => {
    const rect = trigger.current?.getBoundingClientRect();
    const height = menu.current?.offsetHeight ?? 0;
    if (rect) setUp(rect.bottom + 4 + height > window.innerHeight - 8 && rect.top - 4 - height >= 8);
    setOpen(true);
  };

  return (
    <div
      ref={root}
      className="relative min-w-0 justify-self-start"
      // Tabbing out closes it, like a click outside.
      onBlur={(e) => {
        if (open && !root.current?.contains(e.relatedTarget)) setOpen(false);
      }}
    >
      <button
        ref={trigger}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={active ? `Audio: ${value}` : "Filter by audio"}
        onClick={() => (open ? setOpen(false) : show())}
        onKeyDown={(e) => {
          if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
          e.preventDefault();
          show();
        }}
        className={cx(
          "relative -mx-2 flex h-8 max-w-[calc(100%+16px)] items-center gap-1 rounded-full px-2 text-caption font-medium whitespace-nowrap after:absolute after:-inset-y-1.5 after:inset-x-0",
          active ? "bg-white/10 text-fg hover:bg-white/15" : "text-fg-faint hover:bg-white/6 hover:text-fg",
        )}
      >
        <span className="truncate">{active ? `${value} audio` : "Audio"}</span>
        <CaretDownIcon className="size-3 shrink-0" aria-hidden />
      </button>
      <div
        ref={menu}
        role="menu"
        aria-label="Audio"
        data-open={open || undefined}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            // Closes the menu, not the sheet around it.
            e.stopPropagation();
            e.preventDefault();
            close();
            return;
          }
          const list = items();
          const at = list.indexOf(document.activeElement as HTMLButtonElement);
          const to =
            e.key === "ArrowDown" ? (at + 1) % list.length
            : e.key === "ArrowUp" ? (at - 1 + list.length) % list.length
            : e.key === "Home" ? 0
            : e.key === "End" ? list.length - 1
            : null;
          if (to === null) return;
          e.preventDefault();
          list[to]?.focus();
        }}
        className={cx(
          // Solid: it opens inside the glass sheet, and glass inside glass can't see the page.
          "absolute -left-2 z-20 max-h-80 w-56 overflow-y-auto overscroll-contain rounded-menu bg-overlay p-1 shadow-overlay",
          up ? "bottom-full mb-1 origin-bottom-left" : "top-full mt-1 origin-top-left",
          "invisible scale-95 opacity-0 transition-[opacity,scale,visibility] duration-100 ease-in",
          // Visible at once on open (only the fade and scale animate), or focus can't move in.
          "data-open:visible data-open:scale-100 data-open:opacity-100 data-open:transition-[opacity,scale] data-open:duration-200 data-open:ease-snappy",
        )}
      >
        {all.map((c) => {
          const selected = c.value === value;
          return (
            <button
              key={c.value}
              role="menuitemradio"
              aria-checked={selected}
              tabIndex={open ? 0 : -1}
              onClick={() => {
                onChange(c.value);
                close();
              }}
              className="flex h-9 w-full items-center gap-2 rounded-control px-2 text-left text-body pointer-coarse:h-11 hover:bg-white/8 focus-visible:bg-white/8"
            >
              <span className="grid size-4 shrink-0 place-items-center text-accent">
                {selected && <CheckIcon weight="bold" />}
              </span>
              <span className={cx("min-w-0 flex-1 truncate", selected ? "text-fg" : "text-fg-muted")}>{c.label}</span>
              {c.count !== undefined && <span className="shrink-0 text-caption text-fg-faint tabular-nums">{c.count}</span>}
            </button>
          );
        })}
      </div>
    </div>
  );
}
