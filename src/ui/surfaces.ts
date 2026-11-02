import { useSyncExternalStore } from "react";

/**
 * Settings → Solid surfaces, kept per device because it's about the screen and the machine, not the profile: every
 * bubble becomes bubli's plain look, for anyone who finds glass hard to read or wants the GPU back.
 */
const KEY = "krida.surfaces";
const listeners = new Set<() => void>();

const read = () => {
  try {
    return localStorage.getItem(KEY) === "solid";
  } catch {
    return false;
  }
};
const apply = (solid: boolean) => (document.documentElement.dataset.surfaces = solid ? "solid" : "glass");

/** Applies the saved choice to the page. Call once at startup. */
export function applySurfaces() {
  apply(read());
}

export function useSolidSurfaces() {
  const value = useSyncExternalStore((listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }, read);
  const set = (next: boolean) => {
    try {
      localStorage.setItem(KEY, next ? "solid" : "glass");
    } catch {
      // Private mode: the choice lasts for this visit.
    }
    apply(next);
    listeners.forEach((listener) => listener());
  };
  return [value, set] as const;
}
