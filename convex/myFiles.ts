import { ConvexError, v } from "convex/values";
import { action, internalAction, internalQuery } from "./_generated/server";
import { internal } from "./_generated/api";
import { internalMutation } from "./functions";
import { profileFromToken } from "./lib/auth";
import { addWebDownload, torboxWebDownload, torboxWebDownloads, webFileLink } from "./lib/providers";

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

/**
 * Whether a file TorBox holds is a video. TorBox can save a host's error page as the "file" (archive.org's was 170
 * bytes of HTML); a short clip can be under a megabyte, so one TorBox calls a video counts from 10 kB, and one named
 * like a video only from a megabyte.
 */
export const isVideo = (f: { size: number; mimetype?: string; short_name?: string }) =>
  /^video\//.test(f.mimetype ?? "")
    ? f.size >= 10_000
    : f.size >= 1024 ** 2 && !/^text\//.test(f.mimetype ?? "") && /\.(mkv|mp4|webm|mov|avi|m4v|ts)$/i.test(f.short_name ?? "");

const notOwner = () => new ConvexError({ code: "FORBIDDEN", message: "My files are only for the account's owner" });

/**
 * The owner's files: every video in the account's web downloads that TorBox has finished, newest first, and what it's
 * still fetching (`coming`, with how far along).
 */
export const list = action({
  args: { token: v.string() },
  returns: v.object({
    files: v.array(fileValidator),
    coming: v.array(v.object({ webdlId: v.number(), name: v.string(), progress: v.number() })),
  }),
  handler: async (ctx, { token }) => {
    const owner = await ctx.runQuery(internal.myFiles.ownerOf, { token });
    if (!owner) throw notOwner();
    const downloads = await torboxWebDownloads();
    const coming = downloads
      .filter((d) => !d.download_finished && !/fail|error/i.test(d.download_state ?? ""))
      .map((d) => ({ webdlId: d.id, name: d.name ?? "Untitled", progress: Math.max(0, Math.min(1, Number(d.progress) || 0)) }));
    const files = downloads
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
    return { files, coming };
  },
});

/**
 * Adds a file to My files from a link TorBox fetches itself. The page uploads a file from the owner's computer to
 * GoFile first and passes GoFile's link with `gofile`, whose copy cleanUp deletes once TorBox has the file.
 */
export const add = action({
  args: {
    token: v.string(),
    link: v.string(),
    name: v.optional(v.string()),
    gofile: v.optional(v.object({ folder: v.string(), token: v.string() })),
  },
  returns: v.number(),
  handler: async (ctx, { token, link, name, gofile }): Promise<number> => {
    const owner = await ctx.runQuery(internal.myFiles.ownerOf, { token });
    if (!owner) throw notOwner();
    const webdlId = await addWebDownload(link, name).catch((error: unknown) => {
      const detail = error instanceof Error ? error.message.replace(/^TorBox: /, "") : "";
      throw new ConvexError({
        code: "TORBOX",
        message: /per \d+ hour|rate/i.test(detail) ? "TorBox takes 60 new files an hour. Try again in a few minutes." : `TorBox wouldn’t take it: ${detail}`,
      });
    });
    if (gofile) {
      const id = await ctx.runMutation(internal.myFiles.recordUpload, { webdlId, gofileFolder: gofile.folder, gofileToken: gofile.token });
      await ctx.scheduler.runAfter(CLEAN_UP_EVERY, internal.myFiles.cleanUp, { id });
    }
    return webdlId;
  },
});

const CLEAN_UP_EVERY = 10 * 60_000;
const CLEAN_UP_FOR = 2 * 24 * 60 * 60_000;

export const recordUpload = internalMutation({
  args: { webdlId: v.number(), gofileFolder: v.string(), gofileToken: v.string() },
  handler: (ctx, args) => ctx.db.insert("myFileUploads", { ...args, addedAt: Date.now() }),
});

export const uploadOf = internalQuery({
  args: { id: v.id("myFileUploads") },
  handler: (ctx, { id }) => ctx.db.get(id),
});

export const forgetUpload = internalMutation({
  args: { id: v.id("myFileUploads") },
  handler: (ctx, { id }) => ctx.db.delete(id),
});

/**
 * Deletes an upload's GoFile copy once TorBox has the file (or no longer has the download, or two days have passed);
 * until then it looks again every 10 minutes.
 */
export const cleanUp = internalAction({
  args: { id: v.id("myFileUploads") },
  handler: async (ctx, { id }) => {
    const upload = await ctx.runQuery(internal.myFiles.uploadOf, { id });
    if (!upload) return;
    const web = await torboxWebDownload(upload.webdlId).catch(() => "unknown" as const);
    const done = web === undefined || (web !== "unknown" && (web.download_finished || /fail|error/i.test(web.download_state ?? "")));
    if (!done && Date.now() - upload.addedAt < CLEAN_UP_FOR) {
      await ctx.scheduler.runAfter(CLEAN_UP_EVERY, internal.myFiles.cleanUp, { id });
      return;
    }
    await fetch("https://api.gofile.io/contents", {
      method: "DELETE",
      headers: { authorization: `Bearer ${upload.gofileToken}`, "content-type": "application/json" },
      body: JSON.stringify({ contentsId: upload.gofileFolder }),
    }).catch(() => null);
    await ctx.runMutation(internal.myFiles.forgetUpload, { id });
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
    if (!owner) throw notOwner();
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
