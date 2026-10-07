import { v } from "convex/values";
import { internalAction, internalMutation, internalQuery } from "./_generated/server";
import { internal } from "./_generated/api";
import { createStream, resolveToTorbox, SourceError, type RawSource } from "./lib/providers";
import { parseSource } from "./lib/parse";
import { loadSources } from "./sources";

const AUTO_TRIES = 4;
const COMFORTABLE_SIZE = 40e9;

/** The addon list is already sorted by the user's own preferences. Keep that order, but try cached,
 * reasonably sized files first so "Play" starts quickly. */
function autoCandidates(items: RawSource[]) {
  const ranked = items.slice(0, 40).map((item, index) => {
    const info = parseSource(item.name, item.description, item.filename, item.size);
    const penalty = (info.cached ? 0 : 2) + ((info.size ?? 0) > COMFORTABLE_SIZE ? 1 : 0);
    return { index, penalty };
  });
  return ranked
    .sort((a, b) => a.penalty - b.penalty || a.index - b.index)
    .slice(0, AUTO_TRIES)
    .map((r) => r.index);
}

export const prepare = internalAction({
  args: {
    roomId: v.id("rooms"),
    jobId: v.number(),
    index: v.optional(v.number()),
    startAt: v.number(),
  },
  handler: async (ctx, { roomId, jobId, index }) => {
    const room = await ctx.runQuery(internal.rooms.getInternal, { roomId });
    if (!room || room.jobId !== jobId) return;
    const step = async (text: string) => {
      const current = await ctx.runMutation(internal.rooms.setStep, { roomId, jobId, step: text });
      if (!current) throw new Superseded();
    };

    try {
      await step("Finding sources…");
      const items = await loadSources(ctx, room.media.type, room.media.videoId);
      if (items.length === 0) throw new SourceError("No sources found for this title yet.");
      const candidates = index !== undefined ? [index] : autoCandidates(items);

      let lastError: unknown;
      for (const i of candidates) {
        const item = items[i];
        if (!item) continue;
        try {
          await step("Adding to TorBox…");
          const { torrentId, fileId, hash } = await resolveToTorbox(item);
          await step("Starting stream…");
          const stream = await createStream(torrentId, fileId);
          const streamId = await ctx.runMutation(internal.engine.insertStream, {
            torrentId,
            fileId,
            ...stream,
            hash: stream.hash ?? hash,
          });
          const info = parseSource(item.name, item.description, item.filename, item.size);
          await ctx.runMutation(internal.rooms.setReady, {
            roomId,
            jobId,
            streamId,
            sourceIndex: i,
            source: {
              addon: info.addon,
              resolution: info.resolution,
              quality: info.quality,
              size: info.size,
              filename: info.filename,
            },
          });
          return;
        } catch (error) {
          if (error instanceof Superseded) throw error;
          lastError = error;
          console.warn(`source ${i} failed`, error instanceof Error ? error.message : error);
        }
      }
      throw lastError ?? new SourceError("No source worked.");
    } catch (error) {
      if (error instanceof Superseded) return;
      console.error("prepare failed", error);
      const message =
        error instanceof SourceError
          ? error.message
          : "Something went wrong starting this stream. Try another source.";
      await ctx.runMutation(internal.rooms.setError, { roomId, jobId, error: message });
    }
  },
});

class Superseded extends Error {}

const audioValidator = v.object({
  language: v.optional(v.string()),
  title: v.optional(v.string()),
  codec: v.optional(v.string()),
  channels: v.optional(v.number()),
});

export const insertStream = internalMutation({
  args: {
    torrentId: v.number(),
    fileId: v.number(),
    hash: v.optional(v.string()),
    presignedToken: v.string(),
    domain: v.string(),
    duration: v.optional(v.number()),
    width: v.optional(v.number()),
    height: v.optional(v.number()),
    videoCodec: v.optional(v.string()),
    size: v.optional(v.number()),
    osHash: v.optional(v.string()),
    audios: v.array(audioValidator),
  },
  handler: async (ctx, args) => await ctx.db.insert("streams", { ...args, createdAt: Date.now() }),
});

export const getStream = internalQuery({
  args: { streamId: v.id("streams") },
  handler: async (ctx, { streamId }) => await ctx.db.get(streamId),
});

export const patchStream = internalMutation({
  args: { streamId: v.id("streams"), presignedToken: v.string(), domain: v.string() },
  handler: async (ctx, { streamId, presignedToken, domain }) => {
    await ctx.db.patch(streamId, { presignedToken, domain });
  },
});
