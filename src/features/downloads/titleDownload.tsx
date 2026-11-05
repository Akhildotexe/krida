import { useState, type ReactNode } from "react";
import { ArrowClockwiseIcon, CheckCircleIcon, DownloadSimpleIcon, XIcon, YoutubeLogoIcon } from "@phosphor-icons/react";
import { formatSize } from "../../ui/format";
import { Button } from "../../ui/ui";
import { usePlayYouTube, useYouTubeUpload, type Media, type YouTubeUpload } from "../play";
import { DownloadProgress } from "./DownloadProgress";
import { downloadLine, downloadKey, isActive, useDownload, useGetIt, useOffer, useStopDownload, type Offer } from "./downloads";

/**
 * What a title page shows when TorBox has no good copy of what Play means. `main` takes Play's place: Get it, or the
 * download's progress. `note` sits under the buttons: why, and what Get it fetches. Both are empty for a title that's
 * ready, which is most of them.
 */
export function useTitleDownload(media: Media | undefined): { main?: ReactNode; note?: ReactNode; youtube?: YouTubeUpload } {
  const download = useDownload(media);
  const offer = useOffer(media, download?.state === "ready");
  const getIt = useGetIt();
  const stop = useStopDownload();
  // Nothing on TorBox to play: the film's full upload on YouTube, if its label put one up.
  const youtube = useYouTubeUpload(media, offer?.readiness === "none" || (!!download && (isActive(download) || download.state === "failed")));
  const playYouTube = usePlayYouTube();
  const onYouTube = (primary: boolean) =>
    youtube &&
    media && (
      <Button
        variant={primary ? "primary" : "ghost"}
        size={primary ? "lg" : undefined}
        icon={<YoutubeLogoIcon weight={primary ? "fill" : "bold"} />}
        onClick={() => void playYouTube(media, youtube)}
        className={primary ? "min-w-0" : "-my-2"}
      >
        <span className="truncate">Watch on YouTube</span>
      </Button>
    );
  const [asking, setAsking] = useState(false);
  // "Downloaded" is news on the visit after it finished, not a week later.
  const [openedAt] = useState(() => Date.now());
  if (!media) return {};
  const get = async (key?: string) => {
    setAsking(true);
    await getIt(media, key);
    setAsking(false);
  };

  if (download && isActive(download))
    return {
      main: <DownloadProgress download={download} />,
      note: (
        <p className="flex items-center gap-2 text-body text-fg-muted max-md:justify-center">
          <span className="text-pretty">{downloadLine(download)}</span>
          <Button variant="ghost" icon={<XIcon />} onClick={() => void stop(downloadKey(media))} className="-my-2 shrink-0">
            Stop
          </Button>
          {onYouTube(false)}
        </p>
      ),
    };

  if (download?.state === "ready" && openedAt - (download.readyAt ?? 0) < 24 * 60 * 60_000)
    return {
      note: (
        <p className="flex items-center gap-2 text-body text-fg-muted max-md:justify-center">
          <CheckCircleIcon weight="fill" className="shrink-0 text-success" />
          Downloaded to TorBox{download.copy ? ` in ${download.copy.label}` : ""}. It plays like anything else now.
        </p>
      ),
    };

  if (!offer || offer.readiness === "good") return {};
  const failed = download?.state === "failed" ? download.note : undefined;

  if (offer.readiness === "none")
    return offer.copy
      ? {
          main: (
            <Button variant="primary" size="lg" icon={<DownloadSimpleIcon weight="bold" />} loading={asking} onClick={() => void get()} className="min-w-0">
              <span className="truncate">{failed ? "Try another copy" : "Get it"}</span>
            </Button>
          ),
          note: (
            <p className="flex flex-wrap items-center gap-x-2 text-body text-fg-muted max-md:justify-center">
              <span className="text-pretty">{failed ?? notOnTorbox(offer)}</span>
              {onYouTube(false)}
            </p>
          ),
        }
      : {
          main: onYouTube(true) || undefined,
          // The only way to watch it: a party's suggestion of it plays this upload.
          youtube: youtube ?? undefined,
          note: (
            <p className="flex flex-wrap items-center gap-x-2 text-body text-fg-muted max-md:justify-center">
              <span className="text-pretty">{youtube ? onYouTubeLine(youtube, failed) : (failed ?? "Nothing for this is on TorBox, and no copy can be downloaded right now.")}</span>
              {/* Every copy failed: trying them again is worth it later, when someone may be sharing one. */}
              {failed && (
                <Button variant="ghost" icon={<ArrowClockwiseIcon weight="bold" />} loading={asking} onClick={() => void get()} className="-my-2">
                  Try them again
                </Button>
              )}
            </p>
          ),
        };

  // A weak copy plays now; a better one is a choice, not the main action.
  if (!offer.copy) return {};
  return {
    note: (
      <p className="flex flex-wrap items-center gap-x-2 text-body text-fg-muted max-md:justify-center">
        <span className="text-pretty">{weakLine(offer)}</span>
        <Button variant="ghost" icon={<DownloadSimpleIcon weight="bold" />} loading={asking} onClick={() => void get()} className="-my-2">
          Get {offer.copy.resolution ?? "a better copy"}
        </Button>
      </p>
    ),
  };
}

function notOnTorbox(offer: Offer) {
  const c = offer.copy!;
  const kind = [c.resolution === "SD" ? "an SD" : c.resolution ? `a ${c.resolution}` : "a", c.quality, "copy"].filter(Boolean).join(" ");
  const facts = [formatSize(c.size), c.seeders ? `${c.seeders} sharing it` : undefined].filter(Boolean).join(", ");
  return `Not on TorBox yet. Get it downloads ${kind}${facts ? ` (${facts})` : ""}, and Play works once it’s done.`;
}

function weakLine(offer: Offer) {
  const now = offer.ready?.resolution === "SD" ? "SD" : offer.ready?.resolution ?? offer.ready?.quality ?? "a weak copy";
  return `The best copy ready to play is ${now}.`;
}

/** Why the main button is YouTube's: nothing on TorBox, and where the upload is. */
function onYouTubeLine(upload: YouTubeUpload, failed?: string) {
  return `${failed ?? "Nothing for this is on TorBox, and no copy can be downloaded right now."} It’s up in full on YouTube, on ${upload.channel}.`;
}
