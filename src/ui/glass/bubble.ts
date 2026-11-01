import { film } from "./film";
import { panelAppeared, startGrow } from "./grow";
import { startSpringPress } from "./press";

/**
 * Bubble glass: Krida's controls are ReactDrops' soap film (film.ts), clear enough to see the artwork through. Panels you
 * read that cover the page (`glass-thick` in a sheet) are solid, with bubbles on the buttons inside them; a menu or panel
 * that grows out of a button (`data-grow`, `popover`) is a frosted bubble of its own. Springs drive presses (press.ts),
 * menus (grow.ts) and the knobs on sliders and switches (knob.ts).
 */

/** Turns the page's controls into bubbles until the returned stop, which turns them back. */
export function startBubble() {
  const tree = new MutationObserver((records) => {
    for (const record of records) {
      record.addedNodes.forEach((n) => {
        if (!(n instanceof HTMLElement)) return;
        if (n.matches(".glass-thick")) panelAppeared(n);
        n.querySelectorAll<HTMLElement>(".glass-thick").forEach(panelAppeared);
      });
    }
  });
  tree.observe(document.body, { childList: true, subtree: true });
  const stopPress = startSpringPress();
  const stopGrow = startGrow();
  const stopFilm = film();
  return () => {
    stopFilm();
    stopPress();
    stopGrow();
    tree.disconnect();
  };
}
