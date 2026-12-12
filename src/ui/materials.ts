import type { Material } from "bubli/engine";

/** Keep black Play text on a pearl body, with colour just inside its edge. */
export const WHITE: Partial<Material> = { tint: "oklch(0.97 0.004 60)", opacity: 0.94, iridescence: 1.7, clearCenter: 0.8, reflectivity: 1.65, wobble: 0.54, bevel: 9 };
/** On artwork or video: a little body under the film, so a label holds on a bright frame. */
export const ON_PICTURE: Partial<Material> = { tint: "oklch(0.14 0.006 60)", opacity: 0.38, clearCenter: 0.66, iridescence: 1.9, wobble: 0.52 };
/** Small round buttons can flex more without moving a label. */
export const ICON: Partial<Material> = { ...ON_PICTURE, bevel: 7, wobble: 0.8, clearCenter: 0.52, windowTwin: true };
/** Lift controls off the dark page even when there's no artwork to catch in the glass. */
export const QUIET: Partial<Material> = { ...ON_PICTURE, tint: "oklch(0.32 0.008 60)", opacity: 0.3, wobble: 0.42, iridescence: 1.55 };
