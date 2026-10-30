// Types for engine.js, the liquid-glass engine (kept as plain JavaScript so it stays a copy of the library).

export type GlassMode = "backdrop" | "mirror" | "frost" | "rim" | "off";

export type GlassOptions = {
  /** Width of the curved rim, in px. */
  bezel?: number;
  /** How thick the glass is: how far the rim bends what's behind it. */
  thickness?: number;
  ior?: number;
  curve?: number;
  /** Colour split at the rim, 0 to 1. */
  dispersion?: number;
  /** Frost, in px of blur. */
  blur?: number;
  saturate?: number;
  /** The rim's highlight, 0 to 1. */
  spec?: number;
  /** Magnifies the whole body (a lens). */
  zoom?: number;
  /** Where the light comes from, in degrees. */
  light?: number;
  refraction?: number;
  /** A thin rainbow film just inside the edge, like a soap bubble. */
  iridescence?: number;
  rimGlow?: number;
  outline?: number;
  /** Two short glints on the rim instead of a full highlight. */
  glints?: number;
  /** The most the rim may shift what's behind it, as a share of the short side. */
  maxShift?: number;
  /** The element (or a selector) the mirror engine copies; by default the nearest [data-glass-scene]. */
  scene?: Element | string | null;
  mode?: "auto" | GlassMode;
};

export declare const config: { engine: GlassMode };
export declare const browserEngine: "chromium" | "gecko" | "webkit";
export declare const presets: Record<"clear" | "regular" | "lens" | "frost", Required<Pick<GlassOptions, "bezel" | "thickness" | "ior" | "dispersion" | "blur" | "saturate" | "spec" | "zoom">>>;

export declare class Glass {
  readonly el: HTMLElement;
  readonly mode: GlassMode;
  readonly suspended: boolean;
  set(opts: GlassOptions): void;
  suspend(): void;
  resume(): void;
  requestSync(): void;
  /** How hard the glass bends, 0 (flat) to 1. */
  setStrength(k: number): void;
  destroy(): void;
}

/** Turns an element into glass, or returns the glass it already is. */
export declare function glass(el: HTMLElement, opts?: GlassOptions): Glass;
export declare function glassOf(el: Element): Glass | undefined;
