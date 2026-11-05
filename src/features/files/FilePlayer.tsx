import { useEffect, useRef, useState } from "react";
import { Navigate, useNavigate, useParams } from "react-router";
import { useAction } from "convex/react";
import Hls from "hls.js";
import { ArrowLeftIcon, VirtualRealityIcon, WarningCircleIcon } from "@phosphor-icons/react";
import { api } from "../../../convex/_generated/api";
import { CONVEX_SITE_URL } from "../../data/backend";
import { useAuthed } from "../../data/session";
import { logProblem } from "../../data/log";
import { canGoBack } from "../../ui/history";
import { Button, IconButton, Segmented, Spinner } from "../../ui/ui";
import { fileFacts } from "./names";
import { positionKey, useMyFiles } from "./useMyFiles";
import { VrView } from "./VrView";
import { loadVrScene } from "./vrLoad";

/**
 * Plays one of the owner's files, in the browser's own controls, picking up where this device left it, or in VR
 * (VrView). Alone by design: no room, so no party, chat or Up next.
 *
 * Two ways to play it: the file itself, at its own quality, which a browser plays when it reads the format (MP4,
 * WebM); or TorBox's stream (convex/http.ts, /hls/file.m3u8), which turns anything into H.264 but only up to 4K. A
 * file in a format browsers play starts as itself; if one way fails, the other takes over.
 */
export function FilePlayerPage() {
  const { me } = useAuthed();
  if (!me.owner) return <Navigate to="/library" replace />;
  return <FilePlayer />;
}

type Source = "original" | "stream";
const PLAYABLE = /\.(mp4|m4v|webm|mov)$/i;

function FilePlayer() {
  const params = useParams<{ webdlId: string; fileId: string }>();
  const file = { webdlId: Number(params.webdlId), fileId: Number(params.fileId) };
  const { token } = useAuthed();
  const navigate = useNavigate();
  const getLink = useAction(api.myFiles.link);
  const { files } = useMyFiles();
  const name = files?.find((f) => f.webdlId === file.webdlId && f.fileId === file.fileId)?.name;
  const title = name ? fileFacts(name).title : "";
  const video = useRef<HTMLVideoElement>(null);
  const [element, setElement] = useState<HTMLVideoElement | null>(null);
  const [starting, setStarting] = useState(true);
  const [fatal, setFatal] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [vr, setVr] = useState<{ enter: boolean } | null>(null);
  const key = positionKey(file);
  const [chosen, setChosen] = useState<Source | null>(() => localStorage.getItem(`${key}.source`) as Source | null);
  // Until the name is known, which way to start isn't either.
  const source: Source | null = chosen ?? (name ? (PLAYABLE.test(name) ? "original" : "stream") : null);
  // The ways that failed for this file: one that played before is still worth going back to.
  const failed = useRef(new Set<Source>());

  const choose = (next: Source, why?: string) => {
    setChosen(next);
    setNote(why ?? null);
    if (!why) localStorage.setItem(`${key}.source`, next);
  };

  useEffect(() => {
    document.title = title ? `${title} — Krida` : "Krida";
    return () => void (document.title = "Krida");
  }, [title]);

  useEffect(() => void loadVrScene(), []);

  useEffect(() => {
    const el = video.current;
    if (!el || !source) return;
    setFatal(null);
    setStarting(true);
    let gone = false;
    const from = Number(localStorage.getItem(key) ?? 0);
    const begin = () => void el.play().catch(() => {});
    const resumeAndPlay = () => {
      if (from > 5) el.currentTime = from;
      begin();
    };
    /** This way failed: the other one, if it hasn't failed too. */
    const fallBack = (problem: string) => {
      if (gone) return;
      failed.current.add(source);
      const other: Source = source === "original" ? "stream" : "original";
      if (!failed.current.has(other)) choose(other, source === "original" ? "The original wouldn’t play here, so this is TorBox’s stream." : "TorBox’s stream wouldn’t load, so this is the original file.");
      else setFatal(problem);
    };
    const cleanups: (() => void)[] = [];

    if (source === "original") {
      // Its own link carries the account key (convex/myFiles.ts link): asked for each play, kept in memory only.
      getLink({ token, webdlId: file.webdlId, fileId: file.fileId })
        .then((url) => {
          if (gone) return;
          el.src = url;
          el.addEventListener("loadedmetadata", resumeAndPlay, { once: true });
        })
        .catch(() => fallBack("TorBox doesn’t have this file anymore."));
      const failed = () => {
        logProblem("file", `original ${el.error?.code} ${el.error?.message ?? ""}`);
        fallBack("This file won’t play in this browser.");
      };
      el.addEventListener("error", failed);
      cleanups.push(() => el.removeEventListener("error", failed));
    } else {
      const src = `${CONVEX_SITE_URL}/hls/file.m3u8?w=${file.webdlId}&f=${file.fileId}&t=${token}`;
      if (Hls.isSupported()) {
        const hls = new Hls({ startPosition: from > 5 ? from : -1, maxBufferLength: 30, maxMaxBufferLength: 90, backBufferLength: 30 });
        hls.on(Hls.Events.ERROR, (_, data) => {
          if (!data.fatal) return;
          if (data.type === Hls.ErrorTypes.MEDIA_ERROR) return hls.recoverMediaError();
          logProblem("hls", `file ${data.type} ${data.details}`, { status: data.response?.code });
          fallBack(data.response?.code === 404 ? "TorBox doesn’t have this file anymore." : "The stream stopped loading.");
        });
        hls.on(Hls.Events.MANIFEST_PARSED, begin);
        hls.loadSource(src);
        hls.attachMedia(el);
        cleanups.push(() => hls.destroy());
      } else if (el.canPlayType("application/vnd.apple.mpegurl")) {
        // Safari plays HLS itself.
        el.src = src;
        el.addEventListener("loadedmetadata", resumeAndPlay, { once: true });
      } else fallBack("This browser can’t play HLS video.");
    }

    const save = () => {
      if (el.currentTime > 5) localStorage.setItem(key, String(Math.floor(el.currentTime)));
      // Finished: next time starts from the beginning.
      if (el.duration && el.duration - el.currentTime < 30) localStorage.removeItem(key);
    };
    const playing = () => setStarting(false);
    // A way that never fails outright still has to start: TorBox's stream of a file over 4K answers each segment with
    // a timeout and hls.js keeps asking. Nothing to show by then, and the other way takes over.
    const ready = () => clearTimeout(deadline);
    const deadline = setTimeout(() => fallBack(source === "stream" ? "TorBox’s stream didn’t start." : "The file didn’t start."), source === "stream" ? 45_000 : 60_000);
    cleanups.push(() => clearTimeout(deadline));
    el.addEventListener("canplay", ready);
    cleanups.push(() => el.removeEventListener("canplay", ready));
    const tick = setInterval(save, 5000);
    el.addEventListener("playing", playing);
    el.addEventListener("pause", save);
    window.addEventListener("pagehide", save);
    return () => {
      gone = true;
      save();
      clearInterval(tick);
      el.removeEventListener("playing", playing);
      el.removeEventListener("pause", save);
      el.removeEventListener("loadedmetadata", resumeAndPlay);
      window.removeEventListener("pagehide", save);
      for (const cleanup of cleanups) cleanup();
      el.removeAttribute("src");
      el.load();
    };
    // `file` is rebuilt each render from the address; `key` stands for it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source, key, token, attempt]);

  const back = () => (canGoBack() ? navigate(-1) : navigate("/files"));
  return (
    <div className="group/player relative h-dvh bg-black">
      {/* crossOrigin: the VR view draws the picture with WebGL, which needs it from either source. */}
      <video ref={(el) => { video.current = el; setElement(el); }} controls playsInline crossOrigin="anonymous" className="size-full" />
      <div className="pointer-events-none absolute inset-x-0 top-0 flex items-center gap-3 bg-linear-to-b from-black/70 to-transparent px-4 pt-[calc(var(--inset-top,0px)+12px)] pb-10 opacity-0 transition-opacity duration-150 group-hover/player:opacity-100 group-focus-within/player:opacity-100">
        <IconButton label="Back" tone="glass" onClick={back} className="pointer-events-auto"><ArrowLeftIcon /></IconButton>
        <p className="min-w-0 flex-1 truncate text-subhead font-medium text-white">{title}</p>
        {source && (
          <Segmented<Source> label="Play" value={source} onChange={(next) => choose(next)} className="pointer-events-auto"
            options={[{ value: "original", label: "Original" }, { value: "stream", label: "Stream" }]} />
        )}
        <Button variant="glass" icon={<VirtualRealityIcon weight="fill" />} onClick={() => setVr({ enter: true })} className="pointer-events-auto">Watch in VR</Button>
      </div>
      {note && !fatal && (
        <p className="pointer-events-none absolute inset-x-0 bottom-20 text-center text-caption text-white/80">{note}</p>
      )}
      {fatal ? (
        <div className="absolute inset-0 grid place-items-center bg-black/80 px-6 text-center">
          <div className="flex flex-col items-center gap-3">
            <WarningCircleIcon aria-hidden className="text-[32px] text-fg-faint" />
            <p className="text-subhead font-medium">{fatal}</p>
            <div className="mt-2 flex gap-2">
              <Button onClick={() => { failed.current.clear(); setAttempt((n) => n + 1); }}>Try again</Button>
              <Button variant="ghost" onClick={back}>Back to My files</Button>
            </div>
          </div>
        </div>
      ) : starting && (
        <p className="pointer-events-none absolute inset-0 flex items-center justify-center gap-3 text-body text-fg-muted">
          <Spinner /> {source === "stream" ? "Starting TorBox’s stream…" : "Opening the file…"}
        </p>
      )}
      {vr && element && (
        <VrView video={element} name={name ?? ""} title={title} fileKey={key} enter={vr.enter} onClose={() => setVr(null)} />
      )}
    </div>
  );
}
