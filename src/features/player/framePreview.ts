// The picture above the timeline while you point at it or drag it. A second, muted <video> with its own small
// hls.js loads the stream at the time under the pointer and draws that frame. Frames are kept in 5-second steps,
// and the main video lends its own as it plays, so going back to a part you've seen is instant.
import { useEffect, useMemo } from "react";
import Hls from "hls.js";

/** Seconds of video one kept frame stands for. */
const STEP = 5;
/** Frames kept: about 20 MB at this size. */
const KEEP = 90;
/** Stored width: the card is 176px, so this is sharp on a 2x screen at a quarter of a full frame's cost. */
const WIDTH = 352;
/** A pointer passing over the bar on its way to a button loads nothing. */
const REST_MS = 100;
/** A seek that never lands frees the preview for the next one. */
const GIVE_UP_MS = 15_000;

export type PreviewState = { shown: boolean; stale: boolean };
type Frame = { bitmap: ImageBitmap; t: number };

export class FramePreview {
  private frames = new Map<number, Frame>();
  private video: HTMLVideoElement | null = null;
  private hls: Hls | null = null;
  private broken = false;
  /** The time under the pointer, or null when nobody is looking. */
  private target: number | null = null;
  /** The time the preview video is seeking to. */
  private loading: number | null = null;
  private restTimer = 0;
  private giveUpTimer = 0;
  private canvas: HTMLCanvasElement | null = null;
  /** The time of the frame on the canvas. */
  private drawn: number | null = null;
  private state: PreviewState = { shown: false, stale: false };
  private listener: ((state: PreviewState) => void) | null = null;
  private src: string;

  constructor(src: string) {
    this.src = src;
  }

  /** Where the frames go, and who hears whether one is showing. */
  attach(canvas: HTMLCanvasElement | null, listener: ((state: PreviewState) => void) | null) {
    this.canvas = canvas;
    this.listener = listener;
    // A new canvas starts blank, whatever the last one showed.
    this.drawn = null;
    this.state = { shown: false, stale: false };
    listener?.(this.state);
    if (canvas && this.target !== null) this.show(this.target);
  }

  /** Show the frame at `t`: a kept one at once, the exact one when it loads. */
  show(t: number) {
    this.target = t;
    const kept = this.nearest(t);
    if (kept) this.draw(kept);
    else this.markStale();
    if (this.loading !== null || this.broken) return;
    // What the preview already holds needs no network, so it seeks straight away.
    if (this.buffered(t)) this.load(t);
    else if (!kept || kept.key !== key(t)) {
      if (!this.restTimer) this.restTimer = window.setTimeout(() => this.afterRest(), REST_MS);
    }
  }

  /** Nobody is looking: stop asking for frames. */
  hide() {
    this.target = null;
    window.clearTimeout(this.restTimer);
    this.restTimer = 0;
  }

  /** Keeps a frame of the main video every few seconds as it plays. */
  watch(main: HTMLVideoElement) {
    const keep = () => {
      if (main.paused || main.seeking || main.readyState < 2 || this.frames.has(key(main.currentTime))) return;
      void this.capture(main, main.currentTime);
    };
    main.addEventListener("timeupdate", keep);
    return () => main.removeEventListener("timeupdate", keep);
  }

  /** Lets go of the stream and the frames. Asked again, it starts over. */
  destroy() {
    this.hide();
    window.clearTimeout(this.giveUpTimer);
    this.hls?.destroy();
    this.hls = null;
    if (this.video) {
      this.video.removeAttribute("src");
      this.video.load();
      this.video = null;
    }
    this.loading = null;
    this.broken = false;
    for (const frame of this.frames.values()) frame.bitmap.close();
    this.frames.clear();
  }

  private afterRest() {
    this.restTimer = 0;
    if (this.target !== null && this.loading === null && !this.broken) this.load(this.target);
  }

  private load(t: number) {
    const video = this.video ?? this.open(t);
    if (!video) return;
    this.loading = t;
    window.clearTimeout(this.giveUpTimer);
    this.giveUpTimer = window.setTimeout(() => this.landed(), GIVE_UP_MS);
    // Before the stream has started, it starts at `t` instead (see `open`).
    if (video.readyState >= 1) video.currentTime = t;
  }

  /** The preview video, made on the first frame anyone asks for, starting at `t`. */
  private open(t: number) {
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.preload = "auto";
    const done = () => {
      if (!video.seeking && video.readyState >= 2) this.landed(video);
    };
    video.addEventListener("seeked", done);
    video.addEventListener("loadeddata", done);
    if (Hls.isSupported()) {
      const hls = new Hls({
        startPosition: t,
        // One segment at a time, nothing kept behind it, and the lightest version of the stream.
        maxBufferLength: 1,
        maxMaxBufferLength: 1,
        backBufferLength: 0,
        startLevel: 0,
        capLevelToPlayerSize: false,
      });
      hls.on(Hls.Events.MANIFEST_PARSED, () => (hls.currentLevel = 0));
      hls.on(Hls.Events.ERROR, (_, data) => data.fatal && this.fail());
      hls.loadSource(this.src);
      hls.attachMedia(video);
      this.hls = hls;
    } else if (video.canPlayType("application/vnd.apple.mpegurl")) {
      video.src = this.src;
      video.addEventListener("loadedmetadata", () => (video.currentTime = this.loading ?? t), { once: true });
      video.addEventListener("error", () => this.fail(), { once: true });
    } else {
      this.fail();
      return null;
    }
    this.video = video;
    return video;
  }

  /** The seek landed (or gave up, without `video`). The frame is taken before anything can seek again. */
  private landed(video?: HTMLVideoElement) {
    if (this.loading === null) return;
    window.clearTimeout(this.giveUpTimer);
    this.loading = null;
    const t = video?.currentTime ?? null;
    void (video && t !== null ? this.capture(video, t) : Promise.resolve()).then(() => {
      // The pointer moved on while this one loaded: go after where it is now.
      if (this.target !== null && (t === null || Math.abs(this.target - t) > 1)) this.show(this.target);
    });
  }

  private async capture(source: HTMLVideoElement, t: number) {
    if (!source.videoWidth) return;
    const height = Math.round((WIDTH * source.videoHeight) / source.videoWidth);
    const bitmap = await createImageBitmap(source, { resizeWidth: WIDTH, resizeHeight: height, resizeQuality: "medium" }).catch(() => null);
    if (!bitmap) return;
    const k = key(t);
    const frame = { bitmap, t };
    this.frames.get(k)?.bitmap.close();
    this.frames.delete(k);
    this.frames.set(k, frame);
    if (this.frames.size > KEEP) {
      const [oldest, old] = this.frames.entries().next().value!;
      old.bitmap.close();
      this.frames.delete(oldest);
    }
    if (this.target !== null && (this.drawn === null || Math.abs(this.target - t) <= Math.abs(this.target - this.drawn))) this.draw(frame);
  }

  /** A kept frame close enough to stand in for `t`, the nearest first. */
  private nearest(t: number) {
    const k = key(t);
    for (const d of [0, 1, -1, 2, -2]) {
      const frame = this.frames.get(k + d);
      if (frame) {
        // Seen again, so it's the last to go.
        this.frames.delete(k + d);
        this.frames.set(k + d, frame);
        return { ...frame, key: k + d };
      }
    }
    return null;
  }

  private buffered(t: number) {
    const b = this.video?.buffered;
    if (!b || this.video!.readyState < 1) return false;
    for (let i = 0; i < b.length; i++) if (b.start(i) <= t && t < b.end(i) - 0.1) return true;
    return false;
  }

  private draw({ bitmap, t }: Frame) {
    const canvas = this.canvas;
    if (!canvas) return;
    if (canvas.width !== bitmap.width || canvas.height !== bitmap.height) {
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
    }
    canvas.getContext("2d")?.drawImage(bitmap, 0, 0);
    this.drawn = t;
    this.markStale();
  }

  /** A frame from far off stays up while the right one loads, dimmed so it doesn't pass for it. */
  private markStale() {
    const shown = this.drawn !== null;
    this.setState({ shown, stale: shown && this.target !== null && Math.abs(this.target - this.drawn!) > STEP * 3 });
  }

  private setState(state: PreviewState) {
    if (state.shown === this.state.shown && state.stale === this.state.stale) return;
    this.state = state;
    this.listener?.(state);
  }

  /** Without a preview stream, frames kept from the main video still show. */
  private fail() {
    this.broken = true;
    this.loading = null;
    this.hls?.destroy();
    this.hls = null;
  }
}

const key = (t: number) => Math.round(t / STEP);

/** One preview per stream, kept across audio switches, fed by the main video as it plays. */
export function useFramePreview(src: string, main: HTMLVideoElement | null) {
  const preview = useMemo(() => new FramePreview(src), [src]);
  useEffect(() => () => preview.destroy(), [preview]);
  useEffect(() => (main ? preview.watch(main) : undefined), [preview, main]);
  return preview;
}
