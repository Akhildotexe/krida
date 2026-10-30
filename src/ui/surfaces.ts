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
