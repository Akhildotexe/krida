import { BadRequest, endpoint } from "../server/http.js";
import { computeRows } from "../server/recs.js";
import { requireSession } from "../server/session.js";
import type { Taste } from "../shared/taste.js";

const ids = (x: unknown, max: number) => Array.isArray(x) && x.length <= max && x.every((s) => typeof s === "string" && s.length <= 200);
const titles = (x: unknown, max: number) =>
  Array.isArray(x) && x.length <= max && x.every((t) => typeof t?.id === "string" && (t.type === "movie" || t.type === "series"));

function isTaste(x: any): x is Taste {
  return !!x && titles(x.seeds, 30) && x.seeds.every((s: any) => typeof s.weight === "number" && typeof s.seen === "boolean" && typeof s.loved === "boolean")
    && ids(x.exclude, 8000) && titles(x.disliked, 15) && ids(x.seenFranchises, 8000);
}

// POST /api/recs { backend, token, taste, others: [{ name, taste }] }: a profile's personal rows on Home, from its taste
// (worked out in the browser) and the tastes of the others it shares rows with.
export default endpoint(async (_params, request) => {
  if (request.method !== "POST") throw new BadRequest("POST a taste");
  const body = (await request.json().catch(() => null)) as any;
  await requireSession(body?.backend, body?.token);
  if (!isTaste(body.taste)) throw new BadRequest("Malformed taste");
  // Someone else's taste that can't be read only costs their "For you and…" row.
  const others = (Array.isArray(body.others) ? body.others : []).slice(0, 5)
    .filter((o: any) => isTaste(o?.taste))
    .map((o: any) => ({ name: String(o?.name ?? "").slice(0, 40), taste: o.taste as Taste }));
  const rows = await computeRows(body.taste, others);
  return Response.json({ rows }, { headers: { "Cache-Control": "no-store" } });
});
