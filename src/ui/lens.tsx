import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useReducedMotion } from "motion/react";
import { liveEngine } from "./glass/live";
import { MOTION } from "./glass/motion";
import { useBubbleLive } from "./surfaces";

type Spring = { stiffness: number; damping: number };
// The leading edge is stiff and the trailing edge soft, so the lens stretches in flight and settles round.
const LEAD: Spring = { stiffness: 900, damping: 50 };
const TRAIL: Spring = { stiffness: 520, damping: 40 };
// Bubble glass moves on the library's spring: looser, so it overshoots a little, with the trailing edge a beat late.
const BUBBLE: Spring = { stiffness: MOTION.stiffness, damping: 2 * MOTION.dampingRatio * Math.sqrt(MOTION.stiffness) };
const FRAME = 1000 / 60;
/** How long the lens stays a lens after a release, so a tap still shows it travelling. */
const HOLD_MS = 160;
const TOUCH_DELAY_MS = 60;

/** A spring from `from` (moving at `velocity` px/s) to `to`, sampled once per 60 Hz frame until it rests. */
function spring(from: number, to: number, velocity: number, { stiffness, damping }: Spring) {
  const out = [from];
  const dt = FRAME / 4 / 1000;
  let x = from;
  let v = velocity;
  while (out.length < 90) {
    for (let i = 0; i < 4; i++) {
      v += (-stiffness * (x - to) - damping * v) * dt;
      x += v * dt;
    }
    out.push(x);
    if (Math.abs(x - to) < 0.25 && Math.abs(v) < 4) break;
  }
  out[out.length - 1] = to;
  return out;
}

/** Where a sampled spring is `ms` in, and how fast it's going there (px/s). */
function at(samples: number[], ms: number) {
  const i = Math.min(samples.length - 1, Math.max(0, ms / FRAME));
  const lo = Math.floor(i);
  const hi = Math.min(samples.length - 1, lo + 1);
  return { x: samples[lo] + (samples[hi] - samples[lo]) * (i - lo), v: (samples[hi] - samples[lo]) * 60 };
}

/**
 * The liquid lens: a drop of glass that slides to the selected item. Mark items with `data-lens="<key>"`,
 * put `ref` on their positioned container, render `lens` first inside it, and give items `relative` so
 * they paint above it. With nothing selected the lens fades away. Reduced motion moves it without travel.
 *
 * Each edge rides its own spring, sampled up front and played as a transform animation, so it runs on the
 * compositor: it stays smooth while the next page renders, and the glass bar around it never repaints.
 */
export function useLiquidLens<T extends HTMLElement>(active: string | null | undefined, axis: "x" | "y" = "x") {
  const ref = useRef<T>(null);
  const lensRef = useRef<HTMLSpanElement>(null);
  const reduce = useReducedMotion();
  const live = useBubbleLive();
  const frameRef = useRef<HTMLSpanElement>(null);
  const bendRef = useRef<HTMLSpanElement>(null);
  const [shown, setShown] = useState(false);
  // Where the edges are at rest, and the flight in progress, if any.
  const rest = useRef<{ start: number; end: number } | null>(null);
  const flight = useRef<{ starts: number[]; ends: number[]; t0: number; animation: Animation } | null>(null);
  const last = useRef(active);
  const mounted = useRef(false);

  useLayoutEffect(() => {
    const root = ref.current;
    const lens = lensRef.current;
    if (!root || !lens) return;
    const find = () => (active ? root.querySelector<HTMLElement>(`[data-lens="${CSS.escape(active)}"]`) : null);
    // Offsets are summed up to the bar, so an item inside a positioned wrapper is still measured from the bar.
    // Offsets ignore movement, so the lens aims at where the item lands.
    const span = (el: HTMLElement) => {
      let x = 0;
      let y = 0;
      for (let e: HTMLElement | null = el; e && e !== root; e = e.offsetParent as HTMLElement | null) {
        x += e.offsetLeft;
        y += e.offsetTop;
      }
      return axis === "x" ? [x, x + el.offsetWidth, y, el.offsetHeight] : [y, y + el.offsetHeight, x, el.offsetWidth];
    };
    // The lens is laid out at the item's size; travel and stretch are transforms on top of that.
    let size = 1;
    const transform = (start: number, end: number) => {
      const stretch = (end - start) / size;
      // A stretched drop gets a little thinner.
      const squish = 1 - Math.min(0.14, Math.max(0, stretch - 1) * 0.22);
      return axis === "x"
        ? `translateX(${start}px) scale(${stretch}, ${squish})`
        : `translateY(${start}px) scale(${squish}, ${stretch})`;
    };
    const place = (el: HTMLElement) => {
      const [s, e, cs, c] = span(el);
      size = e - s || 1;
      Object.assign(lens.style, axis === "x"
        ? { width: `${size}px`, top: `${cs}px`, height: `${c}px` }
        : { height: `${size}px`, left: `${cs}px`, width: `${c}px` });
      return [s, e];
    };
    const land = (s: number, e: number) => {
      flight.current?.animation.cancel();
      flight.current = null;
      rest.current = { start: s, end: e };
      lens.style.transform = transform(s, e);
    };
    // Glued to the item while the layout around it moves; a flight lands on its own.
    const follow = () => {
      const el = find();
      if (!el || flight.current) return;
      const [s, e] = place(el);
      land(s, e);
    };

    const el = find();
    // Mounting with an item already selected (a tab bar in a sheet that just opened), the lens is simply there.
    if (!mounted.current && el) {
      lens.style.transition = "none";
      requestAnimationFrame(() => lens.style.removeProperty("transition"));
    }
    mounted.current = true;
    setShown(!!el);
    if (!el) rest.current = null;
    const moved = last.current !== active;
    last.current = active;

    // Measured on the next frame, not here: here, a new page is still half built, so reading where an item
    // sits would lay the whole page out once now and again after React finishes. That frame lays it out
    // once anyway, and the lens still lands before it's painted.
    const frame = el
      ? requestAnimationFrame(() => {
          const from = (() => {
            const f = flight.current;
            if (f) {
              const ms = performance.now() - f.t0;
              return { start: at(f.starts, ms), end: at(f.ends, ms) };
            }
            return rest.current && { start: { x: rest.current.start, v: 0 }, end: { x: rest.current.end, v: 0 } };
          })();
          const [s, e] = place(el);
          if (!from || !moved || reduce) {
            land(s, e);
            return;
          }
          flight.current?.animation.cancel();
          const forward = s > from.start.x;
          const delayed = (samples: number[], late: boolean) => (live && late ? [...Array(Math.round(MOTION.widthDelay / FRAME)).fill(samples[0]), ...samples] : samples);
          const starts = delayed(spring(from.start.x, s, from.start.v, live ? BUBBLE : forward ? TRAIL : LEAD), forward);
          const ends = delayed(spring(from.end.x, e, from.end.v, live ? BUBBLE : forward ? LEAD : TRAIL), !forward);
          const frames = Array.from({ length: Math.max(starts.length, ends.length) }, (_, i) => ({
            transform: transform(starts[Math.min(i, starts.length - 1)], ends[Math.min(i, ends.length - 1)]),
          }));
          lens.style.transform = transform(s, e);
          const animation = lens.animate(frames, { duration: (frames.length - 1) * FRAME, easing: "linear" });
          const mine = { starts, ends, t0: performance.now(), animation };
          flight.current = mine;
          rest.current = { start: s, end: e };
          animation.onfinish = () => {
            if (flight.current !== mine) return;
            flight.current = null;
            // Land on where the item is now, in case it changed size on the way.
            follow();
          };
        })
      : 0;

    // A resize is reported after layout, so following one reads positions for free.
    const observer = new ResizeObserver(follow);
    observer.observe(root);
    root.querySelectorAll("[data-lens]").forEach((item) => observer.observe(item));
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [active, axis, reduce, live]);

  // Held, the lens is real glass that bends the labels under it, and it rides over them to do it. The library's lens.
  useEffect(() => {
    const root = ref.current;
    const frame = frameRef.current;
    const bend = bendRef.current;
    if (!live || reduce || !root || !frame || !bend) return;
    const { glass, glassOf, presets } = liveEngine();
    const rowHeight = root.querySelector<HTMLElement>("[data-lens]")?.offsetHeight ?? 32;
    // Tall items carry a label near the edge, where a strong bend stretches it.
    const tall = rowHeight > 44;
    const g = glass(bend, {
      ...presets.lens,
      scene: root,
      zoom: tall ? 0.06 : 0.05,
      bezel: Math.max(5, rowHeight * (tall ? 0.14 : 0.28)),
      thickness: Math.max(6, rowHeight * (tall ? 0.22 : 0.4)),
      maxShift: tall ? 0.07 : 0.12,
      iridescence: 0.45,
      rimGlow: 0.5,
      spec: 0.35,
      glints: 1,
      light: -135,
    });
    g.suspend();
    let timer = 0;
    let syncing = 0;
    const sync = () => {
      g.requestSync();
      syncing = requestAnimationFrame(sync);
    };
    const startBending = () => {
      frame.dataset.bending = "";
      g.resume();
      if (!syncing) sync();
    };
    let delay = 0;
    const end = (e: PointerEvent) => {
      removeEventListener("pointerup", end);
      removeEventListener("pointercancel", end);
      const waiting = delay;
      window.clearTimeout(delay);
      delay = 0;
      const cancelled = e.type === "pointercancel";
      // A scroll took the finger before the lens showed, and an earlier press isn't still fading: there's nothing to undo.
      if (waiting && cancelled && !syncing) return;
      // A tap quicker than the delay still shows the lens travel.
      if (waiting && !cancelled) startBending();
      timer = window.setTimeout(() => {
        delete frame.dataset.bending;
        // After the fade (styles.css).
        timer = window.setTimeout(() => {
          g.suspend();
          cancelAnimationFrame(syncing);
          syncing = 0;
        }, 140);
      }, HOLD_MS);
    };
    const down = (e: PointerEvent) => {
      if (e.button > 0 || !(e.target instanceof Element) || !e.target.closest("[data-lens]") || !shown) return;
      window.clearTimeout(timer);
      window.clearTimeout(delay);
      delay = 0;
      // A finger that starts a scroll shouldn't flash it.
      if (e.pointerType === "mouse") startBending();
      else
        delay = window.setTimeout(() => {
          delay = 0;
          startBending();
        }, TOUCH_DELAY_MS);
      addEventListener("pointerup", end);
      addEventListener("pointercancel", end);
    };
    root.addEventListener("pointerdown", down);
    return () => {
      root.removeEventListener("pointerdown", down);
      removeEventListener("pointerup", end);
      removeEventListener("pointercancel", end);
      window.clearTimeout(timer);
      window.clearTimeout(delay);
      cancelAnimationFrame(syncing);
      delete frame.dataset.bending;
      glassOf(bend)?.destroy();
    };
  }, [live, reduce, shown]);

  // The drop sits inside the frame that travels, so it can swell from its own middle while an item is pressed.
  const lens = (
    <span
      ref={(el) => {
        lensRef.current = el;
        frameRef.current = el;
      }}
      aria-hidden
      className={`lens-frame pointer-events-none absolute top-0 left-0 origin-top-left transition-opacity duration-150 will-change-transform ${shown ? "opacity-100" : "opacity-0"}`}
    >
      <span className="lens block size-full rounded-full">{live && <span ref={bendRef} className="lens-bend absolute inset-0 block rounded-[inherit]" />}</span>
    </span>
  );
  return { ref, lens };
}
