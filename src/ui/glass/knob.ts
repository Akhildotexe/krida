import { android } from "../android";
import { pointIn } from "../sideways";
import { filmKit } from "./film";
import { clamp, MOTION, reducedMotion, Spring } from "./motion";
import type { SoapBubbleRenderer } from "./soap/soap-bubble-renderer";

/** Room around the control for a swollen thumb and its wobble. */
const BLEED = 16;
const GROOVE = "oklch(1 0 0 / 0.2)";
const FILLED = "oklch(0.97 0.004 60)";
const CLEAR = "oklch(1 0 0 / 0)";

export type KnobOptions = {
  /** The control: the canvas lies over it, and everything's measured from it. */
  root: HTMLElement;
  /** How wide and tall the thumb grows when held. */
  grow: number;
  growY: number;
  bevel: number;
  /**
   * The track the shader draws, so the thumb can bend it: its height, and where its fill ends as a share of its width.
   * A track with marks of its own (the timeline's buffer and intro) keeps its groove in the page.
   */
  track: { height: number; fill: (knob: Knob) => number; groove?: "drawn" | "underneath" };
  onRender: (knob: Knob) => void;
};

/**
 * A slider's or switch's thumb, as ReactDrops' are: one canvas over the whole control, with the track drawn in the shader
 * so the thumb magnifies it, and the thumb a bubble drawn at whatever size it has swollen to. `el` is an ordinary element
 * that the springs position, which is also what shows until the film has drawn, and without WebGL 2. Dragging it stretches
 * it along the way it's moving.
 */
export class Knob {
  readonly el: HTMLElement;
  readonly x: Spring;
  readonly press: Spring;
  readonly stretch: Spring;
  private readonly o: KnobOptions;
  private renderer: SoapBubbleRenderer | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private destroyed = false;
  private releaseTimer = 0;
  private heldAt = 0;
  private readonly hover = (e: PointerEvent) => {
    const r = this.renderer;
    if (!r) return;
    const p = pointIn(this.o.root, e.clientX, e.clientY);
    const half = Math.max(1, this.el.offsetHeight / 2);
    r.pointer((p.x - (this.x.value + this.el.offsetLeft + this.el.offsetWidth / 2)) / half, -(p.y - (this.el.offsetTop + this.el.offsetHeight / 2)) / half, e.type !== "pointerleave");
  };

  constructor(el: HTMLElement, o: KnobOptions) {
    this.el = el;
    this.o = o;
    this.x = new Spring(0, { precision: 0.01 }, () => this.render());
    this.press = new Spring(0, { dampingRatio: 0.6, precision: 0.0005 }, () => this.render());
    this.stretch = new Spring(0, { stiffness: 300, damping: 22, precision: 0.0005 }, () => this.render());
    void this.film();
  }

  private async film() {
    const kit = await filmKit().catch(() => null);
    const { root } = this.o;
    if (!kit || this.destroyed) return;
    const canvas = document.createElement("canvas");
    canvas.className = "knob-film";
    canvas.style.inset = `${-BLEED}px`;
    canvas.style.width = `calc(100% + ${BLEED * 2}px)`;
    canvas.style.height = `calc(100% + ${BLEED * 2}px)`;
    root.prepend(canvas);
    const renderer = kit.create(
      canvas,
      root,
      kit.tuning({ radius: 9999, bevel: this.o.bevel, wobble: 0.8, paused: true, maxDpr: android ? 1.5 : 2 }),
      () => {
        if (!this.destroyed) root.dataset.knobFilm = "";
      },
    );
    if (!renderer) {
      canvas.remove();
      return;
    }
    renderer.setLightTheme(false);
    this.canvas = canvas;
    this.renderer = renderer;
    root.addEventListener("pointermove", this.hover, { passive: true });
    root.addEventListener("pointerleave", this.hover, { passive: true });
    this.render();
  }

  /** Grabbed. Reduced motion keeps it its size. */
  hold() {
    window.clearTimeout(this.releaseTimer);
    this.heldAt = performance.now();
    this.renderer?.press(true);
    if (!reducedMotion()) this.press.to(1);
  }

  /** Let go: it stays swollen for a beat, so a quick tap still shows it travel. */
  release() {
    this.stretch.to(0);
    this.renderer?.press(false);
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

  private render() {
    const { el, o } = this;
    const p = this.press.value;
    const s = this.stretch.value;
    const scaleX = 1 + (o.grow - 1) * p + s;
    const scaleY = 1 + (o.growY - 1) * p - s * 0.55;
    el.style.translate = `${this.x.value.toFixed(2)}px 0`;
    el.style.scale = `${scaleX.toFixed(4)} ${scaleY.toFixed(4)}`;
    o.onRender(this);
    const r = this.renderer;
    if (!r) return;
    const width = o.root.offsetWidth;
    const height = o.root.offsetHeight;
    if (!width) return;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    r.setLayer(
      {
        x: BLEED,
        y: BLEED + (height - o.track.height) / 2,
        width,
        height: o.track.height,
        radius: o.track.height / 2,
        fill: clamp(o.track.fill(this), 0, 1),
        track: o.track.groove === "underneath" ? CLEAR : GROOVE,
        from: FILLED,
      },
      true,
    );
    r.setShape({
      x: el.offsetLeft + this.x.value + (w - w * scaleX) / 2,
      y: el.offsetTop + (h - h * scaleY) / 2,
      width: w * scaleX,
      height: h * scaleY,
    });
  }

  destroy() {
    this.destroyed = true;
    window.clearTimeout(this.releaseTimer);
    this.x.stop();
    this.press.stop();
    this.stretch.stop();
    const { root } = this.o;
    root.removeEventListener("pointermove", this.hover);
    root.removeEventListener("pointerleave", this.hover);
    this.renderer?.dispose();
    this.canvas?.remove();
    delete root.dataset.knobFilm;
    this.el.style.translate = "";
    this.el.style.scale = "";
  }
}
