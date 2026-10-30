import { useSyncExternalStore } from "react";

/**
 * How glass looks, kept per device, because it's about the screen and the machine, not the profile:
 * - Solid surfaces: glass becomes the plain overlay colour, for anyone who finds it hard to read or wants the GPU
 *   back. Browsers only offer prefers-reduced-transparency in Chromium, so Krida has its own switch.
 * - Bubble glass: on by default; off brings back Krida's glass from before it (`data-glass="classic"`, refraction.ts).
 */
const listeners = new Set<() => void>();

function devicePref(key: string, on: string, off: string, attribute: "surfaces" | "glass", fallback: boolean) {
  const read = () => {
    try {
      const saved = localStorage.getItem(key);
      return saved === null ? fallback : saved === on;
    } catch {
      return fallback;
    }
  };
  const apply = (value: boolean) => (document.documentElement.dataset[attribute] = value ? on : off);
  const use = () => {
    const value = useSyncExternalStore(
      (l) => {
        listeners.add(l);
        return () => listeners.delete(l);
      },
      read,
    );
    const set = (next: boolean) => {
      try {
        localStorage.setItem(key, next ? on : off);
      } catch {
        // Private mode: the choice lasts for this visit.
      }
      apply(next);
      listeners.forEach((l) => l());
    };
    return [value, set] as const;
  };
  return { read, apply, use };
}

const solid = devicePref("krida.surfaces", "solid", "glass", "surfaces", false);
const bubble = devicePref("krida.glass", "bubble", "classic", "glass", true);

/** Applies the saved choices to the page. Call once at startup. */
export function applySurfaces() {
  solid.apply(solid.read());
  bubble.apply(bubble.read());
}

export const useSolidSurfaces = solid.use;
export const useBubbleGlass = bubble.use;

/** Whether bubble glass is what's running: on, and neither Solid surfaces nor reduced transparency has turned it off. */
const bubbleLive = () => {
  const root = document.documentElement;
  return root.dataset.glass === "bubble" && root.dataset.surfaces !== "solid" && !root.hasAttribute("data-reduced-transparency");
};
const liveListeners = new Set<() => void>();
let liveObserver: MutationObserver | null = null;
const subscribeLive = (listener: () => void) => {
  liveObserver ??= new MutationObserver(() => liveListeners.forEach((l) => l()));
  if (!liveListeners.size) {
    liveObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["data-glass", "data-surfaces", "data-reduced-transparency"] });
  }
  liveListeners.add(listener);
  return () => {
    liveListeners.delete(listener);
    if (!liveListeners.size) liveObserver?.disconnect();
  };
};
/** For controls that are a different thing in bubble glass (the library's slider and switch), not just a different look. */
export const useBubbleLive = () => useSyncExternalStore(subscribeLive, bubbleLive);
