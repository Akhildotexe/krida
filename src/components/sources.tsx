import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useAction } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import {
  ArrowClockwiseIcon,
  CaretDownIcon,
  CheckIcon,
  FilmSlateIcon,
  HourglassMediumIcon,
  LightningIcon,
  PlayIcon,
  SparkleIcon,
  SpeakerHighIcon,
  SubtitlesIcon,
  WarningCircleIcon,
} from "@phosphor-icons/react";
import { api } from "../../convex/_generated/api";
import { currentScreen } from "../lib/screen";
import { useAuthed } from "../lib/session";
import { episodeLabel, formatSize, plural } from "../lib/format";
import { errorMessage, type Media } from "../lib/play";
import { Sheet } from "./sheet";
import { Button, cx, EmptyState, Segmented, Spinner } from "./ui";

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
  currentIndex,
  currentKey,
  onPick,
  onRetry,
}: {
  state: SourcesState;
  onPick: Pick;
  onRetry: () => void;
} & Current) {
  if (state.loading || (!state.data && !state.error)) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 pb-12 text-fg-muted">
        <Spinner />
        <p className="text-body">Asking AIOStreams for cached sources…</p>
      </div>
    );
  }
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
  return <SourceList data={state.data!} currentIndex={currentIndex} currentKey={currentKey} onPick={onPick} />;
}

// ---------- labels

const RES_ORDER = ["2160p", "1440p", "1080p", "720p", "SD"];
const resKey = (o: SourceOption) => o.resolution ?? "other";
const resLabel = (r?: string) => (r === "2160p" ? "4K" : (r ?? "Unknown"));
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

/** Subtitle languages listed in a file's details before "and N more". */
const SUBS_SHOWN = 6;

const mbps = (n: number) => `${n >= 10 ? Math.round(n) : n.toFixed(1)} Mbps`;

function formatLine(o: SourceOption) {
  const head = [o.quality, o.hdr.includes("DV") ? "Dolby Vision" : o.hdr[0]].filter(Boolean).join(" ");
  const tail = [o.codec, o.tenBit ? "10-bit" : undefined].filter(Boolean).join(" ");
  return { head: head || tail, tail: head ? tail : "" };
}

function mismatchLabel(m: string) {
  if (m === "OAD") return "Looks like an OAD";
  if (m === "Special") return "Looks like a special";
  if (m === "Spin-off") return "Looks like a spin-off";
  if (m === "Opening or ending") return "Looks like an opening or ending";
  return `Looks like ${m.startsWith("Final") ? "the " : ""}${m}`;
}

function speedText(o: SourceOption) {
  switch (o.speed) {
    case "smooth":
      return "Converts faster than playback.";
    case "slow":
      return "Converts just ahead of playback, so the first seconds can stall.";
    case "buffer":
      return "Converts slower than playback, so expect pauses.";
    default:
      return "Unknown: only the season pack's size is listed.";
  }
}

// ---------- list

type Sort = "best" | "addon" | "small" | "large";
const SORTS: { value: Sort; label: string }[] = [
  { value: "best", label: "Best first" },
  { value: "addon", label: "AIOStreams order" },
  { value: "small", label: "Smallest first" },
  { value: "large", label: "Largest first" },
];
const ANY = "any";

function SourceList({
  data,
  currentIndex,
  currentKey,
  onPick,
}: {
  data: SourceList;
  onPick: Pick;
} & Current) {
  const { options } = data;
  const [res, setRes] = useState("all");
  const [audio, setAudio] = useState(ANY);
  const [subs, setSubs] = useState(ANY);
  const [sort, setSort] = useState<Sort>("best");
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

  const languageCounts = (pickOut: (o: SourceOption) => string[]) => {
    const counts = new Map<string, number>();
    for (const o of options) for (const l of new Set(pickOut(o))) counts.set(l, (counts.get(l) ?? 0) + 1);
    return [...counts].sort((a, b) => b[1] - a[1]).map(([value, count]) => ({ value, label: value, count }));
  };
  const audioChoices = useMemo(() => languageCounts(realLanguages), [options]); // eslint-disable-line react-hooks/exhaustive-deps
  const subChoices = useMemo(() => languageCounts((o) => o.subtitles), [options]); // eslint-disable-line react-hooks/exhaustive-deps

  const matches = options.filter(
    (o) =>
      (res === "all" || resKey(o) === res) &&
      (audio === ANY ||
        o.languages.includes(audio) ||
        (o.languages.includes("Dual Audio") && (audio === "English" || audio === "Japanese"))) &&
      (subs === ANY || o.subtitles.includes(subs)),
  );
  const sorted = [...matches].sort(
    {
      best: (a: SourceOption, b: SourceOption) => b.score - a.score,
      addon: (a: SourceOption, b: SourceOption) => a.index - b.index,
      small: (a: SourceOption, b: SourceOption) => (a.size ?? Infinity) - (b.size ?? Infinity),
      large: (a: SourceOption, b: SourceOption) => (b.size ?? -1) - (a.size ?? -1),
    }[sort],
  );
  const likely = sorted.filter((o) => !o.mismatch || isCurrent(o));
  const odd = sorted.filter((o) => o.mismatch && !isCurrent(o));
  const filtered = audio !== ANY || subs !== ANY;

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
    // The pick and the filters stay put; only the list under them scrolls.
    <div className="flex min-h-0 flex-1 flex-col">
      {pick && <PickCard option={pick} current={isCurrent(pick)} onPick={() => onPick(pick.index, pick.key)} />}

      <div className="flex shrink-0 flex-col gap-2 pt-4 pb-2">
        {resolutions.length > 1 && (
          <div ref={resTabs} className="flex flex-col">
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
        <div className="flex flex-wrap items-center gap-1">
          <FilterMenu label="Audio" value={audio} onChange={setAudio} anyLabel="Any" choices={audioChoices} />
          <FilterMenu label="Subtitles" value={subs} onChange={setSubs} anyLabel="Any" choices={subChoices} />
          <FilterMenu
            label="Sort"
            value={sort}
            onChange={(v) => setSort(v as Sort)}
            choices={SORTS}
            align="end"
            quiet
            className="ml-auto"
          />
        </div>
      </div>

      <div className="-mx-6 min-h-0 flex-1 overflow-y-auto overscroll-contain px-6 scroll-fade-y">
      {likely.length === 0 && odd.length === 0 ? (
        <EmptyState
          title="No files match"
          description={`Nothing here has ${[
            audio !== ANY && `${audio} audio`,
            subs !== ANY && `${subs} subtitles`,
            res !== "all" && (res === "other" ? "without a listed resolution" : `in ${resLabel(res)}`),
          ]
            .filter(Boolean)
            .join(", ")}.`}
          action={
            <Button
              onClick={() => {
                setAudio(ANY);
                setSubs(ANY);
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
          {filtered && (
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

/** A quiet tag, the same on the pick and every row: 4K reads brighter, nothing louder. */
function ResBadge({ resolution }: { resolution?: string }) {
  if (!resolution)
    return (
      <span title="Resolution not listed" className="inline-grid h-6 w-14 shrink-0 place-items-center text-caption text-fg-faint">
        <span aria-hidden>–</span>
        <span className="sr-only">Resolution not listed</span>
      </span>
    );
  return (
    <span
      className={cx(
        "inline-grid h-6 w-14 shrink-0 place-items-center rounded-full bg-white/8 text-caption font-semibold tabular-nums",
        resolution === "2160p" ? "text-fg" : "text-fg-muted",
      )}
    >
      {resLabel(resolution)}
    </span>
  );
}

/** What's on now: a small lit drop, since the accent alone is the same white as the text. */
function PlayingTag() {
  return <span className="lens inline-flex h-6 shrink-0 items-center rounded-full px-2.5 text-caption font-medium text-fg">Playing</span>;
}

function PickCard({ option: o, current, onPick }: { option: SourceOption; current: boolean; onPick: () => void }) {
  const { head, tail } = formatLine(o);
  // The size leads the second line, so a long format can't push it out of view.
  const why = [
    o.size && formatSize(o.size),
    audioLabel(o),
    o.subtitles.length ? `${subsLabel(o)} subtitles` : undefined,
  ].filter(Boolean);
  return (
    <section aria-label="Krida's pick" className="-mx-2 flex items-center gap-3 rounded-card bg-white/6 py-3 pr-3 pl-2 shadow-[inset_0_1px_0_oklch(1_0_0/0.1)]">
      <ResBadge resolution={o.resolution} />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <p className="flex items-center gap-1 text-caption text-fg-faint">
          <LightningIcon weight="fill" aria-hidden />
          Krida’s pick
        </p>
        <p className="truncate text-body font-medium text-fg">
          {head || <span className="font-normal text-fg-muted">Format not listed</span>}
          {tail && <span className="font-normal text-fg-muted"> · {tail}</span>}
        </p>
        {why.length > 0 && <p className="line-clamp-2 text-caption text-fg-muted tabular-nums">{why.join(" · ")}</p>}
      </div>
      {current ? (
        <PlayingTag />
      ) : (
        <Button variant="primary" icon={<PlayIcon weight="fill" />} onClick={onPick}>
          Play
        </Button>
      )}
    </section>
  );
}

/**
 * The one status a row has room for, most important first. Details tells the rest. Only a likely wrong episode
 * is colored; speed and upscaling are notes, neutral with an icon, so a list of big remuxes isn't a column of color.
 */
type Status = { text: string; tone: "playing" | "note" | "danger"; icon?: typeof SparkleIcon };

function statusOf(o: SourceOption, current: boolean): Status | undefined {
  if (current) return { text: "Playing", tone: "playing" };
  if (o.mismatch) return { text: mismatchLabel(o.mismatch), tone: "danger" };
  if (o.speed === "buffer") return { text: "May buffer", tone: "note", icon: HourglassMediumIcon };
  if (o.speed === "slow") return { text: "Slow to start", tone: "note", icon: HourglassMediumIcon };
  if (o.upscale) return { text: "AI upscale", tone: "note", icon: SparkleIcon };
  return undefined;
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
  const { head, tail } = formatLine(o);
  const audio = audioLabel(o);
  const subs = subsLabel(o);
  const status = statusOf(o, current);
  const detailsId = `source-${o.index}`;

  // Two lines at most, so people can scan the list: the file, then what it sounds like and the one thing to know.
  // Where it was found, and how many copies, are in Details.
  return (
    // Open, the row and its details are one card, so it's clear which file they describe.
    <li className={cx("rounded-card", open && "bg-white/4")}>
      <div className={cx("flex rounded-card", current ? "bg-white/10 hover:bg-white/14" : "hover:bg-white/6")}>
        <button
          onClick={onPick}
          aria-current={current || undefined}
          className="press-soft flex min-h-12 min-w-0 flex-1 items-center gap-3 py-2 pl-2 text-left"
        >
          <ResBadge resolution={o.resolution} />
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="flex items-baseline gap-3">
              <span className="min-w-0 flex-1 truncate text-body font-medium text-fg">
                {head || <span className="font-normal text-fg-muted">Format not listed</span>}
                {tail && <span className="font-normal text-fg-muted"> · {tail}</span>}
              </span>
              <span className="shrink-0 text-body text-fg-muted tabular-nums">
                {o.size ? formatSize(o.size) : <span className="text-caption text-fg-faint">Size unknown</span>}
              </span>
            </span>
            {(audio || subs || status) && (
              <span className="flex min-w-0 items-center gap-3 text-caption text-fg-muted">
                {audio && (
                  <span className="flex shrink-0 items-center gap-1" title={o.languages.join(", ")}>
                    <SpeakerHighIcon className="text-fg-faint" aria-label="Audio" />
                    {audio}
                  </span>
                )}
                {subs && (
                  <span className="flex min-w-0 items-center gap-1" title={o.subtitles.join(", ")}>
                    <SubtitlesIcon className="shrink-0 text-fg-faint" aria-label="Subtitles" />
                    <span className="truncate">{subs}</span>
                  </span>
                )}
                {status?.tone === "playing" ? (
                  // Taller than the line; the row keeps its height.
                  <span className="-my-1 ml-auto">
                    <PlayingTag />
                  </span>
                ) : (
                  status && (
                    <span
                      className={cx(
                        "ml-auto flex shrink-0 items-center gap-1",
                        status.tone === "danger" ? "font-medium text-danger" : "text-fg-muted",
                      )}
                    >
                      {status.icon && <status.icon aria-hidden className="text-fg-faint" />}
                      {status.text}
                    </span>
                  )
                )}
              </span>
            )}
          </span>
        </button>
        <button
          onClick={onToggle}
          aria-expanded={open}
          aria-controls={detailsId}
          aria-label="Details"
          className="grid w-11 shrink-0 place-items-center self-stretch rounded-card text-fg-faint hover:text-fg"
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
        H.264 with stereo sound. {speedText(o)}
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
    // On the title's edge (badge 56 + gap 12 + row padding 8); phones keep the width for the values.
    <div id={id} className="flex flex-col gap-3 px-2 pt-2 pb-3 sm:pl-[76px]">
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

// ---------- filter menu

function FilterMenu<T extends string>({
  label,
  value,
  onChange,
  choices,
  anyLabel,
  align = "start",
  quiet = false,
  className,
}: {
  label: string;
  value: T;
  onChange: (value: T) => void;
  choices: { value: T; label: string; count?: number }[];
  /** Offers an "any" choice first, with this label. */
  anyLabel?: string;
  align?: "start" | "end";
  /** On phones only the value shows, so a row of three menus fits on one line. */
  quiet?: boolean;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  // Opens upward when the screen ends before the menu would.
  const [up, setUp] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const all = anyLabel ? [{ value: ANY as T, label: anyLabel }, ...choices] : choices;
  const current = all.find((c) => c.value === value);
  const active = !!anyLabel && value !== ANY;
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
      className={cx("relative shrink-0", className)}
      // Tabbing out closes it, like a click outside.
      onBlur={(e) => {
        if (open && !root.current?.contains(e.relatedTarget)) setOpen(false);
      }}
    >
      <button
        ref={trigger}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => (open ? setOpen(false) : show())}
        onKeyDown={(e) => {
          if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
          e.preventDefault();
          show();
        }}
        className={cx(
          "press relative flex h-11 items-center gap-1 rounded-full px-3 text-caption whitespace-nowrap",
          active ? "bg-white/10 text-fg hover:bg-white/15" : "text-fg-muted hover:bg-white/8 hover:text-fg",
        )}
      >
        <span className={cx(active ? "text-fg-muted" : "text-fg-faint", quiet && "max-sm:sr-only")}>{label}</span>
        <span className="font-medium">{current?.label}</span>
        <CaretDownIcon className="text-fg-faint" aria-hidden />
      </button>
      <div
        ref={menu}
        role="menu"
        aria-label={label}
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
          "absolute z-20 max-h-80 w-56 overflow-y-auto overscroll-contain rounded-menu bg-overlay p-1 shadow-overlay",
          up ? "bottom-full mb-1" : "top-full mt-1",
          align === "start" ? (up ? "left-0 origin-bottom-left" : "left-0 origin-top-left") : up ? "right-0 origin-bottom-right" : "right-0 origin-top-right",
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
