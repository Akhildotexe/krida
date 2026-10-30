import { MOTION, reducedMotion, Spring } from "./motion";

/** How long a touch waits before showing the press, so a finger that starts a scroll doesn't flash it. */
const TOUCH_DELAY_MS = 60;
/** The shortest press shown, so a quick tap still bounces and glows. */
const MIN_PRESS_MS = 120;
/** How far a press leans toward the pointer. */
const LEAN = 0.06;

type Pressing = {
  el: HTMLElement;
  sx: Spring;
  tx: Spring;
  ty: Spring;
  glow: Spring;
  spread: Spring;
};

/**
 * The library's press, for every `press` control: it bounces bigger on a loose spring, leans toward the pointer, and a
 * glow starts under the fingertip and spreads through it (`--press-*`, styles.css). It only grows, so a press held at
 * the very edge is still on the control when it lets go. Transforms are inline, so they beat the stylesheet's press,
 * which reduced motion and classic glass still use. Runs until the returned stop.
 */
export function startSpringPress() {
  const root = document.documentElement;
  root.toggleAttribute("data-spring-press", true);
  const states = new WeakMap<HTMLElement, Pressing>();
  let current: Pressing | null = null;
  let timer = 0;
  let since = 0;

  const paint = (p: Pressing) => {
    const { el, sx, tx, ty, glow } = p;
    const rest = sx.settled && tx.settled && ty.settled && glow.settled && sx.value === 1 && tx.value === 0 && ty.value === 0;
    if (rest) {
      el.style.removeProperty("transform");
      el.style.removeProperty("transition-property");
      return;
    }
    // The stylesheet's transition would chase every frame; colours keep theirs.
    el.style.transitionProperty = "color, background-color, border-color, box-shadow, opacity";
    el.style.transform = `translate(${tx.value.toFixed(2)}px, ${ty.value.toFixed(2)}px) scale(${sx.value.toFixed(4)})`;
  };
  const stateOf = (el: HTMLElement) => {
    let p = states.get(el);
    if (p) return p;
    const made: Pressing = {
      el,
      sx: new Spring(1, { dampingRatio: 0.5, precision: 0.0005 }, () => paint(made)),
      tx: new Spring(0, { stiffness: 380, damping: 22, precision: 0.01 }, () => paint(made)),
      ty: new Spring(0, { stiffness: 380, damping: 22, precision: 0.01 }, () => paint(made)),
      glow: new Spring(0, { stiffness: 260, damping: 28 }, (v) => {
        el.style.setProperty("--press-glow", v.toFixed(3));
        paint(made);
      }),
      spread: new Spring(0, { stiffness: 120, dampingRatio: 1, precision: 0.5 }, (v) => el.style.setProperty("--press-r", `${v.toFixed(1)}px`)),
    };
    states.set(el, made);
    return made;
  };
  const point = (el: HTMLElement, e: PointerEvent) => {
    const r = el.getBoundingClientRect();
    el.style.setProperty("--press-x", `${((e.clientX - r.left) / r.width) * 100}%`);
    el.style.setProperty("--press-y", `${((e.clientY - r.top) / r.height) * 100}%`);
    return r;
  };
  const show = (p: Pressing, e: PointerEvent) => {
    const { el, sx, glow, spread } = p;
    const r = point(el, e);
    since = performance.now();
    spread.set(Math.min(r.width, r.height) * 0.3);
    spread.to(Math.max(r.width, r.height) * 1.2);
    // A big card only grows by a few pixels; a small button by the full bounce.
    sx.to(Math.min(MOTION.bounce, 1 + 12 / Math.max(r.height, 1)));
    glow.to(1);
  };
  const letGo = (p: Pressing) => {
    p.sx.to(1);
    p.glow.to(0);
    p.tx.to(0);
    p.ty.to(0);
  };

  const onDown = (e: PointerEvent) => {
    if (e.button !== 0 || reducedMotion() || !(e.target instanceof Element)) return;
    const el = e.target.closest<HTMLElement>(".press");
    if (!el || el.matches(":disabled")) return;
    // A control something else animates (a menu's spring) keeps that.
    if (el.style.transform && !states.has(el)) return;
    window.clearTimeout(timer);
    if (current) letGo(current);
    const p = stateOf(el);
    current = p;
    since = 0;
    if (e.pointerType === "mouse") show(p, e);
    else timer = window.setTimeout(() => current === p && show(p, e), TOUCH_DELAY_MS);
  };
  const onMove = (e: PointerEvent) => {
    if (!current || !since) return;
    const r = point(current.el, e);
    current.tx.to(Math.tanh((e.clientX - (r.left + r.width / 2)) / 120) * 120 * LEAN);
    current.ty.to(Math.tanh((e.clientY - (r.top + r.height / 2)) / 120) * 120 * LEAN);
  };
  const onUp = (e: PointerEvent) => {
    const p = current;
    if (!p) return;
    window.clearTimeout(timer);
    current = null;
    if (!since) show(p, e);
    window.setTimeout(() => current !== p && letGo(p), Math.max(0, MIN_PRESS_MS - (performance.now() - since)));
  };
  const onCancel = () => {
    window.clearTimeout(timer);
    if (current) letGo(current);
    current = null;
  };
  addEventListener("pointerdown", onDown, true);
  addEventListener("pointermove", onMove, true);
  addEventListener("pointerup", onUp, true);
  addEventListener("pointercancel", onCancel, true);
  return () => {
    window.clearTimeout(timer);
    root.removeAttribute("data-spring-press");
    removeEventListener("pointerdown", onDown, true);
    removeEventListener("pointermove", onMove, true);
    removeEventListener("pointerup", onUp, true);
    removeEventListener("pointercancel", onCancel, true);
    if (current) letGo(current);
    current = null;
  };
}
