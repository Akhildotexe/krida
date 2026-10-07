import { ConvexError, v } from "convex/values";
import {
  action,
  internalAction,
  internalMutation,
  internalQuery,
  mutation,
  query,
  type ActionCtx,
  type QueryCtx,
} from "./_generated/server";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { randomHex, requireProfile } from "./lib/auth";
import {
  authorizeUrl,
  ISSUER,
  parseLibrary,
  pkcePair,
  REDIRECT_URIS,
  revoke,
  simkl,
  SimklAuthError,
  tokenGrant,
  type SimklEntry,
} from "./lib/simkl";
import { mapLimit } from "./lib/tmdb";
import { mediaValidator, trackedStatusValidator } from "./schema";

/**
 * Simkl, per profile: connect with OAuth, import the library (watched, watching, dropped, ratings,
 * plan to watch), keep it current, and mark what you finish in Krida as watched there.
 *
 * Syncing follows Simkl's rules: one full pull the first time, then only what /sync/activities says
 * moved. It runs when someone opens Krida (at most hourly) or presses Sync now, never on a timer.
 */

const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;
const STATE_TTL = 15 * MINUTE;
const SYNC_EVERY = 60 * MINUTE;
const SYNC_LEASE = 10 * MINUTE;
const KITSU = "https://anime-kitsu.strem.fun";

async function connectionFor(ctx: QueryCtx, profileId: Id<"profiles">) {
  return await ctx.db
    .query("connections")
    .withIndex("by_profile", (q) => q.eq("profileId", profileId).eq("provider", "simkl"))
    .first();
}

const isSyncing = (c: Doc<"connections">) => !!c.syncing && c.syncing > Date.now() - SYNC_LEASE;

// ---------------------------------------------------------------------------------------------
// Connecting

/** Step 1: a PKCE pair and state for this profile, and the Simkl consent page to send the browser to. */
export const start = mutation({
  args: { token: v.string(), redirectUri: v.string() },
  handler: async (ctx, { token, redirectUri }) => {
    const me = await requireProfile(ctx, token);
    if (!REDIRECT_URIS.includes(redirectUri))
      throw new ConvexError({ code: "BAD_REDIRECT", message: "Simkl can only send you back to krida-tv.vercel.app." });
    for (const old of await ctx.db.query("oauthStates").collect())
      if (old.createdAt < Date.now() - STATE_TTL) await ctx.db.delete(old._id);
    const { verifier, challenge } = await pkcePair();
    const state = randomHex(16);
    await ctx.db.insert("oauthStates", {
      state,
      profileId: me._id,
      provider: "simkl",
      verifier,
      redirectUri,
      createdAt: Date.now(),
    });
    return authorizeUrl(state, challenge, redirectUri);
  },
});

/** Step 2: Simkl sent the browser back with a code; trade it for tokens and start the import. */
export const finish = action({
  args: { token: v.string(), code: v.string(), state: v.string(), iss: v.optional(v.string()) },
  handler: async (ctx, { token, code, state, iss }): Promise<{ name: string }> => {
    const profileId: Id<"profiles"> | null = await ctx.runQuery(internal.profiles.validate, { token });
    if (!profileId) throw new ConvexError({ code: "AUTH", message: "Sign in to Krida again, then connect Simkl." });
    // Mix-up protection: the answer has to come from Simkl itself.
    if (iss !== ISSUER) throw new ConvexError({ code: "ISSUER", message: "That sign-in didn’t come from Simkl. Try connecting again." });
    const pending: { verifier: string; redirectUri: string } | null = await ctx.runMutation(internal.simkl.consumeState, {
      state,
      profileId,
    });
    if (!pending)
      throw new ConvexError({
        code: "STATE",
        message: "That Simkl sign-in expired or was started on another profile. Try connecting again.",
      });
    let tokens;
    try {
      tokens = await tokenGrant({
        grant_type: "authorization_code",
        code,
        code_verifier: pending.verifier,
        redirect_uri: pending.redirectUri,
      });
    } catch {
      throw new ConvexError({ code: "EXCHANGE", message: "Simkl didn’t accept the sign-in. Try connecting again." });
    }
    let account: { name: string; avatar?: string } | undefined;
    try {
      const settings = await simkl<any>("/users/settings", tokens.accessToken);
      const name = settings?.user?.name;
      if (typeof name === "string") account = { name, avatar: typeof settings.user.avatar === "string" ? settings.user.avatar : undefined };
    } catch {
      // The account name is a nicety; the connection works without it.
    }
    await ctx.runMutation(internal.simkl.saveConnection, { profileId, ...tokens, account });
    await ctx.scheduler.runAfter(0, internal.simkl.sync, { profileId });
    return { name: account?.name ?? "Simkl" };
  },
});

export const consumeState = internalMutation({
  args: { state: v.string(), profileId: v.id("profiles") },
  handler: async (ctx, { state, profileId }) => {
    const row = await ctx.db
      .query("oauthStates")
      .withIndex("by_state", (q) => q.eq("state", state))
      .first();
    if (!row) return null;
    await ctx.db.delete(row._id);
    if (row.profileId !== profileId || row.createdAt < Date.now() - STATE_TTL) return null;
    return { verifier: row.verifier, redirectUri: row.redirectUri };
  },
});

export const saveConnection = internalMutation({
  args: {
    profileId: v.id("profiles"),
    accessToken: v.string(),
    refreshToken: v.optional(v.string()),
    expiresAt: v.optional(v.number()),
    scope: v.string(),
    account: v.optional(v.object({ name: v.string(), avatar: v.optional(v.string()) })),
  },
  handler: async (ctx, { profileId, ...tokens }) => {
    const existing = await connectionFor(ctx, profileId);
    // A fresh connection (maybe another Simkl account) starts over with a full import.
    const doc = {
      profileId,
      provider: "simkl" as const,
      ...tokens,
      writeBack: existing?.writeBack ?? true,
      connectedAt: Date.now(),
    };
    if (existing) await ctx.db.replace(existing._id, doc);
    else await ctx.db.insert("connections", doc);
  },
});

// ---------------------------------------------------------------------------------------------
// What Settings shows, and its controls

export const status = query({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    const me = await requireProfile(ctx, token);
    const c = await connectionFor(ctx, me._id);
    if (!c) return null;
    const rows = await ctx.db
      .query("tracked")
      .withIndex("by_profile", (q) => q.eq("profileId", me._id).eq("source", "simkl"))
      .collect();
    return {
      account: c.account ?? null,
      syncing: isSyncing(c),
      imported: c.snapshot !== undefined,
      lastSyncAt: c.lastSyncAt ?? null,
      lastError: c.lastError ?? null,
      needsReconnect: c.needsReconnect ?? false,
      writeBack: c.writeBack,
      canWrite: c.scope.includes("media:write"),
      titles: rows.length,
      watched: rows.filter((r) => r.status === "completed" || r.status === "watching").length,
      rated: rows.filter((r) => r.rating !== undefined).length,
      planned: rows.filter((r) => r.status === "plantowatch").length,
    };
  },
});

/** Called when the app opens: catch up with Simkl if it's been a while. */
export const touch = mutation({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    const me = await requireProfile(ctx, token);
    const c = await connectionFor(ctx, me._id);
    if (!c || c.needsReconnect || isSyncing(c)) return;
    if (c.lastSyncAt && c.lastSyncAt > Date.now() - SYNC_EVERY) return;
    await ctx.scheduler.runAfter(0, internal.simkl.sync, { profileId: me._id });
  },
});

export const syncNow = mutation({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    const me = await requireProfile(ctx, token);
    const c = await connectionFor(ctx, me._id);
    if (!c || isSyncing(c)) return;
    await ctx.scheduler.runAfter(0, internal.simkl.sync, { profileId: me._id });
  },
});

export const setWriteBack = mutation({
  args: { token: v.string(), writeBack: v.boolean() },
  handler: async (ctx, { token, writeBack }) => {
    const me = await requireProfile(ctx, token);
    const c = await connectionFor(ctx, me._id);
    if (c) await ctx.db.patch(c._id, { writeBack });
  },
});

export const disconnect = mutation({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    const me = await requireProfile(ctx, token);
    const c = await connectionFor(ctx, me._id);
    if (!c) return;
    await ctx.db.delete(c._id);
    await ctx.scheduler.runAfter(0, internal.simkl.forget, {
      profileId: me._id,
      token: c.refreshToken ?? c.accessToken,
    });
  },
});

/** After disconnecting: revoke the grant, drop the imported titles, and recompute picks without them. */
export const forget = internalAction({
  args: { profileId: v.id("profiles"), token: v.string() },
  handler: async (ctx, { profileId, token }) => {
    await revoke(token);
    while (await ctx.runMutation(internal.simkl.clearSome, { profileId })) {
      // Deleting in batches keeps each mutation small.
    }
    await ctx.scheduler.runAfter(0, internal.recs.computeAll, {});
  },
});

export const clearSome = internalMutation({
  args: { profileId: v.id("profiles") },
  handler: async (ctx, { profileId }) => {
    // Reconnected meanwhile: the new import owns these rows now.
    if (await connectionFor(ctx, profileId)) return false;
    const rows = await ctx.db
      .query("tracked")
      .withIndex("by_profile", (q) => q.eq("profileId", profileId).eq("source", "simkl"))
      .take(500);
    for (const r of rows) await ctx.db.delete(r._id);
    return rows.length === 500;
  },
});

// ---------------------------------------------------------------------------------------------
// Syncing

export const connection = internalQuery({
  args: { profileId: v.id("profiles") },
  handler: async (ctx, { profileId }) => await connectionFor(ctx, profileId),
});

export const claimSync = internalMutation({
  args: { profileId: v.id("profiles") },
  handler: async (ctx, { profileId }) => {
    const c = await connectionFor(ctx, profileId);
    if (!c || isSyncing(c)) return false;
    await ctx.db.patch(c._id, { syncing: Date.now() });
    return true;
  },
});

export const patchConnection = internalMutation({
  args: {
    profileId: v.id("profiles"),
    patch: v.object({
      accessToken: v.optional(v.string()),
      refreshToken: v.optional(v.string()),
      expiresAt: v.optional(v.number()),
      scope: v.optional(v.string()),
      snapshot: v.optional(v.string()),
      lastSyncAt: v.optional(v.number()),
      lastError: v.optional(v.string()),
      needsReconnect: v.optional(v.boolean()),
      done: v.optional(v.boolean()),
    }),
  },
  handler: async (ctx, { profileId, patch: { done, ...patch } }) => {
    const c = await connectionFor(ctx, profileId);
    if (!c) return;
    await ctx.db.patch(c._id, {
      ...patch,
      ...(done ? { syncing: undefined } : {}),
      ...(done && !patch.lastError ? { lastError: undefined } : {}),
    });
  },
});

export const knownIds = internalQuery({
  args: { profileId: v.id("profiles") },
  handler: async (ctx, { profileId }) => {
    const rows = await ctx.db
      .query("tracked")
      .withIndex("by_profile", (q) => q.eq("profileId", profileId).eq("source", "simkl"))
      .collect();
    return rows.map((r) => ({ externalId: r.externalId, id: r.id }));
  },
});

const trackedFields = {
  externalId: v.number(),
  id: v.string(),
  imdb: v.optional(v.string()),
  type: v.union(v.literal("movie"), v.literal("series")),
  name: v.string(),
  poster: v.optional(v.string()),
  year: v.optional(v.string()),
  status: trackedStatusValidator,
  rating: v.optional(v.number()),
  watchedEpisodes: v.optional(v.number()),
  totalEpisodes: v.optional(v.number()),
  nextSeason: v.optional(v.number()),
  nextEpisode: v.optional(v.number()),
  lastWatchedAt: v.optional(v.number()),
  addedAt: v.optional(v.number()),
};

export const applyEntries = internalMutation({
  args: { profileId: v.id("profiles"), entries: v.array(v.object(trackedFields)) },
  handler: async (ctx, { profileId, entries }) => {
    for (const e of entries) {
      const existing = await ctx.db
        .query("tracked")
        .withIndex("by_profile_external", (q) =>
          q.eq("profileId", profileId).eq("source", "simkl").eq("externalId", e.externalId),
        )
        .first();
      const doc = { profileId, source: "simkl" as const, ...e };
      if (existing) await ctx.db.replace(existing._id, doc);
      else await ctx.db.insert("tracked", doc);
    }
  },
});

export const removeMissing = internalMutation({
  args: { profileId: v.id("profiles"), keep: v.array(v.number()) },
  handler: async (ctx, { profileId, keep }) => {
    const keepSet = new Set(keep);
    const rows = await ctx.db
      .query("tracked")
      .withIndex("by_profile", (q) => q.eq("profileId", profileId).eq("source", "simkl"))
      .collect();
    let removed = 0;
    for (const r of rows)
      if (!keepSet.has(r.externalId)) {
        await ctx.db.delete(r._id);
        removed++;
        // Gone from Simkl: also gone from My list, if that's where it came from.
        const listed = await ctx.db
          .query("library")
          .withIndex("by_profile_imdb", (q) => q.eq("profileId", profileId).eq("imdbId", r.id))
          .first();
        if (listed?.source === "simkl") await ctx.db.delete(listed._id);
      }
    return removed;
  },
});

/** A token that works for the next few minutes, refreshing it first if it's close to expiring. */
async function freshToken(ctx: ActionCtx, c: Doc<"connections">, force = false) {
  if (!force && (!c.expiresAt || c.expiresAt - Date.now() > DAY)) return c.accessToken;
  if (!c.refreshToken) throw new SimklAuthError("expired");
  const t = await tokenGrant({ grant_type: "refresh_token", refresh_token: c.refreshToken });
  await ctx.runMutation(internal.simkl.patchConnection, {
    profileId: c.profileId,
    patch: { accessToken: t.accessToken, refreshToken: t.refreshToken ?? c.refreshToken, expiresAt: t.expiresAt, scope: t.scope || c.scope },
  });
  return t.accessToken;
}

/** Krida opens anime by Kitsu id; Simkl may only know its MyAnimeList id. */
async function resolveId(e: SimklEntry): Promise<string | undefined> {
  if (e.anime && e.kitsu) return `kitsu:${e.kitsu}`;
  if (e.anime && e.mal) {
    try {
      const res = await fetch(`${KITSU}/meta/${e.type}/mal:${e.mal}.json`);
      const id = res.ok ? (await res.json())?.meta?.id : undefined;
      if (typeof id === "string" && id.startsWith("kitsu:")) return id;
    } catch {
      // Fall back to IMDb below.
    }
  }
  return e.imdb;
}

async function store(ctx: ActionCtx, profileId: Id<"profiles">, entries: SimklEntry[]) {
  if (entries.length === 0) return 0;
  const known: { externalId: number; id: string }[] = await ctx.runQuery(internal.simkl.knownIds, { profileId });
  const idFor = new Map(known.map((k) => [k.externalId, k.id]));
  const resolved = await mapLimit(entries, 6, async (e) => {
    const id = idFor.get(e.simklId) ?? (await resolveId(e));
    if (!id) return null;
    const { simklId, anime: _anime, imdb, kitsu: _kitsu, mal: _mal, ...rest } = e;
    return { externalId: simklId, id, imdb: imdb && imdb !== id ? imdb : undefined, ...rest };
  });
  const rows = resolved.filter((r): r is NonNullable<typeof r> => r !== null);
  for (let i = 0; i < rows.length; i += 200) {
    const chunk = rows.slice(i, i + 200);
    await ctx.runMutation(internal.simkl.applyEntries, { profileId, entries: chunk });
    // The Simkl watchlist is part of My list.
    await ctx.runMutation(internal.library.fromSimkl, {
      profileId,
      planned: chunk
        .filter((r) => r.status === "plantowatch")
        .map((r) => ({ id: r.id, type: r.type, name: r.name, poster: r.id.startsWith("tt") ? undefined : r.poster, year: r.year, addedAt: r.addedAt })),
      notPlanned: chunk.filter((r) => r.status !== "plantowatch").map((r) => r.id),
    });
  }
  return rows.length;
}

const simklIds = (body: any) => {
  const out: number[] = [];
  for (const kind of ["movies", "shows", "anime"])
    for (const row of Array.isArray(body?.[kind]) ? body[kind] : []) {
      const id = (row?.movie ?? row?.show ?? row?.anime ?? row)?.ids?.simkl;
      if (typeof id === "number") out.push(id);
    }
  return out;
};

export const sync = internalAction({
  args: { profileId: v.id("profiles") },
  handler: async (ctx, { profileId }) => {
    if (!(await ctx.runMutation(internal.simkl.claimSync, { profileId }))) return;
    const conn: Doc<"connections"> | null = await ctx.runQuery(internal.simkl.connection, { profileId });
    if (!conn) return;
    try {
      let token = await freshToken(ctx, conn);
      let activities: any;
      try {
        activities = await simkl<any>("/sync/activities", token);
      } catch (error) {
        // A 401 before the token says it expires: refresh once and retry.
        if (!(error instanceof SimklAuthError)) throw error;
        token = await freshToken(ctx, conn, true);
        activities = await simkl<any>("/sync/activities", token);
      }
      const prev = conn.snapshot ? JSON.parse(conn.snapshot) : null;
      let changed = false;
      if (!prev) {
        // First import: the whole library, one type at a time as Simkl asks.
        const entries: SimklEntry[] = [];
        for (const type of ["shows", "movies", "anime"])
          entries.push(...parseLibrary(await simkl<any>(`/sync/all-items/${type}`, token, { params: { language: "en" } })));
        await store(ctx, profileId, entries);
        await ctx.runMutation(internal.simkl.removeMissing, { profileId, keep: entries.map((e) => e.simklId) });
        changed = true;
      } else if (activities?.all !== prev.all) {
        const from: string = prev.all;
        const blocks = ["tv_shows", "anime", "movies"];
        const moved = (key: string) => blocks.some((b) => activities?.[b]?.[key] !== prev?.[b]?.[key]);
        if (["watching", "plantowatch", "hold", "completed", "dropped"].some(moved)) {
          await store(ctx, profileId, parseLibrary(await simkl<any>("/sync/all-items", token, { params: { date_from: from, language: "en" } })));
          changed = true;
        }
        if (moved("rated_at")) {
          await store(ctx, profileId, parseLibrary(await simkl<any>("/sync/ratings", token, { params: { date_from: from, language: "en" } })));
          changed = true;
        }
        if (moved("removed_from_list")) {
          const body = await simkl<any>("/sync/all-items", token, { params: { extended: "simkl_ids_only" } });
          const keep = simklIds(body);
          // An answer in a shape we don't recognise must never wipe the library.
          if (keep.length > 0 || Object.keys(body ?? {}).length === 0) {
            if ((await ctx.runMutation(internal.simkl.removeMissing, { profileId, keep })) > 0) changed = true;
          }
        }
      }
      await ctx.runMutation(internal.simkl.patchConnection, {
        profileId,
        patch: { snapshot: JSON.stringify(activities), lastSyncAt: Date.now(), needsReconnect: false, done: true },
      });
      if (changed) await ctx.scheduler.runAfter(0, internal.recs.computeAll, {});
    } catch (error) {
      const auth = error instanceof SimklAuthError;
      console.warn("simkl sync failed", error instanceof Error ? error.message : error);
      await ctx.runMutation(internal.simkl.patchConnection, {
        profileId,
        patch: {
          lastError: auth
            ? "Simkl signed Krida out. Connect again to keep your history in sync."
            : "Couldn’t reach Simkl. Krida tries again next time you open it.",
          needsReconnect: auth ? true : undefined,
          done: true,
        },
      });
    }
  },
});

/** Start the next sync from scratch: a full import (used after changing what an import keeps). */
export const resetImport = internalMutation({
  args: { profileId: v.id("profiles") },
  handler: async (ctx, { profileId }) => {
    const c = await connectionFor(ctx, profileId);
    if (c) await ctx.db.patch(c._id, { snapshot: undefined, syncing: undefined });
  },
});

// ---------------------------------------------------------------------------------------------
// Writing back

/** The /sync/history body for something finished in Krida. Anime go under shows[], by Kitsu id. */
function historyBody(media: typeof mediaValidator.type) {
  const watched_at = new Date().toISOString();
  const kitsu = media.imdbId.startsWith("kitsu:") ? Number(media.imdbId.slice(6)) : undefined;
  const ids = kitsu ? { kitsu } : media.imdbId.startsWith("tt") ? { imdb: media.imdbId } : null;
  if (!ids) return null;
  const year = media.year ? Number.parseInt(media.year, 10) || undefined : undefined;
  if (media.type === "movie")
    return kitsu
      ? { shows: [{ title: media.name, ids, watched_at }] }
      : { movies: [{ title: media.name, year, ids, watched_at }] };
  if (media.season === undefined || media.episode === undefined) return null;
  if (kitsu) return { shows: [{ title: media.name, ids, episodes: [{ number: media.episode, watched_at }] }] };
  return {
    shows: [{ title: media.name, year, ids, seasons: [{ number: media.season, episodes: [{ number: media.episode, watched_at }] }] }],
  };
}

/** Saved to My list in Krida: put it on the Simkl watchlist too. */
export const addToWatchlist = internalAction({
  args: {
    profileId: v.id("profiles"),
    item: v.object({
      id: v.string(),
      type: v.union(v.literal("movie"), v.literal("series")),
      name: v.string(),
      year: v.optional(v.string()),
    }),
  },
  handler: async (ctx, { profileId, item }) => {
    const conn: Doc<"connections"> | null = await ctx.runQuery(internal.simkl.connection, { profileId });
    if (!conn || !conn.writeBack || conn.needsReconnect || !conn.scope.includes("media:write")) return;
    const kitsu = item.id.startsWith("kitsu:") ? Number(item.id.slice(6)) : undefined;
    const ids = kitsu ? { kitsu } : item.id.startsWith("tt") ? { imdb: item.id } : null;
    if (!ids) return;
    const year = item.year ? Number.parseInt(item.year, 10) || undefined : undefined;
    const entry = { title: item.name, year, ids, to: "plantowatch" };
    const body = item.type === "movie" && !kitsu ? { movies: [entry] } : { shows: [entry] };
    try {
      await simkl("/sync/add-to-list", await freshToken(ctx, conn), { method: "POST", body });
    } catch (error) {
      console.warn("simkl add to watchlist failed", error instanceof Error ? error.message : error);
    }
  },
});

export const markWatched = internalAction({
  args: { profileId: v.id("profiles"), media: mediaValidator },
  handler: async (ctx, { profileId, media }) => {
    const conn: Doc<"connections"> | null = await ctx.runQuery(internal.simkl.connection, { profileId });
    if (!conn || !conn.writeBack || conn.needsReconnect || !conn.scope.includes("media:write")) return;
    const body = historyBody(media);
    if (!body) return;
    try {
      let token = await freshToken(ctx, conn);
      try {
        await simkl("/sync/history", token, { method: "POST", body });
      } catch (error) {
        if (!(error instanceof SimklAuthError)) throw error;
        token = await freshToken(ctx, conn, true);
        await simkl("/sync/history", token, { method: "POST", body });
      }
    } catch (error) {
      console.warn("simkl mark watched failed", error instanceof Error ? error.message : error);
    }
  },
});

// ---------------------------------------------------------------------------------------------
// Reading it back for the app

/** Simkl status for a set of titles (search results, a title page). */
export async function trackedFor(ctx: QueryCtx, profileId: Id<"profiles">, ids: string[]) {
  const out = new Map<string, Doc<"tracked">>();
  for (const id of ids) {
    const row = await ctx.db
      .query("tracked")
      .withIndex("by_profile_id", (q) => q.eq("profileId", profileId).eq("id", id))
      .first();
    if (row) out.set(id, row);
  }
  return out;
}

export const forTitle = query({
  args: { token: v.string(), id: v.string() },
  handler: async (ctx, { token, id }) => {
    const me = await requireProfile(ctx, token);
    const row = (await trackedFor(ctx, me._id, [id])).get(id);
    if (!row) return null;
    return {
      status: row.status,
      rating: row.rating ?? null,
      watchedEpisodes: row.watchedEpisodes ?? null,
      totalEpisodes: row.totalEpisodes ?? null,
      next: row.nextEpisode !== undefined ? { season: row.nextSeason ?? 1, episode: row.nextEpisode } : null,
    };
  },
});

/** Debugging aid (CLI only): a few raw rows of one Simkl bucket, without any tokens. */
export const inspect = internalAction({
  args: { profileId: v.id("profiles"), path: v.string(), params: v.optional(v.record(v.string(), v.string())) },
  handler: async (ctx, { profileId, path, params }) => {
    const conn: Doc<"connections"> | null = await ctx.runQuery(internal.simkl.connection, { profileId });
    if (!conn) return null;
    const body = await simkl<any>(path, await freshToken(ctx, conn), { params: params ?? {} });
    const out: Record<string, unknown> = {};
    for (const [k, list] of Object.entries(body ?? {})) out[k] = Array.isArray(list) ? { count: list.length, sample: list.slice(0, 2) } : list;
    return out;
  },
});
