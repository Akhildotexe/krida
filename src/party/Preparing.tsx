import type { ReactNode } from "react";
import { ArrowClockwiseIcon, CheckIcon, FilmStripIcon, WarningCircleIcon } from "@phosphor-icons/react";
import { art } from "../lib/cinemeta";
import { episodeLabel } from "../lib/format";
import { Art } from "../components/artwork";
import { Button, cx, Spinner } from "../components/ui";
import { TitleArt } from "../routes/Home";
import type { RoomData } from "./shared";

const STEPS = ["Finding sources…", "Adding to TorBox…", "Starting stream…"];

/** Between picking a title and the picture starting: what's happening, and who picked it. */
export function Preparing({
  room,
  topBar,
  pickedBy,
  onRetry,
  onSources,
}: {
  room: RoomData;
  topBar: ReactNode;
  pickedBy?: string;
  onRetry: () => void;
  onSources: () => void;
}) {
  const current = STEPS.indexOf(room.step ?? "");
  const m = room.media!;
  return (
    <div className="relative isolate flex h-full flex-col">
      <Art
        src={m.background ?? art.backgroundLarge(m.imdbId)}
        alt=""
        eager
        className="absolute inset-0 -z-10 bg-page"
        imgClassName="scale-105 blur-2xl brightness-[0.35]"
      />
      {topBar}
      <div className="flex flex-1 flex-col items-center justify-center gap-8 px-6 pb-24 text-center">
        <div className="flex max-w-xl flex-col items-center gap-3">
          <TitleArt imdbId={m.imdbId} name={m.name} logo={m.logo} size="page" />
          {(m.episodeTitle || pickedBy) && (
            <p className="text-subhead text-fg-muted">
              {m.episodeTitle && `${episodeLabel(m.season, m.episode)} · ${m.episodeTitle}`}
              {m.episodeTitle && pickedBy && " · "}
              {pickedBy && <span className="text-fg-faint">picked by {pickedBy}</span>}
            </p>
          )}
        </div>
        {room.status === "error" ? (
          <div className="flex max-w-md flex-col items-center gap-4">
            <p className="flex items-center gap-2 text-subhead font-medium text-fg">
              <WarningCircleIcon className="shrink-0 text-danger" size={20} />
              {room.error ?? "This stream couldn’t start"}
            </p>
            <div className="flex flex-wrap justify-center gap-3">
              <Button variant="primary" icon={<ArrowClockwiseIcon weight="bold" />} onClick={onRetry}>
                Try again
              </Button>
              <Button icon={<FilmStripIcon />} onClick={onSources}>
                Choose another source
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex flex-col items-center gap-5">
            <ol className="flex flex-col gap-2 text-left">
              {STEPS.map((s, i) => {
                const done = current > i;
                const active = current === i || (current === -1 && i === 0);
                return (
                  <li
                    key={s}
                    className={cx(
                      "flex items-center gap-3 text-subhead",
                      done ? "text-fg-muted" : active ? "text-fg" : "text-fg-faint",
                    )}
                  >
                    <span className="grid size-5 place-items-center">
                      {done ? (
                        <CheckIcon weight="bold" className="text-success" />
                      ) : active ? (
                        <Spinner />
                      ) : (
                        <span className="size-1.5 rounded-full bg-fg-faint" />
                      )}
                    </span>
                    {s.replace("…", "")}
                  </li>
                );
              })}
            </ol>
            <Button variant="ghost" icon={<FilmStripIcon />} onClick={onSources}>
              Pick a source myself
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
