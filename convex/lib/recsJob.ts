import type { MutationCtx } from "../_generated/server";
import { internal } from "../_generated/api";

// A recompute reads every catalog row and both histories (a few MB), so changes arriving close
// together share one, and runs are spaced at least this far apart.
const MIN_GAP_MS = 2 * 60 * 1000;

/**
 * Books one recommendation refresh `delayMs` from now, unless one is already pending. The booking
 * lives in its own row: patching the profile would re-run every query that signs in with it.
 */
export async function bookRecs(ctx: MutationCtx, delayMs = 8_000) {
  const row = await ctx.db.query("jobs").withIndex("by_name", (q) => q.eq("name", "recs")).first();
  const job = row?.jobId ? await ctx.db.system.get(row.jobId) : null;
  // One already running may have read history before this change, so it doesn't count.
  if (job?.state.kind === "pending") return;
  const at = Math.max(Date.now() + delayMs, (row?.ranAt ?? 0) + MIN_GAP_MS);
  const jobId = await ctx.scheduler.runAt(at, internal.recs.computeAll, {});
  if (row) await ctx.db.patch(row._id, { jobId });
  else await ctx.db.insert("jobs", { name: "recs", jobId });
}
