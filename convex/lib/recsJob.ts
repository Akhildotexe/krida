import type { MutationCtx } from "../_generated/server";
import { internal } from "../_generated/api";

// A recompute reads every catalog row and both histories (a few MB), so changes arriving close
// together share one, and runs are spaced at least this far apart.
const MIN_GAP_MS = 2 * 60 * 1000;
// Each change pushes a pending run back until changes stop for this long, so rating twenty titles is one run,
// but never further than MAX_WAIT_MS from the first of them.
export const RECS_QUIET_MS = 60_000;
const MAX_WAIT_MS = 10 * 60 * 1000;

/**
 * Books one recommendation refresh `delayMs` after the latest change, moving the pending one if there is
 * one. The booking lives in its own row: patching the profile would re-run every query that signs in with it.
 */
export async function bookRecs(ctx: MutationCtx, delayMs = RECS_QUIET_MS) {
  const row = await ctx.db.query("jobs").withIndex("by_name", (q) => q.eq("name", "recs")).first();
  const job = row?.jobId ? await ctx.db.system.get(row.jobId) : null;
  // One already running may have read history before this change, so it doesn't count.
  const pending = job?.state.kind === "pending" ? job : null;
  const now = Date.now();
  const since = pending ? row?.since ?? now : now;
  const at = Math.max(Math.min(now + delayMs, since + MAX_WAIT_MS), (row?.ranAt ?? 0) + MIN_GAP_MS);
  if (pending && Math.abs(pending.scheduledTime - at) < 1000) return;
  if (pending) await ctx.scheduler.cancel(pending._id);
  const jobId = await ctx.scheduler.runAt(at, internal.recs.computeAll, {});
  if (row) await ctx.db.patch(row._id, { jobId, since });
  else await ctx.db.insert("jobs", { name: "recs", jobId, since });
}
