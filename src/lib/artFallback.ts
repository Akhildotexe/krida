import { useEffect, useState } from "react";
import { useConvex } from "convex/react";
import { api } from "../../convex/_generated/api";
import { useSession } from "./session";
import type { MediaType } from "./cinemeta";

type Found = { poster: string | null; background: string | null };
const found = new Map<string, Promise<Found>>();

/** Which title and kind of artwork a Metahub URL is for (the service that has no art for many regional films). */
export function metahubRef(src: string | undefined) {
  const m = src && /images\.metahub\.space\/(poster|background)\/[a-z]+\/(tt\d+)\//.exec(src);
  return m ? { kind: m[1] as "poster" | "background", id: m[2] } : null;
}

/**
 * TMDB's poster or backdrop for a title once its Metahub image has failed (or there was none to try),
 * asked once per title per visit. Undefined while asking or when there's nothing to ask about. The name (and
 * for anime known only by a Kitsu id, its year and type) finds titles TMDB hasn't linked to an IMDb id.
 */
export function useArtFallback(
  ref: { kind: "poster" | "background"; id: string } | null,
  needed: boolean,
  title: { name?: string; year?: string; type?: MediaType } = {},
) {
  const convex = useConvex();
  const { token } = useSession();
  const [url, setUrl] = useState<string | null>();
  const key = ref && needed && token ? ref.id : null;
  const kind = ref?.kind;
  const { name, year, type } = title;
  useEffect(() => {
    if (!key || !token) return;
    let alive = true;
    let hit = found.get(key);
    if (!hit) {
      hit = convex.action(api.titles.artwork, { token, id: key, name, year, type }).catch(() => ({ poster: null, background: null }));
      found.set(key, hit);
    }
    void hit.then((r) => alive && setUrl(kind === "poster" ? r.poster : (r.background ?? r.poster)));
    return () => {
      alive = false;
    };
  }, [convex, key, token, kind, name, year, type]);
  return key ? url : undefined;
}
