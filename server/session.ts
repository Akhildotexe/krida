import { ConvexHttpClient } from "convex/browser";
import { anyApi } from "convex/server";
import { BadRequest, Unauthorized } from "./http.js";

declare const process: { env: Record<string, string | undefined> };

const PRODUCTION = "https://marvelous-hare-564.convex.cloud";

/**
 * Checks a Krida session against the Convex deployment the browser uses, for endpoints that cost something (the
 * recommender). Production only trusts production; a preview trusts its own Convex preview.
 */
export async function requireSession(backend: unknown, token: unknown) {
  if (typeof backend !== "string" || typeof token !== "string" || token.length > 200) throw new BadRequest("Missing session");
  const trusted = process.env.VERCEL_ENV === "production" ? backend === PRODUCTION : /^https:\/\/[a-z0-9-]+\.convex\.cloud$/.test(backend);
  if (!trusted) throw new Unauthorized("Unknown backend");
  const me = await new ConvexHttpClient(backend).query(anyApi.profiles.me, { token });
  if (!me) throw new Unauthorized("Sign in again");
  return me as { _id: string; name: string };
}
