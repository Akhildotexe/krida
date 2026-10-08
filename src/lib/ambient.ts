import { useEffect, useState, useSyncExternalStore } from "react";
import { useAuthed } from "./session";

/**
 * What the muted trailers on Home share: whether sound is on (for the visit, so turning it on once
 * carries to the next preview), and whether a poster preview is open (the banner pauses for it, so
 * only one trailer plays at a time).
 */
let soundOn = false;
let previews = 0;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export function useTrailerSound() {
  const on = useSyncExternalStore(subscribe, () => soundOn);
  return [
    on,
    (next: boolean) => {
      soundOn = next;
      emit();
    },
  ] as const;
}

export const usePreviewOpen = () => useSyncExternalStore(subscribe, () => previews > 0);

/** Marks a poster preview as open while `open` is true. */
export function useMarkPreview(open: boolean) {
  useEffect(() => {
    if (!open) return;
    previews++;
    emit();
    return () => {
      previews--;
      emit();
    };
  }, [open]);
}

/**
 * Whether Home may play muted trailers here: the profile hasn't turned them off, motion isn't
 * reduced, the browser isn't saving data, and the media query fits (a wide screen for the banner, a
 * mouse for posters).
 */
export function useAmbientTrailers(query: string) {
  const { me } = useAuthed();
  const fits = useMedia(`${query} and (prefers-reduced-motion: no-preference)`);
  const saveData = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData;
  return me.prefs.trailers !== false && fits && !saveData;
}

function useMedia(query: string) {
  const [matches, setMatches] = useState(() => matchMedia(query).matches);
  useEffect(() => {
    const list = matchMedia(query);
    const update = () => setMatches(list.matches);
    update();
    list.addEventListener("change", update);
    return () => list.removeEventListener("change", update);
  }, [query]);
  return matches;
}
