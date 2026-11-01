import { filmOn } from "./film";
import { clamp, reducedMotion } from "./motion";

/**
 * ReactDrops' menu spring: quick, and it goes about 13% past the open size before settling. That overshoot is a small
 * swell of the whole panel, about 3% at its height, since its layout is already at its full size.
 */
const STIFFNESS = 420;
const DAMPING = 22;
const SWELL = 0.25;

/** What was just pressed, which is what a menu that opens now grows out of. */
let pressed: { el: Element; at: number } | null = null;
const remember = (e: Event) => {
  if (e.target instanceof Element) pressed = { el: e.target.closest("button, a, label, [role=button], input") ?? e.target, at: performance.now() };
};
const trigger = () => (pressed && performance.now() - pressed.at < 500 && pressed.el.isConnected ? pressed.el : document.activeElement !== document.body ? document.activeElement : null);

/**
 * A menu opening, as ReactDrops' does: the button swells into the panel. The panel has its open size from the start, so
 * nothing lays out again, and shows only a shape that grows from the button's size to its own: the film is drawn at that
 * shape rather than stretched, and the actions come into focus inside it. So its rim and corners stay crisp all the way.
 * It overshoots and settles on a real spring, and the film jiggles as it fills out.
 */
function grow(panel: HTMLElement) {
  const from = trigger();
  if (reducedMotion() || !from || panel.contains(from)) return;
  const t = from.getBoundingClientRect();
  const p = panel.getBoundingClientRect();
  const W = panel.offsetWidth;
  const H = panel.offsetHeight;
  if (!W || !H) return;
  // It starts at the button's size, at the spot in the panel nearest the button, moved over the button itself.
  const w0 = Math.min(t.width, W);
  const h0 = Math.min(t.height, H);
  const x0 = clamp(t.left - p.left, 0, W - w0);
  const y0 = clamp(t.top - p.top, 0, H - h0);
  const dx = t.left - (p.left + x0);
  const dy = t.top - (p.top + y0);
  const corner = Number.parseFloat(getComputedStyle(panel).borderTopLeftRadius) || 0;

  const place = (v: number) => {
    const k = clamp(v, 0, 1);
    const w = w0 + (W - w0) * k;
    const h = h0 + (H - h0) * k;
    const x = x0 * (1 - k);
    const y = y0 * (1 - k);
    const r = Math.min(h0, w0) / 2 + (corner - Math.min(h0, w0) / 2) * k;
    panel.style.clipPath = `inset(${y.toFixed(1)}px ${(W - x - w).toFixed(1)}px ${(H - y - h).toFixed(1)}px ${x.toFixed(1)}px round ${r.toFixed(1)}px)`;
    panel.style.translate = `${(dx * (1 - k)).toFixed(1)}px ${(dy * (1 - k)).toFixed(1)}px`;
    panel.style.scale = v > 1 ? (1 + (v - 1) * SWELL).toFixed(4) : "";
    // The film may not be on it yet in the first frame.
    const film = filmOn(panel);
    film?.setShape(k === 1 ? null : { x, y, width: w, height: h });
    if (film && !jiggled) {
      jiggled = true;
      film.rebound();
    }
  };
  const finish = () => {
    panel.style.removeProperty("clip-path");
    panel.style.removeProperty("translate");
    panel.style.removeProperty("scale");
    panel.style.transformOrigin = origin;
    filmOn(panel)?.setShape(null);
  };

  // It swells away from the button, which stays put under it.
  const origin = panel.style.transformOrigin;
  panel.style.transformOrigin = `${clamp(t.left + t.width / 2 - p.left, 0, W).toFixed(1)}px ${clamp(t.top + t.height / 2 - p.top, 0, H).toFixed(1)}px`;
  let v = 0;
  let speed = 0;
  let last = 0;
  let jiggled = false;
  place(0);
  const step = (now: number) => {
    if (!panel.isConnected) return;
    const dt = last ? Math.min(1 / 30, (now - last) / 1000) : 1 / 60;
    last = now;
    speed += ((1 - v) * STIFFNESS - speed * DAMPING) * dt;
    v += speed * dt;
    if (Math.abs(1 - v) + Math.abs(speed) < 2e-3) return finish();
    place(v);
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
  for (const child of panel.querySelectorAll<HTMLElement>(":scope > :not(.soap-film)")) {
    child.animate(
      [
        { opacity: 0, filter: "blur(4px)", offset: 0 },
        { opacity: 0, filter: "blur(4px)", offset: 0.25 },
        { opacity: 1, filter: "blur(0)", offset: 1 },
      ],
      { duration: 260, easing: "cubic-bezier(0.2, 0.7, 0.3, 1)" },
    );
  }
}

/** A panel that arrives on the page rather than toggling. */
export function panelAppeared(el: HTMLElement) {
  if (el.matches("[data-grow]")) grow(el);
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
