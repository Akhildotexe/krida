import type { Meta } from "./cinemeta";

const YOUTUBE_ID = /^[\w-]{11}$/;

/** The video id in a YouTube link (watch, youtu.be, embed or shorts), or null for anything else. */
export function youtubeId(url: string) {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  const host = parsed.hostname.replace(/^(www|m)\./, "");
  const id =
    host === "youtu.be"
      ? parsed.pathname.slice(1)
      : host === "youtube.com" || host === "youtube-nocookie.com"
        ? (parsed.searchParams.get("v") ?? parsed.pathname.match(/^\/(?:embed|shorts)\/([^/]+)/)?.[1])
        : null;
  return id && YOUTUBE_ID.test(id) ? id : null;
}

/**
 * YouTube ids of a title's trailers, best first: Cinemeta's and Kitsu's own (newest first, real
 * trailers before teasers), then MDBList's. Only well-formed ids, so nothing else reaches the embed.
 */
export function trailerIds(meta: Pick<Meta, "trailers" | "trailerStreams">, mdblist?: string | null) {
  const listed = meta.trailers ?? [];
  const ids = [
    ...listed.filter((t) => t.type === "Trailer").map((t) => t.source),
    ...(meta.trailerStreams ?? []).map((t) => t.ytId),
    ...listed.map((t) => t.source),
    mdblist ? youtubeId(mdblist) : null,
  ];
  return [...new Set(ids.filter((id): id is string => typeof id === "string" && YOUTUBE_ID.test(id)))];
}
