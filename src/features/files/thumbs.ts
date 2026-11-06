import { useEffect, useRef, useState } from "react";
import { useAction, useMutation } from "convex/react";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { useAuthed } from "../../data/session";
import { stereoOf } from "./frameLayout";
import { eyeRegion, guessLayout } from "./vrLayout";
import type { MyFile } from "./useMyFiles";

// My files' pictures. TorBox keeps no picture of a file, and the server's frame reader knows only MKV (server/mkv.ts),
// so the owner's browser grabs one: it opens the file itself (its link seeks, so it reads the index and a few
// stretches), looks at three moments and keeps the one with the most in it (a fade or a dark scene makes a blank card),
// and keeps that in Convex storage, where every device finds it. A VR file's picture is the middle of its left eye, as
// you'd face it, not the whole warped frame. A picture shows as soon as it's grabbed.

const PLAYABLE = /\.(mp4|m4v|webm|mov)$/i;
// Sharp on a grid card on a sharp screen (about 375 CSS pixels wide).
const WIDTH = 640;
const HEIGHT = 360;
/** Pictures made before this was raised are made again; the old one shows until then. */
export const THUMB_VERSION = 2;
const MOMENTS = [0.12, 0.3, 0.5];

function once(el: HTMLVideoElement, event: string, ms: number) {
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`no ${event} in ${ms / 1000} s`)), ms);
    el.addEventListener(event, () => (clearTimeout(timer), resolve()), { once: true });
    el.addEventListener("error", () => (clearTimeout(timer), reject(new Error("the file wouldn't open"))), { once: true });
  });
}

/** How much a frame has in it: brighter and busier is better, so a black or washed-out one loses. */
function interest(canvas: HTMLCanvasElement) {
  const probe = document.createElement("canvas");
  probe.width = 64;
  probe.height = 36;
  const g = probe.getContext("2d", { willReadFrequently: true })!;
  g.drawImage(canvas, 0, 0, 64, 36);
  const d = g.getImageData(0, 0, 64, 36).data;
  let sum = 0;
  let sq = 0;
  for (let i = 0; i < d.length; i += 4) {
    const y = 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
    sum += y;
    sq += y * y;
  }
  const n = d.length / 4;
  const mean = sum / n;
  const spread = Math.sqrt(Math.max(0, sq / n - mean * mean));
  // Detail counts most; a little light helps; a frame near white (a flash, a title card) doesn't.
  return spread + Math.min(mean, 160) * 0.3 - Math.max(0, mean - 220);
}

/** A JPEG of the best of a few frames of the file at `url`, framed for a 16:9 card. */
export async function grabFrame(url: string, name: string): Promise<Blob> {
  const video = document.createElement("video");
  video.crossOrigin = "anonymous";
  video.muted = true;
  video.preload = "auto";
  try {
    video.src = url;
    await once(video, "loadedmetadata", 30_000);
    const [vw, vh] = [video.videoWidth, video.videoHeight];
    let layout = guessLayout(name, vw, vh);
    let best: { canvas: HTMLCanvasElement; score: number } | null = null;
    for (const at of MOMENTS) {
      video.currentTime = Math.min(Math.max(video.duration * at, 2), Math.max(0, video.duration - 1));
      try {
        await once(video, "seeked", 30_000);
      } catch (error) {
        if (best) break;
        throw error;
      }
      // A name and shape that say flat get a look at the frame itself: a stereo pair is two near copies.
      if (!best && layout.projection === "flat" && layout.stereo === "mono") {
        const stereo = stereoOf(video);
        if (stereo) layout = { projection: "180", stereo };
      }
      const [u, v, us, vs] = eyeRegion(layout.stereo, "left");
      // The eye's frame in pixels (UV's v runs up, a frame's rows down), then what of it the card shows.
      const eye = { x: u * vw, y: (1 - v - vs) * vh, w: us * vw, h: vs * vh };
      const share = layout.projection === "180" ? 0.55 : layout.projection === "360" ? 0.3 : 1;
      let w = eye.w * share;
      let h = w * (HEIGHT / WIDTH);
      if (h > eye.h) [h, w] = [eye.h, eye.h * (WIDTH / HEIGHT)];
      const canvas = document.createElement("canvas");
      canvas.width = WIDTH;
      canvas.height = HEIGHT;
      canvas.getContext("2d")!.drawImage(video, eye.x + (eye.w - w) / 2, eye.y + (eye.h - h) / 2, w, h, 0, 0, WIDTH, HEIGHT);
      const score = interest(canvas);
      if (!best || score > best.score) best = { canvas, score };
    }
    return await new Promise<Blob>((resolve, reject) => best!.canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("no picture"))), "image/jpeg", 0.8));
  } finally {
    video.removeAttribute("src");
    video.load();
  }
}

/**
 * Grabs a picture for each listed file that has none (first) or an older, smaller one, three at a time, and returns
 * those grabbed on this visit, to show at once by file. A file that fails isn't tried again until the page opens again.
 */
export function useThumbnails(files: MyFile[] | undefined) {
  const { token } = useAuthed();
  const getLink = useAction(api.myFiles.link);
  const uploadUrl = useMutation(api.myFiles.thumbUploadUrl);
  const saveThumb = useMutation(api.myFiles.saveThumb);
  const tried = useRef(new Set<string>());
  const [fresh, setFresh] = useState<Record<string, string>>({});
  // The pictures made on this visit live as object URLs until the page goes.
  const made = useRef<string[]>([]);
  useEffect(() => () => made.current.forEach((url) => URL.revokeObjectURL(url)), []);
  useEffect(() => {
    const due = (files ?? []).filter((f) => (f.thumbVersion ?? 0) < THUMB_VERSION && PLAYABLE.test(f.name) && !tried.current.has(thumbKey(f)));
    const wanted = [...due.filter((f) => !f.thumb), ...due.filter((f) => f.thumb)];
    if (!wanted.length) return;
    let stopped = false;
    const work = async () => {
      for (let file = wanted.shift(); file && !stopped; file = wanted.shift()) {
        tried.current.add(thumbKey(file));
        try {
          const url = await getLink({ token, webdlId: file.webdlId, fileId: file.fileId });
          const blob = await grabFrame(url, file.name);
          const shown = URL.createObjectURL(blob);
          made.current.push(shown);
          setFresh((all) => ({ ...all, [thumbKey(file)]: shown }));
          const res = await fetch(await uploadUrl({ token }), { method: "POST", headers: { "Content-Type": "image/jpeg" }, body: blob });
          const { storageId } = (await res.json()) as { storageId: Id<"_storage"> };
          await saveThumb({ token, webdlId: file.webdlId, fileId: file.fileId, storageId, version: THUMB_VERSION });
        } catch {
          // Left as it was: its older picture, or the card's plain look.
        }
      }
    };
    void Promise.all([work(), work(), work()]);
    return () => {
      stopped = true;
    };
  }, [files, token, getLink, uploadUrl, saveThumb]);
  return fresh;
}

export const thumbKey = (file: { webdlId: number; fileId: number }) => `${file.webdlId}.${file.fileId}`;
