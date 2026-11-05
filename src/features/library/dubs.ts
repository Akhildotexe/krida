import { useEffect, useState } from "react";

/**
 * Anime with an English dub, whole or still coming, by MyAnimeList id: the list MAL-Dubs keeps
 * (github.com/MAL-Dubs/MAL-Dubs, about 60 kB). Read in the browser, so a dub added there shows the next visit.
 */
const DUBS = "https://raw.githubusercontent.com/MAL-Dubs/MAL-Dubs/main/data/dubInfo.json";

let loading: Promise<Set<number> | undefined> | undefined;
function load() {
  loading ??= fetch(DUBS)
    .then((r) => (r.ok ? (r.json() as Promise<{ dubbed?: number[]; incomplete?: number[] }>) : Promise.reject(new Error(String(r.status)))))
    .then((d) => new Set([...(d.dubbed ?? []), ...(d.incomplete ?? [])]))
    // Without it, English keeps only titles made in English; the next visit asks again.
    .catch(() => { loading = undefined; return undefined; });
  return loading;
}

/** The MyAnimeList ids of anime dubbed in English, asked for once `wanted`; undefined until they arrive. */
export function useEnglishDubs(wanted: boolean) {
  const [dubs, setDubs] = useState<Set<number>>();
  useEffect(() => {
    if (!wanted) return;
    let live = true;
    void load().then((d) => live && d && setDubs(d));
    return () => { live = false; };
  }, [wanted]);
  return dubs;
}
