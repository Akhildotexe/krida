import { android } from "../android";
import { glass, glassOf, type GlassOptions } from "./engine.js";

/**
 * Bubble glass: every piece of Krida's glass becomes engine glass (engine.js) while it's on the page.
 * - Floating controls (`refract`, and every other `glass`: the player's pills, notes and toasts): the picture bends at the rim and stays straight in the middle, with a faint rainbow
 *   film and two glints. Chrome, Edge and the Windows and Android apps bend the live backdrop; Safari, Firefox,
 *   iPhones and the Mac app bend a copy of the page (`data-glass-scene`) and frost where there's none, as over video.
 * - Panels you read (`glass-thick`: menus, sheets, the Party panel): heavy frost with the same rim, bending a little
 *   at the edge.
 * - Lenses and switch knobs (`lens`, `bubble`): the rim and glints only. They move, and bending under a moving knob
 *   made Android drop frames. Slider thumbs (`drop`) keep the stylesheet's bubble, so the seek thumb and the volume
 *   knob, which can't hold engine glass, look the same.
 */

const RIM_LOOK = { spec: 0.5, iridescence: 0.4, rimGlow: 0.22, glints: 1, light: -135 };

const KINDS: { selector: string; options: GlassOptions }[] = [
  {
    selector: ".refract, .glass",
    options: {
      ...RIM_LOOK,
      bezel: 16,
      thickness: 18,
      ior: 1.5,
      // Android's WebView pays for each colour pass on every frame something moves behind the dock: one pass there.
      dispersion: android ? 0 : 0.6,
      // Enough frost that icons read over the busiest poster passing under the dock.
      blur: 6,
      saturate: 1.6,
    },
  },
  {
    selector: ".glass-thick",
    options: { ...RIM_LOOK, spec: 0.35, iridescence: 0.3, glints: 0.7, bezel: 22, thickness: 10, ior: 1.45, dispersion: 0.25, blur: 16, saturate: 1.5 },
  },
  // Krida for Android keeps its solid knobs for now (ui/elastic.ts), so they get no rim there.
  ...(android ? [] : [{ selector: ".lens, .bubble:not(.drop)", options: { ...RIM_LOOK, mode: "rim" as const } }]),
];
const SELECTOR = KINDS.map((k) => k.selector).join(", ");
const kindOf = (el: Element) => KINDS.find((k) => el.matches(k.selector));

/** Glass the page behind an open sheet doesn't need: it's dimmed and inert, so it stops refracting. */
const behindSheet = (el: Element) => !el.closest("dialog");

/** Turns the page's glass into bubble glass until the returned stop, which turns it back. */
export function startBubble() {
  const root = document.documentElement;
  const watched = new Map<HTMLElement, (typeof KINDS)[number]>();

  const add = (el: HTMLElement) => {
    const kind = kindOf(el);
    if (!kind || watched.get(el) === kind) return;
    if (watched.has(el)) remove(el);
    watched.set(el, kind);
    const g = glass(el, kind.options);
    if (root.dataset.modal !== undefined && behindSheet(el)) g.suspend();
  };
  const remove = (el: HTMLElement) => {
    if (!watched.delete(el)) return;
    glassOf(el)?.destroy();
  };
  const each = (node: Node, f: (el: HTMLElement) => void) => {
    // Copies inside glass are never glass themselves.
    if (!(node instanceof HTMLElement) || node.closest(".lg-mirror")) return;
    if (node.matches(SELECTOR)) f(node);
    node.querySelectorAll<HTMLElement>(SELECTOR).forEach((el) => !el.closest(".lg-mirror") && f(el));
  };
  const tree = new MutationObserver((records) => {
    for (const record of records) {
      record.removedNodes.forEach((n) => each(n, remove));
      record.addedNodes.forEach((n) => each(n, add));
      // A control whose classes change without remounting. React writes the whole class list when they do, dropping
      // the engine's `lg`, so glass that stays glass gets it back.
      if (record.type === "attributes" && record.target instanceof HTMLElement && !record.target.closest(".lg-mirror")) {
        const el = record.target;
        if (!el.matches(SELECTOR) || !el.isConnected) remove(el);
        else if (watched.get(el) !== kindOf(el)) add(el);
        else if (!el.classList.contains("lg")) el.classList.add("lg");
      }
    }
  });
  // Opening a sheet suspends the glass behind it; closing it resumes them.
  const modal = new MutationObserver(() => {
    const open = root.dataset.modal !== undefined;
    for (const el of watched.keys()) {
      if (!behindSheet(el)) continue;
      const g = glassOf(el);
      if (open) g?.suspend();
      else g?.resume();
    }
  });

  tree.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["class"] });
  modal.observe(root, { attributes: true, attributeFilter: ["data-modal"] });
  each(document.body, add);
  return () => {
    tree.disconnect();
    modal.disconnect();
    [...watched.keys()].forEach(remove);
  };
}
