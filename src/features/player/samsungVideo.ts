import { useEffect, useState } from "react";
import { samsungPlayer, setSamsungClock } from "../../ui/tizen";
import type { RoomData } from "../party";

// As with mpv, keep one clock for the room, subtitles, TV remote and progress.
// AVPlay is a singleton. Ignore callbacks from the previous stream after Back,
// a source change or a StrictMode remount.
let session = 0;
type Stream = NonNullable<RoomData["stream"]>;

const reasons: Record<string, string> = {
  open: "The original file couldn’t open.",
  connection: "The TV lost its connection to the file.",
  decoder: "Samsung couldn’t play the original file.",
  tracks: "The selected audio track wasn’t available.",
  audio: "The TV couldn’t decode this audio track.",
  seek: "The original file couldn’t seek to that point.",
  timeout: "The original stopped responding.",
  manual: "You chose the converted stream.",
};

// Preserve the viewer's language. A disc can put TrueHD first and the
// compatible surround mix several tracks later. Never auto-pick commentary.
export function samsungAudio(tracks: Stream["audios"], preferred: number) {
  const language = tracks[preferred]?.language;
  if (!language || language === "und") return preferred;
  let best = preferred, score = -Infinity;
  tracks.forEach((track, index) => {
    if (track.language !== language || /commentary|audio description|descriptive/i.test(track.title ?? "")) return;
    const codec = track.codec ?? "";
    const plus = /e-?ac-?3|ddp|dd\+/i.test(codec);
    const value = /truehd|dts|mlp/i.test(codec) ? -1
      : (plus && /atmos/i.test(track.title ?? "") ? 30 : 0) + (track.channels ?? 0) + (plus ? 1 : 0);
    if (value > score) { best = index; score = value; }
  });
  return best;
}

class SamsungVideo extends EventTarget {
  readonly buffered = { length: 0 };
  readonly disablePictureInPicture = true;
  paused = true;
  ended = false;
  seeking = false;
  muted = false;
  volume = 1;
  playbackRate = 1;
  videoWidth = 0;
  videoHeight = 0;
  readyState = 0;
  duration = NaN;
  private position = 0;
  private id = 0;
  private timer?: number;
  private advancing = false;
  private port: MessagePort;

  constructor(port: MessagePort) {
    super();
    this.port = port;
  }

  private send(type: string, data = {}) {
    this.port.postMessage({ id: this.id, type, ...data });
  }

  private emit(type: string) {
    this.dispatchEvent(new Event(type));
  }

  // Some codecs never produce a first frame or a failure callback.
  private expectProgress() {
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => this.emit("error"), 15_000);
  }

  attach(token: string, stream: Stream, fallback: (reason: string) => void) {
    this.id = ++session;
    const timeout = () => fallback("timeout");
    this.addEventListener("error", timeout);
    this.port.onmessage = ({ data }) => {
      if (data.id !== this.id) return;
      switch (data.type) {
        case "failed":
          fallback(Object.hasOwn(reasons, data.reason) ? data.reason : "decoder");
          break;
        case "dimensions":
          this.videoWidth = data.width;
          this.videoHeight = data.height;
          this.emit("resize");
          break;
        case "ready":
          window.clearTimeout(this.timer);
          this.videoWidth = data.width;
          this.videoHeight = data.height;
          this.duration = data.duration / 1000;
          this.readyState = 4;
          this.emit("durationchange");
          this.emit("loadedmetadata");
          if (!this.seeking) this.emit("canplay");
          break;
        case "time":
          if (this.seeking || this.paused || !Number.isFinite(data.ms)) return;
          this.position = data.ms / 1000;
          if (!this.advancing) {
            this.advancing = true;
            this.emit("playing");
          }
          this.expectProgress();
          this.emit("timeupdate");
          break;
        case "seeked":
          if (Math.abs(this.position - data.ms / 1000) > 0.01) return;
          this.seeking = false;
          if (this.paused) window.clearTimeout(this.timer);
          else this.expectProgress();
          this.emit("seeked");
          this.emit("timeupdate");
          this.emit("canplay");
          break;
        case "waiting":
          this.advancing = false;
          this.emit("waiting");
          break;
        case "buffered":
          this.emit("canplay");
          break;
        case "ended":
          window.clearTimeout(this.timer);
          this.ended = this.paused = true;
          this.position = this.duration;
          this.emit("timeupdate");
          this.emit("pause");
          this.emit("ended");
          break;
      }
    };
    document.documentElement.dataset.avplay = "";
    setSamsungClock(this);
    // A development remount (or immediate Back) should not mint another link.
    const id = this.id;
    queueMicrotask(() => {
      if (this.id === id) this.send("open", {
        token, streamId: stream._id, audio: this.audio,
        languages: stream.audios.map(a => a.language),
        codecs: stream.audios.map(a => a.codec),
      });
    });
    this.expectProgress();
    return () => {
      window.clearTimeout(this.timer);
      this.removeEventListener("error", timeout);
      this.port.onmessage = null;
      this.send("close");
      this.id = 0;
      setSamsungClock(null);
      delete document.documentElement.dataset.avplay;
    };
  }

  get currentTime() { return this.position; }
  set currentTime(time: number) {
    if (!Number.isFinite(time)) return;
    this.position = Math.max(0, Math.min(time, this.duration || Infinity));
    this.ended = this.advancing = false;
    this.seeking = true;
    this.emit("seeking");
    this.expectProgress();
    this.send("seek", { ms: this.position * 1000 });
  }

  play() {
    if (document.hidden) return Promise.reject(new DOMException("TV is in the background", "AbortError"));
    if (this.ended) this.currentTime = 0;
    this.paused = false;
    this.emit("play");
    this.expectProgress();
    this.send("play");
    return Promise.resolve();
  }

  pause() {
    if (this.paused) return;
    if (this.readyState && !this.seeking) window.clearTimeout(this.timer);
    this.paused = true;
    this.advancing = false;
    this.send("pause");
    this.emit("pause");
  }

  private audio = 0;
  setAudio(audio: number) {
    this.audio = audio;
    this.send("audio", { audio });
  }
}

// Player remounts for each file. A failed file falls back only for this play,
// so the next source or episode gets a fresh chance at native playback.
export function useSamsungVideo(token: string, stream: Stream | null | undefined, audio: number) {
  const [native, setNative] = useState(() => {
    const port = samsungPlayer();
    return stream && port ? new SamsungVideo(port) : null;
  });
  const [converted, setConverted] = useState<string | null>(null);
  const video = converted ? null : native;
  useEffect(() => {
    if (video && stream) return video.attach(token, stream, setConverted);
    // The room refreshes its copy of the stream on a heartbeat. Only its ID identifies a new file.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [video, token, stream?._id]);
  useEffect(() => video?.setAudio(audio), [video, audio]);
  return {
    video: video as unknown as HTMLVideoElement | null,
    mode: native ? converted ? "Converted stream" : "Original file" : null,
    reason: converted ? reasons[converted] : null,
    convert: video ? () => setConverted("manual") : null,
    retry: native && converted ? () => {
      const port = samsungPlayer();
      if (!port) return;
      setNative(new SamsungVideo(port));
      setConverted(null);
    } : null,
  };
}
