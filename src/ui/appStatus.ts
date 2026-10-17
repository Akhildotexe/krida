import { useEffect, useSyncExternalStore } from "react";
import { toast } from "sonner";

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
