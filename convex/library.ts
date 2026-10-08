import { ConvexError, v } from "convex/values";
import { scoreOf } from "./lib/ratings";
import { paginationOptsValidator, paginationResultValidator } from "convex/server";
import { internalMutation, mutation, query, type MutationCtx } from "./_generated/server";
import { requireProfile } from "./lib/auth";
import { enqueue, isStatusChoice, listChangePending, statusOffWatchlist } from "./simkl";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { Infer } from "convex/values";
import { trackedStatusValidator, viewingStateValidator } from "./schema";
import { syncableStatus, titleStatus, watchStatusOf, type WatchStatus } from "./lib/watchStatus";

const statusItemValidator = v.object({ id: v.string(), type: v.union(v.literal("movie"), v.literal("series")),
  name: v.string(), poster: v.optional(v.string()), year: v.optional(v.string()) });
type StatusItem = Infer<typeof statusItemValidator>;

async function writeViewing(ctx: MutationCtx, profileId: Id<"profiles">, item: StatusItem, state: WatchStatus) {
  const row = await ctx.db.query("viewing").withIndex("by_title", (q) => q.eq("profileId", profileId).eq("id", item.id)).first();
  const { year: _year, ...display } = item;
  const doc = { profileId, ...display, state, at: Date.now() };
  if (row) await ctx.db.replace(row._id, doc);
  else await ctx.db.insert("viewing", doc);
}

/** The one write path for a watch status: the menu, My list, the rating editor and playback all come here. */
export async function changeStatus(ctx: MutationCtx, me: Doc<"profiles">, item: StatusItem, state: WatchStatus, addedAt?: number) {
  await writeViewing(ctx, me._id, item, state);
  // Simkl can't store this one, so My list and anything waiting for Simkl stay as they are.
  if (!syncableStatus(item.type, item.id, state)) return;
  const listed = await ctx.db.query("library").withIndex("by_profile_imdb", (q) => q.eq("profileId", me._id).eq("imdbId", item.id)).take(100);
  if (state === "plantowatch") {
    if (!listed.length) await ctx.db.insert("library", { profileId: me._id, imdbId: item.id, type: item.type,
      name: item.name, poster: item.poster, year: item.year, addedAt: addedAt ?? Date.now() });
  } else for (const entry of listed) await ctx.db.delete(entry._id);
  // Replace unsent title-level choices together. Claimed writes must finish before the new choice.
  const queued = (await Promise.all([`list:${item.id}`, `status:${item.id}`, `watched:${item.id}::`].map((key) =>
    ctx.db.query("syncOutbox").withIndex("by_key", (q) => q.eq("profileId", me._id).eq("key", key)).take(100)))).flat();
  for (const op of queued) if (op.item.id === item.id && !op.inFlight && isStatusChoice(op)) await ctx.db.delete(op._id);
  if (state === "completed") await enqueue(ctx, me._id, "watched", { ...item, status: "completed" });
  else await enqueue(ctx, me._id, "status", { ...item, status: state });
}

export const setStatus = mutation({
  args: { token: v.string(), item: statusItemValidator, state: viewingStateValidator },
  returns: v.null(),
  handler: async (ctx, { token, item, state }) => {
    const me = await requireProfile(ctx, token);
    if (!/^tt\d+$|^kitsu:\d+$/.test(item.id)) throw new ConvexError("This title does not have a supported ID yet.");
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
    const { local, saved, status } = await titleStatus(ctx, me._id, id);
    const connection = await ctx.db.query("connections").withIndex("by_profile", (q) => q.eq("profileId", me._id).eq("provider", "simkl")).first();
    return { state: status, saved: !!saved, syncError: local?.syncError,
      sync: !connection ? "disconnected" as const : connection.needsReconnect ? "reconnect" as const : connection.writeBack && connection.scope.includes("media:write") ? "on" as const : "off" as const };
  },
});

/**
 * What every poster needs about this profile, in one subscription without episode lists: the inputs
 * to its status (playback comes from progress.started), whether it's in My list, and its score.
 */
export const mine = query({
  args: { token: v.string() },
  returns: v.array(v.object({ id: v.string(), local: v.optional(viewingStateValidator), tracked: v.optional(trackedStatusValidator),
    saved: v.optional(v.boolean()), rating: v.optional(v.number()) })),
  handler: async (ctx, { token }) => {
    const me = await requireProfile(ctx, token);
    type Row = { id: string; local?: WatchStatus; tracked?: Doc<"tracked">["status"]; saved?: boolean; rating?: number };
    const rows = new Map<string, Row>();
    const row = (id: string) => rows.get(id) ?? rows.set(id, { id }).get(id)!;
    for (const t of await ctx.db.query("tracked").withIndex("by_profile", (q) => q.eq("profileId", me._id).eq("source", "simkl")).collect()) {
      row(t.id).tracked = t.status;
      if (t.rating !== undefined) row(t.id).rating = t.rating;
    }
    for (const view of await ctx.db.query("viewing").withIndex("by_profile", (q) => q.eq("profileId", me._id)).collect())
      row(view.id).local = view.state;
    for (const entry of await ctx.db.query("library").withIndex("by_profile", (q) => q.eq("profileId", me._id)).collect())
      row(entry.imdbId).saved = true;
    // A Krida score, or a cleared one, overrides the imported score.
    for (const f of await ctx.db.query("feedback").withIndex("by_profile", (q) => q.eq("profileId", me._id)).collect()) {
      const score = scoreOf(f);
      if (score === null) delete row(f.id).rating;
      else row(f.id).rating = score;
    }
    return [...rows.values()];
  },
});

/** Older clients page through these. */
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
    const title = { id: item.imdbId, type: item.type, name: item.name, poster: item.poster, year: item.year };
    // Unwatched titles use the same Plan to watch path as the status menu.
    if (saved && rows.length === 0) {
      const previous = await statusOffWatchlist(ctx, profile._id, title);
      const { status } = await titleStatus(ctx, profile._id, title.id);
      // My list can also bookmark something already watched, without planning it again on Simkl.
      // Watching a movie is local-only, so the Simkl destination alone cannot identify an active watch.
      if (previous === "completed" || previous === "watching" || status === "watching" || status === "rewatching")
        await ctx.db.insert("library", { profileId: profile._id, ...item, addedAt: addedAt ?? Date.now() });
      else await changeStatus(ctx, profile, title, "plantowatch", addedAt);
    }
    if (!saved && rows.length > 0) {
      for (const r of rows) await ctx.db.delete(r._id);
      const local = await ctx.db.query("viewing").withIndex("by_title", (q) => q.eq("profileId", profile._id).eq("id", item.imdbId)).first();
      const tracked = await ctx.db.query("tracked").withIndex("by_profile_id", (q) => q.eq("profileId", profile._id).eq("id", item.imdbId)).first();
      // Simkl has it planned, or may have once a claimed write lands.
      let planned = tracked?.status === "plantowatch" || local?.state === "plantowatch" && local.syncedAt !== undefined;
      const queued = (await Promise.all([`list:${item.imdbId}`, `status:${item.imdbId}`].map((key) =>
        ctx.db.query("syncOutbox").withIndex("by_key", (q) => q.eq("profileId", profile._id).eq("key", key)).take(100)))).flat();
      for (const op of queued) if (op.op === "plan" || op.op === "unplan" || op.item.status === "plantowatch") {
        if (!op.inFlight) await ctx.db.delete(op._id);
        else if (op.op !== "unplan") planned = true;
      }
      if (local?.state === "plantowatch") await ctx.db.delete(local._id);
      if (planned) {
        const back = await statusOffWatchlist(ctx, profile._id, title);
        const out = { id: title.id, type: title.type, name: title.name, year: title.year };
        if (back === null) await enqueue(ctx, profile._id, "unplan", out);
        else {
          // Watched before: it goes back where it was on Simkl, plays and all.
          await writeViewing(ctx, profile._id, title, back);
          await enqueue(ctx, profile._id, "status", { ...out, status: back });
        }
      }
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

/**
 * One-off cleanup: scores used to write a status row of their own (e.g. Watching) that no Simkl pull
 * could replace. Those rows carry the score's own timestamp, were never synced and have nothing
 * waiting to be sent. A rated movie's Watched is kept: scoring a movie still means you saw it.
 * Runs page by page across every profile; `dryRun` only logs what it would remove.
 */
export const dropRatingOnlyViewing = internalMutation({
  args: { cursor: v.optional(v.union(v.string(), v.null())), dryRun: v.optional(v.boolean()) },
  returns: v.object({ removed: v.array(v.string()), isDone: v.boolean() }),
  handler: async (ctx, { cursor, dryRun = true }) => {
    const page = await ctx.db.query("viewing").paginate({ cursor: cursor ?? null, numItems: 100 });
    const removed: string[] = [];
    for (const row of page.page) {
      if (row.syncedAt !== undefined || row.syncError !== undefined || row.state === "rewatching") continue;
      if (row.type === "movie" && row.state === "completed") continue;
      const sameWrite = (await ctx.db.query("feedback").withIndex("by_profile_id", (q) => q.eq("profileId", row.profileId).eq("id", row.id)).first())?.at === row.at ||
        (await ctx.db.query("partRatings").withIndex("by_title", (q) => q.eq("profileId", row.profileId).eq("id", row.id)).collect()).some((r) => r.at === row.at);
      if (!sameWrite) continue;
      const waiting = await Promise.all([`list:${row.id}`, `status:${row.id}`, `watched:${row.id}::`].map((key) =>
        ctx.db.query("syncOutbox").withIndex("by_key", (q) => q.eq("profileId", row.profileId).eq("key", key)).first()));
      if (waiting.some(Boolean)) continue;
      removed.push(`${row.profileId}:${row.id}:${row.state}`);
      if (!dryRun) await ctx.db.delete(row._id);
    }
    console.log(dryRun ? "would remove" : "removed", removed);
    if (!page.isDone) await ctx.scheduler.runAfter(0, internal.library.dropRatingOnlyViewing, { cursor: page.continueCursor, dryRun });
    return { removed, isDone: page.isDone };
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
    const tracked = new Map((await ctx.db
      .query("tracked")
      .withIndex("by_profile", (q) => q.eq("profileId", me._id).eq("source", "simkl"))
      .collect()).map((t) => [t.id, t]));
    const viewing = new Map((await ctx.db.query("viewing").withIndex("by_profile", (q) => q.eq("profileId", me._id)).collect())
      .map((view) => [view.id, view]));
    const feedback = new Map((await ctx.db.query("feedback").withIndex("by_profile", (q) => q.eq("profileId", me._id)).collect())
      .map((f) => [f.id, f]));
    const latest = new Map<string, Doc<"progress">>();
    for (const p of progress) if (!latest.has(p.media.imdbId)) latest.set(p.media.imdbId, p);
    const saved = new Set(list.map((l) => l.imdbId));

    const sections = { watching: new Map<string, Entry>(), completed: new Map<string, Entry>(), rewatching: new Map<string, Entry>(),
      hold: new Map<string, Entry>(), dropped: new Map<string, Entry>() };
    for (const id of new Set([...latest.keys(), ...tracked.keys(), ...viewing.keys()])) {
      const p = latest.get(id);
      const t = tracked.get(id);
      const view = viewing.get(id);
      const played = p && !p.hidden ? p : undefined;
      const status = watchStatusOf({ local: view?.state, tracked: t?.status, saved: saved.has(id),
        played: played ? { type: played.media.type, finished: played.finished } : null });
      // My list comes from the list itself.
      if (!status || status === "plantowatch") continue;
      const f = feedback.get(id);
      const rating = f ? scoreOf(f) : t?.rating;
      const entry: Entry = {
        id,
        type: view?.type ?? p?.media.type ?? t!.type,
        name: view?.name ?? p?.media.name ?? t!.name,
        poster: view?.poster ?? p?.media.poster ?? (t && !t.id.startsWith("tt") ? t.poster : undefined),
        year: p?.media.year ?? t?.year,
        at: view?.at ?? played?.updatedAt ?? t?.lastWatchedAt ?? t?.addedAt ?? 0,
        progress: played && !played.finished ? played.position / Math.max(1, played.duration)
          : status === "watching" && t?.watchedEpisodes && t.totalEpisodes ? t.watchedEpisodes / t.totalEpisodes : undefined,
      };
      entry.note = status === "completed" ? rating ? `You rated it ${rating}/10` : "Watched"
        : status === "hold" ? "On hold" : status === "dropped" ? "Dropped" : status === "rewatching" ? "Rewatching"
          : played?.media.type === "series" ? `${played.finished ? "Finished" : "On"} ${episode(played.media.season, played.media.episode)}`
            : t?.nextEpisode !== undefined ? `Next: ${episode(t.nextSeason ?? 1, t.nextEpisode)}` : played ? undefined : "Watching";
      sections[status].set(id, entry);
    }
    const { watching, completed: watched, rewatching, hold, dropped } = sections;
    const byRecent = (a: Entry, b: Entry) => b.at - a.at;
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
