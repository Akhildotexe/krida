// Print a QA profile’s personal picks and friends’ rows.
// Usage: node scripts/print-home.mjs [profile]
import { ConvexHttpClient } from "convex/browser";
import { anyApi } from "convex/server";
import { convexSignIn, convexUrls, qaProfiles } from "./lib/qa.ts";

const c = new ConvexHttpClient(convexUrls().url);
const { token } = await convexSignIn(c, qaProfiles([process.argv[2]])[0]);
const [home, friends] = await Promise.all([c.query(anyApi.recs.rows, { token }), c.query(anyApi.catalogs.friends, { token })]);
for (const r of home.rows) console.log(`[${r.style}] ${r.title} (${r.key}): ` + r.items.slice(0, 8).map((i) => i.name + (i.reason ? ` {${i.reason}}` : "")).join(" | "));
for (const f of friends) console.log(`[friend] ${f.title}: ` + f.items.slice(0, 6).map((i) => i.name).join(" | "));
await c.mutation(anyApi.profiles.signOut, { token });
