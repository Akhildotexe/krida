// What the app shell does on a TV (src/ui/tv.ts): focus is the only pointer, so every page needs something focused.
import { useEffect, useRef } from "react";
import { useLocation, useNavigate } from "react-router";
import { onAndroid } from "../ui/android";
import { focusFirst, tv } from "../ui/tv";

/**
 * A new page focuses its main action (Play, Resume), so the glow is there before the first press. A page you come
 * back to gets back the card you left it from: Home stays mounted (Pages.tsx), so the card is still there. The
 * remote's Home button brings you to Home from anywhere, the player included, as the TV's own home screen would.
 */
export function useTvShell() {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const left = useRef(new Map<string, HTMLElement>());
  const here = useRef(pathname);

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
    if (pathname.startsWith("/watch/")) return;
    const back = left.current.get(pathname);
    if (back?.isConnected) {
      // A kept page shows again at once, with the card you left it from.
      const timer = setTimeout(() => back.focus({ preventScroll: true }), 50);
      return () => clearTimeout(timer);
    }
    (document.activeElement as HTMLElement | null)?.blur?.();
    // A new page renders its main action when its data comes, so it's looked for until it's there, or until the first
    // press: from then on focus is yours.
    let pressed = false;
    const press = () => (pressed = true);
    window.addEventListener("keydown", press, { capture: true, once: true });
    const timers = [300, 800, 1500, 2500, 4000, 6000, 9000].map((ms, i) =>
      setTimeout(() => {
        if (pressed) return;
        if (focusFirst(i > 0)) timers.forEach(clearTimeout);
      }, ms),
    );
    return () => {
      timers.forEach(clearTimeout);
      window.removeEventListener("keydown", press, { capture: true });
    };
  }, [pathname]);
}

