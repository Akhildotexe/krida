import { useCallback, useEffect, useState } from "react";
import { toast } from "../ui/toast";

/**
 * Krida for Windows (desktop/ in this repo): this site in an app window, with mpv playing the picture under the page.
 * The app says it's there with `window.kridaDesktop` and lends Tauri's calls on `window.__TAURI__`; a browser has
 * neither.
 */
export type DesktopApp = {
  core: { invoke<T = void>(command: string, args?: Record<string, unknown>): Promise<T> };
  event: { listen<T>(event: string, handler: (event: { payload: T }) => void): Promise<() => void> };
};

declare global {
  interface Window {
    /**
     * The app window can open full screen before the page does. Both send kridafullscreenchange.
     */
    kridaDesktop?: {
      version: string;
      platform: string;
      notes: string;
      isFullscreen: () => boolean;
      setFullscreen: (on: boolean) => void;
    };
    __TAURI__?: DesktopApp;
  }
}

/** The app's calls, or null in a browser. */
export const desktopApp = (): DesktopApp | null => (window.kridaDesktop && window.__TAURI__) || null;

/** The app's name: Krida for Windows, or Krida for Mac on a Mac (desktop/src-tauri/src/mpv_mac.rs). */
export const desktopName = () => (window.kridaDesktop?.platform === "macos" ? "Krida for Mac" : "Krida for Windows");

/**
 * Settings' Open in full screen: the app keeps it and opens its window that way (desktop/src-tauri/src/main.rs). Null in a browser.
 */
export function useOpenFullscreen(): [boolean, (on: boolean) => void] | null {
  const app = desktopApp();
  const [on, setOn] = useState(false);
  useEffect(() => {
    let live = true;
    void app?.core.invoke<boolean>("open_fullscreen").then((v) => live && setOn(v), () => {});
    return () => {
      live = false;
    };
  }, [app]);
  const set = useCallback(
    (to: boolean) => {
      setOn(to);
      app?.core.invoke("set_open_fullscreen", { on: to }).catch(() => {
        setOn(!to);
        toast.error("Couldn't save that. Try again.");
      });
    },
    [app],
  );
  return app ? [on, set] : null;
}

export type UpdateState = "off" | "idle" | "checking" | "current" | "downloading" | "ready" | "failed";
export type UpdateStatus = { state: UpdateState; version?: string | null };
/** Looks for an update now; where it gets to arrives as `update` events. */
const checkNow = () => void desktopApp()?.core.invoke("update_check").catch(() => {});

export function useDesktopUpdate(): { status: UpdateStatus; restart: () => Promise<void>; check: () => void } | null {
  const app = desktopApp();
  const [status, setStatus] = useState<UpdateStatus>({ state: "idle" });
  useEffect(() => {
    if (!app) return;
    let live = true;
    let unlisten: (() => void) | null = null;
    void app.event.listen<UpdateStatus>("update", (e) => live && setStatus(e.payload)).then((off) => {
      if (live) unlisten = off;
      else off();
    });
    void app.core.invoke<UpdateStatus>("update_status").then((s) => live && setStatus(s), () => {});
    return () => {
      live = false;
      unlisten?.();
    };
  }, [app]);
  // A restart that worked closes the app; one that didn't keeps the update for closing Krida or the next try.
  const restart = useCallback(
    () => app?.core.invoke("update_restart").catch(() => void toast.error("Couldn't install the update. It installs when you close Krida.")) ?? Promise.resolve(),
    [app],
  );
  return app ? { status, restart, check: checkNow } : null;
}
