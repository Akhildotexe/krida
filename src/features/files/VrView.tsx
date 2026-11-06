import { useEffect, useRef, useState } from "react";
import { ArrowLeftIcon, ClockClockwiseIcon, ClockCounterClockwiseIcon, PauseIcon, PlayIcon, VirtualRealityIcon } from "@phosphor-icons/react";
import { formatTime } from "../../ui/format";
import { Button, IconButton } from "../../ui/ui";
import { guessLayout, LAYOUTS, sameLayout, type VrLayout } from "./vrLayout";
import type { VrScene, VrState } from "./vrScene";
import { loadVrScene } from "./vrLoad";
import { stereoOf } from "./frameLayout";

const layoutKey = (fileKey: string) => `${fileKey}.layout`;

/**
 * The VR view over the player: the same <video>, drawn around you. In a headset's browser Enter VR puts it in the
 * headset (and `enter` does that at once, for the player's own VR button); elsewhere it's a picture to drag around.
 */
export function VrView({ video, name, title, fileKey, enter, onClose }: {
  video: HTMLVideoElement;
  name: string;
  title: string;
  /** Where this file's chosen layout is kept. */
  fileKey: string;
  enter: boolean;
  onClose: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const scene = useRef<VrScene | null>(null);
  const [layout, setLayout] = useState<VrLayout>(() => {
    try {
      const kept = JSON.parse(localStorage.getItem(layoutKey(fileKey)) ?? "null") as VrLayout | null;
      if (kept && LAYOUTS.some((l) => sameLayout(l.layout, kept))) return kept;
    } catch {}
    const guess = guessLayout(name, video.videoWidth, video.videoHeight);
    // A name and shape that say flat: the picture itself may still be a stereo pair (frameLayout.ts).
    const stereo = guess.projection === "flat" && guess.stereo === "mono" && video.readyState >= video.HAVE_CURRENT_DATA ? stereoOf(video) : null;
    return stereo ? { projection: "180", stereo } : guess;
  });
  const [headset, setHeadset] = useState<boolean | null>(null);
  const [presenting, setPresenting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [paused, setPaused] = useState(video.paused);
  const [time, setTime] = useState(video.currentTime);

  const choose = (next: VrLayout) => {
    setLayout(next);
    localStorage.setItem(layoutKey(fileKey), JSON.stringify(next));
    scene.current?.setLayout(next);
  };

  const enterVr = () => {
    setError(null);
    scene.current?.enterVr().catch((e: unknown) => setError(e instanceof Error ? `Couldn’t start VR: ${e.message}` : "Couldn’t start VR."));
  };

  useEffect(() => {
    let disposed = false;
    const supported = navigator.xr?.isSessionSupported("immersive-vr").catch(() => false) ?? Promise.resolve(false);
    void Promise.all([loadVrScene(), supported]).then(([{ createVrScene }, xr]) => {
      if (disposed || !box.current) return;
      setHeadset(xr);
      scene.current = createVrScene({
        container: box.current,
        video,
        title,
        layout,
        onLayout: (next) => {
          setLayout(next);
          localStorage.setItem(layoutKey(fileKey), JSON.stringify(next));
        },
        onState: (state: VrState) => {
          setPresenting(state.presenting);
          // Tests read what the view shows from here.
          box.current?.setAttribute("data-vr", JSON.stringify(state));
        },
        onExit: () => setPresenting(false),
      });
      if (enter && xr) enterVr();
    });
    return () => {
      disposed = true;
      scene.current?.dispose();
      scene.current = null;
    };
    // The scene is made once for this video; layout changes go to it through setLayout.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [video]);

  useEffect(() => {
    const sync = () => {
      setPaused(video.paused);
      setTime(video.currentTime);
    };
    const events = ["play", "pause", "timeupdate", "seeked"] as const;
    for (const e of events) video.addEventListener(e, sync);
    return () => {
      for (const e of events) video.removeEventListener(e, sync);
    };
  }, [video]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      else if (e.key === " ") {
        e.preventDefault();
        void (video.paused ? video.play() : video.pause());
      } else if (e.key === "ArrowLeft") video.currentTime = Math.max(0, video.currentTime - 10);
      else if (e.key === "ArrowRight") video.currentTime = Math.min(video.duration || 0, video.currentTime + 10);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [video, onClose]);

  const index = LAYOUTS.findIndex((l) => sameLayout(l.layout, layout));
  return (
    <div className="fixed inset-0 z-40 bg-black">
      <div ref={box} className="absolute inset-0 cursor-grab active:cursor-grabbing" aria-label="VR picture. Drag to look around." role="img" />
      <div className="pointer-events-none absolute inset-x-0 top-0 flex flex-wrap items-center gap-3 bg-linear-to-b from-black/70 to-transparent px-4 pt-[calc(var(--inset-top,0px)+12px)] pb-10">
        <IconButton label="Leave the VR view" tone="glass" onClick={onClose} className="pointer-events-auto"><ArrowLeftIcon /></IconButton>
        <p className="min-w-0 flex-1 truncate text-subhead font-medium text-white">{title}</p>
        <label className="pointer-events-auto flex h-11 items-center gap-2 rounded-full bg-surface/80 pr-2 pl-4 text-body backdrop-blur">
          <span className="text-fg-muted">Picture</span>
          <select value={index} onChange={(e) => choose(LAYOUTS[Number(e.target.value)].layout)} aria-label="How the picture is laid out"
            className="h-9 rounded-full bg-transparent pr-1 text-fg outline-none">
            {LAYOUTS.map((l, i) => <option key={l.label} value={i}>{l.label}</option>)}
          </select>
        </label>
        {headset && !presenting && (
          <Button variant="primary" icon={<VirtualRealityIcon weight="fill" />} onClick={enterVr} className="pointer-events-auto">Enter VR</Button>
        )}
      </div>
      <div className="pointer-events-none absolute inset-x-0 bottom-0 flex flex-col items-center gap-3 bg-linear-to-t from-black/70 to-transparent px-4 pt-10 pb-[calc(var(--inset-bottom,0px)+20px)]">
        <div className="pointer-events-auto flex items-center gap-2">
          <IconButton label="Back 10 seconds" tone="glass" onClick={() => (video.currentTime = Math.max(0, video.currentTime - 10))}><ClockCounterClockwiseIcon /></IconButton>
          <IconButton label={paused ? "Play" : "Pause"} tone="glass" onClick={() => void (video.paused ? video.play() : video.pause())}>
            {paused ? <PlayIcon weight="fill" /> : <PauseIcon weight="fill" />}
          </IconButton>
          <IconButton label="Forward 10 seconds" tone="glass" onClick={() => (video.currentTime = Math.min(video.duration || 0, video.currentTime + 10))}><ClockClockwiseIcon /></IconButton>
          <span className="ml-2 text-body text-white/80 tabular-nums">{formatTime(time)} / {formatTime(video.duration || 0)}</span>
        </div>
        <p className="text-center text-caption text-white/70">
          {error ?? (headset === false
            ? "Drag to look around, scroll to resize. Open this page in the Quest’s browser to watch it in the headset."
            : presenting
              ? "In the headset: the stick seeks and zooms, grip and stick move the picture, the trigger shows the controls, A plays, B leaves."
              : "Drag to look around, scroll to resize.")}
        </p>
      </div>
    </div>
  );
}
