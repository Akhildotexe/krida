import { v } from "convex/values";
import { internalMutation } from "./functions";
import { assertSafeTarget } from "./lib/deployment";
import { storyValidator } from "./lib/statsShape";

/*
 * The Wrapped Claude writes for a profile, when the owner asks for one (scripts/picks/wrapped.ts). Internal: only
 * something holding this deployment's admin rights can call these. `wrapped.get` hands it to Wrapped with the stats.
 */

export const publish = internalMutation({
  args: { profileId: v.id("profiles"), story: storyValidator },
  returns: v.null(),
  handler: async (ctx, { profileId, story }) => {
    const kept = await ctx.db.query("aiWrapped").withIndex("by_profile", (q) => q.eq("profileId", profileId)).first();
    if (kept) await ctx.db.replace(kept._id, { profileId, story });
    else await ctx.db.insert("aiWrapped", { profileId, story });
    return null;
  },
});

/** The off switch: that profile's Wrapped goes back to the computed one. */
export const clear = internalMutation({
  args: { profileId: v.id("profiles"), confirmProd: v.optional(v.boolean()) },
  returns: v.number(),
  handler: async (ctx, { profileId, confirmProd }) => {
    assertSafeTarget("aiWrapped.clear", confirmProd);
    const rows = await ctx.db.query("aiWrapped").withIndex("by_profile", (q) => q.eq("profileId", profileId)).collect();
    for (const row of rows) await ctx.db.delete(row._id);
    return rows.length;
  },
});
