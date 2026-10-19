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
    kridaDesktop?: { version: string };
    __TAURI__?: DesktopApp;
  }
}

/** The app's calls, or null in a browser. */
export const desktopApp = (): DesktopApp | null => (window.kridaDesktop && window.__TAURI__) || null;
