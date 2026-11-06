import { useEffect, useRef } from "react";
import { useAction, useMutation } from "convex/react";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { useAuthed } from "../../data/session";
import { eyeRegion, guessLayout } from "./vrLayout";
import type { MyFile } from "./useMyFiles";

// My files' pictures. TorBox keeps no picture of a file, and the server's frame reader knows only MKV (server/mkv.ts),
// so the owner's browser grabs one: it opens the file itself (its link seeks, so it reads the index and one stretch),
// draws a frame from 15% in, and keeps it in Convex storage, where every device finds it. A VR file's picture is the
// middle of its left eye, as you'd face it, not the whole warped frame.

const PLAYABLE = /\.(mp4|m4v|webm|mov)$/i;
const WIDTH = 320;
const HEIGHT = 180;

function once(el: HTMLVideoElement, event: string, ms: number) {
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`no ${event} in ${ms / 1000} s`)), ms);
    el.addEventListener(event, () => (clearTimeout(timer), resolve()), { once: true });
    el.addEventListener("error", () => (clearTimeout(timer), reject(new Error("the file wouldn't open"))), { once: true });
  });
}

/** A JPEG of one frame of the file at `url`, framed for a 16:9 card. */
export async function grabFrame(url: string, name: string): Promise<Blob> {
  const video = document.createElement("video");
  video.crossOrigin = "anonymous";
  video.muted = true;
  video.preload = "auto";
  try {
    video.src = url;
    await once(video, "loadedmetadata", 30_000);
    video.currentTime = Math.min(Math.max(video.duration * 0.15, 2), Math.max(0, video.duration - 1));
    await once(video, "seeked", 30_000);
    const [vw, vh] = [video.videoWidth, video.videoHeight];
    const layout = guessLayout(name, vw, vh);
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
    return await new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("no picture"))), "image/jpeg", 0.75));
  } finally {
    video.removeAttribute("src");
    video.load();
  }
}

/**
 * Grabs a picture for each listed file that has none, two at a time, and calls `onSaved` as each is kept. A file
 * that fails isn't tried again until the page is opened again.
 */
export function useThumbnails(files: MyFile[] | undefined, onSaved: () => void) {
  const { token } = useAuthed();
  const getLink = useAction(api.myFiles.link);
  const uploadUrl = useMutation(api.myFiles.thumbUploadUrl);
  const saveThumb = useMutation(api.myFiles.saveThumb);
  const tried = useRef(new Set<string>());
  useEffect(() => {
    const wanted = (files ?? []).filter((f) => !f.thumb && PLAYABLE.test(f.name) && !tried.current.has(`${f.webdlId}.${f.fileId}`));
    if (!wanted.length) return;
    let stopped = false;
    let saved = 0;
    const work = async () => {
      for (let file = wanted.shift(); file && !stopped; file = wanted.shift()) {
        tried.current.add(`${file.webdlId}.${file.fileId}`);
        try {
          const url = await getLink({ token, webdlId: file.webdlId, fileId: file.fileId });
          const blob = await grabFrame(url, file.name);
          const res = await fetch(await uploadUrl({ token }), { method: "POST", headers: { "Content-Type": "image/jpeg" }, body: blob });
          const { storageId } = (await res.json()) as { storageId: Id<"_storage"> };
          await saveThumb({ token, webdlId: file.webdlId, fileId: file.fileId, storageId });
          saved++;
        } catch {
          // Left without a picture; the row keeps its plain look.
        }
      }
    };
    void Promise.all([work(), work()]).then(() => !stopped && saved && onSaved());
    return () => {
      stopped = true;
    };
  }, [files, token, getLink, uploadUrl, saveThumb, onSaved]);
}
