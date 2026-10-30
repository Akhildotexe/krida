import { useMemo, useRef } from "react";
import { android } from "./android";

/**
 * Elastic glass is everywhere, except Krida for Android with Bubble glass off: that goes back to the app's earlier
 * solid controls and plain press (`html[data-elastic="off"]` in styles.css).
 */
const elastic = () => !android || document.documentElement.dataset.glass !== "classic";

/** How much a held drop swells, and how far fast dragging stretches it on top of that. */
const SWELL = 1.75;
const MAX_STRETCH = 0.8;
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
      const still = !elastic() || matchMedia("(prefers-reduced-motion: reduce)").matches;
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

/** How long a touch waits before showing the press, so a finger that starts a scroll doesn't flash it. */
const TOUCH_DELAY_MS = 60;
/** The shortest press shown, so a quick tap still squashes and rings back like a click does. */
const MIN_PRESS_MS = 120;

/**
 * Marks the control under a press with `data-pressed`, for `press` buttons, bar items and switch knobs (styles.css). `:active`
 * alone differs by device: Chrome on Android sets it only after a finger rests about 200 ms, so a tap there showed
 * nothing. A mouse is marked at once; a finger after a beat, or as it lifts if it lifts sooner; a scroll unmarks it.
 * Call once at startup.
 */
export function startPress() {
  const root = document.documentElement;
  const follow = () => (root.dataset.elastic = elastic() ? "on" : "off");
  follow();
  new MutationObserver(follow).observe(root, { attributes: true, attributeFilter: ["data-glass"] });
  let target: Element | null = null;
  let since = 0;
  let timer = 0;
  // The last press still showing its minimum time, so a quick second tap on the same control can keep it.
  let leaving: { el: Element; timer: number } | null = null;
  const mark = () => {
    window.clearTimeout(timer);
    if (!target || target.hasAttribute("data-pressed")) return;
    target.setAttribute("data-pressed", "");
    since = performance.now();
  };
  const unmark = (wait: number) => {
    window.clearTimeout(timer);
    const el = target;
    target = null;
    if (!el) return;
    leaving = { el, timer: window.setTimeout(() => el.removeAttribute("data-pressed"), wait) };
  };
  addEventListener(
    "pointerdown",
    (e) => {
      if (e.button !== 0 || !(e.target instanceof Element) || !elastic()) return;
      const t = e.target;
      const el = t.closest(".press") ?? (t.matches("input[role=switch]") ? t : t.closest("label")?.querySelector("input[role=switch]"));
      if (!el || el.matches(":disabled")) return;
      unmark(0);
      if (leaving) {
        window.clearTimeout(leaving.timer);
        if (leaving.el !== el) leaving.el.removeAttribute("data-pressed");
        leaving = null;
      }
      target = el;
      if (e.pointerType === "mouse") mark();
      else timer = window.setTimeout(mark, TOUCH_DELAY_MS);
    },
    true,
  );
  addEventListener(
    "pointerup",
    () => {
      if (!target) return;
      mark();
      unmark(Math.max(0, MIN_PRESS_MS - (performance.now() - since)));
    },
    true,
  );
  addEventListener("pointercancel", () => unmark(0), true);
}
