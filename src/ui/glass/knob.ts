import { android } from "../android";
import type { Glass } from "./engine.js";
import { liveEngine } from "./live";
import { clamp, MOTION, reducedMotion, Spring } from "./motion";

/** The bubble look on small glass: a thin rainbow rim and two glints, as in the library's bubble theme. */
const LOOK = { iridescence: 0.45, rimGlow: 0.5, spec: 0.35, glints: 1, light: -135 };

/**
 * A knob of real glass, ported from the library's Knob: held, it swells into a lens that bends the track under it, and
 * it stretches along the way it's moving. `scene` is the track, which is all it bends in Safari and Firefox, so it works
 * over video too. With a `face` it's solid at rest and the face fades as it's held; without one it's clear glass at rest.
 *
 * The app on Android doesn't bend at rest (a thumb over a playing film costs it frames), only while held.
 */
export class Knob {
  readonly el: HTMLElement;
  readonly x: Spring;
  readonly press: Spring;
  readonly stretch: Spring;
  private readonly glass: Glass;
  private readonly face: HTMLElement | null;
  private readonly growX: number;
  private readonly growY: number;
  private readonly onRender: (knob: Knob) => void;
  private releaseTimer = 0;
  private heldAt = 0;

  constructor(el: HTMLElement, o: { scene: HTMLElement; face?: HTMLElement | null; grow: number; growY: number; onRender: (knob: Knob) => void }) {
    this.el = el;
    this.face = o.face ?? null;
    this.growX = o.grow;
    this.growY = o.growY;
    this.onRender = o.onRender;
    const h = el.offsetHeight || 24;
    // The lens is tuned on a 68px knob; a small one gets the same lens in miniature.
    const k = Math.min(1, Math.max(0.3, h / 68));
    const { browserEngine, glass, presets } = liveEngine();
    this.glass = glass(el, {
      ...presets.lens,
      ...LOOK,
      scene: o.scene,
      zoom: 0.08,
      // WebKit samples a steep bend on glass this small coarsely and the track comes out lumpy.
      refraction: browserEngine === "webkit" ? 0.4 : 1,
      bezel: presets.lens.bezel * k,
      thickness: presets.lens.thickness * k,
      maxShift: 0.16,
      dispersion: android ? 0 : 0.7,
    });
    this.x = new Spring(0, { precision: 0.01 }, () => this.render());
    this.press = new Spring(0, { dampingRatio: 0.6, precision: 0.0005 }, () => this.updateFace());
    this.stretch = new Spring(0, { stiffness: 300, damping: 22, precision: 0.0005 }, () => this.render());
    this.updateFace();
  }

  /** Grabbed. Reduced motion keeps it its size. */
  hold() {
    window.clearTimeout(this.releaseTimer);
    this.heldAt = performance.now();
    if (!reducedMotion()) this.press.to(1);
  }

  /** Let go: it stays a lens for a beat, so a quick tap still shows it swell and travel. */
  release() {
    this.stretch.to(0);
    window.clearTimeout(this.releaseTimer);
    this.releaseTimer = window.setTimeout(() => this.press.to(0), Math.max(0, 160 - (performance.now() - this.heldAt)));
  }

  /** Moved by something other than a press (a key, the setting's row): it swells on the way. */
  pulse() {
    if (this.press.target > 0) return;
    this.hold();
    this.release();
  }

  moved(velocity: number) {
    if (reducedMotion()) return;
    this.stretch.to(clamp((Math.abs(velocity) / 1000) * MOTION.elongation * 2, 0, 0.22));
  }

  private updateFace() {
    const v = this.press.value;
    if (this.face) this.face.style.opacity = String(clamp(1 - v * 1.4, 0, 1));
    // Under its face, or on Android at rest, it costs nothing.
    const bending = v > 0.02 || this.press.target > 0 || (!this.face && !android);
    if (bending) this.glass.resume();
    else if (this.press.settled) this.glass.suspend();
    this.render();
  }

  private render() {
    const p = this.press.value;
    const s = this.stretch.value;
    this.el.style.translate = `${this.x.value.toFixed(2)}px 0`;
    this.el.style.scale = `${(1 + (this.growX - 1) * p + s).toFixed(4)} ${(1 + (this.growY - 1) * p - s * 0.55).toFixed(4)}`;
    this.glass.requestSync();
    this.onRender(this);
  }

  destroy() {
    window.clearTimeout(this.releaseTimer);
    this.x.stop();
    this.press.stop();
    this.stretch.stop();
    liveEngine().glassOf(this.el)?.destroy();
    this.el.style.translate = "";
    this.el.style.scale = "";
  }
}
