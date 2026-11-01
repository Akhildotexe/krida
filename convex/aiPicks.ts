import { v } from "convex/values";
import type { Doc } from "./_generated/dataModel";
import { internalMutation } from "./functions";
import { assertSafeTarget } from "./lib/deployment";
import { overlay, seenBy } from "./lib/aiPicks";
import { recItemValidator } from "./schema";
import { storeRows, type Built } from "./recs";

/*
 * Claude's lists for a profile, written twice a week by the job on the Mac mini (scripts/picks/run.ts). Internal: only
 * something holding this deployment's admin rights can call these, and the job names the profiles it writes for.
 */

const asBuilt = ({ kind, title, seedId, seed, genres, langs, items }: Doc<"recs">): Built => ({ kind, title, seedId, seed, genres, langs, items });

/** Saves a profile's new lists and shows them right away, without waiting for a browser to recompute. */
export const publish = internalMutation({
  args: {
    profileId: v.id("profiles"),
    picks: v.array(recItemValidator),
    together: v.optional(v.object({ friend: v.id("profiles"), items: v.array(recItemValidator) })),
    runAt: v.number(),
  },
  returns: v.null(),
  handler: async (ctx, { profileId, picks, together, runAt }) => {
    const kept = await ctx.db.query("aiPicks").withIndex("by_profile", (q) => q.eq("profileId", profileId)).first();
    if (kept) await ctx.db.replace(kept._id, { profileId, picks, together, runAt });
    else await ctx.db.insert("aiPicks", { profileId, picks, together, runAt });
    const current = (await ctx.db.query("recs").withIndex("by_profile", (q) => q.eq("profileId", profileId)).collect()).sort((a, b) => a.order - b.order);
    const taste = current.find((r) => r.kind === "taste");
    const rows = await overlay(ctx, profileId, current.map(asBuilt), await seenBy(ctx, profileId));
    await storeRows(ctx, profileId, rows, { digest: taste?.digest ?? "", othersDigest: taste?.othersDigest ?? "" });
    return null;
  },
});

/** The off switch: Top picks and "For you and…" go back to the algorithm's on the next refresh, at most 6 hours later. */
export const clear = internalMutation({
  args: { confirmProd: v.optional(v.boolean()) },
  returns: v.number(),
  handler: async (ctx, { confirmProd }) => {
    assertSafeTarget("aiPicks.clear", confirmProd);
    const all = await ctx.db.query("aiPicks").collect();
    for (const row of all) await ctx.db.delete(row._id);
    return all.length;
  },
});
