import type { FunctionReturnType } from "convex/server";
import type { TestConvex } from "convex-test";
import { api } from "../convex/_generated/api";
import type schema from "../convex/schema";
import { SYNCED } from "../convex/lib/synced";
import { mineFrom } from "../convex/lib/libraryViews";
import type { Tables } from "../src/data/sync";
import { ownRowsOf, playedOf, progressRowsOf, simklRowsOf } from "../src/data/rows";

/** Read the same snapshot and compute the same poster and Library rows as the browser. */
export async function syncedProfile(t: TestConvex<typeof schema>, token: string) {
  const entries = await Promise.all(SYNCED.map(async table => {
    const docs = [];
    let cursor: string | null = null;
    do {
      const page: FunctionReturnType<typeof api.sync.snapshot> = await t.query(api.sync.snapshot, { token, table, cursor });
      docs.push(...page.docs);
      cursor = page.cursor;
    } while (cursor !== null);
    return [table, docs] as const;
  }));
  const tables = Object.fromEntries(entries) as Tables;
  const simkl = simklRowsOf(tables);
  const own = ownRowsOf(tables);
  return { tables, simkl, own, progress: progressRowsOf(tables), mine: mineFrom(simkl, own), started: playedOf(tables) };
}
