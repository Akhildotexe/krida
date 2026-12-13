import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useConvex, useMutation } from "convex/react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import type { FunctionArgs, FunctionReturnType } from "convex/server";
import { useLocation } from "react-router";
import { api } from "../../../convex/_generated/api";
import { useAuthed } from "../../data/session";
import { android, onAndroid } from "../../ui/android";
import { toast } from "../../ui/toast";
import { serverNow, useServerNow } from "../party";

export type Tv = FunctionReturnType<typeof api.televisions.mine>[number];
export type Command = FunctionArgs<typeof api.televisions.press>["command"];
export type Destination = Pick<Tv,"id" | "run"> & { video: string };
export const destination = (tv: Tv): Destination => ({ id: tv.id, run: tv.run, video: tv.state.video?.id ?? "" });
const change = "krida-tv-selection";

function subscribe(fn: () => void) {
  window.addEventListener(change, fn);
  window.addEventListener("storage", fn);
  return () => {
    window.removeEventListener(change, fn);
    window.removeEventListener("storage", fn);
  };
}

export function useTvs(discover = false) {
  const { token, me } = useAuthed();
  const rows = useQuery(api.televisions.mine, { token });
  const now = useServerNow(rows?.length ? 5000 : null);
  const key = "krida.tv." + me._id;
  const chosen = useSyncExternalStore(subscribe, () => localStorage.getItem(key));
  const [near, setNear] = useState<string[]>([]);
  useEffect(() => {
    if (!discover || !android?.findTvs) return;
    const off = onAndroid(e => {
      if (e.type === "tv") setNear(list => list.includes(e.beacon) ? list : [...list, e.beacon]);
    });
    android.findTvs();
    return () => { off(); setNear([]); };
  }, [discover]);
  const rank = (tv: Tv) => (near.includes(tv.beacon) ? 2 : 0) + Number(chosen === tv.id);
  const tvs = rows?.filter(t => now - t.seen < 65000)
    .sort((a,b) => rank(b) - rank(a) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  const selected = tvs?.find(t => t.id === chosen);
  function choose(tv: Tv | null) {
    if (tv) localStorage.setItem(key, tv.id);
    else localStorage.removeItem(key);
    window.dispatchEvent(new Event(change));
  }
  return { tvs, selected, choose, near, missing: !!chosen && !!tvs && !selected };
}

export function usePress() {
  const { token } = useAuthed();
  const press = useMutation(api.televisions.press);
  const convex = useConvex();
  return async (target: Destination, command: Command) => {
    if (!navigator.onLine) throw new Error("Offline");
    const request = crypto.randomUUID();
    await press({ token, ...target, command, request, sent: serverNow() });
    if (command.kind !== "cast" && command.kind !== "take") return;
    // A successful write is only a request. Keep the original player until the decoder answers.
    const watch = convex.watchQuery(api.televisions.mine, { token });
    return await new Promise<{ tv: Tv; request: string }>((resolve, reject) => {
      const timer = setTimeout(() => finish(), 85000);
      const off = watch.onUpdate(check);
      function finish(tv?: Tv) {
        clearTimeout(timer);
        off();
        if (tv?.result?.ok) resolve({ tv, request });
        else reject(new Error("TV did not start"));
      }
      function check() {
        const rows = watch.localQueryResult();
        if (!rows) return;
        const tv = rows.find(t => t.run === target.run);
        if (!tv || tv.result?.request === request) finish(tv);
      }
      check();
    });
  };
}

// The navigation entry belongs to this one new solo room. A failed or abandoned
// player never tells the TV to close, and the TV releases its pause on timeout.
export function useFinishTransfer(ready: boolean) {
  const { state } = useLocation();
  const send = usePress();
  const transfer = state?.fromTv as { target: Destination; request: string } | undefined;
  const sent = useRef("");
  useEffect(() => {
    if (!ready || !transfer || sent.current === transfer.request) return;
    sent.current = transfer.request;
    void send(transfer.target, { kind: "finish", request: transfer.request })
      .catch(() => toast.error("Check the TV. It may still be paused."));
  }, [ready, transfer]); // eslint-disable-line react-hooks/exhaustive-deps
}
