import * as engine from "./engine.js";
import { film } from "./film";
import { panelAppeared, startGrow } from "./grow";
import { handOverEngine } from "./live";
import { startSpringPress } from "./press";

/**
 * Bubble glass: Krida's controls are ReactDrops' soap film (film.ts), clear enough to see the artwork through. Panels you
 * read (`glass-thick`: menus, sheets, the Party panel) stay plain and nearly solid, with bubbles on the buttons inside
 * them. The library's springs drive presses (press.ts) and menus (grow.ts), and the engine's lens (engine.js) is only for
 * the moment something's held: a knob on its track (knob.ts), a bar's selected item over its labels (ui/lens.tsx).
 */

handOverEngine(engine);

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
