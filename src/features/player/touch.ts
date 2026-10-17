// The player on a phone: taps, double taps, swipes and drags on the picture, turning sideways, and the lock screen.
import { useCallback, useEffect, useRef, useState } from "react";
import { canFullscreen, isPhone, unlockOrientation } from "../../ui/fullscreen";
import { episodeLabel } from "../../ui/format";
import type { Media } from "../play";

/** How far one tap on a side of the picture seeks, the same as the buttons and the arrow keys. */
const STEP = 10;
/** A second tap within this long is a double tap. */
const DOUBLE_TAP_MS = 300;
/** Once seeking, each further tap on the same side within this long adds another step, as YouTube does. */
const KEEP_SEEKING_MS = 700;
/** A drag this far up or down a side adjusts brightness or volume; any less is still a tap. */
const DRAG_PX = 12;
/** Dragging this share of the picture's height goes from none to all. */
const FULL_DRAG = 0.6;
/** How long the level stays on screen after the finger lifts. */
const LEVEL_LINGER_MS = 600;

export type TouchSeek = { side: "back" | "forward"; seconds: number };
export type TouchLevel = { kind: "brightness" | "volume"; value: number };

/**
 * Brightness as a drag sets it, 0 to 1. The middle is the picture as it comes; below dims it, above lifts dark
 * scenes. A page can't reach the screen's own backlight, so this is a filter on the picture. It lasts from one
 * episode to the next, until the page reloads.
 */
let brightness = 0.5;
/** The filter for a brightness level: 0 is a fifth of the light, the middle as it comes, the top half again. */
export const brightnessFilter = (level: number) =>
  level === 0.5 ? undefined : `brightness(${level < 0.5 ? 0.2 + 1.6 * level : 1 + (level - 0.5)})`;

/** iPhones fix a page's volume at full and leave it to the phone's buttons. */
let settableVolume: boolean | undefined;
function canSetVolume() {
  if (settableVolume === undefined) {
    const probe = document.createElement("audio");
    probe.volume = 0.5;
    settableVolume = probe.volume === 0.5;
  }
  return settableVolume;
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/**
 * Touch on the picture, as streaming apps on phones do it. A tap shows or hides the controls (play and pause have
 * their button). A double tap on the left or right third seeks back or forward 10 seconds, and each tap after it
 * adds 10 more. Holding and dragging up or down the left third sets brightness, the right third volume, as MX Player
 * and VLC do. Swiping up the middle goes full screen, swiping down leaves. A mouse keeps the desktop's click and
 * double click, so `touching()` tells the element's click handlers to stand aside.
 */
export function useTouchGestures({
  video,
  visible,
  onTap,
  seekTo,
  volume,
  setVolume,
  fullscreen,
  toggleFullscreen,
}: {
  video: HTMLVideoElement | null;
  visible: boolean;
  /** A single tap; `wasVisible` is whether the controls were up before the finger came down. */
  onTap: (wasVisible: boolean) => void;
  seekTo: (t: number) => void;
  volume: number;
  setVolume: (v: number) => void;
  fullscreen: boolean;
  toggleFullscreen: () => void;
}) {
  const [seek, setSeek] = useState<TouchSeek | null>(null);
  const [level, setLevel] = useState<TouchLevel | null>(null);
  const [light, setLight] = useState(brightness);
  const down = useRef<{
    x: number;
    y: number;
    wasVisible: boolean;
    /** Which third of the picture the finger came down on, and its height. */
    zone: "back" | "middle" | "forward";
    height: number;
    /** Set once the finger has moved far enough up or down a side: what it adjusts, from where. */
    drag?: { kind: TouchLevel["kind"]; from: number; y: number };
  } | null>(null);
  const lastTap = useRef<{ at: number; zone: string } | null>(null);
  const seeking = useRef<TouchSeek & { at: number } | null>(null);
  const tapTimer = useRef<number | undefined>(undefined);
  const seekTimer = useRef<number | undefined>(undefined);
  const levelTimer = useRef<number | undefined>(undefined);
  const touch = useRef(false);

  useEffect(
    () => () => {
      window.clearTimeout(tapTimer.current);
      window.clearTimeout(seekTimer.current);
      window.clearTimeout(levelTimer.current);
    },
    [],
  );

  const adjust = (kind: TouchLevel["kind"], value: number, element: HTMLVideoElement) => {
    if (kind === "brightness") {
      brightness = value;
      setLight(value);
    } else {
      if (value > 0) element.muted = false;
      setVolume(value);
    }
    window.clearTimeout(levelTimer.current);
    setLevel({ kind, value });
  };

  const seekBy = (side: TouchSeek["side"], now: number) => {
    seekTo((video?.currentTime ?? 0) + (side === "back" ? -STEP : STEP));
    const prev = seeking.current;
    const seconds = prev && prev.side === side && now - prev.at < KEEP_SEEKING_MS ? prev.seconds + STEP : STEP;
    seeking.current = { side, seconds, at: now };
    setSeek({ side, seconds });
    window.clearTimeout(seekTimer.current);
    seekTimer.current = window.setTimeout(() => setSeek(null), KEEP_SEEKING_MS);
  };

  const handlers = {
    onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
      touch.current = e.pointerType !== "mouse";
      if (!touch.current) return;
      const rect = e.currentTarget.getBoundingClientRect();
      const at = (e.clientX - rect.left) / rect.width;
      const zone = at < 1 / 3 ? "back" : at > 2 / 3 ? "forward" : "middle";
      down.current = { x: e.clientX, y: e.clientY, wasVisible: visible, zone, height: rect.height };
    },
    onPointerMove: (e: React.PointerEvent<HTMLVideoElement>) => {
      const d = down.current;
      if (!d || e.pointerType === "mouse" || d.zone === "middle") return;
      if (!d.drag) {
        const dy = e.clientY - d.y;
        if (Math.abs(dy) < DRAG_PX || Math.abs(dy) < Math.abs(e.clientX - d.x) * 1.5) return;
        const kind = d.zone === "back" ? "brightness" : "volume";
        if (kind === "volume" && !canSetVolume()) return;
        // Measured from here, so the level doesn't jump by the distance it took to tell a drag from a tap.
        d.drag = { kind, from: kind === "brightness" ? brightness : e.currentTarget.muted ? 0 : volume, y: e.clientY };
        window.clearTimeout(tapTimer.current);
      }
      adjust(d.drag.kind, clamp01(d.drag.from + (d.drag.y - e.clientY) / (d.height * FULL_DRAG)), e.currentTarget);
    },
    onPointerUp: (e: React.PointerEvent<HTMLElement>) => {
      const d = down.current;
      down.current = null;
      if (!d || e.pointerType === "mouse") return;
      if (d.drag) {
        levelTimer.current = window.setTimeout(() => setLevel(null), LEVEL_LINGER_MS);
        return;
      }
      const dx = e.clientX - d.x;
      const dy = e.clientY - d.y;
      // A swipe that's mostly up or down: up goes full screen, down comes out of it.
      if (Math.abs(dy) > 60 && Math.abs(dy) > Math.abs(dx) * 2) {
        if (dy < 0 !== fullscreen) toggleFullscreen();
        return;
      }
      if (Math.hypot(dx, dy) > DRAG_PX) return;
      const zone = d.zone;
      const now = performance.now();
      const last = lastTap.current;
      lastTap.current = { at: now, zone };
      if (zone !== "middle") {
        const again = last?.zone === zone && now - last.at < DOUBLE_TAP_MS;
        const more = seeking.current?.side === zone && now - seeking.current.at < KEEP_SEEKING_MS;
        if (again || more) {
          window.clearTimeout(tapTimer.current);
          seekBy(zone, now);
          return;
        }
      }
      window.clearTimeout(tapTimer.current);
      // A tap on a side waits a moment in case it's the first of two; the middle answers at once.
      if (zone === "middle") onTap(d.wasVisible);
      else tapTimer.current = window.setTimeout(() => onTap(d.wasVisible), DOUBLE_TAP_MS);
    },
    onPointerCancel: () => {
      if (down.current?.drag) levelTimer.current = window.setTimeout(() => setLevel(null), LEVEL_LINGER_MS);
      down.current = null;
    },
  };

  return { handlers, seek, level, brightness: light, touching: useCallback(() => touch.current, []) };
}

/**
 * Full screen came from turning the phone, so turning it back leaves. It outlives one episode's player, as full
 * screen does.
 */
let turned = false;

/**
 * A phone turned sideways while something plays goes full screen, and turned back it comes out, as YouTube does.
 * Full screen from the button turns the phone sideways and holds it there (toggleFullscreen's `landscape`), so
 * turning it back doesn't throw you out. Browsers that only allow full screen from a tap refuse the turn quietly;
 * the button still works there.
 */
export function useAutoRotate(playing: boolean) {
  useEffect(() => {
    if (!canFullscreen() || !isPhone() || !screen.orientation) return;
    const onTurn = () => {
      const sideways = screen.orientation.type.startsWith("landscape");
      if (sideways && playing && !document.fullscreenElement) {
        void document.documentElement
          .requestFullscreen({ navigationUI: "hide" })
          .then(() => (turned = true))
          .catch(() => {});
      } else if (!sideways && turned && document.fullscreenElement) {
        turned = false;
        void document.exitFullscreen().catch(() => {});
      }
    };
    screen.orientation.addEventListener("change", onTurn);
    return () => screen.orientation.removeEventListener("change", onTurn);
  }, [playing]);
}

/**
 * Leaving full screen or the room lets the phone turn freely again. It belongs to the room, not the player: the
 * player is rebuilt for every episode, and the next one has to start as sideways as the last one ended.
 */
export function useReleaseOrientation() {
  useEffect(() => {
    const onChange = () => {
      if (document.fullscreenElement) return;
      turned = false;
      unlockOrientation();
    };
    document.addEventListener("fullscreenchange", onChange);
    return () => {
      document.removeEventListener("fullscreenchange", onChange);
      turned = false;
      unlockOrientation();
    };
  }, []);
}

/**
 * What's playing on the lock screen, in the notification and on headphones, with their buttons. They go through
 * the player's own play, pause and seek, so in a party they move everyone, as the buttons on screen do.
 */
export function useMediaSession({
  media,
  video,
  togglePlay,
  seekTo,
  playNext,
}: {
  media: Media;
  video: HTMLVideoElement | null;
  togglePlay: () => void;
  seekTo: (t: number) => void;
  playNext: (() => void) | null;
}) {
  const { name, type, season, episode, episodeTitle, year, poster } = media;
  useEffect(() => {
    if (!("mediaSession" in navigator)) return;
    const episodeLine = type === "series" && episode ? [episodeLabel(season, episode), episodeTitle].filter(Boolean).join(" · ") : undefined;
    navigator.mediaSession.metadata = new MediaMetadata({
      title: episodeLine ?? name,
      artist: episodeLine ? name : (year ?? ""),
      album: "Krida",
      artwork: poster ? [{ src: poster }] : [],
    });
    return () => {
      navigator.mediaSession.metadata = null;
    };
  }, [name, type, season, episode, episodeTitle, year, poster]);

  useEffect(() => {
    if (!("mediaSession" in navigator) || !video) return;
    const handlers: [MediaSessionAction, MediaSessionActionHandler | null][] = [
      ["play", () => video.paused && togglePlay()],
      ["pause", () => !video.paused && togglePlay()],
      ["seekbackward", (d) => seekTo(video.currentTime - (d.seekOffset ?? STEP))],
      ["seekforward", (d) => seekTo(video.currentTime + (d.seekOffset ?? STEP))],
      ["seekto", (d) => d.seekTime !== undefined && seekTo(d.seekTime)],
      ["nexttrack", playNext && (() => playNext())],
    ];
    const set = (action: MediaSessionAction, handler: MediaSessionActionHandler | null) => {
      try {
        navigator.mediaSession.setActionHandler(action, handler);
      } catch {
        // An action this browser doesn't know.
      }
    };
    for (const [action, handler] of handlers) set(action, handler);
    return () => {
      for (const [action] of handlers) set(action, null);
    };
  }, [video, togglePlay, seekTo, playNext]);
}
