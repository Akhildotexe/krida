import { startBubble } from "./glass/bubble";
import { startClassic } from "./glass/classic";

/**
 * Which glass runs: bubble glass (glass/bubble.ts), the default, or classic glass (glass/classic.ts), Krida's look
 * before it, for Settings → Bubble glass off (`data-glass="classic"`, ui/surfaces.ts). Reduced transparency and
 * Settings → Solid surfaces run neither. Follows all three as they change; switching undoes one before the other.
 */
export function startRefraction() {
  const reduced = matchMedia("(prefers-reduced-transparency: reduce)");
  const root = document.documentElement;
  let running: "bubble" | "classic" | null = null;
  let stop = () => {};
  const update = () => {
    // For the stylesheet, which can't ask Firefox (it has no such media query; asking makes the answer false).
    root.toggleAttribute("data-reduced-transparency", reduced.matches);
    const want = reduced.matches || root.dataset.surfaces === "solid" ? null : root.dataset.glass === "classic" ? "classic" : "bubble";
    if (want === running) return;
    stop();
    running = want;
    stop = want === "bubble" ? startBubble() : want === "classic" ? startClassic() : () => {};
  };
  new MutationObserver(update).observe(root, { attributes: true, attributeFilter: ["data-surfaces", "data-glass"] });
  reduced.addEventListener("change", update);
  update();
}
