// What the app shell does on a TV (src/ui/tv.ts): focus is the only pointer, so every page needs something focused.
import { useEffect, useLayoutEffect, useRef } from "react";
import { useLocation, useNavigate } from "react-router";
import { onAndroid } from "../ui/android";
import { focusFirst, tv } from "../ui/tv";
import { samsung } from "../ui/tizen";
import { canGoBack } from "../ui/history";
import { useSession } from "../data/session";

/**
 * A new page focuses its main action (Play, Resume), so the glow is there before the first press. A page you come
 * back to gets back the card you left it from: Home stays mounted (Pages.tsx), so the card is still there. The
 * remote's Home button brings you to Home from anywhere, the player included, as the TV's own home screen would.
 */
export function useTvShell() {
  const navigate = useNavigate();
  const { pathname, key } = useLocation();
  const library = useRef<{ key: string; href: string } | null>(null);
  const left = useRef(new Map<string, HTMLElement>());
  const here = useRef(pathname);
  const { me, signOut } = useSession();

  useLayoutEffect(() => {
    if (!samsung || pathname !== "/library") return;
    if (library.current?.key !== key) library.current = null;
    const remember = (event: FocusEvent) => {
      if (!(event.target instanceof HTMLElement) || !event.target.closest("main")) return;
      const href = event.target.closest('a[href^="/title/"]')?.getAttribute("href");
      library.current = href ? { key, href } : null;
    };
    document.addEventListener("focusin", remember);
    return () => document.removeEventListener("focusin", remember);
  }, [pathname, key]);

  useLayoutEffect(() => {
    if (!samsung || !me || pathname === "/tv") return;
    const back = () => {
      const sheet = [...document.querySelectorAll<HTMLDialogElement>("dialog[open]")].pop();
      if (sheet) {
        if (sheet.dispatchEvent(new Event("cancel", { cancelable: true }))) sheet.close();
        return;
      }
      if (!window.dispatchEvent(new Event("krida-player-back", { cancelable: true }))) return;
      if (pathname === "/search" && !window.dispatchEvent(new Event("krida-search-back", { cancelable: true }))) return;
      if (document.fullscreenElement) void document.exitFullscreen();
      else if (pathname === "/") {
        if (window.dispatchEvent(new Event("krida-home-back", { cancelable: true }))) void signOut();
      }
      else if (canGoBack()) navigate(-1);
      else navigate("/");
    };
    window.addEventListener("krida-back", back);
    return () => window.removeEventListener("krida-back", back);
  }, [me, pathname, navigate, signOut]);

  useEffect(() => {
    if (!tv) return;
    return onAndroid((e) => {
      if (e.type !== "home") return;
      navigate("/");
      scrollTo({ top: 0 });
    });
  }, [navigate]);

  useEffect(() => {
    if (!tv) return;
    const was = here.current;
    const focused = document.activeElement;
    if (focused instanceof HTMLElement && focused !== document.body) left.current.set(was, focused);
    here.current = pathname;
    // The player takes the remote with nothing focused: OK plays and pauses, and up or down brings its controls.
    if (pathname.startsWith("/watch/") || pathname === "/tv") return;
    if (samsung && pathname.startsWith("/settings/")) {
      const current = document.querySelector<HTMLElement>('nav[aria-label="Settings"] [aria-current=page]');
      if (current) {
        current.focus();
        return;
      }
    }
    const back = left.current.get(pathname);
    if (samsung && pathname === "/" && back?.closest(".tv-tabs")) {
      const current = document.querySelector<HTMLElement>("[data-tv-home] [data-tv-start]");
      if (current) {
        current.focus({ preventScroll: true });
        return;
      }
    }
    if (back?.isConnected) {
      // A kept page shows again at once, with the card you left it from.
      if (samsung) {
        back.focus({ preventScroll: true });
        if (document.activeElement === back) return;
      }
      const timer = setTimeout(() => back.focus({ preventScroll: true }), 50);
      return () => clearTimeout(timer);
    }
    (document.activeElement as HTMLElement | null)?.blur?.();
    // Let OK work as soon as a Samsung shelf or title action appears. Stop
    // observing once the user takes over, even if more metadata arrives.
    const poster = pathname === "/library" && library.current?.href;
    const entry = samsung && (pathname === "/" ? "[data-tv-home] [data-tv-start]"
      : pathname === "/search" ? "[data-tv-search] [data-tv-start]"
      : pathname === "/library" && poster ? `main a[href="${CSS.escape(poster)}"]`
      : pathname === "/library" ? 'nav[aria-label="Library"] [aria-current="page"]'
      : pathname.startsWith("/title/") ? '[data-tv-actions] [data-variant="primary"]:enabled' : "");
    const ready = () => {
      if (!entry || document.activeElement !== document.body || document.querySelector("dialog[open]")) return false;
      const target = document.querySelector<HTMLElement>(entry);
      target?.focus({ preventScroll: !poster });
      return document.activeElement === target;
    };
    if (ready()) return;
    // A new page renders its main action when its data comes, so it's looked for until it's there, or until the first
    // press: from then on focus is yours.
    let pressed = false;
    const observer = entry && new MutationObserver(() => {
      if (ready() && observer) {
        pressed = true;
        observer.disconnect();
      }
    });
    if (observer) observer.observe(document.body, { childList: true, subtree: true });
    const press = () => {
      pressed = true;
      if (observer) observer.disconnect();
    };
    window.addEventListener("keydown", press, { capture: true, once: true });
    const timers = [300, 800, 1500, 2500, 4000, 6000, 9000].map((ms, i) =>
      setTimeout(() => {
        if (pressed) return;
        if (focusFirst(i > 0)) {
          timers.forEach(clearTimeout);
          press();
        } else if (i === timers.length - 1) press();
      }, ms),
    );
    return () => {
      if (observer) observer.disconnect();
      timers.forEach(clearTimeout);
      window.removeEventListener("keydown", press, { capture: true });
    };
  }, [pathname]);
}

