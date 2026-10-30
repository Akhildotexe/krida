/**
 * The motion of ~/dev/liquid-glass: real springs that keep their velocity when the target changes, so a knob dragged,
 * flicked and let go moves as one gesture. CSS can't do that, and that's the difference you feel. Values are the
 * library's: stiffness 560, damping ratio 0.74, a 30 ms lag on a moving lens's trailing edge, and 5% stretch from speed.
 */
export const MOTION = { stiffness: 560, dampingRatio: 0.74, widthDelay: 30, elongation: 0.05, bounce: 1.1 };

let reduce: MediaQueryList | undefined;
/** Asked each time, so turning reduced motion on holds everything still at once. */
export const reducedMotion = () => (reduce ??= matchMedia("(prefers-reduced-motion: reduce)")).matches;

type SpringOptions = { stiffness?: number; damping?: number; dampingRatio?: number; precision?: number };

const active = new Set<Spring>();
let raf = 0;
let last = 0;

function loop(now: number) {
  // A slow frame jumps ahead rather than slowing the motion down; a tab away and back doesn't run it all at once.
  const dt = Math.min((now - last) / 1000, 1 / 10);
  last = now;
  for (const s of [...active]) s.step(dt);
  raf = active.size ? requestAnimationFrame(loop) : 0;
}

export class Spring {
  value: number;
  target: number;
  velocity = 0;
  private stiffness: number;
  private damping: number;
  private precision: number;
  private onUpdate: (value: number) => void;

  constructor(value: number, { stiffness = MOTION.stiffness, damping, dampingRatio = MOTION.dampingRatio, precision = 0.001 }: SpringOptions, onUpdate: (value: number) => void) {
    this.onUpdate = onUpdate;
    this.value = this.target = value;
    this.stiffness = stiffness;
    this.damping = damping ?? 2 * dampingRatio * Math.sqrt(stiffness);
    this.precision = precision;
  }

  to(target: number) {
    this.target = target;
    if (reducedMotion()) return this.set(target);
    active.add(this);
    if (!raf) {
      last = performance.now();
      raf = requestAnimationFrame(loop);
    }
  }

  set(value: number) {
    this.value = this.target = value;
    this.velocity = 0;
    active.delete(this);
    this.onUpdate(value);
  }

  stop() {
    active.delete(this);
  }

  step(dt: number) {
    const n = Math.ceil(dt * 240);
    const h = dt / n;
    for (let i = 0; i < n; i++) {
      this.velocity += (-this.stiffness * (this.value - this.target) - this.damping * this.velocity) * h;
      this.value += this.velocity * h;
    }
    if (Math.abs(this.value - this.target) < this.precision && Math.abs(this.velocity) < this.precision * 10) {
      this.value = this.target;
      this.velocity = 0;
      active.delete(this);
    }
    this.onUpdate(this.value);
  }

  get settled() {
    return !active.has(this);
  }
}

export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
/** Past the ends, movement shrinks like iOS overscroll. */
export const rubber = (v: number, lo: number, hi: number, k = 0.35) => (v < lo ? lo - (lo - v) * k : v > hi ? hi + (v - hi) * k : v);

/** Pointer speed in px/s, lightly smoothed so one jumpy event doesn't snap anything. */
export class Velocity {
  private x = 0;
  private t = 0;
  v = 0;
  reset(x: number) {
    this.x = x;
    this.t = performance.now();
    this.v = 0;
  }
  push(x: number) {
    const now = performance.now();
    const dt = Math.max(now - this.t, 1) / 1000;
    this.v = this.v * 0.6 + ((x - this.x) / dt) * 0.4;
    this.x = x;
    this.t = now;
    return this.v;
  }
}
