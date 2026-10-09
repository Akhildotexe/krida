import { bookRecs } from "./lib/recsJob";
import { ConvexError, v } from "convex/values";
import { scoreOf } from "./lib/ratings";
import { paginationOptsValidator, paginationResultValidator } from "convex/server";
import { internalMutation, mutation, query, type MutationCtx } from "./_generated/server";
import { requireProfile } from "./lib/auth";
import { enqueue, isStatusChoice, listChangePending, statusOffWatchlist } from "./simkl";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { Infer } from "convex/values";
import { watchedEnough } from "./lib/stats";
import { hiddenBy, unwatchedFor } from "./lib/unwatched";
import { invalidateStats } from "./lib/statsCache";
import { expandEpisodes } from "./lib/simkl";
import { trackedStatusValidator, viewingStateValidator } from "./schema";
import { simklListFor, syncableStatus, titleStatus, watchStatusOf, type WatchStatus } from "./lib/watchStatus";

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
  await invalidateStats(ctx, me._id);
  await writeViewing(ctx, me._id, item, state);
  // When Simkl has no list for this status, My list stays as it is and follows Simkl's nearest list.
  const syncable = syncableStatus(item.type, item.id, state);
  if (syncable) {
    const listed = await ctx.db.query("library").withIndex("by_profile_imdb", (q) => q.eq("profileId", me._id).eq("imdbId", item.id)).take(100);
    if (state === "plantowatch") {
      if (!listed.length) await ctx.db.insert("library", { profileId: me._id, imdbId: item.id, type: item.type,
        name: item.name, poster: item.poster, year: item.year, addedAt: addedAt ?? Date.now() });
    } else for (const entry of listed) await ctx.db.delete(entry._id);
  }
  // Replace unsent title-level choices together. Claimed writes must finish before the new choice.
  const queued = (await Promise.all([`list:${item.id}`, `status:${item.id}`, `watched:${item.id}::`, `unwatch:${item.id}`].map((key) =>
    ctx.db.query("syncOutbox").withIndex("by_key", (q) => q.eq("profileId", me._id).eq("key", key)).take(100)))).flat();
  for (const op of queued) if (op.item.id === item.id && !op.inFlight && isStatusChoice(op)) await ctx.db.delete(op._id);
  if (!syncable) {
    // Simkl hears the nearest list it has, and nothing when it already has that one (unless a change
    // already on its way would move it off).
    const tracked = await ctx.db.query("tracked").withIndex("by_profile_id", (q) => q.eq("profileId", me._id).eq("id", item.id)).first();
    const list = simklListFor(item.type, item.id, state, tracked?.status);
    const sending = queued.some((op) => op.item.id === item.id && op.inFlight && isStatusChoice(op));
    if (tracked?.status !== list || sending) await enqueue(ctx, me._id, "status", { ...item, status: list });
  } else if (state === "completed") await enqueue(ctx, me._id, "watched", { ...item, status: "completed" });
  else await enqueue(ctx, me._id, "status", { ...item, status: state });
}

export const setStatus = mutation({
  args: { token: v.string(), item: statusItemValidator, state: viewingStateValidator },
  returns: v.null(),
  handler: async (ctx, { token, item, state }) => {
    const me = await requireProfile(ctx, token);
    if (!/^tt\d+$|^kitsu:\d+$/.test(item.id)) throw new ConvexError("This title does not have a supported ID yet.");
    await changeStatus(ctx, me, item, state);
    await bookRecs(ctx);
    return null;
  },
});

export const statusFor = query({
  args: { token: v.string(), id: v.string() },
  handler: async (ctx, { token, id }) => {
    const me = await requireProfile(ctx, token);
    const { local, tracked, saved, status } = await titleStatus(ctx, me._id, id);
    const connection = await ctx.db.query("connections").withIndex("by_profile", (q) => q.eq("profileId", me._id).eq("provider", "simkl")).first();
    return { state: status, saved: !!saved, syncError: local?.syncError, simkl: tracked?.status,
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
    const unwatched = await unwatchedFor(ctx, me._id);
    type Row = { id: string; local?: WatchStatus; tracked?: Doc<"tracked">["status"]; saved?: boolean; rating?: number };
    const rows = new Map<string, Row>();
    const row = (id: string) => rows.get(id) ?? rows.set(id, { id }).get(id)!;
    for (const t of await ctx.db.query("tracked").withIndex("by_profile", (q) => q.eq("profileId", me._id).eq("source", "simkl")).collect()) {
      if (t.status !== "plantowatch" && hiddenBy(unwatched, t.id, t.lastWatchedAt)) continue;
      row(t.id).tracked = t.status;
      if (t.rating !== undefined) row(t.id).rating = t.rating;
    }
    for (const view of await ctx.db.query("viewing").withIndex("by_profile", (q) => q.eq("profileId", me._id)).collect())
      if (view.state === "plantowatch" || !hiddenBy(unwatched, view.id, view.at)) row(view.id).local = view.state;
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
    if (saved !== rows.length > 0) await bookRecs(ctx, 15_000);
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
    const tracked = new Map((await ctx.db
      .query("tracked")
      .withIndex("by_profile", (q) => q.eq("profileId", me._id).eq("source", "simkl"))
      .collect()).filter((t) => t.status === "plantowatch" || !hiddenBy(unwatched, t.id, t.lastWatchedAt)).map((t) => [t.id, t]));
    const viewing = new Map((await ctx.db.query("viewing").withIndex("by_profile", (q) => q.eq("profileId", me._id)).collect())
      .filter((view) => view.state === "plantowatch" || !hiddenBy(unwatched, view.id, view.at)).map((view) => [view.id, view]));
    const feedback = new Map((await ctx.db.query("feedback").withIndex("by_profile", (q) => q.eq("profileId", me._id)).collect())
      .map((f) => [f.id, f]));
    const latest = new Map<string, Doc<"progress">>();
    for (const p of progress) if (!hiddenBy(unwatched, p.media.imdbId, p.updatedAt) && !latest.has(p.media.imdbId)) latest.set(p.media.imdbId, p);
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
        rating: rating ?? undefined,
        imdb: t?.imdb,
        left: t?.watchedEpisodes && t.totalEpisodes && t.totalEpisodes > t.watchedEpisodes ? t.totalEpisodes - t.watchedEpisodes : undefined,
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

/**
 * Genres for the Library's titles, for its genre filter. The client asks only once someone reaches for the
 * filter, and passes the ids, so playback and status writes never re-run this.
 */
export const genres = query({
  args: { token: v.string(), ids: v.array(v.string()) },
  returns: v.object({ titles: v.array(v.object({ id: v.string(), genres: v.array(v.string()) })), missing: v.array(v.string()) }),
  handler: async (ctx, { token, ids }) => {
    await requireProfile(ctx, token);
    const titles: { id: string; genres: string[] }[] = [];
    const missing: string[] = [];
    for (const id of ids.slice(0, GENRE_IDS)) {
      const facts = await ctx.db.query("titleFacts").withIndex("by_title", (q) => q.eq("id", id)).first();
      const genres = facts?.genres ?? (await ctx.db.query("metaCache").withIndex("by_item_id", (q) => q.eq("item.id", id)).first())?.item.genres;
      if (genres?.length) titles.push({ id, genres });
      else missing.push(id);
    }
    return { titles, missing };
  },
});
const GENRE_IDS = 3000;

/** Looks up genres for titles that have none yet: at most 200 at a time, one run a minute across profiles. */
export const fillGenres = mutation({
  args: { token: v.string(), items: v.array(v.object({ id: v.string(), type: v.union(v.literal("movie"), v.literal("series")) })) },
  returns: v.null(),
  handler: async (ctx, { token, items }) => {
    await requireProfile(ctx, token);
    const job = await ctx.db.query("jobs").withIndex("by_name", (q) => q.eq("name", "genres")).first();
    const now = Date.now();
    if (!items.length || (job?.ranAt && now - job.ranAt < 60_000)) return null;
    await ctx.scheduler.runAfter(0, internal.wrapped.fillFacts, { items: items.slice(0, 200) });
    if (job) await ctx.db.patch(job._id, { ranAt: now });
    else await ctx.db.insert("jobs", { name: "genres", ranAt: now });
    return null;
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
      const enough = done || (l.media.type === "movie" ? l.finished : l.episodes.size >= 3);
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
  await bookRecs(ctx);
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
    const played = await ctx.db.query("progress").withIndex("by_profile_imdb", (q) => q.eq("profileId", me._id).eq("media.imdbId", item.id)).first();
    const viewing = await ctx.db.query("viewing").withIndex("by_title", (q) => q.eq("profileId", me._id).eq("id", item.id)).first();
    // Local history can already be queued or sent even before the next Simkl import.
    if (tracked && tracked.status !== "plantowatch" || played || viewing && viewing.state !== "plantowatch")
      await enqueue(ctx, me._id, "unwatch", item);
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
