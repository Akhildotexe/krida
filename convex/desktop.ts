import { ConvexError, v } from "convex/values";
import { action } from "./_generated/server";
import { internal } from "./_generated/api";
import { fileLink as torboxFileLink } from "./lib/providers";

/**
 * Krida for Windows (desktop/) plays a stream's own file in mpv, at its full quality, instead of TorBox's HLS: this is
 * that file's link. The link carries the account's TorBox key, which the owner accepts for the app; the web never
 * asks for it. Null when the stream is gone.
 */
export const fileLink = action({
  args: { token: v.string(), streamId: v.id("streams") },
  returns: v.union(v.string(), v.null()),
  handler: async (ctx, { token, streamId }): Promise<string | null> => {
    const profileId = await ctx.runQuery(internal.profiles.validate, { token });
    if (!profileId) throw new ConvexError({ code: "UNAUTHENTICATED", message: "Sign in to continue" });
    const stream = await ctx.runQuery(internal.engine.getStream, { streamId });
    if (!stream) return null;
    return await torboxFileLink(stream.torrentId, stream.fileId);
  },
});
