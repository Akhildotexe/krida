import { useEffect, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { desktopName, RELEASES_PAGE, useDesktopUpdate } from "../data/desktop";

// What an installed app tells you that a tab leaves to the browser: that the connection is gone, and that a newer
// Krida is out.

const subscribe = (l: () => void) => {
  window.addEventListener("online", l);
  window.addEventListener("offline", l);
  return () => {
    window.removeEventListener("online", l);
    window.removeEventListener("offline", l);
  };
};

export function useOnline() {
  return useSyncExternalStore(subscribe, () => navigator.onLine);
}

/** A toast that stays while the connection is gone, and goes on its own when it's back. */
export function useOfflineNotice() {
  const online = useOnline();
  useEffect(() => {
    if (online) return;
    toast("You’re offline", { id: "offline", description: "Krida picks up where it was once you’re back online.", duration: Infinity });
    return () => void toast.dismiss("offline");
  }, [online]);
}

// The commit this build came from (scripts/build-frontend.mjs), and the one the site serves now (/version.json).
const BUILT = import.meta.env.VITE_KRIDA_COMMIT as string | undefined;
const CHECK_EVERY_MS = 10 * 60_000;

/**
 * An installed Krida can stay open for days, on the build it opened with. Coming back to it, or every so often
 * while it's in front, it asks which build is live, and offers a reload when that's newer. Never in the player
 * (`paused`): the question waits until you're out of it.
 */
export function useNewBuildNotice(paused: boolean) {
  useEffect(() => {
    if (!BUILT || paused) return;
    let last = 0;
    const check = async () => {
      if (document.visibilityState !== "visible" || Date.now() - last < CHECK_EVERY_MS) return;
      last = Date.now();
      const live = await fetch("/version.json", { cache: "no-store" })
        .then((r) => (r.ok ? (r.json() as Promise<{ commit?: string }>) : null))
        .catch(() => null);
      if (!live?.commit || live.commit === BUILT) return;
      toast("Krida has been updated", {
        id: "new-build",
        duration: Infinity,
        action: { label: "Reload", onClick: () => location.reload() },
      });
    };
    void check();
    document.addEventListener("visibilitychange", check);
    const timer = setInterval(check, CHECK_EVERY_MS);
    return () => {
      document.removeEventListener("visibilitychange", check);
      clearInterval(timer);
    };
  }, [paused]);
}

const MANUAL_SEEN = "krida.appUpdateSeen";

/**
 * Krida for Windows updates itself (useDesktopUpdate): once a new version has downloaded, a toast offers the restart
 * that installs it, which closing the app does too. An app too old to update itself is told, once, where the new one
 * is. Never in the player (`paused`).
 */
export function useAppUpdateNotice(paused: boolean) {
  const update = useDesktopUpdate();
  const state = update?.status.state;
  const version = update?.status.version;
  const restart = update?.restart;
  useEffect(() => {
    if (paused || !restart) return;
    if (state === "ready") {
      toast(version ? `${desktopName()} ${version} is ready` : `A new ${desktopName()} is ready`, {
        id: "app-update",
        description: "Restart to update now, or it updates when you close Krida.",
        duration: Infinity,
        action: { label: "Restart", onClick: () => void restart() },
      });
    } else if (state === "manual" && !localStorage.getItem(MANUAL_SEEN)) {
      const seen = () => localStorage.setItem(MANUAL_SEEN, "1");
      toast(`A new ${desktopName()} is out`, {
        id: "app-update",
        description: "It keeps itself up to date from now on. Install it once.",
        duration: Infinity,
        onDismiss: seen,
        action: {
          label: "Download",
          onClick: () => {
            seen();
            window.open(RELEASES_PAGE, "_blank");
          },
        },
      });
    } else return;
    return () => void toast.dismiss("app-update");
  }, [paused, state, version, restart]);
}
