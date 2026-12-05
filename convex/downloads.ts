import { ConvexError, v } from "convex/values";
import { action, internalAction, internalQuery, query, type ActionCtx, type QueryCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, mutation } from "./functions";
import { requireProfile } from "./lib/auth";
import { isProduction } from "./lib/deployment";
import {
  ADDS_PER_HOUR, AUTO_ADDS_PER_NIGHT, AUTO_LOOKUPS_PER_NIGHT, AUTO_SLOTS, FINE_FOR_MS, MAX_COPIES, PICKS_TO_PREPARE, RECHECK_MS,
  TICK_MS, TORBOX_SLOTS, copyLabel, follow, furthest, offerFor, takesSlot, type CopyState, type TorboxTorrent,
} from "./lib/downloads";
import { handToTorbox, hashOfLink, NoList, removeTorrent, sharersOf, SourceError, torboxTorrent, torboxTorrents, type RawSource } from "./lib/providers";
import { contextFor, type RankContext, type SourceOption } from "./lib/rank";
import { showNamesOf, type ShowNames } from "./lib/titleNames";
import { trackError } from "./lib/telemetry";
import { listKey, loadSources } from "./sources";
import { mediaValidator, screenValidator } from "./schema";

/*
 * Getting titles onto TorBox when no good copy is there yet: Get it on a title, and overnight for each profile's Plan
 * to watch and top picks. How it decides, and TorBox's limits it keeps to: docs/downloads.md.
 */

// Convex provides process.env in every runtime; declared here so the web app's typecheck agrees.
declare const process: { env: Record<string, string | undefined> };

type Media = Doc<"downloads">["media"];
type Row = Doc<"downloads">;
type Copy = Row["copies"][number];

/** Keeps a slot or two free for a press of Get it while the overnight job's downloads run. */
const KEEP_FOR_ASKED = 2;
/** Lookups the overnight job makes in one run; each run books the next, inside Convex's 10-minute action limit. */
const LOOKUPS_PER_RUN = 6;
/** Between two lookups that reached AIOStreams, so a night's job isn't a burst its host turns away. */
const LOOKUP_GAP_MS = 20_000;
/** How long the overnight job waits when AIOStreams says it's busy. */
const BUSY_PAUSE_MS = 10 * 60 * 1000;
/** How often titles waiting for a slot look for one. */
const SLOT_CHECK_MS = 5 * 60 * 1000;

const ACTIVE = ["adding", "waiting", "getting"] as const;
/** An add that hasn't finished by now died with its action; the title goes back to waiting for a slot. */
const ADD_TTL_MS = 5 * 60 * 1000;
const isActive = (row: Pick<Row, "state"> | null) => !!row && (ACTIVE as readonly string[]).includes(row.state);
const HOUR_MS = 60 * 60 * 1000;

/** Why every copy tried failed, for Settings and the title page; nothing when none was tried. */
function failNote(row: Pick<Row, "tried" | "copies">) {
  const n = row.tried.length;
  if (n === 0) return undefined;
  const nobody = row.copies.filter((c) => c.why === "nobody").length;
  const copies = n === 1 ? "the one copy" : `all ${n} copies`;
  return nobody === n ? `Krida checked ${copies}. Nobody is sharing any of them right now.` : `Krida tried ${copies}, and none would download.`;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export const videoIdFor = (id: string, type: "movie" | "series") =>
  type === "movie" ? id : id.startsWith("kitsu:") ? `${id}:1` : `${id}:1:1`;

function mediaOf(item: { id: string; type: "movie" | "series"; name: string; poster?: string; year?: string }): Media {
  const videoId = videoIdFor(item.id, item.type);
  const ctx = contextFor(item.type, videoId);
  return {
    type: item.type, imdbId: item.id, videoId, name: item.name, poster: item.poster, year: item.year,
    ...(ctx.season !== undefined ? { season: ctx.season } : {}),
    ...(ctx.episode !== undefined ? { episode: ctx.episode } : {}),
  };
}

const rankFor = (media: Media, prefs: { audioLang?: string; subLang?: string } | null, screen?: RankContext["screen"], show?: ShowNames): RankContext => {
  const base = contextFor(media.type, media.videoId);
  return {
    ...base, ...show, name: media.name, season: media.season ?? base.season, episode: media.episode ?? base.episode,
    audioLang: prefs?.audioLang, subLang: prefs?.subLang, screen,
  };
};

/** "2008" from "2008" or "2019–2023": files name the year a film came out or a show began. */
const yearOf = (media: Media) => /\d{4}/.exec(media.year ?? "")?.[0];

/** What the browser may see of a row: no hashes or TorBox ids. */
function shown(row: Row) {
  const live = row.copies.filter((c) => c.status === "downloading" || c.status === "adding");
  const best = row.copies.find((c) => c.status === "done") ?? live.sort((a, b) => b.progress - a.progress)[0] ?? row.copies.at(-1);
  return {
    key: row.key, media: row.media, why: row.why, state: row.state, progress: row.progress, eta: row.eta, note: row.note,
    found: row.found, updatedAt: row.updatedAt, readyAt: row.readyAt,
    copy: best && { label: best.label, seeds: best.seeds, speed: best.speed },
    tried: row.tried.length,
    candidates: row.candidates,
  };
}
export type DownloadView = ReturnType<typeof shown>;

async function requireMember(ctx: QueryCtx, token: string) {
  const profile = await requireProfile(ctx, token);
  if (profile.expiresAt !== undefined) throw new ConvexError({ code: "FORBIDDEN", message: "Guests can’t download to TorBox" });
  return profile;
}

// ---------- What the browser asks ----------

/** One title's download, if Krida is getting it or got it. */
export const forTitle = query({
  args: { token: v.string(), key: v.string() },
  handler: async (ctx, { token, key }) => {
    await requireProfile(ctx, token);
    const row = await ctx.db.query("downloads").withIndex("by_key", (q) => q.eq("key", key)).unique();
    return row && row.state !== "fine" && row.state !== "cancelled" ? shown(row) : null;
  },
});

/** Settings → Downloads: what's coming, what's ready and what didn't work, newest first. */
export const list = query({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    const profile = await requireProfile(ctx, token);
    const take = (state: Row["state"], n: number) =>
      ctx.db.query("downloads").withIndex("by_state", (q) => q.eq("state", state)).order("desc").take(n);
    const [adding, waiting, getting, ready, failed, fine] = await Promise.all([
      take("adding", 10), take("waiting", 40), take("getting", 20), take("ready", 30), take("failed", 15), take("fine", 60),
    ]);
    return {
      active: [...adding, ...getting, ...waiting].map(shown), ready: ready.map(shown), failed: failed.map(shown),
      // Titles the overnight job found a good copy of already: ready to play, nothing to download.
      fine: fine.map(shown),
      slots: TORBOX_SLOTS, autoSlots: AUTO_SLOTS, prepare: profile.prepare !== false,
    };
  },
});

/**
 * The Library's "On TorBox" filter: titles with a good copy there, downloaded or found by the overnight job, so
 * they play at once. A show counts when any of its episodes does. Read only while the filter is on or about to be.
 */
export const readyTitles = query({
  args: { token: v.string() },
  returns: v.array(v.string()),
  handler: async (ctx, { token }) => {
    await requireProfile(ctx, token);
    const take = (state: "ready" | "fine") => ctx.db.query("downloads").withIndex("by_state", (q) => q.eq("state", state)).order("desc").take(READY_TITLES);
    const rows = (await Promise.all([take("ready"), take("fine")])).flat();
    return [...new Set(rows.map((r) => r.media.imdbId))];
  },
});
const READY_TITLES = 1000;

/** Settings → Downloads' switch: whether the overnight job gets this profile's lists ready. */
export const setPrepare = mutation({
  args: { token: v.string(), on: v.boolean() },
  returns: v.null(),
  handler: async (ctx, { token, on }) => {
    const profile = await requireMember(ctx, token);
    await ctx.db.patch(profile._id, { prepare: on });
    return null;
  },
});

/**
 * What a title has on TorBox and what Get it would download: the title page asks once it opens. The list is the one
 * the page's warm-up fetched, so this costs no extra lookup.
 */
export const offer = action({
  args: {
    token: v.string(),
    media: mediaValidator,
    screen: v.optional(screenValidator),
  },
  handler: async (ctx, { token, media, screen }) => {
    const profileId = await ctx.runQuery(internal.profiles.validate, { token });
    if (!profileId) throw new ConvexError({ code: "UNAUTHENTICATED", message: "Sign in to continue" });
    try {
      const [{ items }, prefs, row, show] = await Promise.all([
        loadSources(ctx, media.type, media.videoId),
        ctx.runQuery(internal.profiles.prefsOf, { profileId }),
        ctx.runQuery(internal.downloads.byKey, { key: listKey(media.type, media.videoId) }),
        showNamesOf(media.type, media.videoId, media.name),
      ]);
      const { readiness, ready, copies } = offerFor(items, rankFor(media, prefs, screen, show), row?.tried, yearOf(media));
      const top = copies[0];
      return {
        readiness,
        ready,
        copy: top && {
          key: top.key, label: copyLabel(top), seeders: top.seeders, resolution: top.resolution, quality: top.quality, size: top.size ?? top.packSize,
        },
        more: Math.max(0, copies.length - 1),
      };
    } catch (error) {
      const message = error instanceof SourceError ? error.message : "Couldn't check TorBox. Try again.";
      throw new ConvexError({ code: "SOURCES", message });
    }
  },
});

/** Get it: hands the best copy (or the one picked) to TorBox, and follows it until it's ready. */
export const get = action({
  args: { token: v.string(), media: mediaValidator, key: v.optional(v.string()), screen: v.optional(screenValidator) },
  handler: async (ctx, { token, media, key, screen }) => {
    const profileId = await ctx.runQuery(internal.downloads.member, { token });
    const rowKey = listKey(media.type, media.videoId);
    const claimed = await ctx.runMutation(internal.downloads.claim, { key: rowKey, media, why: "asked", by: profileId });
    if (!claimed) return null;
    try {
      await start(ctx, rowKey, { pick: key, screen, profileId });
    } catch (error) {
      await ctx.runMutation(internal.downloads.settle, { key: rowKey, state: "failed", note: noteFor(error) });
      if (!(error instanceof SourceError)) await trackError(error, { action: "downloads.get", videoId: media.videoId });
      throw new ConvexError({ code: "DOWNLOAD", message: noteFor(error) });
    }
    return null;
  },
});

/** Stop getting a title: its copies leave TorBox and free their slots. */
export const cancel = mutation({
  args: { token: v.string(), key: v.string() },
  returns: v.null(),
  handler: async (ctx, { token, key }) => {
    await requireMember(ctx, token);
    const row = await ctx.db.query("downloads").withIndex("by_key", (q) => q.eq("key", key)).unique();
    if (!row || !isActive(row)) return null;
    const ids = row.copies.filter((c) => c.torrentId !== undefined && c.status !== "done").map((c) => c.torrentId!);
    await ctx.db.patch(row._id, { state: "cancelled", note: undefined, updatedAt: Date.now() });
    if (ids.length) await ctx.scheduler.runAfter(0, internal.downloads.remove, { torrentIds: ids });
    return null;
  },
});

const noteFor = (error: unknown) => (error instanceof SourceError ? error.message : "Couldn't hand this to TorBox. Try again.");

// ---------- Starting copies ----------

/** How many of TorBox's slots are taken: everything on the account that hasn't finished. */
const activeOn = (torrents: Awaited<ReturnType<typeof torboxTorrents>>) => {
  const now = Date.now();
  return torrents.filter((t) => takesSlot(t, now)).length;
};

/**
 * Starts a title's next copy: the one picked, or the best not tried yet. Copies go one at a time; the tick drops one
 * nobody is sharing within minutes and starts the next. Waits for a free slot instead of joining TorBox's own queue.
 */
async function start(
  ctx: ActionCtx,
  key: string,
  { pick, screen, profileId }: { pick?: string; screen?: RankContext["screen"]; profileId?: Id<"profiles"> },
) {
  const row = await ctx.runQuery(internal.downloads.byKey, { key });
  if (!row || !isActive(row)) return;
  const torrents = await torboxTorrents();
  const auto = row.why !== "asked";
  const autoBusy = auto ? await ctx.runQuery(internal.downloads.autoGetting, { except: key }) : 0;
  const free = TORBOX_SLOTS - activeOn(torrents) - (auto ? KEEP_FOR_ASKED : 0);
  if (free <= 0 || (auto && autoBusy >= AUTO_SLOTS)) {
    await ctx.runMutation(internal.downloads.settle, {
      key, state: "waiting", note: auto ? "Waiting for one of Krida’s overnight slots" : "Waiting for a free TorBox slot",
    });
    await ctx.runMutation(internal.downloads.bookTick, {});
    return;
  }
  let items: RawSource[];
  try {
    items = (await loadSources(ctx, row.media.type, row.media.videoId)).items;
  } catch (error) {
    // AIOStreams busy or down says nothing about the title: it waits, and the slot check tries again.
    if (!(error instanceof NoList)) throw error;
    await ctx.runMutation(internal.downloads.settle, { key, state: "waiting", note: "AIOStreams is busy. Krida tries again in a few minutes." });
    await ctx.runMutation(internal.downloads.bookTick, {});
    return;
  }
  const [prefs, show] = await Promise.all([
    profileId ? ctx.runQuery(internal.profiles.prefsOf, { profileId }) : null,
    showNamesOf(row.media.type, row.media.videoId, row.media.name),
  ]);
  const rank = rankFor(row.media, prefs, screen, show);
  let tried = row.tried;
  let { copies, pickable } = offerFor(items, rank, tried, yearOf(row.media));
  // Every copy was tried: a press of Get it means try them again, since someone may be sharing one now.
  if (!pick && copies.length === 0 && tried.length && row.why === "asked") {
    tried = [];
    ({ copies, pickable } = offerFor(items, rank, tried, yearOf(row.media)));
    await ctx.runMutation(internal.downloads.forget, { key });
  }
  // A copy picked in the source sheet is someone's choice, even where Krida wouldn't offer one.
  let option = pick ? pickable.find((o) => o.keys.includes(pick)) : undefined;
  if (!pick) {
    // Copies nobody is sharing never download, so they're skipped without taking a slot: those with sharers first,
    // then those whose sharers can't be counted (MediaFusion's), which the tick drops after 5 minutes if nobody is.
    const { live, unknown, dead } = await bySharers(items, copies.slice(0, CHECK_COPIES));
    if (dead.length) await ctx.runMutation(internal.downloads.skipped, { key, copies: dead.map((o) => ({ sourceKey: o.key, label: copyLabel(o) })) });
    copies = [...live, ...unknown];
    option = copies[0];
  }
  if (!option) {
    const latest = await ctx.runQuery(internal.downloads.byKey, { key });
    await ctx.runMutation(internal.downloads.settle, { key, state: "failed", note: (latest && failNote(latest)) ?? "No copy of this can be downloaded right now." });
    return;
  }
  const candidates = Math.min(MAX_COPIES, tried.length + Math.max(copies.length, 1));
  // A copy is known by being the torrent that wasn't on the account before, so two titles handing copies over at
  // once took each other's (November 2026: Godavari and Nuvve Nuvve on one torrent). One hand-off at a time.
  const token = await handOffTurn(ctx);
  try {
    // Two starts for one title (a press and the slot check, two slot checks) both waited for this turn. The second
    // handed the same copy over again, found nothing new on TorBox and failed the title, leaving the first copy
    // downloading untracked (November 2026: 6 titles). Whoever's turn comes second finds the title already started.
    const current = await ctx.runQuery(internal.downloads.byKey, { key });
    if (!current || !isActive(current) || current.copies.some((c) => c.status === "downloading")) return;
    // Dropping a copy nobody shares within minutes adds copies fast; TorBox turns away more than 60 an hour.
    if ((await ctx.runQuery(internal.downloads.addsSince, { since: Date.now() - HOUR_MS })) >= ADDS_PER_HOUR) {
      await ctx.runMutation(internal.downloads.settle, { key, state: "waiting", note: "TorBox takes 60 new downloads an hour. Krida carries on in a few minutes." });
      await ctx.runMutation(internal.downloads.bookTick, {});
      return;
    }
    const before = new Set((await torboxTorrents()).map((t) => t.id));
    let handed;
    try {
      handed = await handToTorbox(items[option.index] as RawSource, before);
    } catch (error) {
      // AIOStreams not answering says nothing about the copy (November 2026: Oohalu Gusagusalade failed for two weeks
      // over one missed answer). The title waits, and the slot check tries the same copy again.
      if (error instanceof SourceError && error.kind === "unreachable") {
        await ctx.runMutation(internal.downloads.settle, { key, state: "waiting", note: "AIOStreams didn’t answer. Krida tries again in a few minutes." });
        await ctx.runMutation(internal.downloads.bookTick, {});
        return;
      }
      await ctx.runMutation(internal.downloads.tried, { key, sourceKey: option.key });
      throw error;
    }
    const now = Date.now();
    await ctx.runMutation(internal.downloads.started, {
      key, candidates,
      copies: [{
        sourceKey: option.key, label: copyLabel(option), seeders: option.seeders, torrentId: handed.torrentId, hash: handed.hash,
        status: "downloading", progress: 0, movedAt: now, addedAt: now,
      } satisfies Copy],
    });
  } finally {
    await ctx.runMutation(internal.downloads.endHandOff, { token });
  }
  await ctx.runMutation(internal.downloads.bookTick, {});
}

/** Copies whose sharers Krida counts before trying one: each costs one quick request to AIOStreams. */
const CHECK_COPIES = 10;

/** The copies split by how many share them now: live (most sharers first), dead, and unknown (no hash, or no count). */
async function bySharers(items: RawSource[], copies: SourceOption[]) {
  const hashes = await Promise.all(copies.map((o) => hashOfLink((items[o.index] as RawSource).url)));
  const known = hashes.filter((h): h is string => !!h);
  const sharers = await sharersOf(known).catch(() => undefined);
  const count = (i: number) => (hashes[i] && sharers ? sharers.get(hashes[i]!) : undefined);
  const live = copies.filter((_, i) => (count(i) ?? 0) > 0).sort((a, b) => count(copies.indexOf(b))! - count(copies.indexOf(a))!);
  return { live, dead: copies.filter((_, i) => count(i) === 0), unknown: copies.filter((_, i) => count(i) === undefined) };
}

/** A hand-off nobody ended in this long died with its action; the next one may go. Two copies take about a minute. */
const HAND_OFF_TTL_MS = 3 * 60 * 1000;

/** Waits for this action's turn to hand copies to TorBox and returns the token that ends it. */
async function handOffTurn(ctx: ActionCtx) {
  const token = Math.random();
  for (let waited = 0; ; waited += 2000) {
    if (await ctx.runMutation(internal.downloads.beginHandOff, { token })) return token;
    if (waited > HAND_OFF_TTL_MS) throw new SourceError("Another title is still being handed to TorBox. Try again in a minute.");
    await sleep(2000);
  }
}

/** Takes the hand-off turn (the `jobs` row "torbox-add": `since` when taken, `ranAt` the holder's token) if it's free. */
export const beginHandOff = internalMutation({
  args: { token: v.number() },
  handler: async (ctx, { token }) => {
    const now = Date.now();
    const row = await ctx.db.query("jobs").withIndex("by_name", (q) => q.eq("name", "torbox-add")).first();
    if (row?.since && now - row.since < HAND_OFF_TTL_MS) return false;
    if (row) await ctx.db.patch(row._id, { since: now, ranAt: token });
    else await ctx.db.insert("jobs", { name: "torbox-add", since: now, ranAt: token });
    return true;
  },
});

export const endHandOff = internalMutation({
  args: { token: v.number() },
  handler: async (ctx, { token }) => {
    const row = await ctx.db.query("jobs").withIndex("by_name", (q) => q.eq("name", "torbox-add")).first();
    if (row?.ranAt === token) await ctx.db.patch(row._id, { since: undefined, ranAt: undefined });
  },
});

export const member = internalQuery({
  args: { token: v.string() },
  handler: async (ctx, { token }) => (await requireMember(ctx, token))._id,
});

export const byKey = internalQuery({
  args: { key: v.string() },
  handler: (ctx, { key }) => ctx.db.query("downloads").withIndex("by_key", (q) => q.eq("key", key)).unique(),
});

/**
 * Overnight downloads on TorBox right now, against AUTO_SLOTS. Titles being handed over count too: the job and a
 * freed slot can start two at once (November 2026: 5 running against a limit of 4). `except`: the title asking.
 */
export const autoGetting = internalQuery({
  args: { except: v.optional(v.string()) },
  handler: async (ctx, { except }) => {
    const rows = (state: Row["state"]) => ctx.db.query("downloads").withIndex("by_state", (q) => q.eq("state", state)).collect();
    const busy = [...(await rows("getting")), ...(await rows("adding"))];
    return busy.filter((r) => r.why !== "asked" && r.key !== except).length;
  },
});

/**
 * Takes a title for downloading, or says another press already has it. A press of Get it on a title the overnight job
 * queued makes it someone's ask, which goes ahead of the job's slots.
 */
export const claim = internalMutation({
  args: { key: v.string(), media: mediaValidator, why: v.union(v.literal("asked"), v.literal("plan"), v.literal("pick")), by: v.optional(v.id("profiles")) },
  handler: async (ctx, { key, media, why, by }) => {
    const now = Date.now();
    const row = await ctx.db.query("downloads").withIndex("by_key", (q) => q.eq("key", key)).unique();
    if (row && row.state === "getting") return false;
    if (row && row.state === "adding" && now - row.updatedAt < ADD_TTL_MS) return false;
    if (row && row.state === "waiting" && !(why === "asked" && row.why !== "asked")) return false;
    const fields = {
      media, why, by, state: "adding" as const, note: undefined, progress: 0, eta: undefined, found: undefined, updatedAt: now,
    };
    if (row) {
      // A title that failed lately starts over with the copies it hasn't tried; one the job looks at again two weeks
      // on, or that was ready and expired, from scratch.
      const keep = row.state === "failed" && now - row.updatedAt < RECHECK_MS ? row.tried : [];
      await ctx.db.patch(row._id, { ...fields, tried: keep, copies: row.state === "getting" ? row.copies : [], readyAt: undefined });
    } else await ctx.db.insert("downloads", { key, ...fields, copies: [], tried: [], createdAt: now });
    return true;
  },
});

export const started = internalMutation({
  args: { key: v.string(), copies: v.array(v.any()), candidates: v.number() },
  handler: async (ctx, { key, copies, candidates }) => {
    const row = await ctx.db.query("downloads").withIndex("by_key", (q) => q.eq("key", key)).unique();
    if (!row) return;
    // Dropped copies stay, so Settings can say what was tried and the hour's adds can be counted.
    await ctx.db.patch(row._id, {
      state: "getting", copies: [...row.copies.filter((c) => c.status !== "removed"), ...(copies as Copy[])],
      candidates, note: undefined, updatedAt: Date.now(),
    });
  },
});

/** Copies skipped because nobody shares them: tried, and kept so Settings can say why, though never on TorBox. */
export const skipped = internalMutation({
  args: { key: v.string(), copies: v.array(v.object({ sourceKey: v.string(), label: v.string() })) },
  handler: async (ctx, { key, copies }) => {
    const row = await ctx.db.query("downloads").withIndex("by_key", (q) => q.eq("key", key)).unique();
    if (!row) return;
    const now = Date.now();
    const fresh = copies.filter((c) => !row.tried.includes(c.sourceKey));
    await ctx.db.patch(row._id, {
      tried: [...row.tried, ...fresh.map((c) => c.sourceKey)],
      copies: [...row.copies, ...fresh.map((c) => ({ ...c, status: "stalled" as const, why: "nobody" as const, progress: 0, movedAt: now, addedAt: now }))],
    });
  },
});

/** A press of Get it after every copy failed: each is tried again. */
export const forget = internalMutation({
  args: { key: v.string() },
  handler: async (ctx, { key }) => {
    const row = await ctx.db.query("downloads").withIndex("by_key", (q) => q.eq("key", key)).unique();
    if (row) await ctx.db.patch(row._id, { tried: [], copies: row.copies.filter((c) => c.status === "downloading") });
  },
});

/** Copies handed to TorBox since `since`, every title together, against TorBox's hourly limit. */
export const addsSince = internalQuery({
  args: { since: v.number() },
  handler: async (ctx, { since }) => {
    let adds = 0;
    for (const state of ["adding", "waiting", "getting", "ready", "failed", "cancelled"] as const) {
      const rows = await ctx.db.query("downloads").withIndex("by_state", (q) => q.eq("state", state).gte("updatedAt", since)).collect();
      for (const row of rows) adds += row.copies.filter((c) => c.torrentId !== undefined && c.addedAt >= since).length;
    }
    return adds;
  },
});

export const tried = internalMutation({
  args: { key: v.string(), sourceKey: v.string() },
  handler: async (ctx, { key, sourceKey }) => {
    const row = await ctx.db.query("downloads").withIndex("by_key", (q) => q.eq("key", key)).unique();
    if (row && !row.tried.includes(sourceKey)) await ctx.db.patch(row._id, { tried: [...row.tried, sourceKey] });
  },
});

export const settle = internalMutation({
  args: {
    key: v.string(),
    state: v.union(v.literal("waiting"), v.literal("failed"), v.literal("fine")),
    note: v.optional(v.string()),
    found: v.optional(v.string()),
  },
  handler: async (ctx, { key, state, note, found }) => {
    const row = await ctx.db.query("downloads").withIndex("by_key", (q) => q.eq("key", key)).unique();
    if (!row || (row.state === "cancelled" && state !== "fine")) return;
    // A copy still downloading outlives a later start that failed: the title is still getting it.
    if (row.state === "getting" && row.copies.some((c) => c.status === "downloading")) return;
    await ctx.db.patch(row._id, { state, note, found, updatedAt: Date.now() });
  },
});

export const remove = internalAction({
  args: { torrentIds: v.array(v.number()) },
  handler: async (_ctx, { torrentIds }) => {
    for (const id of torrentIds) await removeTorrent(id).catch((error) => console.warn(`couldn't remove torrent ${id}`, error));
  },
});

// ---------- Following downloads ----------

/** Books the next check unless one is waiting. It books itself only while something is downloading or waiting. */
export const bookTick = internalMutation({
  // `fromTick`: the check booking its successor, which is itself still in progress.
  args: { fromTick: v.optional(v.boolean()) },
  handler: async (ctx, { fromTick }) => {
    const row = await ctx.db.query("jobs").withIndex("by_name", (q) => q.eq("name", "downloads")).first();
    const job = row?.jobId ? await ctx.db.system.get(row.jobId) : null;
    if (job?.state.kind === "pending" || (job?.state.kind === "inProgress" && !fromTick)) return;
    const jobId = await ctx.scheduler.runAfter(TICK_MS, internal.downloads.tick, {});
    if (row) await ctx.db.patch(row._id, { jobId });
    else await ctx.db.insert("jobs", { name: "downloads", jobId });
  },
});

export const activeRows = internalQuery({
  args: {},
  handler: async (ctx) => {
    const rows = (state: Row["state"]) => ctx.db.query("downloads").withIndex("by_state", (q) => q.eq("state", state)).collect();
    const [getting, waiting, adding] = await Promise.all([rows("getting"), rows("waiting"), rows("adding")]);
    // An add whose action died waits for a slot again.
    return { getting, waiting: [...waiting, ...adding.filter((r) => Date.now() - r.updatedAt > ADD_TTL_MS)] };
  },
});

/** One look at TorBox for everything downloading: progress, finished copies, and stalled ones to replace. */
export const tick = internalAction({
  args: {},
  handler: async (ctx) => {
    const { getting, waiting } = await ctx.runQuery(internal.downloads.activeRows, {});
    if (getting.length === 0 && waiting.length === 0) return;
    const now = Date.now();
    // One small call per copy downloading: the account's whole list is megabytes.
    const ids = getting.flatMap((r) => r.copies.filter((c) => c.status === "downloading" && c.torrentId !== undefined).map((c) => c.torrentId!));
    const byId = new Map<number, TorboxTorrent | undefined | "unknown">();
    // TorBox not answering this once says nothing about the copy.
    for (const id of ids) byId.set(id, await torboxTorrent(id).catch(() => "unknown" as const));
    for (const row of getting) {
      const copies = row.copies.map((c) => {
        const torrent = c.torrentId === undefined ? "unknown" : byId.get(c.torrentId);
        return c.status !== "downloading" || torrent === "unknown" ? c : { ...c, ...follow(c as CopyState, torrent, now) };
      });
      const done = copies.find((c) => c.status === "done");
      const dropped = copies.filter((c, i) => (c.status === "stalled" || c.status === "removed") && row.copies[i].status !== c.status);
      const losers = done ? copies.filter((c) => c !== done && c.torrentId !== undefined && c.status === "downloading") : [];
      const remove = [...dropped, ...losers].filter((c) => c.torrentId !== undefined && c.status !== "removed").map((c) => c.torrentId!);
      if (remove.length) await ctx.scheduler.runAfter(0, internal.downloads.remove, { torrentIds: remove });
      const live = copies.filter((c) => c.status === "downloading");
      const { progress, eta } = furthest(copies);
      const after = { tried: [...row.tried, ...dropped.map((c) => c.sourceKey)], copies };
      const gone = !done && live.length === 0;
      await ctx.runMutation(internal.downloads.followed, {
        key: row.key,
        copies: copies.map((c) => (losers.includes(c) ? { ...c, status: "removed" as const } : c)),
        tried: dropped.map((c) => c.sourceKey),
        progress, eta,
        ready: !!done,
        dropped: gone ? (dropped.every((c) => c.why === "nobody") ? "nobody" : "stopped") : undefined,
      });
      if (gone) {
        // Copies skipped for having nobody sharing them cost nothing, so only ones handed to TorBox count.
        if (after.copies.filter((c) => c.torrentId !== undefined).length >= MAX_COPIES)
          await ctx.runMutation(internal.downloads.settle, { key: row.key, state: "failed", note: failNote(after) });
        else await ctx.scheduler.runAfter(0, internal.downloads.next, { key: row.key });
      }
    }
    // Titles waiting for a slot: as many as are free, someone's ask before the overnight job's, oldest first. Counting
    // slots reads the whole list, so it happens every few minutes rather than every tick.
    if (waiting.length && now - Math.max(...waiting.map((w) => w.updatedAt)) > SLOT_CHECK_MS) {
      let free = TORBOX_SLOTS - activeOn(await torboxTorrents());
      let auto = getting.filter((r) => r.why !== "asked").length;
      for (const row of [...waiting].sort((a, b) => Number(b.why === "asked") - Number(a.why === "asked") || a.updatedAt - b.updatedAt)) {
        if (free <= 0) break;
        if (row.why !== "asked") {
          if (auto >= AUTO_SLOTS || free <= KEEP_FOR_ASKED) continue;
          auto++;
        }
        free--;
        await ctx.scheduler.runAfter(0, internal.downloads.next, { key: row.key });
      }
    }
    await ctx.runMutation(internal.downloads.bookTick, { fromTick: true });
  },
});

/** Starts a title's next copy: after one stalled, or when a slot frees for a title that was waiting. */
export const next = internalAction({
  args: { key: v.string() },
  handler: async (ctx, { key }) => {
    const row = await ctx.runQuery(internal.downloads.byKey, { key });
    if (!row || !isActive(row)) return;
    if (row.state === "getting" && row.copies.some((c) => c.status === "downloading")) return;
    try {
      await start(ctx, key, { profileId: row.by });
    } catch (error) {
      await ctx.runMutation(internal.downloads.settle, { key, state: "failed", note: noteFor(error) });
    }
  },
});

export const followed = internalMutation({
  args: {
    key: v.string(), copies: v.array(v.any()), tried: v.array(v.string()), progress: v.number(), eta: v.optional(v.number()),
    ready: v.boolean(), dropped: v.optional(v.union(v.literal("nobody"), v.literal("stopped"))),
  },
  handler: async (ctx, { key, copies, tried, progress, eta, ready, dropped }) => {
    const row = await ctx.db.query("downloads").withIndex("by_key", (q) => q.eq("key", key)).unique();
    if (!row || row.state !== "getting") return;
    const now = Date.now();
    const percent = Math.floor(progress * 100) / 100;
    const minutes = eta === undefined ? undefined : Math.ceil(eta / 60) * 60;
    const changed =
      ready || dropped || tried.length > 0 || percent !== row.progress || minutes !== row.eta ||
      (copies as Copy[]).some((c, i) => c.status !== row.copies[i]?.status);
    // A tick that moved nothing writes nothing, so the title page and Settings don't re-run for it.
    if (!changed) return;
    await ctx.db.patch(row._id, {
      copies: copies as Copy[],
      tried: [...row.tried, ...tried.filter((t) => !row.tried.includes(t))],
      progress: ready ? 1 : percent,
      eta: ready ? undefined : minutes,
      note: dropped === "nobody" ? "Nobody was sharing that copy. Trying the next one…" : dropped ? "That copy stopped downloading. Trying the next one…" : undefined,
      updatedAt: now,
      ...(ready ? { state: "ready" as const, readyAt: now } : {}),
    });
    // The next Play asks AIOStreams again, which now lists this copy as ready on TorBox.
    if (ready) await ctx.runMutation(internal.sources.expire, { key });
  },
});

// ---------- Overnight ----------

/** What each profile wants ready: Plan to watch (newest first), then the top of its picks. Guests never; `prepare: false` opts out. */
export const wanted = internalQuery({
  args: {},
  handler: async (ctx) => {
    const profiles = (await ctx.db.query("profiles").collect()).filter((p) => p.expiresAt === undefined && p.prepare !== false);
    const out: { media: Media; why: "plan" | "pick"; by: Id<"profiles">; at: number }[] = [];
    for (const p of profiles) {
      const own = await ctx.db.query("library").withIndex("by_profile", (q) => q.eq("profileId", p._id)).order("desc").collect();
      const simkl = await ctx.db.query("tracked").withIndex("by_status", (q) => q.eq("profileId", p._id).eq("status", "plantowatch")).collect();
      for (const l of own) out.push({ media: mediaOf({ id: l.imdbId, type: l.type, name: l.name, poster: l.poster, year: l.year }), why: "plan", by: p._id, at: l.addedAt });
      for (const t of simkl) out.push({ media: mediaOf(t), why: "plan", by: p._id, at: t.addedAt ?? 0 });
      const ai = await ctx.db.query("aiPicks").withIndex("by_profile", (q) => q.eq("profileId", p._id)).first();
      const picks = ai?.picks ?? (await ctx.db.query("recs").withIndex("by_profile", (q) => q.eq("profileId", p._id)).collect())
        .find((r) => r.kind === "picks")?.items ?? [];
      for (const item of picks.slice(0, PICKS_TO_PREPARE)) out.push({ media: mediaOf(item), why: "pick", by: p._id, at: -1 });
    }
    // Plan to watch before picks, the newest saved first; each title once.
    out.sort((a, b) => Number(a.why === "pick") - Number(b.why === "pick") || b.at - a.at);
    const seen = new Set<string>();
    const unique = out.filter((w) => {
      const key = listKey(w.media.type, w.media.videoId);
      return !seen.has(key) && !!seen.add(key);
    });
    // Only titles not looked at lately: ready ones until TorBox may have forgotten them, failures for two weeks.
    const now = Date.now();
    const due = [];
    for (const w of unique) {
      const row = await ctx.db.query("downloads").withIndex("by_key", (q) => q.eq("key", listKey(w.media.type, w.media.videoId))).unique();
      if (!row) due.push(w);
      else if (isActive(row)) continue;
      else if (row.state === "ready" ? now - (row.readyAt ?? 0) > FINE_FOR_MS * 3 : row.state === "fine" ? now - row.updatedAt > FINE_FOR_MS : now - row.updatedAt > RECHECK_MS)
        due.push(w);
    }
    return due;
  },
});

/**
 * The overnight job: looks each wanted title up (slowly, a few per run) and gets the ones with no good copy, within
 * TorBox's slots and a nightly budget. Copies it can't start yet wait for a slot, which the tick hands out.
 */
export const prepare = internalAction({
  args: { looked: v.optional(v.number()), added: v.optional(v.number()) },
  handler: async (ctx, args) => {
    // Dev and previews share the owner's TorBox: their QA profiles' lists mustn't fill it. A local backend testing
    // this sets KRIDA_PREPARE=on.
    if (!isProduction() && process.env.KRIDA_PREPARE !== "on") return;
    let looked = args.looked ?? 0;
    let added = args.added ?? 0;
    const wanted = await ctx.runQuery(internal.downloads.wanted, {});
    let run = 0;
    for (const w of wanted) {
      if (looked >= AUTO_LOOKUPS_PER_NIGHT || added >= AUTO_ADDS_PER_NIGHT) break;
      if (run >= LOOKUPS_PER_RUN) {
        await ctx.scheduler.runAfter(LOOKUP_GAP_MS, internal.downloads.prepare, { looked, added });
        return;
      }
      if (run > 0) await sleep(LOOKUP_GAP_MS);
      run++;
      looked++;
      const key = listKey(w.media.type, w.media.videoId);
      try {
        const [{ items }, prefs, show] = await Promise.all([
          loadSources(ctx, w.media.type, w.media.videoId),
          ctx.runQuery(internal.profiles.prefsOf, { profileId: w.by }),
          showNamesOf(w.media.type, w.media.videoId, w.media.name),
        ]);
        const { readiness, ready, copies } = offerFor(items, rankFor(w.media, prefs, "sdr", show), [], yearOf(w.media));
        if (readiness === "good" || copies.length === 0) {
          const found = readiness === "good" ? `Ready in ${ready?.resolution ?? "a good copy"}` : readiness === "weak" ? "Only a weak copy, nothing better to get" : "No copy to download";
          await ctx.runMutation(internal.downloads.checked, { key, media: w.media, why: w.why, by: w.by, found, failed: readiness === "none" });
          continue;
        }
        if (!(await ctx.runMutation(internal.downloads.claim, { key, media: w.media, why: w.why, by: w.by }))) continue;
        added++;
        await start(ctx, key, { profileId: w.by });
      } catch (error) {
        console.warn(`prepare ${key} failed`, error instanceof Error ? error.message : error);
        // AIOStreams busy: the rest of the night's list waits for it rather than counting as failures.
        if (error instanceof NoList) {
          await ctx.scheduler.runAfter(BUSY_PAUSE_MS, internal.downloads.prepare, { looked: looked - 1, added });
          return;
        }
        await ctx.runMutation(internal.downloads.settle, { key, state: "failed", note: noteFor(error) });
      }
    }
    console.log(`prepare: looked at ${looked}, getting ${added}`);
  },
});

/** The job looked a title up and there was nothing to get: a good copy is there, or nothing could be downloaded. */
export const checked = internalMutation({
  args: {
    key: v.string(), media: mediaValidator, why: v.union(v.literal("plan"), v.literal("pick")), by: v.id("profiles"),
    found: v.string(), failed: v.boolean(),
  },
  handler: async (ctx, { key, media, why, by, found, failed }) => {
    const now = Date.now();
    const row = await ctx.db.query("downloads").withIndex("by_key", (q) => q.eq("key", key)).unique();
    if (isActive(row)) return;
    const fields = { media, why, by, state: failed ? ("failed" as const) : ("fine" as const), found, note: failed ? found : undefined, updatedAt: now };
    if (row) await ctx.db.patch(row._id, fields);
    else await ctx.db.insert("downloads", { key, ...fields, copies: [], tried: [], progress: 0, createdAt: now });
  },
});
