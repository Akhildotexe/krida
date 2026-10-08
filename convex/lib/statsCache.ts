import type { MutationCtx } from "../_generated/server";
import type { Id } from "../_generated/dataModel";
import { internal } from "../_generated/api";

/** Hide old insights immediately after a correction; a running computation cannot restore them. */
export async function invalidateStats(ctx: MutationCtx, profileId: Id<"profiles">) {
  const row = await ctx.db.query("wrapped").withIndex("by_profile", (q) => q.eq("profileId", profileId)).first();
  if (!row) return;
  const job = row.jobId ? await ctx.db.system.get(row.jobId) : null;
  const running = job?.state.kind === "pending" || job?.state.kind === "inProgress";
  const jobId = running ? row.jobId : await ctx.scheduler.runAfter(8_000, internal.wrapped.compute, { profileId });
  await ctx.db.patch(row._id, { revision: (row.revision ?? 0) + 1, stats: undefined, computedAt: 0, jobId });
}
