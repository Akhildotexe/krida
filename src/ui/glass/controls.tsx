import { useEffect, useLayoutEffect, useRef, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { tick } from "../haptics";
import { pointIn } from "../sideways";
import { Knob } from "./knob";
import { clamp, rubber, Velocity } from "./motion";

/** How long a touch waits before swelling a knob, so a finger that starts a scroll doesn't flash it. */
const TOUCH_DELAY_MS = 60;

/**
 * ReactDrops' switch, which you can also drag across: a clear bubble that magnifies the track under it. Held, it swells and
 * the fill runs only to its middle, so you see the edge between on and off bending inside it. It's still a real checkbox
 * underneath, so keys, labels and screen readers work as ever.
 */
export function BubbleToggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label?: string }) {
  const host = useRef<HTMLSpanElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const fill = useRef<HTMLSpanElement>(null);
  const thumb = useRef<HTMLSpanElement>(null);
  const knob = useRef<Knob | null>(null);
  const drag = useRef<{ x0: number; from: number; moved: boolean } | null>(null);
  const vel = useRef(new Velocity());
  const swallowClick = useRef(false);
  const shownOn = useRef(checked);
  const travel = () => host.current!.offsetWidth - thumb.current!.offsetWidth - thumb.current!.offsetLeft * 2;
  // Along the switch, which on an upright phone's player is turned a quarter (sideways.ts).
  const along = (e: { clientX: number; clientY: number }) => pointIn(host.current!, e.clientX, e.clientY).x;

  useLayoutEffect(() => {
    const fillAt = (kn: Knob) => {
      const center = kn.x.value + thumb.current!.offsetLeft + thumb.current!.offsetWidth / 2;
      const rest = shownOn.current ? host.current!.offsetWidth : 0;
      return rest + (center - rest) * clamp(kn.press.value, 0, 1);
    };
    const k = new Knob(thumb.current!, {
      root: host.current!,
      grow: 1.55,
      growY: 1.6,
      bevel: 9,
      track: { height: 28, fill: (kn) => fillAt(kn) / (host.current!.offsetWidth || 1) },
      onRender: (kn) => (fill.current!.style.width = `${fillAt(kn).toFixed(1)}px`),
    });
    knob.current = k;
    k.x.set(shownOn.current ? travel() : 0);
    // A press anywhere on the setting's row swells the knob; only a press on the switch itself can drag it.
    const area = input.current!.closest("label") ?? host.current!;
    let timer = 0;
    const down = (e: PointerEvent) => {
      if (e.button > 0) return;
      if (e.pointerType === "mouse") k.hold();
      else timer = window.setTimeout(() => k.hold(), TOUCH_DELAY_MS);
      addEventListener("pointerup", up);
      addEventListener("pointercancel", up);
    };
    const up = () => {
      window.clearTimeout(timer);
      removeEventListener("pointerup", up);
      removeEventListener("pointercancel", up);
      // A tap faster than the delay still shows.
      if (k.press.target === 0) k.hold();
      k.release();
    };
    area.addEventListener("pointerdown", down as EventListener);
    return () => {
      window.clearTimeout(timer);
      area.removeEventListener("pointerdown", down as EventListener);
      removeEventListener("pointerup", up);
      removeEventListener("pointercancel", up);
      k.destroy();
      knob.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- built once; the setting's value is followed below.
  }, []);

  const first = useRef(true);
  useLayoutEffect(() => {
    shownOn.current = checked;
    const k = knob.current;
    if (!k) return;
    if (first.current) {
      first.current = false;
      return;
    }
    k.x.to(checked ? travel() : 0);
    k.pulse();
    tick();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- travel reads the DOM.
  }, [checked]);

  return (
    <span ref={host} className="relative inline-flex h-7 w-16 shrink-0">
      <input
        ref={input}
        type="checkbox"
        role="switch"
        aria-label={label}
        checked={checked}
        onChange={(e) => {
          // A drag already chose; the click that ends it would flip it back.
          if (!swallowClick.current) onChange(e.target.checked);
        }}
        onClick={(e) => {
          if (swallowClick.current) e.preventDefault();
        }}
        onPointerDown={(e) => {
          if (e.button > 0) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = { x0: along(e), from: knob.current!.x.value, moved: false };
          vel.current.reset(along(e));
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          const k = knob.current;
          if (!d || !k) return;
          const dx = along(e) - d.x0;
          if (Math.abs(dx) > 3) d.moved = true;
          if (!d.moved) return;
          const max = travel();
          const x = rubber(d.from + dx, 0, max);
          shownOn.current = x > max / 2;
          k.x.set(x);
          k.moved(vel.current.push(along(e)));
        }}
        onPointerUp={() => {
          const d = drag.current;
          const k = knob.current;
          drag.current = null;
          if (!d?.moved || !k) return;
          swallowClick.current = true;
          window.setTimeout(() => (swallowClick.current = false), 50);
          const next = k.x.value > travel() / 2;
          shownOn.current = next;
          k.x.to(next ? travel() : 0);
          if (next !== checked) onChange(next);
        }}
        onPointerCancel={() => {
          drag.current = null;
          shownOn.current = checked;
          knob.current?.x.to(checked ? travel() : 0);
        }}
        className="peer absolute inset-0 z-1 m-0 size-full cursor-pointer touch-pan-y opacity-0"
      />
      <span
        aria-hidden
        className="switch-groove absolute inset-0 overflow-hidden rounded-full bg-white/15 peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-accent"
      >
        <span ref={fill} className="switch-on absolute inset-y-0 left-0" />
      </span>
      <span ref={thumb} aria-hidden className="knob-glass pointer-events-none absolute top-0.5 left-0.5 h-6 w-[38px] rounded-full" />
    </span>
  );
}

/**
 * ReactDrops' slider: a thin track and a clear bubble that bends it, swelling as it's held. The bubble chases the pointer
 * on a spring, stretched by how fast it's going, and rubber-bands past the ends.
 */
export function BubbleSlider({
  value,
  min = 0,
  max = 1,
  step = 0.05,
  label,
  valueText,
  onChange,
  className = "",
}: {
  value: number;
  min?: number;
  max?: number;
  step?: number;
  label: string;
  valueText?: string;
  onChange: (v: number) => void;
  className?: string;
}) {
  const root = useRef<HTMLDivElement>(null);
  const fill = useRef<HTMLSpanElement>(null);
  const thumb = useRef<HTMLSpanElement>(null);
  const knob = useRef<Knob | null>(null);
  const drag = useRef<{ offset: number } | null>(null);
  const vel = useRef(new Velocity());
  const latest = useRef(value);
  latest.current = value;

  const usable = () => Math.max(0, root.current!.offsetWidth - thumb.current!.offsetWidth);
  const xFor = (v: number) => ((v - min) / (max - min || 1)) * usable();
  const snap = (v: number) => clamp(Math.round((v - min) / step) * step + min, min, max);
  const pointer = (e: { clientX: number; clientY: number }) => pointIn(root.current!, e.clientX, e.clientY).x - thumb.current!.offsetWidth / 2;

  useLayoutEffect(() => {
    const fillAt = (kn: Knob) => kn.x.value + thumb.current!.offsetWidth / 2;
    const k = new Knob(thumb.current!, {
      root: root.current!,
      grow: 1.45,
      growY: 1.45,
      bevel: 8,
      track: { height: 6, fill: (kn) => fillAt(kn) / (root.current!.offsetWidth || 1) },
      onRender: (kn) => (fill.current!.style.width = `${fillAt(kn).toFixed(1)}px`),
    });
    knob.current = k;
    k.x.set(xFor(latest.current));
    // Revealed on hover, it gets its width after it's built.
    const observer = new ResizeObserver(() => !drag.current && k.x.set(xFor(latest.current)));
    observer.observe(root.current!);
    return () => {
      observer.disconnect();
      k.destroy();
      knob.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- built once; the value is followed below.
  }, []);

  useEffect(() => {
    if (!drag.current) knob.current?.x.to(xFor(value));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- xFor reads the DOM.
  }, [value, min, max]);

  const fromX = (x: number) => snap(min + (clamp(x, 0, usable()) / (usable() || 1)) * (max - min));
  const down = (e: ReactPointerEvent<HTMLDivElement>) => {
    const k = knob.current;
    if (!k || e.button > 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const x = pointer(e);
    const onThumb = Math.abs(x - k.x.value) < thumb.current!.offsetWidth / 2;
    drag.current = { offset: onThumb ? k.x.value - x : 0 };
    vel.current.reset(x);
    k.hold();
    if (onThumb) return;
    k.x.to(xFor(fromX(x)));
    onChange(fromX(x));
  };
  const move = (e: ReactPointerEvent<HTMLDivElement>) => {
    const k = knob.current;
    if (!k || !drag.current) return;
    const x = pointer(e);
    const pos = x + drag.current.offset;
    k.x.to(rubber(pos, 0, usable(), 0.15));
    k.moved(vel.current.push(x));
    const next = fromX(pos);
    if (next !== latest.current) onChange(next);
  };
  const up = () => {
    const k = knob.current;
    if (!k || !drag.current) return;
    drag.current = null;
    k.release();
    k.x.to(xFor(latest.current));
  };
  const key = (e: KeyboardEvent<HTMLDivElement>) => {
    const big = (max - min) / 10;
    const delta = { ArrowRight: step, ArrowUp: step, ArrowLeft: -step, ArrowDown: -step, PageUp: big, PageDown: -big }[e.key];
    const next = delta !== undefined ? snap(value + delta) : e.key === "Home" ? min : e.key === "End" ? max : null;
    if (next === null) return;
    e.preventDefault();
    // It's the slider's key now, not the player's.
    e.stopPropagation();
    onChange(next);
    knob.current?.pulse();
  };

  return (
    <div
      ref={root}
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={value}
      aria-valuetext={valueText}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={up}
      onKeyDown={key}
      className={`relative h-7 cursor-pointer touch-pan-y select-none outline-offset-4 ${className}`}
    >
      <span className="slider-groove absolute inset-x-0 top-1/2 h-1.5 -translate-y-1/2 overflow-hidden rounded-full bg-white/25">
        <span ref={fill} className="absolute inset-y-0 left-0 rounded-full bg-accent" />
      </span>
      <span ref={thumb} className="knob-glass pointer-events-none absolute top-[calc(50%-12px)] left-0 h-6 w-[38px] rounded-full" />
    </div>
  );
}
