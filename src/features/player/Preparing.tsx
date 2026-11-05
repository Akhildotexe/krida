import { useEffect, useState, type ReactNode } from "react";
import { ArrowClockwiseIcon, CheckIcon, DownloadSimpleIcon, FilmStripIcon, WarningCircleIcon, YoutubeLogoIcon } from "@phosphor-icons/react";
import { downloadLine, isActive, useDownload, useGetIt } from "../downloads";
import { usePlayYouTube, useYouTubeUpload } from "../play";
import { art } from "../../data/cinemeta";
import { episodeLabel } from "../../ui/format";
import { Art, TitleArt } from "../../ui/artwork";
import { Button, cx, Spinner } from "../../ui/ui";
import type { RoomData } from "../party";

const STEPS = ["Finding sources…", "Adding to TorBox…", "Starting stream…"];
/** Most steps take a second or two; past this one says so and offers picking a source more plainly. */
const SLOW_STEP_MS = 10_000;

/**
 * Play found nothing on TorBox, but a copy can be downloaded: Get it here, then how far along it is. Play works once
 * it's done; the title page and Settings → Downloads follow it too, so nobody has to wait on this screen.
 */
function NotOnTorbox({ media, onSources }: { media: NonNullable<RoomData["media"]>; onSources: () => void }) {
  const download = useDownload(media);
  const getIt = useGetIt();
  const [asking, setAsking] = useState(false);
  const active = download && isActive(download);
  return (
    <div className="flex max-w-md flex-col items-center gap-4">
      <div className="flex flex-col items-center gap-1.5">
        <p className="flex items-center gap-2 text-subhead font-medium text-fg">
          <DownloadSimpleIcon className="shrink-0" size={20} />
          {active ? `Getting it · ${Math.round(download.progress * 100)}%` : download?.state === "ready" ? "It’s on TorBox now" : "This isn’t on TorBox yet"}
        </p>
        <p className="text-body text-pretty text-fg-muted">
          {active
            ? `${downloadLine(download)}. It plays once it’s downloaded; you don’t have to wait here.`
            : download?.state === "ready"
              ? "Go back and press Play."
              : "Krida can download a copy to TorBox. Old and rare titles can take a while."}
        </p>
      </div>
      {!active && download?.state !== "ready" && (
        <div className="flex flex-wrap justify-center gap-3">
          <Button
            variant="primary"
            icon={<DownloadSimpleIcon weight="bold" />}
            loading={asking}
            onClick={async () => {
              setAsking(true);
              await getIt(media);
              setAsking(false);
            }}
          >
            Get it
          </Button>
          <Button icon={<FilmStripIcon />} onClick={onSources}>
            Choose a copy
          </Button>
        </div>
      )}
    </div>
  );
}

/** Between picking a title and the picture starting: what's happening, and who picked it. */
export function Preparing({
  room,
  topBar,
  pickedBy,
  onRetry,
  onSources,
  onFallback,
  refreshing,
}: {
  room: RoomData;
  topBar: ReactNode;
  pickedBy?: string;
  onRetry: () => void;
  onSources: () => void;
  onFallback: () => void;
  refreshing: boolean;
}) {
  const current = STEPS.indexOf(room.step ?? "");
  // The step that has lasted past SLOW_STEP_MS, so the next step starts its wait from nothing.
  const [slowStep, setSlowStep] = useState<string | undefined>();
  useEffect(() => {
    const id = setTimeout(() => setSlowStep(room.step), SLOW_STEP_MS);
    return () => clearTimeout(id);
  }, [room.step]);
  // The server's note says why ("That copy was slow. Trying another."); without one, only that it's slow.
  const note = room.stepNote ?? (slowStep === room.step ? "Taking longer than usual." : undefined);
  const m = room.media!;
  // Nothing to play from TorBox (or a suggestion made before the title page found the upload): the film's YouTube
  // upload, for everyone in the party.
  const youtube = useYouTubeUpload(m, room.status === "error" && !room.fetchable);
  const playYouTube = usePlayYouTube();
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
        {room.status === "error" && room.fetchable ? (
          <NotOnTorbox media={m} onSources={onSources} />
        ) : room.status === "error" ? (
          <div className="flex max-w-md flex-col items-center gap-4">
            <div className="flex flex-col items-center gap-1.5">
              <p className="flex items-center gap-2 text-subhead font-medium text-fg">
                <WarningCircleIcon className="shrink-0 text-danger" size={20} />
                This stream couldn’t start
              </p>
              {/* What went wrong: which service, or what happened to each copy tried. */}
              {room.error && <p className="text-body text-pretty text-fg-muted">{room.error}</p>}
            </div>
            <div className="flex flex-wrap justify-center gap-3">
              {youtube ? (
                <Button variant="primary" icon={<YoutubeLogoIcon weight="fill" />} onClick={() => void playYouTube(m, youtube)}>
                  Watch on YouTube
                </Button>
              ) : room.sourceFallback ? (
                <Button variant="primary" onClick={onFallback}>Play in {room.sourceFallback.resolution}</Button>
              ) : (
                <Button variant="primary" icon={<ArrowClockwiseIcon weight="bold" />} loading={refreshing} onClick={onRetry}>
                  Refresh sources
                </Button>
              )}
              <Button icon={<FilmStripIcon />} onClick={onSources}>
                Choose another source
              </Button>
            </div>
            {room.errorDetail && (
              <details className="max-w-full text-caption text-fg-muted">
                <summary className="cursor-pointer rounded-control px-3 py-2 focus-visible:outline-2 focus-visible:outline-offset-2">Technical details</summary>
                <p className="mt-2 break-words">{room.errorDetail}</p>
              </details>
            )}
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
            {note && <p className="text-caption text-fg-muted">{note}</p>}
            <Button variant={note ? "secondary" : "ghost"} icon={<FilmStripIcon />} onClick={onSources}>
              Pick a source myself
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
