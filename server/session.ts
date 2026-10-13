import { ConvexHttpClient } from "convex/browser";
import { anyApi } from "convex/server";
import { Unauthorized } from "./http.js";

declare const process: { env: Record<string, string | undefined> };

const PRODUCTION = "https://marvelous-hare-564.convex.cloud";
// Sessions this instance has checked lately, so a page asking for several titles checks once.
const CHECKED_MS = 10 * 60_000;
const checked = new Map<string, number>();

/**
 * Checks a Krida session against the Convex deployment the browser uses, for endpoints that cost something (the
 * recommender). Production only trusts production; a preview trusts its own Convex preview.
 */
export async function requireSession(backend: unknown, token: unknown) {
  if (typeof backend !== "string" || typeof token !== "string" || token.length > 200) throw new Unauthorized("Sign in to ask for this");
  const trusted = process.env.VERCEL_ENV === "production" ? backend === PRODUCTION : /^https:\/\/[a-z0-9-]+\.convex\.cloud$/.test(backend)
    // Outside Vercel (npm run dev), a worktree's own local backend (scripts/setup.mjs).
    || (!process.env.VERCEL_ENV && /^http:\/\/127\.0\.0\.1:\d+$/.test(backend));
  if (!trusted) throw new Unauthorized("Unknown backend");
  const me = await new ConvexHttpClient(backend).query(anyApi.profiles.me, { token });
  if (!me) throw new Unauthorized("Sign in again");
  return me as { _id: string; name: string };
}

/**
 * For endpoints that spend a limited allowance (MDBList's 1000 requests a day): only a signed-in browser can make them
 * ask. Answers already in Vercel's cache are served without this, so it costs a check only when something is fetched.
 */
export async function requireSessionHeaders(request: Request) {
  const backend = request.headers.get("x-krida-backend");
  const token = request.headers.get("x-krida-session");
  const key = `${backend} ${token}`;
  if ((checked.get(key) ?? 0) > Date.now()) return;
  await requireSession(backend, token);
  checked.set(key, Date.now() + CHECKED_MS);
  if (checked.size > 1000) checked.clear();
}
