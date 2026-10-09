import { useEffect, useMemo, useState } from "react";
import { useConvex, type ConvexReactClient } from "convex/react";
import { api } from "../../convex/_generated/api";
import { useSession } from "./session";
import type { TrailerSource } from "./trailerPlayer";

type TrailerFile = { height: number; url: string };

// Asked again this soon when IMDb didn't answer (it failed), rather than never for the visit.
const RETRY_MS = 10 * 60_000;
// The most one request asks about (`trailers.imdb` takes 30).
const PER_REQUEST = 30;
const NONE: TrailerFile[] = [];

const known = new Map<string, { files: TrailerFile[]; expires: number }>();
const asking = new Map<string, Promise<TrailerFile[]>>();
let batch: Map<string, (files: TrailerFile[]) => void> | null = null;

/**
 * A title's IMDb trailer files (none when it has no trailer or IMDb can't be reached), kept until their links
 * expire. Titles asked for in the same moment (a row coming into reach) go in one request.
 */
export function imdbTrailer(convex: ConvexReactClient, token: string, id: string): Promise<TrailerFile[]> {
  const hit = known.get(id);
  if (hit && hit.expires > Date.now()) return Promise.resolve(hit.files);
  let ask = asking.get(id);
  if (!ask) {
    ask = new Promise((resolve) => {
      if (!batch) {
        const waiting = (batch = new Map());
        setTimeout(() => {
          batch = null;
          void send(convex, token, waiting);
        });
      }
      batch.set(id, resolve);
    });
    asking.set(id, ask);
  }
  return ask;
}

async function send(convex: ConvexReactClient, token: string, waiting: Map<string, (files: TrailerFile[]) => void>) {
  const ids = [...waiting.keys()];
  const parts = [];
  for (let i = 0; i < ids.length; i += PER_REQUEST) parts.push(ids.slice(i, i + PER_REQUEST));
  const found = (await Promise.all(parts.map((part) => convex.action(api.trailers.imdb, { token, ids: part }).catch(() => [])))).flat();
  for (const t of found) known.set(t.id, { files: t.files, expires: t.expires });
  const answered = new Set(found.map((t) => t.id));
  for (const [id, resolve] of waiting) {
    if (!answered.has(id)) known.set(id, { files: NONE, expires: Date.now() + RETRY_MS });
    asking.delete(id);
    resolve(known.get(id)!.files);
  }
}

/** Asks IMDb about a title ahead of time, so its trailer is known before its poster is rested on. */
export function useAskImdb() {
  const convex = useConvex();
  const { token } = useSession();
  return (id: string) => (token ? imdbTrailer(convex, token, id) : Promise.resolve(NONE));
}

/**
 * What a title's muted trailer plays, best first: IMDb's file at about `height`, then YouTube. `imdbId` null
 * means the title has none; undefined means it isn't known yet. Undefined until IMDb has answered.
 */
export function useTrailerSources(imdbId: string | null | undefined, youtube: string[], height: number) {
  const convex = useConvex();
  const { token } = useSession();
  const [answer, setAnswer] = useState<{ id: string; files: TrailerFile[] }>();
  useEffect(() => {
    if (!imdbId || !token) return;
    let alive = true;
    void imdbTrailer(convex, token, imdbId).then((files) => alive && setAnswer({ id: imdbId, files }));
    return () => {
      alive = false;
    };
  }, [convex, token, imdbId]);
  const files = imdbId === null ? NONE : answer && answer.id === imdbId ? answer.files : undefined;
  const key = youtube.join();
  return useMemo((): TrailerSource[] | undefined => {
    if (!files) return undefined;
    // The smallest file at least this tall, or the largest there is.
    const file = files.find((f) => f.height >= height) ?? files.at(-1);
    return [...(file ? [{ kind: "file" as const, url: file.url }] : []), ...key.split(",").filter(Boolean).map((id) => ({ kind: "youtube" as const, id }))];
  }, [files, height, key]);
}
