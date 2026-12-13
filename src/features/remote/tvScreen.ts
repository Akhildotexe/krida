// The TV's side of the phone remote: it registers as a screen of the profile signed in on it, does what the phone
// presses, and says what it shows. Nothing here runs anywhere but a TV.
import { useEffect, useRef, useState } from "react";
import { useNavigate, useLocation } from "react-router";
import { useMutation } from "convex/react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { useSession } from "../../data/session";
import { pressRemote, tv } from "../../ui/tv";
import { samsung, tvClock } from "../../ui/tizen";
import type { ScreenCommand } from "./screens";

const KEY = "krida.screen";
const ARROWS = { up: "ArrowUp", down: "ArrowDown", left: "ArrowLeft", right: "ArrowRight", ok: "Enter" } as const;
/** Reports while a film plays, so the phone's bar keeps up; otherwise once a minute, to say the TV is still on. */
const PLAYING_EVERY_MS = 30_000;
const IDLE_EVERY_MS = 60_000;

export function useTvScreen() {
  const { token, me } = useSession();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const register = useMutation(api.screens.register);
  const report = useMutation(api.screens.report);
  const [active, setActive] = useState<{ id: Id<"screens">; token: string } | null>(null);
  const screenId = active?.token === token ? active.id : null;
  const done = useRef<number | null>(null);

  useEffect(() => {
    if (!tv || !token || !me) return;
    let live = true;
    void register({ token, screenId: stored() ?? undefined, name: samsung ? "Samsung TV" : "TV" })
      .then((id) => {
        if (!live) return;
        store(id);
        done.current = null;
        setActive({ id, token });
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [token, me?._id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Presses from before this TV opened Krida are stale; only new ones run, each once.
  const commands = useQuery(api.screens.commands, tv && token && screenId ? { token, screenId } : "skip");
  useEffect(() => {
    if (!commands) return;
    if (done.current === null) {
      done.current = commands.at(-1)?.seq ?? 0;
      return;
    }
    for (const { seq, command } of commands) {
      if (seq <= done.current) continue;
      done.current = seq;
      run(command, navigate);
    }
  }, [commands, navigate]);

  // What it shows, when that changes, and at least every minute so the phone knows it's on.
  useEffect(() => {
    if (!tv || !token || !screenId) return;
    let sent = "";
    let at = 0;
    const tick = () => {
      const video = tvClock();
      const watching = document.documentElement.hasAttribute("data-player");
      const state = {
        path: location.pathname,
        title: pageTitle(),
        watching,
        ...(watching && video
          ? { paused: video.paused, position: Math.round(video.currentTime), duration: Math.round(video.duration) || undefined }
          : {}),
      };
      const { position: _, ...shape } = state as typeof state & { position?: number };
      const key = JSON.stringify(shape);
      const due = Date.now() - at > (watching && !video?.paused ? PLAYING_EVERY_MS : IDLE_EVERY_MS);
      if (key === sent && !due) return;
      sent = key;
      at = Date.now();
      void report({ token, screenId, state }).catch(() => {});
    };
    tick();
    const timer = setInterval(tick, 2_000);
    return () => clearInterval(timer);
  }, [token, screenId, pathname, report]);
}

function run(command: ScreenCommand, navigate: ReturnType<typeof useNavigate>) {
  switch (command.kind) {
    case "key":
      if (command.key === "home") navigate("/");
      else if (command.key === "back" && samsung) window.dispatchEvent(new Event("krida-back"));
      else if (command.key === "back") {
        const page = window as { kridaBack?: () => boolean };
        if (!page.kridaBack?.() && location.pathname !== "/") navigate(-1);
      } else pressRemote(ARROWS[command.key]);
      return;
    // The player's own keys (keys.ts): K plays or pauses, J and L step 10 seconds.
    case "playPause":
      playerKey("k");
      return;
    case "seek":
      if (samsung) {
        window.dispatchEvent(new CustomEvent("krida-tv-seek", { detail: command.by }));
        return;
      }
      for (let i = 0; i < Math.min(12, Math.round(Math.abs(command.by) / 10)); i++) playerKey(command.by < 0 ? "j" : "l");
      return;
    case "open":
      if (samsung && command.path.startsWith("/search?")) navigate(command.path, { state: { phoneSearch: true } });
      else navigate(command.path);
      if (command.play) void pressPlayWhenReady(command.path);
  }
}

/** The film's name in the player's tab title; a title page leads with its logo, whose name is its heading's. */
function pageTitle() {
  const heading = document.querySelector<HTMLElement>("main h1");
  const name = heading?.textContent?.trim() || heading?.querySelector("img")?.alt;
  if (location.pathname.startsWith("/title/") && name) return name;
  return document.title.replace(/ — Krida$/, "");
}

function playerKey(key: string) {
  document.body.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
}

/**
 * "Play on TV": the title page's main action, once the page has drawn it. Only one that shows counts: Home stays
 * mounted behind other pages (Pages.tsx) with its own Resume.
 */
async function pressPlayWhenReady(path: string) {
  for (let i = 0; i < 40; i++) {
    await new Promise((r) => setTimeout(r, 250));
    if (location.pathname !== path) return;
    const play = [...document.querySelectorAll<HTMLElement>('main [data-variant="primary"]')].find(
      (el) => el.checkVisibility({ checkVisibilityCSS: true }) && el.getBoundingClientRect().width > 0,
    );
    if (play && !play.hasAttribute("disabled")) {
      play.click();
      return;
    }
  }
}

function stored() {
  try {
    return localStorage.getItem(KEY) as Id<"screens"> | null;
  } catch {
    return null;
  }
}

function store(id: Id<"screens">) {
  try {
    localStorage.setItem(KEY, id);
  } catch {
    // Private mode: the TV registers again next time.
  }
}
