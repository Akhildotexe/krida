import { android } from "./android";
import { glass, glassOf, type GlassOptions } from "./glass/engine.js";

/**
 * Refraction for liquid glass: the picture bends at a glass control's rim and stays straight in the middle, like
 * a soap bubble, with a faint rainbow film on the rim and two glints (glass/engine.js). Chrome, Edge and the
 * Windows and Android apps bend the live backdrop. Safari, Firefox, iPhones and the Mac app bend a copy of the page
 * (the `data-glass-scene` around Pages); where there's no page to copy, like over the player's video, they frost.
 *
 * Add `refract` to a `glass` element and it becomes engine glass while it's on the page. Keep `refract` on small
 * floating controls: panels you read (`glass-thick`) stay frosted. Reduced transparency, Settings → Solid surfaces
 * and an open sheet (`data-modal`) turn it off; it comes back with them.
 */

const BUBBLE: GlassOptions = {
  bezel: 16,
  thickness: 18,
  ior: 1.5,
  // Android's WebView pays for each colour pass on every frame something moves behind the dock: one pass there.
  dispersion: android ? 0 : 0.6,
  blur: 2,
  saturate: 1.6,
  spec: 0.5,
  iridescence: 0.4,
  rimGlow: 0.22,
  glints: 1,
  light: -135,
};

const SELECTOR = ".refract";

/** Glass the page behind an open sheet doesn't need: it's dimmed and inert, so it stops refracting. */
const behindSheet = (el: Element) => !el.closest("dialog");

/**
 * Watches the page for `.refract` glass and makes each one engine glass. Call once at startup; it does nothing with
 * reduced transparency or solid surfaces, and follows either changing.
 */
export function startRefraction() {
  const reduced = matchMedia("(prefers-reduced-transparency: reduce)");
  const root = document.documentElement;
  const watched = new Set<HTMLElement>();
  let on = false;

  const add = (el: HTMLElement) => {
    if (watched.has(el)) return;
    watched.add(el);
    const g = glass(el, BUBBLE);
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
      // A control that gains or loses `refract` without remounting. React writes the whole class list when a
      // control's classes change, dropping the engine's `lg`, so glass that keeps `refract` gets it back.
      if (record.type === "attributes" && record.target instanceof HTMLElement && !record.target.closest(".lg-mirror")) {
        const el = record.target;
        if (!el.matches(SELECTOR) || !el.isConnected) remove(el);
        else if (!watched.has(el)) add(el);
        else if (!el.classList.contains("lg")) el.classList.add("lg");
      }
    }
  });

  const update = () => {
    const want = !reduced.matches && root.dataset.surfaces !== "solid";
    if (want === on) return;
    on = want;
    if (on) {
      tree.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["class"] });
      each(document.body, add);
    } else {
      tree.disconnect();
      [...watched].forEach(remove);
    }
  };
  // Opening a sheet suspends the glass behind it; closing it resumes them.
  const modal = () => {
    const open = root.dataset.modal !== undefined;
    for (const el of watched) {
      if (!behindSheet(el)) continue;
      const g = glassOf(el);
      if (open) g?.suspend();
      else g?.resume();
    }
  };
  new MutationObserver((records) => {
    if (records.some((r) => r.attributeName === "data-surfaces")) update();
    if (records.some((r) => r.attributeName === "data-modal")) modal();
  }).observe(root, { attributes: true, attributeFilter: ["data-surfaces", "data-modal"] });
  reduced.addEventListener("change", update);
  update();
}
