import type { Material } from "bubli/engine";

/** Keep black Play text on a pearl body, with colour just inside its edge. */
export const WHITE: Partial<Material> = { tint: "oklch(0.97 0.004 60)", opacity: 0.94, iridescence: 1.25, clearCenter: 0.86, reflectivity: 1.45, wobble: 0.65 };
/** On artwork or video: a little body under the film, so a label holds on a bright frame. */
export const ON_PICTURE: Partial<Material> = { tint: "oklch(0.14 0.006 60)", opacity: 0.38, clearCenter: 0.66, iridescence: 1.9, wobble: 0.52 };
/** Small round buttons can flex more without moving a label. */
export const ICON: Partial<Material> = { ...ON_PICTURE, wobble: 0.85, clearCenter: 0.6, bevel: 10 };
/** Lift controls off the dark page even when there's no artwork to catch in the glass. */
export const QUIET: Partial<Material> = { ...ON_PICTURE, tint: "oklch(0.18 0.006 60)", opacity: 0.25, clearCenter: 0.86, wobble: 0.6, iridescence: 1.95 };
/** Keep the sliding lens visible on both the pearl and charcoal halves of a switch. */
export const THUMB: Partial<Material> = { tint: "oklch(0.62 0.006 60)", opacity: 0.64, bevel: 7, clearCenter: 0.72, iridescence: 2, wobble: 0.72 };
