import { useLayoutEffect, useRef, useState } from "react";
import { animate, motion, useMotionValue, useReducedMotion, useTransform } from "motion/react";

// The leading edge is stiff and the trailing edge soft, so the lens stretches in flight and settles round.
const LEAD = { type: "spring", stiffness: 900, damping: 50 } as const;
const TRAIL = { type: "spring", stiffness: 420, damping: 36 } as const;

/**
 * The liquid lens: a drop of glass that slides to the selected item. Mark items with `data-lens="<key>"`,
 * put `ref` on their positioned container, render `lens` first inside it, and give items `relative` so
 * they paint above it. With nothing selected the lens fades away. Reduced motion moves it without travel.
 */
export function useLiquidLens<T extends HTMLElement>(active: string | null | undefined, axis: "x" | "y" = "x") {
  const ref = useRef<T>(null);
  const start = useMotionValue(0);
  const end = useMotionValue(0);
  const crossStart = useMotionValue(0);
  const cross = useMotionValue(0);
  const base = useMotionValue(1);
  const reduce = useReducedMotion();
  const [shown, setShown] = useState(false);
  const placed = useRef(false);
  // Springs still travelling to the item; until they land, a resize doesn't snap the lens.
  const moving = useRef(0);
  const flight = useRef(0);
  const last = useRef(active);

  useLayoutEffect(() => {
    const root = ref.current;
    if (!root) return;
    const find = () => (active ? root.querySelector<HTMLElement>(`[data-lens="${CSS.escape(active)}"]`) : null);
    const span = (el: HTMLElement) =>
      axis === "x"
        ? [el.offsetLeft, el.offsetLeft + el.offsetWidth, el.offsetTop, el.offsetHeight]
        : [el.offsetTop, el.offsetTop + el.offsetHeight, el.offsetLeft, el.offsetWidth];
    const follow = () => {
      const el = find();
      if (!el) return;
      const [s, e, cs, c] = span(el);
      base.set(e - s);
      crossStart.set(cs);
      cross.set(c);
      // Glued to the item while the layout around it moves; a running spring finishes on its own.
      if (moving.current === 0) {
        start.jump(s);
        end.jump(e);
      }
    };

    const el = find();
    setShown(!!el);
    if (!el) placed.current = false;
    else {
      const [s, e, cs, c] = span(el);
      base.set(e - s);
      crossStart.set(cs);
      cross.set(c);
      if (!placed.current || last.current === active || reduce) {
        moving.current = 0;
        start.jump(s);
        end.jump(e);
      } else {
        const forward = s > start.get();
        moving.current = 2;
        // A newer move supersedes this one; its springs settle the count.
        const id = ++flight.current;
        const landed = () => {
          if (id !== flight.current) return;
          moving.current = Math.max(0, moving.current - 1);
          // Land on where the item is now, in case it changed size on the way.
          if (moving.current === 0) follow();
        };
        void animate(start, s, forward ? TRAIL : LEAD).then(landed, landed);
        void animate(end, e, forward ? LEAD : TRAIL).then(landed, landed);
      }
      placed.current = true;
    }
    last.current = active;

    const observer = new ResizeObserver(follow);
    observer.observe(root);
    root.querySelectorAll("[data-lens]").forEach((item) => observer.observe(item));
    return () => observer.disconnect();
  }, [active, axis, reduce, start, end, crossStart, cross, base]);

  const size = useTransform(() => end.get() - start.get());
  // A stretched drop gets a little thinner.
  const squish = useTransform(() => 1 - Math.min(0.14, (Math.max(0, size.get() - base.get()) / (base.get() || 1)) * 0.22));
  const lens = (
    <motion.span
      aria-hidden
      className={`lens pointer-events-none absolute top-0 left-0 rounded-full transition-opacity duration-150 ${shown ? "opacity-100" : "opacity-0"}`}
      style={
        axis === "x"
          ? { x: start, width: size, top: crossStart, height: cross, scaleY: squish }
          : { y: start, height: size, left: crossStart, width: cross, scaleX: squish }
      }
    />
  );
  return { ref, lens };
}
