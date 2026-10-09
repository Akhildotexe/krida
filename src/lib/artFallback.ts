import { useEffect, useState } from "react";
import { useConvex } from "convex/react";
import { api } from "../../convex/_generated/api";
import { useSession } from "./session";

type Found = { poster: string | null; background: string | null };
const found = new Map<string, Promise<Found>>();

/** Which title and kind of artwork a Metahub URL is for (the service that has no art for many regional films). */
export function metahubRef(src: string | undefined) {
  const m = src && /images\.metahub\.space\/(poster|background)\/[a-z]+\/(tt\d+)\//.exec(src);
  return m ? { kind: m[1] as "poster" | "background", id: m[2] } : null;
}

/**
 * TMDB's poster or backdrop for a title once its Metahub image has failed (or there was none to try),
 * asked once per title per visit. Undefined while asking or when there's nothing to ask about.
 */
export function useArtFallback(ref: { kind: "poster" | "background"; id: string } | null, needed: boolean, name?: string) {
  const convex = useConvex();
  const { token } = useSession();
  const [url, setUrl] = useState<string | null>();
  const key = ref && needed && token ? ref.id : null;
  const kind = ref?.kind;
  useEffect(() => {
    if (!key || !token) return;
    let alive = true;
    let hit = found.get(key);
    if (!hit) {
      hit = convex.action(api.titles.artwork, { token, id: key, name }).catch(() => ({ poster: null, background: null }));
      found.set(key, hit);
    }
    void hit.then((r) => alive && setUrl(kind === "poster" ? r.poster : (r.background ?? r.poster)));
    return () => {
      alive = false;
    };
  }, [convex, key, token, kind, name]);
  return key ? url : undefined;
}
