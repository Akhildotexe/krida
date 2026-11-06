import { ConvexError, v } from "convex/values";
import { action, internalAction, internalQuery } from "./_generated/server";
import { internal } from "./_generated/api";
import { internalMutation, mutation } from "./functions";
import { profileFromToken } from "./lib/auth";
import { addWebDownload, removeWebDownload, torboxWebDownload, torboxWebDownloads, webFileLink } from "./lib/providers";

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
  /** A frame of it, once the owner's browser has grabbed one, and which way it was made. */
  thumb: v.optional(v.string()),
  thumbVersion: v.optional(v.number()),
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

type Listing = {
  files: { webdlId: number; fileId: number; name: string; size: number; addedAt?: number; thumb?: string; thumbVersion?: number }[];
  coming: { webdlId: number; name: string; progress: number }[];
};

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
  // Typed by hand: it calls myFiles.thumbs, in this file, which TypeScript can't infer through.
  handler: async (ctx, { token }): Promise<Listing> => {
    const owner = await ctx.runQuery(internal.myFiles.ownerOf, { token });
    if (!owner) throw notOwner();
    const [downloads, thumbs, hidden] = await Promise.all([
      torboxWebDownloads(),
      ctx.runQuery(internal.myFiles.thumbs, {}),
      ctx.runQuery(internal.myFiles.hidden, {}),
    ]);
    const isHidden = new Set(hidden.map((h) => `${h.webdlId}.${h.fileId}`));
    const thumbOf = new Map(thumbs.map((t) => [`${t.webdlId}.${t.fileId}`, t]));
    const coming = downloads
      .filter((d) => !d.download_finished && !/fail|error/i.test(d.download_state ?? ""))
      .map((d) => ({ webdlId: d.id, name: d.name ?? "Untitled", progress: Math.max(0, Math.min(1, Number(d.progress) || 0)) }));
    const all = downloads
      .filter((d) => d.download_finished)
      .flatMap((d) =>
        (d.files ?? []).filter(isVideo).map((f) => ({
          webdlId: d.id,
          fileId: f.id,
          name: f.short_name ?? d.name ?? "Untitled",
          size: f.size,
          addedAt: d.created_at ? Date.parse(d.created_at) : undefined,
          thumb: thumbOf.get(`${d.id}.${f.id}`)?.url,
          thumbVersion: thumbOf.get(`${d.id}.${f.id}`)?.version,
        })),
      )
      .filter((f) => !isHidden.has(`${f.webdlId}.${f.fileId}`));
    // The same file twice (a folder uploaded again holds files already here): the one that came first is kept.
    const seen = new Set<string>();
    const files = all
      .sort((a, b) => (a.addedAt ?? 0) - (b.addedAt ?? 0) || a.webdlId - b.webdlId)
      .filter((f) => !seen.has(`${f.name}|${f.size}`) && seen.add(`${f.name}|${f.size}`))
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

export const hidden = internalQuery({
  args: {},
  returns: v.array(v.object({ webdlId: v.number(), fileId: v.number() })),
  handler: async (ctx) => (await ctx.db.query("myFileHidden").collect()).map(({ webdlId, fileId }) => ({ webdlId, fileId })),
});

export const hide = internalMutation({
  args: { webdlId: v.number(), fileId: v.number() },
  handler: (ctx, args) => ctx.db.insert("myFileHidden", args),
});

/**
 * Removes a file from My files: a download that's only this file is deleted from TorBox; one of several in a folder's
 * download (which TorBox can't delete alone) is hidden instead, until the last one goes and takes the download with it.
 */
export const remove = action({
  args: { token: v.string(), webdlId: v.number(), fileId: v.number() },
  returns: v.union(v.literal("deleted"), v.literal("hidden")),
  handler: async (ctx, { token, webdlId, fileId }): Promise<"deleted" | "hidden"> => {
    const owner = await ctx.runQuery(internal.myFiles.ownerOf, { token });
    if (!owner) throw notOwner();
    const [web, hidden] = await Promise.all([torboxWebDownload(webdlId), ctx.runQuery(internal.myFiles.hidden, {})]);
    const gone = new Set(hidden.filter((h) => h.webdlId === webdlId).map((h) => h.fileId));
    const others = (web?.files ?? []).filter((f) => f.id !== fileId && !gone.has(f.id) && isVideo(f));
    if (others.length) {
      await ctx.runMutation(internal.myFiles.hide, { webdlId, fileId });
      return "hidden";
    }
    await removeWebDownload(webdlId);
    return "deleted";
  },
});

/** Every file's picture: a few hundred rows at most, read only by the owner's list. */
export const thumbs = internalQuery({
  args: {},
  returns: v.array(v.object({ webdlId: v.number(), fileId: v.number(), url: v.string(), version: v.optional(v.number()) })),
  handler: async (ctx) => {
    const rows = await ctx.db.query("myFileThumbs").collect();
    const urls = await Promise.all(rows.map((r) => ctx.storage.getUrl(r.storageId)));
    return rows.flatMap((r, i) => (urls[i] ? [{ webdlId: r.webdlId, fileId: r.fileId, url: urls[i], version: r.version }] : []));
  },
});

/** Where the owner's browser uploads a file's picture before saveThumb. */
export const thumbUploadUrl = mutation({
  args: { token: v.string() },
  returns: v.string(),
  handler: async (ctx, { token }) => {
    if (!(await profileFromToken(ctx, token))?.owner) throw notOwner();
    return await ctx.storage.generateUploadUrl();
  },
});

/** Keeps a file's picture, replacing one it had. */
export const saveThumb = mutation({
  args: { token: v.string(), webdlId: v.number(), fileId: v.number(), storageId: v.id("_storage"), version: v.optional(v.number()) },
  returns: v.null(),
  handler: async (ctx, { token, webdlId, fileId, storageId, version }) => {
    if (!(await profileFromToken(ctx, token))?.owner) throw notOwner();
    const old = await ctx.db.query("myFileThumbs").withIndex("by_file", (q) => q.eq("webdlId", webdlId).eq("fileId", fileId)).unique();
    if (old) {
      await ctx.storage.delete(old.storageId);
      await ctx.db.patch(old._id, { storageId, version });
    } else await ctx.db.insert("myFileThumbs", { webdlId, fileId, storageId, version });
    return null;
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
