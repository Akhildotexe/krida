import { env } from "./providers";

/**
 * Simkl (AUTH V2): OAuth with PKCE, 7-day access tokens refreshed with a 180-day sliding refresh token.
 * Tokens and the client secret stay on the server.
 */

const API = "https://api.simkl.com";
const APP_NAME = "krida";
const APP_VERSION = "1.0";
const USER_AGENT = `${APP_NAME}/${APP_VERSION}`;
export const ISSUER = "https://simkl.com";
export const SCOPE = "media:read media:write";

/** Where Simkl may send people back to: exactly the URLs registered on the Simkl app. */
export const REDIRECT_URIS = ["https://krida-tv.vercel.app/connect/simkl", "http://localhost/connect/simkl"];

export class SimklAuthError extends Error {}

function base64url(bytes: Uint8Array) {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export async function pkcePair() {
  const raw = new Uint8Array(32);
  crypto.getRandomValues(raw);
  const verifier = base64url(raw);
  const challenge = base64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));
  return { verifier, challenge };
}

export function authorizeUrl(state: string, challenge: string, redirectUri: string) {
  const url = new URL(`${ISSUER}/oauth2/authorize`);
  url.searchParams.set("client_id", env("SIMKL_CLIENT_ID"));
  url.searchParams.set("redirect_uri", redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", SCOPE);
  url.searchParams.set("state", state);
  url.searchParams.set("code_challenge", challenge);
  url.searchParams.set("code_challenge_method", "S256");
  return url.toString();
}

export type TokenSet = { accessToken: string; refreshToken?: string; expiresAt?: number; scope: string };

/** The token endpoint, for the code exchange and refreshes. */
export async function tokenGrant(params: Record<string, string>): Promise<TokenSet> {
  const res = await fetch(`${API}/oauth2/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", "user-agent": USER_AGENT },
    body: new URLSearchParams({
      ...params,
      client_id: env("SIMKL_CLIENT_ID"),
      client_secret: env("SIMKL_CLIENT_SECRET"),
    }),
  });
  const body = (await res.json().catch(() => ({}))) as any;
  if (!res.ok || typeof body.access_token !== "string") {
    console.warn("simkl token", res.status, body?.error, body?.error_description);
    if (res.status === 400 || res.status === 401) throw new SimklAuthError(body?.error ?? "invalid_grant");
    throw new Error(`Simkl answered ${res.status}`);
  }
  return {
    accessToken: body.access_token,
    refreshToken: typeof body.refresh_token === "string" ? body.refresh_token : undefined,
    expiresAt: typeof body.expires_in === "number" ? Date.now() + body.expires_in * 1000 : undefined,
    scope: typeof body.scope === "string" ? body.scope : "",
  };
}

export async function revoke(token: string) {
  await fetch(`${API}/oauth2/revoke`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", "user-agent": USER_AGENT },
    body: new URLSearchParams({
      token,
      client_id: env("SIMKL_CLIENT_ID"),
      client_secret: env("SIMKL_CLIENT_SECRET"),
    }),
  }).catch(() => {});
}

export async function simkl<T>(
  path: string,
  accessToken: string,
  { method = "GET", params = {}, body }: { method?: string; params?: Record<string, string>; body?: unknown } = {},
): Promise<T> {
  const url = new URL(API + path);
  url.searchParams.set("client_id", env("SIMKL_CLIENT_ID"));
  url.searchParams.set("app-name", APP_NAME);
  url.searchParams.set("app-version", APP_VERSION);
  for (const [k, value] of Object.entries(params)) url.searchParams.set(k, value);
  const res = await fetch(url, {
    method,
    headers: {
      "user-agent": USER_AGENT,
      authorization: `Bearer ${accessToken}`,
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (res.status === 401) throw new SimklAuthError("unauthorized");
  if (!res.ok) throw new Error(`Simkl answered ${res.status} for ${path}`);
  const text = await res.text();
  return (text ? JSON.parse(text) : {}) as T;
}

export const posterUrl = (path: unknown) =>
  typeof path === "string" && path ? `https://wsrv.nl/?url=https://simkl.in/posters/${path}_m.webp&q=90` : undefined;

export type Status = "watching" | "plantowatch" | "hold" | "completed" | "dropped";

/** One library entry from /sync/all-items or /sync/ratings, before its id is resolved. */
export type SimklEntry = {
  simklId: number;
  type: "movie" | "series";
  anime: boolean;
  imdb?: string;
  kitsu?: number;
  mal?: number;
  name: string;
  poster?: string;
  year?: string;
  status: Status;
  rating?: number;
  watchedEpisodes?: number;
  totalEpisodes?: number;
  nextSeason?: number;
  nextEpisode?: number;
  lastWatchedAt?: number;
  addedAt?: number;
};

const STATUSES = new Set(["watching", "plantowatch", "hold", "completed", "dropped"]);
const time = (value: unknown) => {
  const t = typeof value === "string" ? Date.parse(value) : NaN;
  // Simkl's "a very long time ago" placeholder is 1970; treat it as unknown.
  return Number.isFinite(t) && t > 86_400_000 ? t : undefined;
};
const int = (value: unknown) => {
  const n = typeof value === "number" ? value : typeof value === "string" ? Number.parseInt(value, 10) : NaN;
  return Number.isFinite(n) && n > 0 ? n : undefined;
};

/** "S02E05" (or "E05" for anime, which Simkl numbers as one season). */
function nextUp(value: unknown, anime: boolean) {
  if (typeof value !== "string") return {};
  const m = /^(?:S(\d+))?E(\d+)$/i.exec(value.trim());
  if (!m) return {};
  const season = m[1] ? Number(m[1]) : anime ? 1 : undefined;
  return season === undefined ? {} : { nextSeason: season, nextEpisode: Number(m[2]) };
}

export function parseLibrary(body: any): SimklEntry[] {
  const out: SimklEntry[] = [];
  for (const kind of ["movies", "shows", "anime"] as const) {
    for (const row of Array.isArray(body?.[kind]) ? body[kind] : []) {
      const m = row?.movie ?? row?.show ?? row?.anime;
      const ids = m?.ids ?? {};
      const simklId = int(ids.simkl);
      const status = row?.status === "notinteresting" ? "dropped" : row?.status;
      if (!simklId || !STATUSES.has(status) || typeof m?.title !== "string") continue;
      const anime = kind === "anime";
      out.push({
        simklId,
        type: kind === "movies" || (anime && row.anime_type === "movie") ? "movie" : "series",
        anime,
        imdb: typeof ids.imdb === "string" && ids.imdb.startsWith("tt") ? ids.imdb : undefined,
        kitsu: int(ids.kitsu),
        mal: int(ids.mal),
        name: m.title,
        poster: posterUrl(m.poster),
        year: m.year ? String(m.year) : undefined,
        status,
        rating: int(row.user_rating),
        watchedEpisodes: int(row.watched_episodes_count),
        totalEpisodes: int(row.total_episodes_count),
        ...(row.status === "watching" || row.status === "hold" ? nextUp(row.next_to_watch, anime) : {}),
        lastWatchedAt: time(row.last_watched_at),
        addedAt: time(row.added_to_watchlist_at),
      });
    }
  }
  return out;
}
