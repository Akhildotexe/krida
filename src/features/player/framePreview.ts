// The picture above the timeline while you point at it or drag it. Pictures are keyframes, decoded in the browser
// (keyframes.ts), from one of two places:
// - The film's own file, when it's an MKV with an index of its keyframes: Krida's server reads a keyframe's few hundred
//   KB out of the file (api/frame.ts) in about half a second, several at once. TorBox's links carry the account key,
//   so the server reads them, not the browser.
// - Otherwise TorBox's HLS: the first frame of a segment. TorBox makes a segment the first time anyone asks for it
//   (1.5 to 2.5 s) and only one at a time, so this is the slow way.
// From Play, a storyboard of pictures spread over the title fills in, the hovered spot first; frames the main video
// shows are kept too. File pictures are kept on this device (previewCache.ts), so a title watched before has them at
// once. Pointing at the bar shows the nearest picture at once, then the exact one.
import { useEffect, useMemo } from "react";
import { keyframe, keyframeIndex } from "../../data/api";
import { codecFromRecord, DecodeError, decodeKeyframe, fetchKeyframe } from "./keyframes";
import { keepPicture, keptPictures } from "./previewCache";

/** Stored width: the card is 176px, so this stays sharp up to a 1.8x screen. */
const WIDTH = 320;
/** One storyboard picture per this many seconds, up to `STORYBOARD`: about 8 MB for an episode, 30 MB for a film. */
const SPACING = 90;
const STORYBOARD = 120;
/** Pictures from pointing and playing, the least recently seen let go first: about 18 MB. */
const KEEP = 80;
/** A pointer passing over the bar on its way to a button asks for nothing. */
const REST_MS = 100;

export type PreviewState = { shown: boolean; stale: boolean };
type Frame = { bitmap: ImageBitmap; t: number };

/** Where pictures come from: their places in time, and how to get one. */
type Source = {
  /** Each picture's time in seconds, ascending. */
  starts: number[];
  /** Pictures asked for at once: TorBox's HLS makes one segment at a time; a file's own bytes come several at once. */
  lanes: number;
  /** The file's size, when its pictures are kept on this device under it. */
  file?: number;
  picture: (index: number, signal: AbortSignal) => Promise<ImageBitmap | null>;
};

export class FramePreview {
  private src: string;
  private size: number | undefined;
  /** Bumped by `destroy`, so work started before it lets its result go. */
  private generation = 0;
  private source: Source | null = null;
  private loadingSource: Promise<void> | null = null;
  private board = new Map<number, Frame>();
  private recent = new Map<number, Frame>();
  /** Storyboard places still to fetch, in an order that covers the bar evenly early; null until it starts. */
  private boardQueue: number[] | null = null;
  private boardLoads = new Set<AbortController>();
  /** Places being fetched right now, by the storyboard or the pointer, so neither asks for one twice. */
  private loading = new Set<number>();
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

  constructor(src: string, size: number | undefined) {
    this.src = src;
    this.size = size;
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
    if (!this.source) {
      void this.start();
      return;
    }
    const index = this.index(t);
    const near = this.nearest(index);
    if (near) this.draw(near);
    this.setState({ shown: this.drawn !== null, stale: this.drawn !== null && !near });
    if (this.find(index) || !this.decodes() || this.loading.has(index) || this.rest?.index === index) return;
    if (this.rest) window.clearTimeout(this.rest.timer);
    this.rest = { index, timer: window.setTimeout(() => this.fetchPointed(index), REST_MS) };
  }

  /** Nobody is looking: stop asking for the pointed-at picture. The storyboard carries on. */
  hide() {
    this.target = null;
    if (this.rest) window.clearTimeout(this.rest.timer);
    this.rest = null;
  }

  /** Finds the pictures as the player opens, starts the storyboard at Play, and keeps the main video's frames. */
  watch(main: HTMLVideoElement) {
    this.main = main;
    void this.loadSource();
    const playing = () => void this.start();
    const keep = () => {
      if (!this.source || main.paused || main.seeking || main.readyState < 2 || !main.videoWidth) return;
      const index = this.index(main.currentTime);
      if (this.find(index)) return;
      const t = main.currentTime;
      const generation = this.generation;
      void createImageBitmap(main, { resizeWidth: WIDTH, resizeHeight: Math.round((WIDTH * main.videoHeight) / main.videoWidth) })
        .then((bitmap) => (generation === this.generation ? this.keep(this.recent, index, { bitmap, t }) : bitmap.close()))
        .catch(() => {});
    };
    main.addEventListener("playing", playing, { once: true });
    main.addEventListener("timeupdate", keep);
    return () => {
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
    for (const load of this.boardLoads) load.abort();
    this.boardLoads.clear();
    this.boardQueue = null;
    this.loading.clear();
    this.source = null;
    this.loadingSource = null;
    for (const frame of [...this.board.values(), ...this.recent.values()]) frame.bitmap.close();
    this.board.clear();
    this.recent.clear();
  }

  private async start() {
    await this.loadSource();
    if (this.source && !this.boardQueue) {
      const last = this.source.starts.at(-1) ?? 0;
      this.boardQueue = storyboardOrder(this.source.starts.length, Math.min(STORYBOARD, Math.max(8, Math.ceil(last / SPACING))));
      for (let i = 0; i < this.source.lanes; i++) void this.nextBoard();
    }
    if (this.target !== null) this.show(this.target);
  }

  /** The file's own keyframes when the server can read them, else TorBox's HLS; with what this device kept. */
  private loadSource() {
    const generation = this.generation;
    this.loadingSource ??= (async () => {
      const source = (this.size ? await fileSource(this.size).catch(() => null) : null) ?? (await hlsSource(this.src));
      if (generation !== this.generation) return;
      this.source = source;
      if (!source.file) return;
      for (const [index, blob] of await keptPictures(source.file).catch(() => new Map<number, Blob>())) {
        const bitmap = await createImageBitmap(blob).catch(() => null);
        if (!bitmap || generation !== this.generation) return bitmap?.close();
        if (index < source.starts.length) this.board.set(index, { bitmap, t: source.starts[index] });
      }
    })().catch(() => {
      // Try again on the next look.
      if (generation === this.generation) this.loadingSource = null;
    });
    return this.loadingSource;
  }

  private async fetchPointed(index: number) {
    this.rest = null;
    this.pointed?.abort.abort();
    const pointed = { index, abort: new AbortController() };
    this.pointed = pointed;
    const generation = this.generation;
    const bitmap = await this.picture(index, pointed.abort.signal);
    if (this.pointed === pointed) this.pointed = null;
    if (bitmap && generation === this.generation) this.keep(this.recent, index, { bitmap, t: this.source!.starts[index] });
    else bitmap?.close();
  }

  /** One storyboard picture per lane at a time, waiting while the main video buffers so it gets the network. */
  private async nextBoard(): Promise<void> {
    const generation = this.generation;
    if (!this.boardQueue?.length || !this.decodes()) return;
    const main = this.main;
    if (main && !main.paused && main.readyState < 3) {
      window.setTimeout(() => {
        if (generation === this.generation) void this.nextBoard();
      }, 2000);
      return;
    }
    const index = this.boardQueue.shift()!;
    if (this.find(index) || this.loading.has(index)) return this.nextBoard();
    const load = new AbortController();
    this.boardLoads.add(load);
    const bitmap = await this.picture(index, load.signal);
    if (generation !== this.generation) return void bitmap?.close();
    this.boardLoads.delete(load);
    if (bitmap) this.keep(this.board, index, { bitmap, t: this.source!.starts[index] });
    return this.nextBoard();
  }

  /** A picture, kept on this device when it's from the file, or null when it couldn't be had. */
  private async picture(index: number, signal: AbortSignal) {
    const source = this.source!;
    this.loading.add(index);
    try {
      const bitmap = await source.picture(index, signal);
      this.failures = 0;
      if (bitmap && source.file) void keepPicture(source.file, index, bitmap).catch(() => {});
      return bitmap;
    } catch (error) {
      // A download that stopped or failed isn't the decoder's fault.
      if (error instanceof DecodeError) this.failures++;
      return null;
    } finally {
      this.loading.delete(index);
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
    const reach = Math.ceil(this.source!.starts.length / 64);
    for (let d = 0; d <= reach; d++) {
      const frame = this.find(index - d) ?? this.find(index + d);
      if (frame) return frame;
    }
    return null;
  }

  private index(t: number) {
    const starts = this.source!.starts;
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid] <= t) lo = mid;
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

/** The file's own keyframes, read by Krida's server, or null when it has no index or this browser can't decode them. */
async function fileSource(size: number): Promise<Source | null> {
  const index = await keyframeIndex(size);
  if (!index || typeof VideoDecoder === "undefined") return null;
  const description = Uint8Array.from(atob(index.private), (c) => c.charCodeAt(0));
  const codec = codecFromRecord(index.codec, description);
  if (!codec || !(await VideoDecoder.isConfigSupported({ codec, description })).supported) return null;
  return {
    starts: index.points.map(([ms]) => ms / 1000),
    lanes: 4,
    file: size,
    picture: async (i, signal) => decodeKeyframe({ codec, description, data: await keyframe(size, index.points[i], index.track, signal) }, WIDTH),
  };
}

/** The first frame of each of TorBox's HLS segments. */
async function hlsSource(src: string): Promise<Source> {
  const res = await fetch(src);
  if (!res.ok) throw new Error(`Playlist ${res.status}`);
  const segments = parsePlaylist(await res.text(), src);
  return {
    starts: segments.map((s) => s.start),
    lanes: 1,
    picture: async (i, signal) => {
      const frame = await fetchKeyframe(segments[i].url, signal);
      return frame ? decodeKeyframe(frame, WIDTH) : null;
    },
  };
}

/** Each segment's start time and absolute address, from a media playlist. */
export function parsePlaylist(text: string, base: string): { start: number; url: string }[] {
  const segments: { start: number; url: string }[] = [];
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
 * Up to `count` places spread over `total`, ordered so each step halves the gaps: the middle, then the quarters,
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
export function useFramePreview(src: string, size: number | undefined, main: HTMLVideoElement | null) {
  const preview = useMemo(() => new FramePreview(src, size), [src, size]);
  useEffect(() => () => preview.destroy(), [preview]);
  useEffect(() => (main ? preview.watch(main) : undefined), [preview, main]);
  return preview;
}
