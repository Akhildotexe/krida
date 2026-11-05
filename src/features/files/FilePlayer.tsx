import { useEffect, useRef, useState } from "react";
import { Navigate, useNavigate, useParams } from "react-router";
import Hls from "hls.js";
import { ArrowLeftIcon, WarningCircleIcon } from "@phosphor-icons/react";
import { CONVEX_SITE_URL } from "../../data/backend";
import { useAuthed } from "../../data/session";
import { logProblem } from "../../data/log";
import { canGoBack } from "../../ui/history";
import { Button, IconButton, Spinner } from "../../ui/ui";
import { fileFacts } from "./names";
import { positionKey, useMyFiles } from "./useMyFiles";

/**
 * Plays one of the owner's files: TorBox's HLS stream of it (convex/http.ts, /hls/file.m3u8), in the browser's own
 * controls, picking up where this device left it. Alone by design: no room, so no party, chat or Up next.
 */
export function FilePlayerPage() {
  const { me } = useAuthed();
  if (!me.owner) return <Navigate to="/library" replace />;
  return <FilePlayer />;
}

function FilePlayer() {
  const params = useParams<{ webdlId: string; fileId: string }>();
  const file = { webdlId: Number(params.webdlId), fileId: Number(params.fileId) };
  const { token } = useAuthed();
  const navigate = useNavigate();
  const { files } = useMyFiles();
  const name = files?.find((f) => f.webdlId === file.webdlId && f.fileId === file.fileId)?.name;
  const title = name ? fileFacts(name).title : "";
  const video = useRef<HTMLVideoElement>(null);
  const [starting, setStarting] = useState(true);
  const [fatal, setFatal] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const key = positionKey(file);
  const src = `${CONVEX_SITE_URL}/hls/file.m3u8?w=${file.webdlId}&f=${file.fileId}&t=${token}`;

  useEffect(() => {
    document.title = title ? `${title} — Krida` : "Krida";
    return () => void (document.title = "Krida");
  }, [title]);

  useEffect(() => {
    const el = video.current;
    if (!el) return;
    setFatal(null);
    setStarting(true);
    const from = Number(localStorage.getItem(key) ?? 0);
    const begin = () => void el.play().catch(() => {});
    let hls: Hls | null = null;
    if (Hls.isSupported()) {
      hls = new Hls({ startPosition: from > 5 ? from : -1, maxBufferLength: 30, maxMaxBufferLength: 90, backBufferLength: 30 });
      hls.on(Hls.Events.ERROR, (_, data) => {
        if (!data.fatal) return;
        if (data.type === Hls.ErrorTypes.MEDIA_ERROR) return hls!.recoverMediaError();
        logProblem("hls", `file ${data.type} ${data.details}`, { status: data.response?.code });
        setFatal(data.response?.code === 404 ? "TorBox doesn’t have this file anymore." : "The stream stopped loading.");
      });
      hls.on(Hls.Events.MANIFEST_PARSED, begin);
      hls.loadSource(src);
      hls.attachMedia(el);
    } else if (el.canPlayType("application/vnd.apple.mpegurl")) {
      // Safari plays HLS itself.
      el.src = src;
      el.addEventListener("loadedmetadata", () => {
        if (from > 5) el.currentTime = from;
        begin();
      }, { once: true });
    } else setFatal("This browser can’t play HLS video.");

    const save = () => {
      if (el.currentTime > 5) localStorage.setItem(key, String(Math.floor(el.currentTime)));
      // Finished: next time starts from the beginning.
      if (el.duration && el.duration - el.currentTime < 30) localStorage.removeItem(key);
    };
    const playing = () => setStarting(false);
    const tick = setInterval(save, 5000);
    el.addEventListener("playing", playing);
    el.addEventListener("pause", save);
    window.addEventListener("pagehide", save);
    return () => {
      save();
      clearInterval(tick);
      el.removeEventListener("playing", playing);
      el.removeEventListener("pause", save);
      window.removeEventListener("pagehide", save);
      hls?.destroy();
      el.removeAttribute("src");
      el.load();
    };
  }, [src, key, attempt]);

  const back = () => (canGoBack() ? navigate(-1) : navigate("/files"));
  return (
    <div className="group/player relative h-dvh bg-black">
      <video ref={video} controls playsInline className="size-full" />
      <div className="pointer-events-none absolute inset-x-0 top-0 flex items-center gap-3 bg-linear-to-b from-black/70 to-transparent px-4 pt-[calc(var(--inset-top,0px)+12px)] pb-10 opacity-0 transition-opacity duration-150 group-hover/player:opacity-100 group-focus-within/player:opacity-100">
        <IconButton label="Back" tone="glass" onClick={back} className="pointer-events-auto"><ArrowLeftIcon /></IconButton>
        <p className="truncate text-subhead font-medium text-white">{title}</p>
      </div>
      {fatal ? (
        <div className="absolute inset-0 grid place-items-center bg-black/80 px-6 text-center">
          <div className="flex flex-col items-center gap-3">
            <WarningCircleIcon aria-hidden className="text-[32px] text-fg-faint" />
            <p className="text-subhead font-medium">{fatal}</p>
            <div className="mt-2 flex gap-2">
              <Button onClick={() => setAttempt((n) => n + 1)}>Try again</Button>
              <Button variant="ghost" onClick={back}>Back to My files</Button>
            </div>
          </div>
        </div>
      ) : starting && (
        <p className="pointer-events-none absolute inset-0 flex items-center justify-center gap-3 text-body text-fg-muted">
          <Spinner /> Starting stream…
        </p>
      )}
    </div>
  );
}
