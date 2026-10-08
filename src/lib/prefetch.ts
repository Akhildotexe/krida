import { useCallback, useRef } from "react";
import { useConvex } from "convex/react";
import { api } from "../../convex/_generated/api";
import { useAuthed } from "./session";
import { getMeta, type MediaType } from "./cinemeta";

// Long enough to cover the click and the page's first render, short enough not to linger.
const KEEP_MS = 30_000;
const INTENT_MS = 80;

/**
 * Starts loading a title page while the pointer rests on (or focus lands on) a link to it, so the
 * page opens with its details already here. Brushing past a card doesn't count.
 */
export function usePrefetchTitle(to: string) {
  const convex = useConvex();
  const { token } = useAuthed();
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const start = useCallback(() => {
    const m = /^\/title\/(movie|series)\/([^/?#]+)/.exec(to);
    if (!m) return;
    const [, type, raw] = m;
    const id = decodeURIComponent(raw);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      void getMeta(type as MediaType, id).catch(() => {});
      for (const query of [api.progress.forTitle] as const) convex.prewarmQuery({ query, args: { token, imdbId: id }, extendSubscriptionFor: KEEP_MS });
      for (const query of [api.simkl.forTitle, api.ratings.details] as const)
        convex.prewarmQuery({ query, args: { token, id }, extendSubscriptionFor: KEEP_MS });
    }, INTENT_MS);
  }, [convex, token, to]);
  const cancel = useCallback(() => clearTimeout(timer.current), []);
  return { onPointerEnter: start, onFocus: start, onPointerLeave: cancel };
}
