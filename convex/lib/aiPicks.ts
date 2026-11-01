import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";

/*
 * Claude's lists (scripts/picks, docs/recommendations.md) take the place of the algorithm's items in Top picks and "For
 * you and…". The algorithm keeps working out its rows every time, so a list that has run out, or was cleared, simply
 * gives way to them.
 */

// Fewer unseen titles than this and the algorithm's row is the better one to show.
const MIN_LEFT = 6;

type Item = { id: string };
type StoredItem = Doc<"aiPicks">["picks"][number];
type Row = { kind: "picks" | "because" | "together" | "taste"; title: string; items: Item[] };
export type Stored<I extends Item> = { picks: I[]; together?: { title: string; items: I[] } };

export function withAiPicks<I extends Item, R extends Row & { items: I[] }>(rows: R[], stored: Stored<I>, seen: Set<string>, friendSeen = new Set<string>()): R[] {
  const unseen = (items: I[], ...sets: Set<string>[]) => items.filter((i) => !sets.some((s) => s.has(i.id)));
  const picks = unseen(stored.picks, seen);
  const together = stored.together && unseen(stored.together.items, seen, friendSeen);
  const usePicks = picks.length >= MIN_LEFT;
  const useTogether = !!together && together.length >= MIN_LEFT;
  const shown = new Set([...(usePicks ? picks : []), ...(useTogether ? together : [])].map((i) => i.id));
  const out = rows.map((r) => {
    if (r.kind === "picks" && usePicks) return { ...r, title: "Top picks for you", items: picks };
    if (r.kind === "together" && useTogether && r.title === stored.together?.title) return { ...r, items: together };
    // Claude's lists chose these titles without looking at the other rows.
    if (r.kind === "because") return { ...r, items: r.items.filter((i) => !shown.has(i.id)) };
    return r;
  });
  const add = (row: Row & { items: I[] }, after: (r: R) => boolean) => {
    const at = out.findLastIndex(after);
    out.splice(at + 1, 0, row as R);
  };
  if (usePicks && !rows.some((r) => r.kind === "picks")) add({ kind: "picks", title: "Top picks for you", items: picks }, (r) => r.kind === "taste");
  if (useTogether && !rows.some((r) => r.kind === "together" && r.title === stored.together?.title))
    add({ kind: "together", title: stored.together!.title, items: together }, (r) => r.kind === "picks" || r.kind === "taste" || r.kind === "because");
  return out;
}

export const seenBy = async (ctx: MutationCtx, profileId: Id<"profiles">) => {
  const kept = await ctx.db.query("tastes").withIndex("by_profile", (q) => q.eq("profileId", profileId)).first();
  return new Set(kept?.taste.exclude ?? []);
};

/** The stored lists laid over rows the algorithm built, with what either person has seen since taken out. */
export async function overlay<R extends Row & { items: StoredItem[] }>(ctx: MutationCtx, profileId: Id<"profiles">, rows: R[], seen: Set<string>) {
  const stored = await ctx.db.query("aiPicks").withIndex("by_profile", (q) => q.eq("profileId", profileId)).first();
  if (!stored) return rows;
  const friend = stored.together && (await ctx.db.get(stored.together.friend));
  return withAiPicks(
    rows,
    { picks: stored.picks, together: stored.together && friend ? { title: `For you and ${friend.name}`, items: stored.together.items } : undefined },
    seen,
    stored.together ? await seenBy(ctx, stored.together.friend) : undefined,
  );
}
