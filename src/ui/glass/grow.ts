import { glassOf } from "./engine.js";
import { clamp, MOTION, reducedMotion, Spring } from "./motion";

const FRAME = 1000 / 60;
const STIFFNESS = MOTION.stiffness * 0.7;

/** A spring from 0 to 1, sampled once per 60 Hz frame, to play on the compositor. */
function samples() {
  const damping = 2 * MOTION.dampingRatio * Math.sqrt(STIFFNESS);
  const out = [0];
  const dt = FRAME / 4 / 1000;
  let x = 0;
  let v = 0;
  while (out.length < 60) {
    for (let i = 0; i < 4; i++) {
      v += (-STIFFNESS * (x - 1) - damping * v) * dt;
      x += v * dt;
    }
    out.push(x);
    if (Math.abs(x - 1) < 0.002 && Math.abs(v) < 0.02) break;
  }
  out[out.length - 1] = 1;
  return out;
}
const SPRING = samples();

/** What was just pressed, which is what a menu that opens now grows out of. */
let pressed: { el: Element; at: number } | null = null;
const remember = (e: Event) => {
  if (e.target instanceof Element) pressed = { el: e.target.closest("button, a, label, [role=button], input") ?? e.target, at: performance.now() };
};
const trigger = () => (pressed && performance.now() - pressed.at < 500 && pressed.el.isConnected ? pressed.el : document.activeElement !== document.body ? document.activeElement : null);

/** The lensing builds up as the glass appears, instead of the glass fading in. */
function materialize(panel: HTMLElement) {
  const g = glassOf(panel);
  if (!g || g.mode === "frost" || g.mode === "rim") return;
  const strength = new Spring(0, { stiffness: STIFFNESS, precision: 0.002 }, (v) => g.setStrength(clamp(v, 0, 1)));
  strength.set(0);
  strength.to(1);
}

/**
 * The library's menu opening: the panel grows out of the control that opened it, from that control's own size, on a
 * spring, and what's in it fades in once there's room. Plays as an animation over whatever the menu's own code set, so
 * it needs nothing from it.
 */
function grow(panel: HTMLElement) {
  materialize(panel);
  const from = trigger();
  if (reducedMotion() || !from || panel.contains(from)) return;
  const t = from.getBoundingClientRect();
  const p = panel.getBoundingClientRect();
  if (!p.width || !p.height) return;
  const sx = Math.min(1, t.width / p.width);
  const sy = Math.min(1, t.height / p.height);
  const origin = `${(t.left + t.width / 2 - p.left).toFixed(1)}px ${(t.top + t.height / 2 - p.top).toFixed(1)}px`;
  const duration = (SPRING.length - 1) * FRAME;
  panel.animate(
    SPRING.map((v) => ({
      transformOrigin: origin,
      transform: `scale(${(sx + (1 - sx) * v).toFixed(4)}, ${(sy + (1 - sy) * v).toFixed(4)})`,
      opacity: clamp(v * 5, 0, 1),
    })),
    { duration, easing: "linear" },
  );
  for (const child of panel.querySelectorAll<HTMLElement>(":scope > :not(.lg-spec, .lg-mirror, .soap-film)")) {
    child.animate(SPRING.map((v) => ({ opacity: clamp((v - 0.35) / 0.5, 0, 1) })), { duration, easing: "linear" });
  }
}

/** Sheets don't grow out of anything, but their lensing still builds up as they arrive. */
export function panelAppeared(el: HTMLElement) {
  if (el.matches("[data-grow]")) grow(el);
  else if (el.matches("dialog")) materialize(el);
}

/** Menus that are popovers open by toggling rather than by arriving on the page. Runs until the returned stop. */
export function startGrow() {
  const before = (e: Event) => {
    const el = e.target;
    if (el instanceof HTMLElement && el.matches("[popover].glass-thick") && (e as ToggleEvent).newState === "open") el.style.opacity = "0";
  };
  const toggled = (e: Event) => {
    const el = e.target;
    // Dialogs fire these too, and a sheet arrives its own way.
    if (!(el instanceof HTMLElement) || !el.matches("[popover].glass-thick") || (e as ToggleEvent).newState !== "open") return;
    el.style.removeProperty("opacity");
    grow(el);
  };
  addEventListener("pointerdown", remember, true);
  document.addEventListener("beforetoggle", before, true);
  document.addEventListener("toggle", toggled, true);
  return () => {
    removeEventListener("pointerdown", remember, true);
    document.removeEventListener("beforetoggle", before, true);
    document.removeEventListener("toggle", toggled, true);
    pressed = null;
  };
}
