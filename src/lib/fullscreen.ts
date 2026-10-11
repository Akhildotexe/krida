import { useEffect, useSyncExternalStore } from "react";

/**
 * Full screen is the whole app, not just the player: the page itself goes full screen, so it stays that way from
 * Home to a title to the player and back, and the Party panel and toasts still show over the picture. Browsers
 * only allow it from a click or a key, so it can't carry over to the next visit. iPhones can't do it at all.
 */
export const canFullscreen = () => document.fullscreenEnabled === true;

const subscribe = (l: () => void) => {
  document.addEventListener("fullscreenchange", l);
  return () => document.removeEventListener("fullscreenchange", l);
};

export function useFullscreen() {
  return useSyncExternalStore(subscribe, () => !!document.fullscreenElement);
}

export function toggleFullscreen() {
  // Refused without a click or key (or by the browser's own settings): nothing to tell anyone, it just stays as it was.
  if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
  else void document.documentElement.requestFullscreen({ navigationUI: "hide" }).catch(() => {});
}

/** F from anywhere outside the player (which has its own) switches full screen, as it does there. */
export function useFullscreenShortcut() {
  useEffect(() => {
    if (!canFullscreen()) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.repeat || e.metaKey || e.ctrlKey || e.altKey || e.key.toLowerCase() !== "f") return;
      if (document.querySelector("dialog[open]")) return;
      const target = e.target instanceof HTMLElement ? e.target : null;
      if (target?.closest("input, textarea, select, [contenteditable]")) return;
      e.preventDefault();
      toggleFullscreen();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}
