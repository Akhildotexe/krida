import { useEffect, useMemo, useState } from "react";
import { useAction } from "convex/react";
import { ArrowClockwiseIcon, LightningIcon } from "@phosphor-icons/react";
import { api } from "../../convex/_generated/api";
import { useAuthed } from "../lib/session";
import { episodeLabel, formatSize } from "../lib/format";
import { errorMessage, type Media } from "../lib/play";
import { Sheet } from "./sheet";
import { Button, cx, EmptyState, Segmented, Spinner } from "./ui";

type Source = {
  index: number;
  addon: string;
  cached: boolean;
  resolution?: string;
  quality?: string;
  codec?: string;
  hdr: string[];
  audio: string[];
  channels?: string;
  seeders?: number;
  languages: string[];
  size?: number;
  filename?: string;
  indexer?: string;
};

const RES_ORDER = ["2160p", "1440p", "1080p", "720p", "SD"];

export function SourcesSheet({
  media,
  onClose,
  onPick,
  currentIndex,
}: {
  media: Media | null;
  onClose: () => void;
  onPick: (index: number) => void;
  currentIndex?: number;
}) {
  const { token } = useAuthed();
  const list = useAction(api.sources.list);
  const [state, setState] = useState<{ key?: string; items?: Source[]; error?: string; loading: boolean }>({
    loading: false,
  });
  const [res, setRes] = useState<string>("all");
  const key = media ? `${media.type}:${media.videoId}` : undefined;

  const load = (refresh = false) => {
    if (!media || !key) return;
    setState({ key, loading: true });
    list({ token, type: media.type, videoId: media.videoId, refresh }).then(
      (items) => setState({ key, items, loading: false }),
      (error) => setState({ key, error: errorMessage(error, "Couldn't load sources. Try again."), loading: false }),
    );
  };

  useEffect(() => {
    if (key && state.key !== key) {
      setRes("all");
      load();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const resolutions = useMemo(() => {
    const counts = new Map<string, number>();
    for (const s of state.items ?? []) {
      const r = s.resolution ?? "SD";
      counts.set(r, (counts.get(r) ?? 0) + 1);
    }
    return RES_ORDER.filter((r) => counts.has(r)).map((r) => ({ value: r, label: r === "2160p" ? "4K" : r, count: counts.get(r)! }));
  }, [state.items]);

  const shown = (state.items ?? []).filter((s) => res === "all" || (s.resolution ?? "SD") === res);
  const subtitle = media?.episodeTitle
    ? `${media.name} · ${episodeLabel(media.season, media.episode)}`
    : media?.name;

  return (
    <Sheet
      open={!!media}
      onClose={onClose}
      title="Choose a source"
      description={
        <span className="flex items-center gap-2">
          <span className="truncate">{subtitle}</span>
          {state.items && (
            <button
              onClick={() => load(true)}
              className="ml-auto inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-1 text-caption text-fg-faint hover:bg-white/8 hover:text-fg"
            >
              <ArrowClockwiseIcon /> Refresh
            </button>
          )}
        </span>
      }
    >
      {state.loading || (!state.items && !state.error) ? (
        <div className="flex h-64 flex-col items-center justify-center gap-3 text-fg-muted">
          <Spinner />
          <p className="text-body">Asking AIOStreams for cached sources…</p>
        </div>
      ) : state.error ? (
        <EmptyState
          title="Couldn’t load sources"
          description={state.error}
          action={<Button onClick={() => load(true)}>Try again</Button>}
        />
      ) : state.items!.length === 0 ? (
        <EmptyState
          title="No sources found"
          description="Nothing cached on TorBox matches this yet. New releases can take a day to show up."
        />
      ) : (
        <div className="flex flex-col gap-4">
          {resolutions.length > 1 && (
            <Segmented
              label="Filter by resolution"
              value={res}
              onChange={setRes}
              options={[{ value: "all", label: "All", count: state.items!.length }, ...resolutions]}
            />
          )}
          <ul className="-mx-2 flex flex-col">
            {shown.map((s) => (
              <li key={s.index}>
                <SourceRow source={s} current={s.index === currentIndex} onPick={() => onPick(s.index)} />
              </li>
            ))}
          </ul>
        </div>
      )}
    </Sheet>
  );
}

function SourceRow({ source: s, current, onPick }: { source: Source; current: boolean; onPick: () => void }) {
  const traits = [s.quality, s.codec, ...s.hdr, ...s.audio, s.channels].filter(Boolean);
  const meta = [s.addon, s.indexer, s.seeders ? `${s.seeders} seeders` : undefined].filter(Boolean);
  return (
    <button
      onClick={onPick}
      aria-current={current || undefined}
      className={cx(
        "flex w-full items-start gap-3 rounded-control px-2 py-3 text-left hover:bg-white/6",
        current && "bg-accent/10 hover:bg-accent/15",
      )}
    >
      <span
        className={cx(
          "mt-0.5 inline-grid h-6 min-w-12 shrink-0 place-items-center rounded-[6px] px-1.5 text-caption font-semibold tabular-nums",
          s.resolution === "2160p" ? "bg-fg text-page" : "bg-white/10 text-fg",
        )}
      >
        {s.resolution === "2160p" ? "4K" : (s.resolution ?? "SD")}
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex items-center gap-2">
          <span className="min-w-0 flex-1 truncate text-body font-medium text-fg">
            {traits.length ? traits.join(" · ") : "Unknown format"}
          </span>
          {s.size && <span className="shrink-0 text-body text-fg-muted tabular-nums">{formatSize(s.size)}</span>}
        </span>
        <span className="flex items-center gap-1.5 text-caption text-fg-faint">
          {s.cached && <LightningIcon weight="fill" className="shrink-0 text-accent" aria-label="Cached on TorBox" />}
          <span className="truncate">{meta.join(" · ")}</span>
        </span>
        {s.filename && (
          <span className="truncate text-caption text-fg-faint" title={s.filename}>
            {s.filename}
          </span>
        )}
      </span>
    </button>
  );
}
