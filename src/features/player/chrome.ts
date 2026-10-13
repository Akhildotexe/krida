// The player's glass: the two capsules of controls, and how each piece of glass fades.
import { motion } from "motion/react";
import { Button, cx } from "../../ui/ui";

// The controls: two small capsules of glass, not a bar across the picture. Every button is 44px, touching, so
// there's no dead gap between targets. Narrow players fold the rarer buttons into More (see the right capsule).
export const CAPSULE = "glass refract flex shrink-0 items-center rounded-full p-1";
export const CAP = "size-11 hover:bg-white/14";
/** A menu's button while its menu is open: lit, like the selected tab. */
export const capOpen = (open: boolean) => cx("size-11", open ? "lens" : "hover:bg-white/14");
/**
 * Glass can't blur under an ancestor that is fading (it only sees the picture once the fade ends), so each piece
 * of glass fades itself. Once faded out it's hidden, so it stops blurring the video; it shows again at once.
 * Keeps `press`'s spring on release.
 */
export const fade = (shown: boolean) =>
  shown
    ? "opacity-100 [transition:opacity_200ms,transform_320ms_var(--ease-spring)]"
    : "invisible opacity-0 [transition:opacity_200ms,visibility_0s_200ms,transform_320ms_var(--ease-spring)]";
export const MotionButton = motion.create(Button);
/**
 * Where the right capsule stops folding buttons into More, by how many it has: Episodes (shows) and Audio
 * language (files with several tracks) each add one, and Change source folds with them.
 */
export const FOLDS = [
  { more: "@xl:hidden", folded: "@max-xl:hidden" },
  { more: "@2xl:hidden", folded: "@max-2xl:hidden" },
  { more: "@3xl:hidden", folded: "@max-3xl:hidden" },
];
