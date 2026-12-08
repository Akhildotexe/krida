import { useEffect } from "react";
import { track } from "../../data/telemetry";
import type { MpvVideo } from "./desktop";

/*
 * PostHog's `mpv_report`: everything Krida's apps know about mpv while a film plays, so a picture that doesn't show
 * (black under the controls on a MacBook Air, December 2026) can be told apart afterwards: whether mpv drew at all,
 * what it decoded with and drew to, where its window sat against the app's, the screen's scale and HDR headroom, and
 * mpv's own errors (MpvVideo.report). Two people use Krida, so it sends all of it, every time.
 */

/** After the first picture, long enough for mpv to have drawn and for a black screen to have been noticed. */
const AFTER_PLAYING_MS = 8000;

export function useMpvReports(video: MpvVideo | null, stream: { _id: string; size?: number; height?: number; videoCodec?: string }) {
  useEffect(() => {
    if (!video) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const send = (reason: "playing" | "error" | "closed") =>
      void video.report().then((report) =>
        track("mpv_report", { reason, stream: stream._id, size: stream.size, fileHeight: stream.height, codec: stream.videoCodec, ...report }),
      );
    const onPlaying = () => {
      if (timer !== undefined) return;
      timer = setTimeout(() => alive && send("playing"), AFTER_PLAYING_MS);
    };
    const onError = () => send("error");
    video.addEventListener("playing", onPlaying);
    video.addEventListener("error", onError);
    return () => {
      alive = false;
      clearTimeout(timer);
      video.removeEventListener("playing", onPlaying);
      video.removeEventListener("error", onError);
      send("closed");
    };
  }, [video, stream._id, stream.size, stream.height, stream.videoCodec]);
}
