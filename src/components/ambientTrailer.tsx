import { useEffect, useRef, useState } from "react";
import { loadYouTube, type YouTubePlayer } from "../lib/youtube";
import { cx } from "./ui";

// Most trailers open on studio logos and a rating card; the wait below plays past the rest of them.
const START_SECONDS = 2;
// YouTube draws its pause button and title over an embed for about 3 s after it starts playing, even
// without controls, then fades them. The trailer stays hidden until they are gone.
const REVEAL_MS = 4000;

/**
 * A title's trailer playing silently behind artwork, with no controls, sized to cover its frame. It
 * stays invisible until it has played long enough for YouTube's own overlay to fade, so the artwork
 * under it never flashes black, a spinner or a pause button. Paused, it hides again. A trailer
 * YouTube refuses moves on to the next id; when none play, the artwork simply stays. `delay` waits
 * before loading anything, so passing by costs nothing.
 */
export function AmbientTrailer({
  ids,
  active,
  muted,
  delay = 0,
  onShown,
  onEnded,
  className,
}: {
  /** YouTube ids, best first. */
  ids: string[];
  /** Playing when true, paused when false (it keeps its place). */
  active: boolean;
  muted: boolean;
  delay?: number;
  onShown?: (shown: boolean) => void;
  onEnded?: () => void;
  className?: string;
}) {
  const [index, setIndex] = useState(0);
  const [mounted, setMounted] = useState(false);
  const [shown, setShown] = useState(false);
  const frame = useRef<HTMLIFrameElement>(null);
  const player = useRef<YouTubePlayer | null>(null);
  const id = ids[index];
  // Read by the player's events without re-creating it.
  const latest = useRef({ active, muted, onShown, onEnded });
  useEffect(() => {
    latest.current = { active, muted, onShown, onEnded };
  });

  useEffect(() => {
    if (!active || mounted || !id) return;
    const t = setTimeout(() => setMounted(true), delay);
    return () => clearTimeout(t);
  }, [active, mounted, id, delay]);

  useEffect(() => {
    if (!mounted || !id) return;
    let alive = true;
    let reveal: ReturnType<typeof setTimeout> | undefined;
    const show = (on: boolean) => {
      clearTimeout(reveal);
      reveal = undefined;
      setShown(on);
      latest.current.onShown?.(on);
    };
    loadYouTube().then(
      (YT) => {
        if (!alive || !frame.current) return;
        new YT.Player(frame.current, {
          events: {
            onReady: ({ target }) => {
              if (!alive) return;
              player.current = target;
              if (!latest.current.muted) target.unMute();
              if (!latest.current.active) target.pauseVideo();
            },
            onStateChange: ({ data }) => {
              if (!alive) return;
              // Buffering and playing again doesn't restart the wait; only a pause does.
              if (data === 1 && !reveal) reveal = setTimeout(() => show(true), REVEAL_MS);
              // Paused shows YouTube's "More videos" over the picture.
              if (data === 2) show(false);
              if (data === 0) {
                show(false);
                latest.current.onEnded?.();
              }
            },
            onError: () => {
              if (!alive) return;
              show(false);
              player.current = null;
              setIndex((i) => i + 1);
            },
          },
        });
      },
      // Without the API there's no way to know it's playing, so the artwork stays.
      () => {},
    );
    return () => {
      alive = false;
      clearTimeout(reveal);
      player.current = null;
    };
  }, [mounted, id]);

  useEffect(() => {
    const p = player.current;
    if (!p) return;
    if (active) p.playVideo();
    else p.pauseVideo();
  }, [active]);

  useEffect(() => {
    const p = player.current;
    if (!p) return;
    if (muted) p.mute();
    else p.unMute();
  }, [muted]);

  // Tell the parent it's hidden again when this goes away mid-play.
  useEffect(() => () => latest.current.onShown?.(false), []);

  if (!mounted || !id) return null;
  const origin = encodeURIComponent(location.origin);
  return (
    <div
      aria-hidden
      className={cx(
        "pointer-events-none absolute inset-0 overflow-hidden transition-opacity",
        shown ? "opacity-100 duration-500 ease-out" : "opacity-0 duration-200 ease-in",
        className,
      )}
      style={{ containerType: "size" }}
    >
      {/* 16:9 scaled to cover the frame, a little larger so letterboxing and YouTube's corners fall outside it. */}
      <iframe
        key={id}
        ref={frame}
        title=""
        tabIndex={-1}
        src={
          `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&mute=1&controls=0&disablekb=1&fs=0&iv_load_policy=3` +
          `&rel=0&playsinline=1&start=${START_SECONDS}&enablejsapi=1&origin=${origin}`
        }
        allow="autoplay; encrypted-media"
        // The site sends no referrer at all, and YouTube refuses to play embeds that don't say where they are.
        referrerPolicy="strict-origin-when-cross-origin"
        className="absolute top-1/2 left-1/2 h-[max(100cqh,56.25cqw)] w-[max(100cqw,177.78cqh)] -translate-1/2 scale-[1.12] border-0"
      />
    </div>
  );
}
