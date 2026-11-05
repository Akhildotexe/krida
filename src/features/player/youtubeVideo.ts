// Watch on YouTube: YouTube's own player plays the film under the page's controls, dressed as the <video> element the
// player drives, as mpv is in the app (desktop.ts). Party sync, skips back and forth, Up next and saving where you
// stopped work unchanged; subtitles, skip intro and the timeline's frames need a file, so a YouTube film has none.
import { useCallback, useState } from "react";
import type { Id } from "../../../convex/_generated/dataModel";
import { loadYouTube, youtubeError, type YouTubePlayer } from "../../ui/youtube";
import type { RoomData } from "../party";

/** A YouTube film's stand-in for the file: no tracks of its own, no skips, and the length YouTube's player reports. */
const NO_STREAM: NonNullable<RoomData["stream"]> = {
  _id: "" as Id<"streams">, duration: undefined, width: undefined, height: undefined, videoCodec: undefined, size: undefined,
  osHash: undefined, intro: undefined, recap: undefined, outro: undefined, audios: [], subtitles: [],
};

/** The file playing in a ready room, or a YouTube film's stand-in for one. */
export const streamOf = (room: Pick<RoomData, "stream">) => room.stream ?? NO_STREAM;

const HAVE_NOTHING = 0;
const HAVE_ENOUGH_DATA = 4;
/** YouTube's states (its iframe API). */
const ENDED = 0;
const PLAYING = 1;
const PAUSED = 2;
const BUFFERING = 3;
/** How often the time is read from YouTube's player while it plays. */
const TICK_MS = 250;
/** A press of play YouTube hasn't acted on by now was refused (autoplay), as the element's play() rejects. */
const PLAY_TIMEOUT_MS = 4000;
/** After a seek, YouTube's time counts again once it's this close to where the seek went, or this long after it. */
const LANDED_S = 1;
const LANDING_MS = 3000;

export class YouTubeVideo extends EventTarget {
  paused = true;
  ended = false;
  seeking = false;
  duration = NaN;
  readyState = HAVE_NOTHING;
  /** Why YouTube refused the video, once it has. */
  refusal: string | null = null;
  /** No frames to copy for the timeline's preview, and no picture-in-picture: the picture is YouTube's. */
  readonly videoWidth = 0;
  readonly videoHeight = 0;
  readonly disablePictureInPicture = true;
  private player: YouTubePlayer | null = null;
  private position = 0;
  /**
   * Where the last seek went, until YouTube reports a time near it. YouTube's time comes from its iframe's messages,
   * so for a moment after a seek (most of all a paused one) it still says where it was. Taken as the time, that sent
   * the party back there when someone pressed Play.
   */
  private landing: { t: number; until: number } | null = null;
  private rate = 1;
  private level = 1;
  private mute = false;
  private timer: ReturnType<typeof setInterval> | undefined;
  private waitingForPlay: ((played: boolean) => void)[] = [];

  /** Puts YouTube's player for `videoId` in `host`; it's ready once "canplay" fires. */
  constructor(host: HTMLElement, videoId: string) {
    super();
    const frame = document.createElement("iframe");
    frame.src =
      `https://www.youtube-nocookie.com/embed/${videoId}?controls=0&disablekb=1&fs=0&rel=0&iv_load_policy=3&playsinline=1` +
      `&enablejsapi=1&origin=${encodeURIComponent(location.origin)}`;
    frame.allow = "autoplay; encrypted-media";
    // The site sends no referrer at all (vercel.json), and YouTube refuses an embed that doesn't say where it is:
    // "Video player configuration error", 153 (November 2026, in the Windows app and the site alike).
    frame.referrerPolicy = "strict-origin-when-cross-origin";
    frame.title = "YouTube";
    // Krida's controls take the clicks; YouTube's player only shows the picture.
    frame.className = "pointer-events-none absolute inset-0 h-full w-full border-0";
    host.append(frame);
    void loadYouTube().then((api) => {
      if (!frame.isConnected) return;
      new api.Player(frame, {
        events: {
          onReady: ({ target }) => this.ready(target),
          onStateChange: ({ data }) => this.changed(data),
          onError: ({ data }) => {
            this.refusal = youtubeError(data);
            this.emit("error");
          },
        },
      });
    }, () => {
      this.refusal = "YouTube’s player didn’t load. Check your connection and try again.";
      this.emit("error");
    });
  }

  destroy() {
    clearInterval(this.timer);
    this.player?.destroy();
    this.settlePlay(false);
  }

  get currentTime() {
    return this.position;
  }

  set currentTime(t: number) {
    this.position = Math.max(0, Number.isFinite(this.duration) ? Math.min(t, this.duration) : t);
    this.landing = { t: this.position, until: Date.now() + LANDING_MS };
    this.ended = false;
    this.seeking = true;
    this.emit("seeking");
    this.player?.seekTo(this.position, true);
    // YouTube says nothing when a seek lands while paused; the next reading of the time settles it.
    if (this.paused) queueMicrotask(() => this.seeked());
  }

  get playbackRate() {
    return this.rate;
  }

  set playbackRate(rate: number) {
    if (rate === this.rate) return;
    this.rate = rate;
    this.player?.setPlaybackRate(rate);
  }

  get volume() {
    return this.level;
  }

  set volume(level: number) {
    if (level === this.level) return;
    this.level = level;
    this.player?.setVolume(Math.round(level * 100));
    this.emit("volumechange");
  }

  get muted() {
    return this.mute;
  }

  set muted(mute: boolean) {
    if (mute === this.mute) return;
    this.mute = mute;
    if (mute) this.player?.mute();
    else this.player?.unMute();
    this.emit("volumechange");
  }

  /** From the start to what YouTube has loaded, as the one range the timeline draws. */
  get buffered() {
    const end = (this.player?.getVideoLoadedFraction() ?? 0) * (Number.isFinite(this.duration) ? this.duration : 0);
    return { length: 1, start: () => 0, end: () => Math.max(end, this.position) };
  }

  /** Resolves once YouTube plays; rejects when it doesn't within a few seconds, as autoplay refused. */
  play() {
    if (!this.paused && !this.ended) return Promise.resolve();
    this.player?.playVideo();
    return new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => this.settlePlay(false), PLAY_TIMEOUT_MS);
      this.waitingForPlay.push((played) => {
        clearTimeout(timeout);
        if (played) resolve();
        else reject(new DOMException("YouTube didn’t start playing", "NotAllowedError"));
      });
    });
  }

  pause() {
    if (this.paused) return;
    this.paused = true;
    this.emit("pause");
    this.player?.pauseVideo();
  }

  private ready(player: YouTubePlayer) {
    this.player = player;
    player.setVolume(Math.round(this.level * 100));
    if (this.mute) player.mute();
    if (this.rate !== 1) player.setPlaybackRate(this.rate);
    // A seek asked for before the player was ready (the room's position) happens now.
    if (this.position > 0) player.seekTo(this.position, true);
    this.duration = player.getDuration() || NaN;
    this.readyState = HAVE_ENOUGH_DATA;
    this.emit("loadedmetadata");
    this.emit("durationchange");
    this.emit("canplay");
    this.timer = setInterval(() => this.tick(), TICK_MS);
  }

  private changed(state: number) {
    if (state === PLAYING) {
      // A seek before the first play starts YouTube playing by itself; only a play Krida asked for counts.
      if (this.paused && this.waitingForPlay.length === 0) {
        this.player?.pauseVideo();
        this.seeked();
        return;
      }
      const was = this.paused;
      this.paused = false;
      this.ended = false;
      if (was) this.emit("play");
      this.seeked();
      this.emit("playing");
      this.settlePlay(true);
    } else if (state === PAUSED) {
      this.seeked();
      if (!this.paused) {
        this.paused = true;
        this.emit("pause");
      }
    } else if (state === BUFFERING) this.emit("waiting");
    else if (state === ENDED) {
      this.paused = true;
      this.ended = true;
      this.emit("pause");
      this.emit("ended");
    }
  }

  private tick() {
    const player = this.player;
    if (!player) return;
    const duration = player.getDuration();
    if (duration && duration !== this.duration) {
      this.duration = duration;
      this.emit("durationchange");
    }
    // While a seek is on its way, YouTube still reports where it was.
    if (this.seeking) return;
    const t = player.getCurrentTime();
    if (this.landing) {
      if (Math.abs(t - this.landing.t) > LANDED_S && Date.now() < this.landing.until) return;
      this.landing = null;
    }
    if (t !== this.position) {
      this.position = t;
      this.emit("timeupdate");
    }
  }

  private seeked() {
    if (!this.seeking) return;
    this.seeking = false;
    this.emit("seeked");
    this.emit("timeupdate");
  }

  private settlePlay(played: boolean) {
    const waiting = this.waitingForPlay;
    this.waitingForPlay = [];
    for (const settle of waiting) settle(played);
  }

  private emit(type: string) {
    this.dispatchEvent(new Event(type));
  }
}

/**
 * YouTube's player for `videoId`, in the element `host` is the ref of. It's made when that element appears and goes
 * with it, or when the video changes.
 */
export function useYouTubeVideo(videoId: string | undefined) {
  const [video, setVideo] = useState<YouTubeVideo | null>(null);
  const host = useCallback(
    (element: HTMLDivElement | null) => {
      if (!element || !videoId) return;
      const youtube = new YouTubeVideo(element, videoId);
      setVideo(youtube);
      return () => {
        youtube.destroy();
        element.replaceChildren();
        setVideo(null);
      };
    },
    [videoId],
  );
  return { video, host };
}
