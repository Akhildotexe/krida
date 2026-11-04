import { useCallback, useEffect, useState } from "react";
import { useAction, useMutation } from "convex/react";
import { api } from "../../../convex/_generated/api";
import type { FunctionReturnType } from "convex/server";
import { useQuery } from "convex-helpers/react/cache/hooks";
import { useAuthed } from "../../data/session";
import { currentScreen } from "../../ui/screen";
import { toast } from "../../ui/toast";
import { errorMessage, type Media } from "../play";

export type Offer = FunctionReturnType<typeof api.downloads.offer>;
export type Download = NonNullable<FunctionReturnType<typeof api.downloads.forTitle>>;

/** The key a title's download and source list share on the server: "movie:tt123", "series:tt123:1:1". */
export const downloadKey = (media: Pick<Media, "type" | "videoId">) => `${media.type}:${media.videoId}`;

// What TorBox has for a title changes only when something downloads, which the title's row reports; asking again
// within a visit would only repeat the answer.
const OFFER_FOR_MS = 10 * 60_000;
const offers = new Map<string, { at: number; offer: Offer }>();

/**
 * What TorBox has for this title, and what Get it would download. Asked once the title page knows which episode Play
 * means, and again when a download of it finishes.
 */
export function useOffer(media: Media | undefined, ready: boolean) {
  const { token } = useAuthed();
  const ask = useAction(api.downloads.offer);
  const key = media && downloadKey(media);
  const [answer, setAnswer] = useState<{ key: string; offer: Offer }>();
  useEffect(() => {
    if (!media || !key || (fresh(key) && !ready)) return;
    let live = true;
    ask({ token, media, screen: currentScreen() })
      .then((offer) => {
        offers.set(key, { at: Date.now(), offer });
        if (live) setAnswer({ key, offer });
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [key, token, ask, ready]); // eslint-disable-line react-hooks/exhaustive-deps -- `media` is rebuilt each render; `key` names it
  if (!key) return undefined;
  return answer?.key === key ? answer.offer : fresh(key);
}

function fresh(key: string) {
  const known = offers.get(key);
  return known && Date.now() - known.at < OFFER_FOR_MS ? known.offer : undefined;
}

/** This title's download, if Krida is getting it or got it. */
export function useDownload(media: Pick<Media, "type" | "videoId"> | undefined) {
  const { token } = useAuthed();
  return useQuery(api.downloads.forTitle, media ? { token, key: downloadKey(media) } : "skip");
}

/** How many titles are downloading, for Settings' list of sections. */
export function useDownloadCount() {
  const { token } = useAuthed();
  return useQuery(api.downloads.list, { token })?.active.length;
}

/** Get it: the best copy, or the one picked in the source sheet. Says what went wrong in a toast. */
export function useGetIt() {
  const { token } = useAuthed();
  const get = useAction(api.downloads.get);
  return useCallback(
    async (media: Media, key?: string) => {
      try {
        await get({ token, media, key, screen: currentScreen() });
        offers.delete(downloadKey(media));
        return true;
      } catch (error) {
        toast.error(errorMessage(error, "Couldn't hand this to TorBox. Try again."));
        return false;
      }
    },
    [token, get],
  );
}

export function useStopDownload() {
  const { token } = useAuthed();
  const cancel = useMutation(api.downloads.cancel);
  return useCallback((key: string) => cancel({ token, key }).catch(() => toast.error("Couldn't stop it. Try again.")), [token, cancel]);
}

/** "About 12 min left", "About 2 h left", or nothing while TorBox can't tell. */
export function timeLeft(eta?: number) {
  if (!eta) return undefined;
  const min = Math.round(eta / 60);
  if (min < 2) return "A minute or so left";
  if (min < 90) return `About ${min} min left`;
  return `About ${Math.round(min / 60)} h left`;
}

/** Krida is handing it to TorBox, waiting for a slot, or downloading it. */
export const isActive = (d: Pick<Download, "state">) => d.state === "adding" || d.state === "waiting" || d.state === "getting";

/** The line under a download's bar: how long, how many share it, or what it's waiting for. */
export function downloadLine(d: Pick<Download, "state" | "progress" | "eta" | "note" | "copy" | "racing" | "tried">) {
  if (d.note) return d.note;
  if (d.state === "adding") return "Handing it to TorBox. This can take a minute.";
  if (d.state === "waiting") return "Waiting for a free TorBox slot";
  // Old films often have nobody online sharing them; saying so shows it isn't frozen.
  const before = d.tried ? `${d.tried === 1 ? "A copy" : `${d.tried} copies`} had nobody sharing. ` : "";
  if (d.progress === 0) return `${before}${d.racing ? `Trying ${d.racing} copies, finding people sharing them…` : "Finding people sharing it…"}`;
  const parts = [timeLeft(d.eta), d.copy?.seeds ? `${d.copy.seeds} sharing` : undefined].filter(Boolean);
  return parts.join(" · ") || "Downloading";
}
