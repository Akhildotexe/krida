import { ConvexError, v } from "convex/values";
import { action, internalQuery } from "./_generated/server";
import { internal } from "./_generated/api";
import { internalMutation } from "./functions";
import { profileFromToken } from "./lib/auth";
import { torboxWebDownloads, webFileLink } from "./lib/providers";

// My files: the owner's own videos, kept on TorBox as web downloads by the Mac mini's krida-files job
// (~/box/jobs/krida-files). They're his alone: no other profile can list or play them, and they never join a party.

/** The owner's profile id for this token, or null for anyone else. */
export const ownerOf = internalQuery({
  args: { token: v.optional(v.string()) },
  handler: async (ctx, { token }) => {
    const profile = await profileFromToken(ctx, token);
    return profile?.owner ? profile._id : null;
  },
});

const fileValidator = v.object({
  webdlId: v.number(),
  fileId: v.number(),
  name: v.string(),
  size: v.number(),
  addedAt: v.optional(v.number()),
});

// TorBox can save a host's error page as the "file" (archive.org did, as 170 bytes of HTML).
const isVideo = (f: { size: number; mimetype?: string; short_name?: string }) =>
  f.size >= 1024 ** 2 && (/^video\//.test(f.mimetype ?? "") || (!/^text\//.test(f.mimetype ?? "") && /\.(mkv|mp4|webm|mov|avi|m4v|ts)$/i.test(f.short_name ?? "")));

/** Every video in the owner's web downloads that TorBox has finished, newest first. */
export const list = action({
  args: { token: v.string() },
  returns: v.array(fileValidator),
  handler: async (ctx, { token }) => {
    const owner = await ctx.runQuery(internal.myFiles.ownerOf, { token });
    if (!owner) throw new ConvexError({ code: "FORBIDDEN", message: "My files are only for the account's owner" });
    const downloads = await torboxWebDownloads();
    return downloads
      .filter((d) => d.download_finished)
      .flatMap((d) =>
        (d.files ?? []).filter(isVideo).map((f) => ({
          webdlId: d.id,
          fileId: f.id,
          name: f.short_name ?? d.name ?? "Untitled",
          size: f.size,
          addedAt: d.created_at ? Date.parse(d.created_at) : undefined,
        })),
      )
      .sort((a, b) => (b.addedAt ?? 0) - (a.addedAt ?? 0));
  },
});

/**
 * A file's original, for what TorBox's stream can't carry: above 4K its stream times out (a 5.7K VR file did,
 * November 2026). The link carries the account's TorBox key, which the owner accepts for his own files, as Krida for
 * Windows does for its player (convex/desktop.ts); no other profile gets it.
 */
export const link = action({
  args: { token: v.string(), webdlId: v.number(), fileId: v.number() },
  returns: v.string(),
  handler: async (ctx, { token, webdlId, fileId }): Promise<string> => {
    const owner = await ctx.runQuery(internal.myFiles.ownerOf, { token });
    if (!owner) throw new ConvexError({ code: "FORBIDDEN", message: "My files are only for the account's owner" });
    return await webFileLink(webdlId, fileId);
  },
});

/** Makes a profile the owner: `npx convex run myFiles:setOwner '{"name":"Kausthubh"}'`. */
export const setOwner = internalMutation({
  args: { name: v.string(), owner: v.optional(v.boolean()) },
  handler: async (ctx, { name, owner }) => {
    const profile = (await ctx.db.query("profiles").collect()).find((p) => p.name === name);
    if (!profile) throw new ConvexError({ code: "NOT_FOUND", message: `No profile named ${name}` });
    await ctx.db.patch(profile._id, { owner: owner ?? true });
    return profile._id;
  },
});
