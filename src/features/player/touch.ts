// The player on a phone: taps, double taps and swipes on the picture, turning sideways, and the lock screen.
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

export type TouchSeek = { side: "back" | "forward"; seconds: number };

/**
 * Touch on the picture, as streaming apps on phones do it. A tap shows or hides the controls (play and pause have
 * their button). A double tap on the left or right third seeks back or forward 10 seconds, and each tap after it
 * adds 10 more. Swiping up goes full screen, swiping down leaves. A mouse keeps the desktop's click and double click,
 * so `touching()` tells the element's click handlers to stand aside.
 */
export function useTouchGestures({
  video,
  visible,
  onTap,
  seekTo,
  fullscreen,
  toggleFullscreen,
}: {
  video: HTMLVideoElement | null;
  visible: boolean;
  /** A single tap; `wasVisible` is whether the controls were up before the finger came down. */
  onTap: (wasVisible: boolean) => void;
  seekTo: (t: number) => void;
  fullscreen: boolean;
  toggleFullscreen: () => void;
}) {
  const [seek, setSeek] = useState<TouchSeek | null>(null);
  const down = useRef<{ x: number; y: number; wasVisible: boolean } | null>(null);
  const lastTap = useRef<{ at: number; zone: string } | null>(null);
  const seeking = useRef<TouchSeek & { at: number } | null>(null);
  const tapTimer = useRef<number | undefined>(undefined);
  const seekTimer = useRef<number | undefined>(undefined);
  const touch = useRef(false);

  useEffect(
    () => () => {
      window.clearTimeout(tapTimer.current);
      window.clearTimeout(seekTimer.current);
    },
    [],
  );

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
    onPointerDown: (e: React.PointerEvent) => {
      touch.current = e.pointerType !== "mouse";
      if (touch.current) down.current = { x: e.clientX, y: e.clientY, wasVisible: visible };
    },
    onPointerUp: (e: React.PointerEvent<HTMLElement>) => {
      const d = down.current;
      down.current = null;
      if (!d || e.pointerType === "mouse") return;
      const dx = e.clientX - d.x;
      const dy = e.clientY - d.y;
      // A swipe that's mostly up or down: up goes full screen, down comes out of it.
      if (Math.abs(dy) > 60 && Math.abs(dy) > Math.abs(dx) * 2) {
        if (dy < 0 !== fullscreen) toggleFullscreen();
        return;
      }
      if (Math.hypot(dx, dy) > 12) return;
      const rect = e.currentTarget.getBoundingClientRect();
      const at = (e.clientX - rect.left) / rect.width;
      const zone = at < 1 / 3 ? "back" : at > 2 / 3 ? "forward" : "middle";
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
      down.current = null;
    },
  };

  return { handlers, seek, touching: useCallback(() => touch.current, []) };
}

/**
 * A phone turned sideways while something plays goes full screen, and turned back it comes out, as YouTube does.
 * Full screen from the button turns the phone sideways and holds it there (toggleFullscreen's `landscape`), so
 * turning it back doesn't throw you out. Leaving full screen or the player lets the phone turn freely again.
 * Browsers that only allow full screen from a tap refuse the turn quietly; the button still works there.
 */
export function useAutoRotate(playing: boolean) {
  const turned = useRef(false);
  useEffect(() => {
    if (!canFullscreen() || !isPhone() || !screen.orientation) return;
    const onTurn = () => {
      const sideways = screen.orientation.type.startsWith("landscape");
      if (sideways && playing && !document.fullscreenElement) {
        void document.documentElement
          .requestFullscreen({ navigationUI: "hide" })
          .then(() => (turned.current = true))
          .catch(() => {});
      } else if (!sideways && turned.current && document.fullscreenElement) {
        turned.current = false;
        void document.exitFullscreen().catch(() => {});
      }
    };
    screen.orientation.addEventListener("change", onTurn);
    return () => screen.orientation.removeEventListener("change", onTurn);
  }, [playing]);
  useEffect(() => {
    const onChange = () => {
      if (document.fullscreenElement) return;
      turned.current = false;
      unlockOrientation();
    };
    document.addEventListener("fullscreenchange", onChange);
    return () => {
      document.removeEventListener("fullscreenchange", onChange);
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
