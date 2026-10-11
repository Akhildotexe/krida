import { BadRequest, endpoint } from "../server/http.js";
import { computeRows } from "../server/recs.js";
import { requireSession } from "../server/session.js";
import type { Taste } from "../shared/taste.js";

const ids = (x: unknown, max: number) => Array.isArray(x) && x.length <= max && x.every((s) => typeof s === "string" && s.length <= 200);
const titles = (x: unknown, max: number) =>
  Array.isArray(x) && x.length <= max && x.every((t) => typeof t?.id === "string" && (t.type === "movie" || t.type === "series"));

function taste(x: any): Taste {
  const ok = x && titles(x.seeds, 30) && x.seeds.every((s: any) => typeof s.weight === "number" && typeof s.seen === "boolean" && typeof s.loved === "boolean")
    && ids(x.exclude, 20_000) && titles(x.disliked, 15) && ids(x.seenFranchises, 10_000);
  if (!ok) throw new BadRequest("Malformed taste");
  return x as Taste;
}

// POST /api/recs { backend, token, taste, others: [{ name, taste }] }: a profile's personal rows on Home, from its taste
// (worked out in the browser) and the tastes of the others it shares rows with.
export default endpoint(async (_params, request) => {
  if (request.method !== "POST") throw new BadRequest("POST a taste");
  const body = (await request.json().catch(() => null)) as any;
  await requireSession(body?.backend, body?.token);
  const others = Array.isArray(body.others) && body.others.length <= 5
    ? body.others.map((o: any) => ({ name: String(o?.name ?? "").slice(0, 40), taste: taste(o?.taste) }))
    : [];
  const rows = await computeRows(taste(body.taste), others);
  return Response.json({ rows }, { headers: { "Cache-Control": "no-store" } });
});
