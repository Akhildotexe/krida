// The picture above the timeline while you point at it or drag it. Every HLS segment opens on a keyframe, so a
// segment's picture is the start of its file: a few hundred KB fetched and decoded on its own (keyframes.ts), not the
// whole segment, which can be 15 MB. TorBox makes a segment the first time anyone asks for it (1.5 to 2.5 s), so
// pictures are also gathered ahead: a storyboard across the title, one at a time once playback has settled, and the
// frames the main video shows as it plays. Pointing at the bar shows the nearest of those at once, then the exact one.
import { useEffect, useMemo } from "react";
import { decodeKeyframe, fetchKeyframe } from "./keyframes";

/** Stored width: the card is 176px, so this stays sharp up to a 1.8x screen. */
const WIDTH = 320;
/** Storyboard pictures, kept for the whole title: about 23 MB. */
const STORYBOARD = 100;
/** Pictures from pointing and playing, the least recently seen let go first: about 18 MB. */
const KEEP = 80;
/** A pointer passing over the bar on its way to a button asks TorBox for nothing. */
const REST_MS = 100;
/** The storyboard waits this long after playback starts, so it never competes with the first seconds. */
const SETTLE_MS = 15_000;

export type PreviewState = { shown: boolean; stale: boolean };
type Segment = { start: number; url: string };
type Frame = { bitmap: ImageBitmap; t: number };

export class FramePreview {
  private src: string;
  /** Bumped by `destroy`, so work started before it lets its result go. */
  private generation = 0;
  private segments: Segment[] | null = null;
  private loadingSegments: Promise<void> | null = null;
  private board = new Map<number, Frame>();
  private recent = new Map<number, Frame>();
  /** Storyboard segments still to fetch, in an order that covers the bar evenly early; null until it starts. */
  private boardQueue: number[] | null = null;
  private boardAbort: AbortController | null = null;
  /** Pictures that failed to decode in a row. After a few, this browser can't: only the main video's frames show. */
  private failures = 0;
  private main: HTMLVideoElement | null = null;
  /** The time under the pointer, or null when nobody is looking. */
  private target: number | null = null;
  private pointed: { index: number; abort: AbortController } | null = null;
  private rest: { index: number; timer: number } | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private drawn: Frame | null = null;
  private state: PreviewState = { shown: false, stale: false };
  private listener: ((state: PreviewState) => void) | null = null;

  constructor(src: string) {
    this.src = src;
  }

  /** Where the pictures go, and who hears whether one is showing. */
  attach(canvas: HTMLCanvasElement | null, listener: ((state: PreviewState) => void) | null) {
    this.canvas = canvas;
    this.listener = listener;
    // A new canvas starts blank, whatever the last one showed.
    this.drawn = null;
    this.state = { shown: false, stale: false };
    listener?.(this.state);
    if (canvas && this.target !== null) this.show(this.target);
  }

  /** Show the picture at `t`: the nearest one kept at once, the exact one once the pointer rests there. */
  show(t: number) {
    this.target = t;
    if (!this.segments) {
      // The first look is intent enough to start the storyboard.
      void this.loadSegments().then(() => this.startBoard());
      return;
    }
    const index = this.index(t);
    const near = this.nearest(index);
    if (near) this.draw(near);
    this.setState({ shown: this.drawn !== null, stale: this.drawn !== null && !near });
    if (this.find(index) || !this.decodes() || this.pointed?.index === index || this.rest?.index === index) return;
    if (this.rest) window.clearTimeout(this.rest.timer);
    this.rest = { index, timer: window.setTimeout(() => this.fetchPointed(index), REST_MS) };
  }

  /** Nobody is looking: stop asking for the pointed-at picture. The storyboard carries on. */
  hide() {
    this.target = null;
    if (this.rest) window.clearTimeout(this.rest.timer);
    this.rest = null;
  }

  /** Keeps a frame of the main video for each segment it plays, and starts the storyboard once it has settled. */
  watch(main: HTMLVideoElement) {
    this.main = main;
    let settle = 0;
    const playing = () => {
      if (settle) return;
      settle = window.setTimeout(() => void this.loadSegments().then(() => this.startBoard()), SETTLE_MS);
    };
    const keep = () => {
      if (!this.segments || main.paused || main.seeking || main.readyState < 2 || !main.videoWidth) return;
      const index = this.index(main.currentTime);
      if (this.find(index)) return;
      const t = main.currentTime;
      const generation = this.generation;
      void createImageBitmap(main, { resizeWidth: WIDTH, resizeHeight: Math.round((WIDTH * main.videoHeight) / main.videoWidth) })
        .then((bitmap) => (generation === this.generation ? this.keep(this.recent, index, { bitmap, t }) : bitmap.close()))
        .catch(() => {});
    };
    main.addEventListener("playing", playing);
    main.addEventListener("timeupdate", keep);
    return () => {
      window.clearTimeout(settle);
      main.removeEventListener("playing", playing);
      main.removeEventListener("timeupdate", keep);
      this.main = null;
    };
  }

  /** Lets go of everything. Asked again, it starts over. */
  destroy() {
    this.generation++;
    this.hide();
    this.pointed?.abort.abort();
    this.pointed = null;
    this.boardAbort?.abort();
    this.boardAbort = null;
    this.boardQueue = null;
    this.segments = null;
    this.loadingSegments = null;
    for (const frame of [...this.board.values(), ...this.recent.values()]) frame.bitmap.close();
    this.board.clear();
    this.recent.clear();
  }

  /** The playlist: where each segment starts and its address. */
  private loadSegments() {
    const generation = this.generation;
    this.loadingSegments ??= fetch(this.src)
      .then((res) => (res.ok ? res.text() : Promise.reject(new Error(`Playlist ${res.status}`))))
      .then((text) => {
        if (generation !== this.generation) return;
        this.segments = parsePlaylist(text, this.src);
        if (this.target !== null) this.show(this.target);
      })
      .catch(() => {
        // Try again on the next look.
        if (generation === this.generation) this.loadingSegments = null;
      });
    return this.loadingSegments;
  }

  private async fetchPointed(index: number) {
    this.rest = null;
    this.pointed?.abort.abort();
    const pointed = { index, abort: new AbortController() };
    this.pointed = pointed;
    const generation = this.generation;
    const bitmap = await this.picture(index, pointed.abort.signal);
    if (this.pointed === pointed) this.pointed = null;
    if (bitmap && generation === this.generation) this.keep(this.recent, index, { bitmap, t: this.segments![index].start });
    else bitmap?.close();
  }

  private startBoard() {
    if (this.boardQueue || !this.segments) return;
    this.boardQueue = storyboardOrder(this.segments.length, STORYBOARD);
    void this.nextBoard();
  }

  /** One storyboard picture at a time, waiting while the main video buffers so it gets the network. */
  private async nextBoard(): Promise<void> {
    const generation = this.generation;
    if (this.boardAbort || !this.boardQueue?.length || !this.decodes()) return;
    const main = this.main;
    if (main && !main.paused && main.readyState < 3) {
      window.setTimeout(() => {
        if (generation === this.generation) void this.nextBoard();
      }, 2000);
      return;
    }
    const index = this.boardQueue.shift()!;
    if (this.find(index)) return void this.nextBoard();
    const abort = new AbortController();
    this.boardAbort = abort;
    const bitmap = await this.picture(index, abort.signal);
    if (generation !== this.generation) return void bitmap?.close();
    this.boardAbort = null;
    if (bitmap) this.keep(this.board, index, { bitmap, t: this.segments![index].start });
    void this.nextBoard();
  }

  /** A segment's first picture, or null when it couldn't be had. */
  private async picture(index: number, signal: AbortSignal) {
    const keyframe = await fetchKeyframe(this.segments![index].url, signal).catch(() => null);
    if (!keyframe) return null;
    try {
      const bitmap = await decodeKeyframe(keyframe, WIDTH);
      this.failures = 0;
      return bitmap;
    } catch {
      this.failures++;
      return null;
    }
  }

  private decodes() {
    return this.failures < 3;
  }

  private keep(into: Map<number, Frame>, index: number, frame: Frame) {
    into.get(index)?.bitmap.close();
    into.delete(index);
    into.set(index, frame);
    if (into === this.recent && into.size > KEEP) {
      const [oldest, old] = into.entries().next().value!;
      old.bitmap.close();
      into.delete(oldest);
    }
    if (this.target === null) return;
    // It shows if it's nearer the pointer than what's up.
    if (!this.drawn || Math.abs(frame.t - this.target) < Math.abs(this.drawn.t - this.target)) this.show(this.target);
  }

  private find(index: number) {
    const frame = this.recent.get(index);
    if (frame) {
      // Seen again, so it's the last to go.
      this.recent.delete(index);
      this.recent.set(index, frame);
      return frame;
    }
    return this.board.get(index);
  }

  /** The kept picture nearest `index`, up to the storyboard's spacing away. */
  private nearest(index: number) {
    const reach = Math.ceil(this.segments!.length / 64);
    for (let d = 0; d <= reach; d++) {
      const frame = this.find(index - d) ?? this.find(index + d);
      if (frame) return frame;
    }
    return null;
  }

  private index(t: number) {
    const segments = this.segments!;
    let lo = 0;
    let hi = segments.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (segments[mid].start <= t) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }

  private draw(frame: Frame) {
    const canvas = this.canvas;
    if (!canvas || frame === this.drawn) return;
    const { bitmap } = frame;
    if (canvas.width !== bitmap.width || canvas.height !== bitmap.height) {
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
    }
    canvas.getContext("2d")?.drawImage(bitmap, 0, 0);
    this.drawn = frame;
  }

  private setState(state: PreviewState) {
    if (state.shown === this.state.shown && state.stale === this.state.stale) return;
    this.state = state;
    this.listener?.(state);
  }
}

/** Each segment's start time and absolute address, from a media playlist. */
export function parsePlaylist(text: string, base: string): Segment[] {
  const segments: Segment[] = [];
  let t = 0;
  let length = 0;
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (line.startsWith("#EXTINF:")) length = parseFloat(line.slice(8));
    else if (line && !line.startsWith("#")) {
      segments.push({ start: t, url: new URL(line, base).href });
      t += length;
    }
  }
  return segments;
}

/**
 * Up to `count` segments spread over `total`, ordered so each step halves the gaps: the middle, then the quarters,
 * then the eighths. However far the storyboard has got, it covers the whole bar.
 */
export function storyboardOrder(total: number, count: number) {
  const picks: number[] = [];
  const seen = new Set<number>();
  for (let level = 1; picks.length < Math.min(count, total) && level <= 30; level++) {
    for (let k = 1; k < 2 ** level && picks.length < count; k += 2) {
      const index = Math.floor((k / 2 ** level) * total);
      if (!seen.has(index)) {
        seen.add(index);
        picks.push(index);
      }
    }
  }
  return picks;
}

/** One preview per stream, kept across audio switches, fed by the main video as it plays. */
export function useFramePreview(src: string, main: HTMLVideoElement | null) {
  const preview = useMemo(() => new FramePreview(src), [src]);
  useEffect(() => () => preview.destroy(), [preview]);
  useEffect(() => (main ? preview.watch(main) : undefined), [preview, main]);
  return preview;
}
