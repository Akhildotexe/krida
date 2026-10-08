import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { hiddenBy } from "./unwatched";

// The browser imports this file too; runtime imports must stay browser-safe.

export type WatchStatus = Doc<"viewing">["state"];
export type TrackedStatus = Doc<"tracked">["status"];
/** The latest playback of a title in Krida, unless it was hidden from Continue watching. */
export type Played = { type: "movie" | "series"; finished: boolean };

/** Simkl has no Rewatching, and no Watching or On hold for movies: those stay in Krida. */
export function syncableStatus(type: "movie" | "series", id: string, state: WatchStatus): state is TrackedStatus {
  return state !== "rewatching" && !(type === "movie" && !id.startsWith("kitsu:") && (state === "watching" || state === "hold"));
}

/**
 * The Simkl list that stands for a Krida status. A rewatch shows there as Watched. A movie under way or
 * on hold stays where Simkl has it if that's Watched (a rewatch), else it waits in Plan to watch.
 */
export function simklListFor(type: "movie" | "series", id: string, state: WatchStatus, tracked?: TrackedStatus | null): TrackedStatus {
  if (syncableStatus(type, id, state)) return state;
  return state === "rewatching" || tracked === "completed" ? "completed" : "plantowatch";
}

/**
 * Where a profile stands with a title. One rule for every screen: an explicit choice in Krida, then
 * Simkl's On hold or Dropped, then playback in Krida, then the rest of Simkl, then My list. Plan to
 * watch only counts while the title is in My list.
 */
export function watchStatusOf({ local, tracked, saved, played }: {
  local?: WatchStatus | null; tracked?: TrackedStatus | null; saved?: boolean; played?: Played | null;
}): WatchStatus | null {
  if (local && (local !== "plantowatch" || saved)) return local;
  if (tracked === "hold" || tracked === "dropped") return tracked;
  // A finished last episode defers to Simkl's Watched: the rest may have been watched elsewhere.
  if (played && !(played.finished && tracked === "completed"))
    return played.type === "movie" && played.finished ? "completed" : "watching";
  if (tracked === "completed" || tracked === "watching") return tracked;
  return saved ? "plantowatch" : null;
}

/** Everything that decides one title's status, read with indexes. */
export async function titleStatus(ctx: QueryCtx, profileId: Id<"profiles">, id: string) {
  const [localRow, trackedRow, saved, latestRow, correction] = await Promise.all([
    ctx.db.query("viewing").withIndex("by_title", (q) => q.eq("profileId", profileId).eq("id", id)).first(),
    ctx.db.query("tracked").withIndex("by_profile_id", (q) => q.eq("profileId", profileId).eq("id", id)).first(),
    ctx.db.query("library").withIndex("by_profile_imdb", (q) => q.eq("profileId", profileId).eq("imdbId", id)).first(),
    ctx.db.query("progress").withIndex("by_profile_imdb", (q) => q.eq("profileId", profileId).eq("media.imdbId", id)).order("desc").first(),
    ctx.db.query("unwatched").withIndex("by_title", (q) => q.eq("profileId", profileId).eq("id", id)).first(),
  ]);
  const corrections = new Map(correction ? [[id, correction.at]] : []);
  const local = localRow && (localRow.state === "plantowatch" || !hiddenBy(corrections, id, localRow.at)) ? localRow : null;
  const tracked = trackedRow && (trackedRow.status === "plantowatch" || !hiddenBy(corrections, id, trackedRow.lastWatchedAt)) ? trackedRow : null;
  const latest = latestRow && !hiddenBy(corrections, id, latestRow.updatedAt) ? latestRow : null;
  const played = latest && !latest.hidden ? { type: latest.media.type, finished: latest.finished } : null;
  return { local, tracked, saved, latest, played,
    status: watchStatusOf({ local: local?.state, tracked: tracked?.status, saved: !!saved, played }) };
}
