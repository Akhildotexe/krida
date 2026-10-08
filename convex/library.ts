import { ConvexError, v } from "convex/values";
import { scoreOf } from "./lib/ratings";
import { paginationOptsValidator, paginationResultValidator } from "convex/server";
import { internalMutation, mutation, query, type MutationCtx } from "./_generated/server";
import { requireProfile } from "./lib/auth";
import { enqueue, listChangePending } from "./simkl";
import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import type { Infer } from "convex/values";
import { viewingStateValidator } from "./schema";
import { syncableStatus } from "./lib/watchStatus";
import { watchedEnough } from "./lib/stats";
import { hiddenBy, unwatchedFor } from "./lib/unwatched";
import { invalidateStats } from "./lib/statsCache";
import { expandEpisodes } from "./lib/simkl";

const statusItemValidator = v.object({ id: v.string(), type: v.union(v.literal("movie"), v.literal("series")),
  name: v.string(), poster: v.optional(v.string()), year: v.optional(v.string()) });

export async function changeStatus(ctx: MutationCtx, me: Doc<"profiles">, item: Infer<typeof statusItemValidator>, state: Doc<"viewing">["state"]) {
  await invalidateStats(ctx, me._id);
  if (!/^tt\d+$|^kitsu:\d+$/.test(item.id)) throw new ConvexError("This title does not have a supported ID yet.");
  const now = Date.now();
  const row = await ctx.db.query("viewing").withIndex("by_title", (q) => q.eq("profileId", me._id).eq("id", item.id)).first();
  const { year: _year, ...display } = item;
  const doc = { profileId: me._id, ...display, state, at: now };
  if (row) await ctx.db.replace(row._id, doc);
  else await ctx.db.insert("viewing", doc);
  const listed = await ctx.db.query("library").withIndex("by_profile_imdb", (q) => q.eq("profileId", me._id).eq("imdbId", item.id)).take(100);
  if (state === "plantowatch") {
    if (!listed.length) await ctx.db.insert("library", { profileId: me._id, imdbId: item.id, type: item.type,
      name: item.name, poster: item.poster, year: item.year, addedAt: now });
  } else for (const entry of listed) await ctx.db.delete(entry._id);
  // Replace unsent title-level choices together. Claimed writes must finish before the new choice.
  const queued = (await Promise.all([`list:${item.id}`, `status:${item.id}`, `watched:${item.id}::`].map((key) =>
    ctx.db.query("syncOutbox").withIndex("by_key", (q) => q.eq("profileId", me._id).eq("key", key)).take(100)))).flat();
  for (const op of queued) {
    if (op.item.id !== item.id || op.inFlight) continue;
    if (["status", "plan", "unplan"].includes(op.op) || op.op === "watched" && op.item.season === undefined)
      await ctx.db.delete(op._id);
  }
  if (syncableStatus(item.type, item.id, state)) {
    if (state === "completed") await enqueue(ctx, me._id, "watched", { ...item, status: "completed" });
    else if (state !== "rewatching") await enqueue(ctx, me._id, "status", { ...item, status: state });
  }
}

export const setStatus = mutation({
  args: { token: v.string(), item: statusItemValidator, state: viewingStateValidator },
  returns: v.null(),
  handler: async (ctx, { token, item, state }) => {
    const me = await requireProfile(ctx, token);
    await changeStatus(ctx, me, item, state);
    const job = me.recsJobId ? await ctx.db.system.get(me.recsJobId) : null;
    if (job?.state.kind !== "pending") {
      const recsJobId = await ctx.scheduler.runAfter(8_000, internal.recs.computeAll, {});
      await ctx.db.patch(me._id, { recsJobId });
    }
    return null;
  },
});

export const statusFor = query({
  args: { token: v.string(), id: v.string() },
  handler: async (ctx, { token, id }) => {
    const me = await requireProfile(ctx, token);
    const local = await ctx.db.query("viewing").withIndex("by_title", (q) => q.eq("profileId", me._id).eq("id", id)).first();
    const tracked = await ctx.db.query("tracked").withIndex("by_profile_id", (q) => q.eq("profileId", me._id).eq("id", id)).first();
    const saved = await ctx.db.query("library").withIndex("by_profile_imdb", (q) => q.eq("profileId", me._id).eq("imdbId", id)).first();
    const progress = await ctx.db.query("progress").withIndex("by_profile_imdb", (q) => q.eq("profileId", me._id).eq("media.imdbId", id)).order("desc").first();
    const connection = await ctx.db.query("connections").withIndex("by_profile", (q) => q.eq("profileId", me._id).eq("provider", "simkl")).first();
    const imported = tracked?.status === "plantowatch" && !saved ? null : tracked?.status;
    const state = local?.state ?? imported ?? (progress && !progress.hidden ? progress.media.type === "movie" && progress.finished ? "completed" : "watching" : saved ? "plantowatch" : null);
    return { state, saved: !!saved, syncError: local?.syncError,
      sync: !connection ? "disconnected" as const : connection.needsReconnect ? "reconnect" as const : connection.writeBack && connection.scope.includes("media:write") ? "on" as const : "off" as const };
  },
});

export const statuses = query({
  args: { token: v.string(), source: v.union(v.literal("krida"), v.literal("simkl")), paginationOpts: paginationOptsValidator },
  returns: paginationResultValidator(v.object({ id: v.string(), state: viewingStateValidator })),
  handler: async (ctx, { token, source, paginationOpts }) => {
    const me = await requireProfile(ctx, token);
    if (source === "krida") {
      const page = await ctx.db.query("viewing").withIndex("by_profile", (q) => q.eq("profileId", me._id)).paginate(paginationOpts);
      return { ...page, page: page.page.map((r) => ({ id: r.id, state: r.state })) };
    }
    const page = await ctx.db.query("tracked").withIndex("by_profile", (q) => q.eq("profileId", me._id)).paginate(paginationOpts);
    return { ...page, page: page.page.map((r) => ({ id: r.id, state: r.status })) };
  },
});

export const list = query({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    const profile = await requireProfile(ctx, token);
    return await ctx.db
      .query("library")
      .withIndex("by_profile", (q) => q.eq("profileId", profile._id))
      .order("desc")
      .collect();
  },
});

/** Titles on my list that someone else saved too: the easy picks when choosing together. */
export const shared = query({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    const me = await requireProfile(ctx, token);
    const others = (await ctx.db.query("profiles").collect()).filter((p) => p._id !== me._id);
    const mine = await ctx.db
      .query("library")
      .withIndex("by_profile", (q) => q.eq("profileId", me._id))
      .order("desc")
      .collect();
    const out = [];
    for (const row of mine) {
      for (const other of others) {
        const theirs = await ctx.db
          .query("library")
          .withIndex("by_profile_imdb", (q) => q.eq("profileId", other._id).eq("imdbId", row.imdbId))
          .first();
        if (theirs) {
          out.push(row);
          break;
        }
      }
    }
    return out;
  },
});

export const has = query({
  args: { token: v.string(), imdbId: v.string() },
  handler: async (ctx, { token, imdbId }) => {
    const profile = await requireProfile(ctx, token);
    const row = await ctx.db
      .query("library")
      .withIndex("by_profile_imdb", (q) => q.eq("profileId", profile._id).eq("imdbId", imdbId))
      .first();
    return row !== null;
  },
});

/** Every id in My list, so each poster can show whether it's saved. */
export const savedIds = query({
  args: { token: v.string(), paginationOpts: paginationOptsValidator },
  returns: paginationResultValidator(v.string()),
  handler: async (ctx, { token, paginationOpts }) => {
    const profile = await requireProfile(ctx, token);
    const rows = await ctx.db
      .query("library")
      .withIndex("by_profile", (q) => q.eq("profileId", profile._id))
      .paginate(paginationOpts);
    return { ...rows, page: rows.page.map((r) => r.imdbId) };
  },
});

export const toggle = mutation({
  args: {
    token: v.string(),
    item: v.object({
      type: v.union(v.literal("movie"), v.literal("series")),
      imdbId: v.string(),
      name: v.string(),
      poster: v.optional(v.string()),
      year: v.optional(v.string()),
    }),
    // Explicit target state, so a double click can't flip it back.
    saved: v.boolean(),
    // Undo puts a title back where it was in My list.
    addedAt: v.optional(v.number()),
  },
  returns: v.union(v.number(), v.null()),
  handler: async (ctx, { token, item, saved, addedAt }) => {
    const profile = await requireProfile(ctx, token);
    const rows = await ctx.db
      .query("library")
      .withIndex("by_profile_imdb", (q) => q.eq("profileId", profile._id).eq("imdbId", item.imdbId))
      .collect();
    const tracked = await ctx.db
      .query("tracked")
      .withIndex("by_profile_id", (q) => q.eq("profileId", profile._id).eq("id", item.imdbId))
      .first();
    const out = { id: item.imdbId, type: item.type, name: item.name, year: item.year };
    if (saved && rows.length === 0) {
      await ctx.db.insert("library", { profileId: profile._id, ...item, addedAt: addedAt ?? Date.now() });
      // On the Simkl watchlist too, unless Simkl already has it somewhere (watched, dropped…). A status
      // or finish in Krida counts even before the next pull brings it back: "plan to watch" would move a
      // watched title back to the watchlist on Simkl.
      const local = await ctx.db.query("viewing").withIndex("by_title", (q) => q.eq("profileId", profile._id).eq("id", item.imdbId)).first();
      const finished = (await ctx.db.query("progress").withIndex("by_profile_imdb", (q) =>
        q.eq("profileId", profile._id).eq("media.imdbId", item.imdbId)).collect()).some((p) => p.finished);
      if (!tracked && (!local || local.state === "plantowatch") && !finished) await enqueue(ctx, profile._id, "plan", out);
    }
    if (!saved && rows.length > 0) {
      for (const r of rows) await ctx.db.delete(r._id);
      const local = await ctx.db.query("viewing").withIndex("by_title", (q) => q.eq("profileId", profile._id).eq("id", item.imdbId)).first();
      const statusOps = await ctx.db.query("syncOutbox").withIndex("by_key", (q) => q.eq("profileId", profile._id).eq("key", `status:${item.imdbId}`)).take(100);
      let plannedWriteClaimed = false;
      for (const op of statusOps) if (op.item.status === "plantowatch") {
        if (op.inFlight) plannedWriteClaimed = true;
        else await ctx.db.delete(op._id);
      }
      if (local?.state === "plantowatch") await ctx.db.delete(local._id);
      // Off the Simkl watchlist too, but only if it's just planned there: nothing watched is touched.
      const listOp = await ctx.db.query("syncOutbox").withIndex("by_key", (q) => q.eq("profileId", profile._id).eq("key", `list:${item.imdbId}`)).first();
      if (tracked?.status === "plantowatch" || listOp || plannedWriteClaimed || local?.state === "plantowatch" && local.syncedAt !== undefined)
        await enqueue(ctx, profile._id, "unplan", out);
    }
    if (saved !== rows.length > 0) await ctx.scheduler.runAfter(15_000, internal.recs.computeAll, {});
    // When it was added, for Undo.
    return !saved && rows.length > 0 ? rows[0].addedAt : null;
  },
});

/** The Simkl watchlist, kept in My list: new planned titles come in, ones that moved on (watched, dropped) leave. */
export const fromSimkl = internalMutation({
  args: {
    profileId: v.id("profiles"),
    expectedConnectedAt: v.optional(v.number()),
    planned: v.array(
      v.object({
        id: v.string(),
        type: v.union(v.literal("movie"), v.literal("series")),
        name: v.string(),
        poster: v.optional(v.string()),
        year: v.optional(v.string()),
        addedAt: v.optional(v.number()),
      }),
    ),
    notPlanned: v.array(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, { profileId, planned, notPlanned, expectedConnectedAt }) => {
    if (expectedConnectedAt !== undefined) {
      const connection = await ctx.db.query("connections")
        .withIndex("by_profile", (q) => q.eq("profileId", profileId).eq("provider", "simkl")).first();
      if (connection?.connectedAt !== expectedConnectedAt) return null;
    }
    const find = async (imdbId: string) =>
      await ctx.db
        .query("library")
        .withIndex("by_profile_imdb", (q) => q.eq("profileId", profileId).eq("imdbId", imdbId))
        .first();
    for (const p of planned) {
      // Krida just changed this entry and Simkl hasn't heard yet: Krida's change wins.
      if (await listChangePending(ctx, profileId, p.id)) continue;
      const existing = await find(p.id);
      if (existing) {
        if (!existing.source) await ctx.db.patch(existing._id, { source: "simkl" });
        continue;
      }
      await ctx.db.insert("library", {
        profileId,
        type: p.type,
        imdbId: p.id,
        name: p.name,
        poster: p.poster,
        year: p.year,
        addedAt: p.addedAt ?? Date.now(),
        source: "simkl",
      });
    }
    for (const id of notPlanned) {
      if (await listChangePending(ctx, profileId, id)) continue;
      const row = await find(id);
      if (row?.source === "simkl") await ctx.db.delete(row._id);
    }
    return null;
  },
});

type Entry = {
  id: string;
  type: "movie" | "series";
  name: string;
  poster?: string;
  year?: string;
  // What the card says under the title.
  note?: string;
  progress?: number;
  at: number;
  // Your score, episodes still to go, and the IMDb id of an anime (for wide artwork).
  rating?: number;
  left?: number;
  imdb?: string;
};


const episode = (s?: number, e?: number) => (s !== undefined && e !== undefined ? `S${s} E${e}` : "");

/**
 * The Library: My list, what you're in the middle of, and what you've watched, from Krida and Simkl
 * together. Krida's own history wins where both know a title.
 */
export const overview = query({
  args: { token: v.string(), separateStatuses: v.optional(v.boolean()) },
  handler: async (ctx, { token, separateStatuses }) => {
    const me = await requireProfile(ctx, token);
    const list = await ctx.db
      .query("library")
      .withIndex("by_profile", (q) => q.eq("profileId", me._id))
      .order("desc")
      .collect();
    const progress = await ctx.db
      .query("progress")
      .withIndex("by_profile_updated", (q) => q.eq("profileId", me._id))
      .order("desc")
      .take(400);
    const unwatched = await unwatchedFor(ctx, me._id);
    const tracked = (await ctx.db
      .query("tracked")
      .withIndex("by_profile", (q) => q.eq("profileId", me._id).eq("source", "simkl"))
      .collect()).filter((t) => t.status === "plantowatch" || !hiddenBy(unwatched, t.id, t.lastWatchedAt));
    const scores = new Map((await ctx.db.query("feedback").withIndex("by_profile", (q) => q.eq("profileId", me._id)).collect())
      .map((f) => [f.id, scoreOf(f)]));
    const scoreFor = (id: string, simkl?: number) => (scores.has(id) ? scores.get(id) ?? undefined : simkl);

    const watching = new Map<string, Entry>();
    const watched = new Map<string, Entry>();
    const rewatching = new Map<string, Entry>();
    const hold = new Map<string, Entry>();
    const dropped = new Map<string, Entry>();
    for (const p of progress) {
      const id = p.media.imdbId;
      if (watching.has(id) || watched.has(id) || p.hidden || hiddenBy(unwatched, id, p.updatedAt)) continue;
      const base = { id, type: p.media.type, name: p.media.name, poster: p.media.poster, year: p.media.year, at: p.updatedAt };
      if (p.media.type === "movie" && p.finished) watched.set(id, { ...base, note: "Watched", rating: scoreFor(id) });
      else
        watching.set(id, {
          ...base,
          note:
            p.media.type === "series"
              ? `${p.finished ? "Finished" : "On"} ${episode(p.media.season, p.media.episode)}`
              : undefined,
          progress: p.finished ? undefined : p.position / Math.max(1, p.duration),
        });
    }
    for (const t of tracked) {
      if ((watching.has(t.id) || watched.has(t.id)) && t.status !== "hold" && t.status !== "dropped") continue;
      const base = {
        id: t.id,
        type: t.type,
        name: t.name,
        poster: t.id.startsWith("tt") ? undefined : t.poster,
        year: t.year,
        at: t.lastWatchedAt ?? t.addedAt ?? 0,
        imdb: t.imdb,
        rating: scoreFor(t.id, t.rating),
      };
      if (t.status === "hold" || t.status === "dropped") {
        watching.delete(t.id);
        watched.delete(t.id);
        (t.status === "hold" ? hold : dropped).set(t.id, { ...base, note: t.status === "hold" ? "On hold" : "Dropped" });
      } else if (t.status === "watching")
        watching.set(t.id, {
          ...base,
          note:
            t.nextEpisode !== undefined
              ? `Next: ${episode(t.nextSeason ?? 1, t.nextEpisode)}`
              : "Watching",
          progress: t.watchedEpisodes && t.totalEpisodes ? t.watchedEpisodes / t.totalEpisodes : undefined,
          left: t.watchedEpisodes && t.totalEpisodes && t.totalEpisodes > t.watchedEpisodes ? t.totalEpisodes - t.watchedEpisodes : undefined,
        });
      else if (t.status === "completed") watched.set(t.id, { ...base, note: base.rating ? `You rated it ${base.rating}/10` : t.year });
    }
    const byRecent = (a: Entry, b: Entry) => b.at - a.at;
    const viewing = (await ctx.db.query("viewing").withIndex("by_profile", (q) => q.eq("profileId", me._id)).collect())
      .filter((view) => view.state === "plantowatch" || !hiddenBy(unwatched, view.id, view.at));
    for (const view of viewing) {
      const current = watching.get(view.id) ?? watched.get(view.id) ?? hold.get(view.id) ?? dropped.get(view.id);
      const rating = scoreFor(view.id, tracked.find((t) => t.id === view.id)?.rating);
      const base = { id: view.id, type: view.type, name: view.name, poster: view.poster, at: view.at, rating: rating ?? undefined };
      const previous = current;
      for (const section of [watching, watched, rewatching, hold, dropped]) section.delete(view.id);
      if (view.state === "completed") {
        watched.set(view.id, { ...base, note: rating ? `You rated it ${rating}/10` : "Watched" });
      } else if (view.state === "watching" || view.state === "rewatching")
        (view.state === "rewatching" ? rewatching : watching).set(view.id, { ...previous, ...base, note: view.state === "rewatching" ? "Rewatching" : "Watching" });
      else if (view.state === "hold" || view.state === "dropped")
        (view.state === "hold" ? hold : dropped).set(view.id, { ...base, note: view.state === "hold" ? "On hold" : "Dropped" });
    }
    return {
      list: list.map((l) => ({
        id: l.imdbId,
        type: l.type,
        name: l.name,
        poster: l.poster,
        year: l.year,
        note: "Plan to watch",
        at: l.addedAt,
      })),
      // Older frontends show these in Watching until the new filters are deployed.
      watching: [...watching.values(), ...(separateStatuses ? [] : [...rewatching.values(), ...hold.values()])].sort(byRecent),
      watched: [...watched.values()].sort(byRecent),
      rewatching: [...rewatching.values()].sort(byRecent),
      hold: [...hold.values()].sort(byRecent),
      dropped: [...dropped.values()].sort(byRecent),
    };
  },
});

const rateItemValidator = v.object({
  id: v.string(), type: v.union(v.literal("movie"), v.literal("series")), name: v.string(),
  poster: v.optional(v.string()), year: v.optional(v.string()), imdb: v.optional(v.string()),
  // recent: finished lately. partway: stopped after enough episodes. import: logged in one go on Simkl.
  group: v.union(v.literal("recent"), v.literal("partway"), v.literal("import")),
  status: v.union(v.literal("completed"), v.literal("watching"), v.literal("hold"), v.literal("dropped")),
  watchedEpisodes: v.optional(v.number()), totalEpisodes: v.optional(v.number()),
  at: v.optional(v.number()), onSimkl: v.boolean(),
});

/**
 * Everything you've watched enough of to have an opinion, without a score yet. One episode of a show
 * doesn't count. History logged in bulk on Simkl gets its own group, since some of it may not be yours.
 */
export const toRate = query({
  args: { token: v.string() },
  returns: v.object({
    items: v.array(rateItemValidator),
    importedOn: v.optional(v.number()),
    // Shows left out because fewer than three episodes were watched.
    tooFew: v.object({ count: v.number(), names: v.array(v.string()) }),
  }),
  handler: async (ctx, { token }) => {
    const me = await requireProfile(ctx, token);
    const unwatched = await unwatchedFor(ctx, me._id);
    const scored = new Map((await ctx.db.query("feedback").withIndex("by_profile", (q) => q.eq("profileId", me._id)).collect())
      .map((f) => [f.id, scoreOf(f)]));
    const tracked = (await ctx.db.query("tracked").withIndex("by_profile", (q) => q.eq("profileId", me._id).eq("source", "simkl")).collect())
      .filter((t) => t.status !== "plantowatch" && !hiddenBy(unwatched, t.id, t.lastWatchedAt));
    const progress = await ctx.db.query("progress").withIndex("by_profile_updated", (q) => q.eq("profileId", me._id)).order("desc").take(400);
    const viewing = await ctx.db.query("viewing").withIndex("by_profile", (q) => q.eq("profileId", me._id)).collect();
    const statuses = new Map(viewing.map((row) => [row.id, row]));
    // Imported counts can lag local playback. Merge episode identities before deciding whether to ask.
    for (const t of tracked) {
      const local = progress.filter((p) => p.media.imdbId === t.id && p.finished && !hiddenBy(unwatched, t.id, p.updatedAt));
      if (local.length) {
        const known = new Set(expandEpisodes(t.watched));
        for (const p of local) if (p.media.episode !== undefined) known.add(`${t.id.startsWith("kitsu:") ? 1 : p.media.season ?? 1}:${p.media.episode}`);
        t.watchedEpisodes = Math.max(t.watchedEpisodes ?? 0, known.size, local.length);
        if (t.type === "movie") t.status = "completed";
        t.lastWatchedAt = Math.max(t.lastWatchedAt ?? 0, ...local.map((p) => p.updatedAt));
      }
      const view = statuses.get(t.id);
      if (view && !hiddenBy(unwatched, t.id, view.at)) {
        t.status = view.state === "rewatching" ? "completed" : view.state;
        if (!t.lastWatchedAt && view.state === "completed") t.lastWatchedAt = view.at;
      }
    }
    // A day with this many titles was a bulk import, not a day of watching.
    const perDay = new Map<string, number>();
    for (const t of tracked) if (t.lastWatchedAt) {
      const day = new Date(t.lastWatchedAt).toISOString().slice(0, 10);
      perDay.set(day, (perDay.get(day) ?? 0) + 1);
    }
    const bulkDays = new Set([...perDay.entries()].filter(([, n]) => n >= 20).map(([day]) => day));
    const unrated = (id: string, simkl?: number) => (scored.has(id) ? scored.get(id) === null : simkl === undefined);
    const items: Infer<typeof rateItemValidator>[] = [];
    const tooFew: string[] = [];
    const seen = new Set<string>();
    for (const t of tracked) {
      seen.add(t.id);
      if (t.status === "plantowatch" || !unrated(t.id, t.rating)) continue;
      if (!watchedEnough(t)) {
        if (t.type === "series") tooFew.push(t.name);
        continue;
      }
      const imported = t.lastWatchedAt !== undefined && bulkDays.has(new Date(t.lastWatchedAt).toISOString().slice(0, 10));
      items.push({
        id: t.id, type: t.type, name: t.name, poster: t.id.startsWith("tt") ? undefined : t.poster, year: t.year, imdb: t.imdb,
        group: imported ? "import" : t.status === "completed" ? "recent" : "partway",
        status: t.status, watchedEpisodes: t.watchedEpisodes, totalEpisodes: t.totalEpisodes, at: t.lastWatchedAt, onSimkl: true,
      });
    }
    // Finished in Krida (or marked finished there) but not on Simkl.
    const local = new Map<string, { media: Doc<"progress">["media"]; episodes: Set<string>; at: number; finished: boolean }>();
    for (const p of progress) {
      if (seen.has(p.media.imdbId) || hiddenBy(unwatched, p.media.imdbId, p.updatedAt)) continue;
      const cur = local.get(p.media.imdbId) ?? { media: p.media, episodes: new Set<string>(), at: p.updatedAt, finished: false };
      if (p.finished) { cur.episodes.add(p.media.videoId); cur.finished = true; }
      local.set(p.media.imdbId, cur);
    }
    for (const view of viewing) {
      if (seen.has(view.id) || view.state !== "completed" || hiddenBy(unwatched, view.id, view.at) || local.has(view.id)) continue;
      local.set(view.id, { media: { type: view.type, imdbId: view.id, videoId: view.id, name: view.name, poster: view.poster }, episodes: new Set(), at: view.at, finished: true });
    }
    for (const [id, l] of local) {
      if (!unrated(id)) continue;
      const view = statuses.get(id);
      if (view?.state === "plantowatch") continue;
      const done = view?.state === "completed" || view?.state === "rewatching";
      const enough = l.media.type === "movie" ? l.finished : done || l.episodes.size >= 3;
      if (!enough) {
        if (l.media.type === "series") tooFew.push(l.media.name);
        continue;
      }
      items.push({ id, type: l.media.type, name: l.media.name, poster: l.media.poster, year: l.media.year, group: l.media.type === "movie" || done ? "recent" : "partway",
        status: l.media.type === "movie" || done ? "completed" : view?.state === "dropped" ? "dropped" : view?.state === "hold" ? "hold" : "watching", watchedEpisodes: l.media.type === "series" ? l.episodes.size || undefined : undefined, at: l.at, onSimkl: false });
    }
    items.sort((a, b) => (b.at ?? 0) - (a.at ?? 0));
    const days = [...bulkDays].sort();
    return { items, importedOn: days.length ? Date.parse(days[0]) : undefined, tooFew: { count: tooFew.length, names: tooFew.slice(0, 3) } };
  },
});

const unwatchItemValidator = v.object({ id: v.string(), type: v.union(v.literal("movie"), v.literal("series")),
  name: v.string(), year: v.optional(v.string()) });

export const unwatchWarnings = query({
  args: { token: v.string() },
  returns: v.array(v.object({ ...unwatchItemValidator.fields, error: v.string() })),
  handler: async (ctx, { token }) => {
    const me = await requireProfile(ctx, token);
    const rows = await ctx.db.query("unwatched").withIndex("by_title", (q) => q.eq("profileId", me._id)).take(2000);
    return rows.filter((r) => r.syncError).map((r) => ({ id: r.id, type: r.type, name: r.name, error: r.syncError! }));
  },
});

async function refreshPicks(ctx: MutationCtx, me: Doc<"profiles">) {
  await invalidateStats(ctx, me._id);
  const job = me.recsJobId ? await ctx.db.system.get(me.recsJobId) : null;
  if (job?.state.kind !== "pending") {
    const recsJobId = await ctx.scheduler.runAfter(8_000, internal.recs.computeAll, {});
    await ctx.db.patch(me._id, { recsJobId });
  }
}

/** "I didn't watch this": out of Watched, stats, ratings and picks, and out of Simkl's history if write-back is on. */
export const markUnwatched = mutation({
  args: { token: v.string(), item: unwatchItemValidator },
  returns: v.null(),
  handler: async (ctx, { token, item }) => {
    const me = await requireProfile(ctx, token);
    if (!/^tt\d+$|^kitsu:\d+$/.test(item.id)) throw new ConvexError("This title does not have a supported ID yet.");
    const row = await ctx.db.query("unwatched").withIndex("by_title", (q) => q.eq("profileId", me._id).eq("id", item.id)).first();
    const doc = { profileId: me._id, id: item.id, type: item.type, name: item.name, at: Date.now() };
    if (row) await ctx.db.replace(row._id, doc);
    else await ctx.db.insert("unwatched", doc);
    const tracked = await ctx.db.query("tracked").withIndex("by_profile_id", (q) => q.eq("profileId", me._id).eq("id", item.id)).first();
    if (tracked && tracked.status !== "plantowatch") await enqueue(ctx, me._id, "unwatch", item);
    await refreshPicks(ctx, me);
    return null;
  },
});

/** Undo for "I didn't watch this". Says whether Simkl had already been told. */
export const restoreWatched = mutation({
  args: { token: v.string(), id: v.string() },
  returns: v.union(v.literal("restored"), v.literal("simkl")),
  handler: async (ctx, { token, id }) => {
    const me = await requireProfile(ctx, token);
    const row = await ctx.db.query("unwatched").withIndex("by_title", (q) => q.eq("profileId", me._id).eq("id", id)).first();
    if (row) await ctx.db.delete(row._id);
    const op = await ctx.db.query("syncOutbox").withIndex("by_key", (q) => q.eq("profileId", me._id).eq("key", `unwatch:${id}`)).first();
    if (op && !op.inFlight) await ctx.db.delete(op._id);
    await refreshPicks(ctx, me);
    return op?.inFlight || row?.sent ? "simkl" : "restored";
  },
});
