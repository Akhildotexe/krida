import { useMemo, useRef } from "react";

/** How much a held drop swells, and how far fast dragging stretches it on top of that. */
const SWELL = 1.5;
const MAX_STRETCH = 0.7;
/** Stretch per px/ms of pointer speed. */
const GIVE = 0.35;
/** A pause this long with the pointer still lets the drop round out again. */
const SETTLE_MS = 70;
const RING = "scale 650ms var(--ease-jelly)";

/**
 * A drop of glass that gives under a drag (the seek thumb): held, it swells; dragged, it stretches along the bar by
 * how fast it's going and gets thinner; stopped or let go, it rings back round on the jelly spring. Everything is a
 * `scale` transition on the element, so the compositor runs it and nothing is left running once it rests.
 * Reduced motion keeps it still.
 */
export function useElastic<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const last = useRef({ x: 0, t: 0, v: 0, timer: 0 });
  return useMemo(() => {
    const set = (scale: string, transition: string) => {
      const el = ref.current;
      if (!el) return;
      // Asked each time, so reduced motion turned on mid-film holds it still at once.
      const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
      el.style.transition = still ? "" : transition;
      el.style.scale = still ? "" : scale;
    };
    return {
      ref,
      grab(x: number) {
        window.clearTimeout(last.current.timer);
        last.current = { x, t: performance.now(), v: 0, timer: 0 };
        set(String(SWELL), RING);
      },
      move(x: number) {
        const l = last.current;
        const t = performance.now();
        const dt = Math.max(1, t - l.t);
        // Smoothed, so one jumpy event doesn't snap it.
        l.v = l.v * 0.6 + (Math.abs(x - l.x) / dt) * 0.4;
        l.x = x;
        l.t = t;
        const s = Math.min(MAX_STRETCH, l.v * GIVE);
        set(`${SWELL * (1 + s)} ${SWELL / (1 + s * 0.5)}`, "scale 90ms ease-out");
        window.clearTimeout(l.timer);
        l.timer = window.setTimeout(() => {
          l.v = 0;
          set(String(SWELL), RING);
        }, SETTLE_MS);
      },
      release() {
        window.clearTimeout(last.current.timer);
        set("1", RING);
      },
    };
  }, []);
}
