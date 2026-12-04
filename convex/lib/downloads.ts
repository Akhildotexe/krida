import { LANGUAGE_GROUPS, languageFor, rankSources, sourceKey, type RankContext, type SourceOption } from "./rank";

/*
 * Getting a title onto TorBox when no good copy is there yet (docs/downloads.md). The rules are here, apart from the
 * TorBox and Convex calls, so tests can hold them to exact answers.
 */

/** TorBox Pro downloads 10 torrents at once, the most any plan allows; ready files don't count. */
export const TORBOX_SLOTS = 10;
/**
 * Getting lists ready overnight never takes more than this many of them, so a press of Get it always has room.
 * Watching takes no slot: a ready file streams without one.
 */
export const AUTO_SLOTS = 8;
/** New torrents the overnight job hands TorBox in a night. */
export const AUTO_ADDS_PER_NIGHT = 40;
/** New torrents Krida hands TorBox in any hour, overnight and Get it together. TorBox refuses more than 60. */
export const ADDS_PER_HOUR = 50;
/** Titles the overnight job looks up in a night: AIOStreams' host rate limits a burst of lookups. */
export const AUTO_LOOKUPS_PER_NIGHT = 60;
/** The top of each profile's picks that gets ready overnight, after Plan to watch. */
export const PICKS_TO_PREPARE = 5;
/** A title the job found nothing for, or whose copies all failed, is looked at again after this. */
export const RECHECK_MS = 14 * 24 * 60 * 60 * 1000;
/** A title that already had a good copy is looked at again after this: TorBox forgets files after 30 days unwatched. */
export const FINE_FOR_MS = 7 * 24 * 60 * 60 * 1000;
/** A copy with no progress for this long is dropped for the next one. TorBox itself drops one after 2 days. */
export const STALL_MS = 45 * 60 * 1000;
/**
 * A copy TorBox has found nobody sharing in this long is dropped for the next one. One with nobody sharing sits at
 * 0% for good (November 2026: 0 seeds after an hour on 9 old Telugu films); shared ones showed seeds in 33–56 s.
 */
export const NO_SEEDS_MS = 5 * 60 * 1000;
/** A copy with people sharing it that still hasn't started (reading its file list, a slow swarm) gets this long. */
export const NO_START_MS = 20 * 60 * 1000;
/** Copies tried for one title, best first and one at a time, before giving up on it. */
export const MAX_COPIES = 8;
/** How often a download in progress is checked on. */
export const TICK_MS = 30_000;
/** A film bigger than this takes hours on a slow swarm and more than a browser stream needs. */
const MAX_FILM_BYTES = 25e9;
/** No film fits in this; a file this small listed as one is a fake or a sample. */
const MIN_FILM_BYTES = 200e6;
const NOT_VIDEO = /\.(exe|msi|bat|cmd|scr|lnk|zip|rar|7z|iso|apk|dmg|txt|nfo|url)$/i;

const RES_ORDER: Record<string, number> = { "2160p": 4, "1440p": 3, "1080p": 3, "720p": 2, SD: 1 };
const rank = (resolution?: string) => RES_ORDER[resolution ?? ""] ?? 0;

/** What a title has on TorBox: a good copy, only a weak one (below 720p, a cam, the wrong language), or nothing. */
export type Readiness = "good" | "weak" | "none";

export type Offer = {
  readiness: Readiness;
  /** The best copy ready now, as the source sheet labels it. */
  ready?: { resolution?: string; quality?: string };
  /** The copy Get it would download, best first; the second is raced with the first when seeders are few. */
  copies: SourceOption[];
  /** Every copy that could be downloaded, offered or not: a copy picked in the source sheet is one of these. */
  pickable: SourceOption[];
};

type Listing = Parameters<typeof rankSources>[0][number];

function weakness(o: SourceOption, ctx: RankContext) {
  if (o.quality === "CAM") return "cam";
  if (rank(o.resolution) < 2) return "resolution";
  if (o.mismatch) return "episode";
  const want = languageFor(ctx.audioLang);
  if (want && o.languages.length && !o.languages.some((l) => l === want || LANGUAGE_GROUPS.includes(l))) return "language";
  return undefined;
}

/** Seeders count for a lot between two copies that look alike: they decide whether it finishes tonight or never. */
function fetchScore(o: SourceOption) {
  const seeds = o.seeders ?? 0;
  return o.score + 20 + Math.min(12, Math.log2(seeds + 1) * 3) - (o.seeders === undefined ? 2 : 0);
}

const words = (text: string) =>
  text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 3 && !STOP.has(w));
const STOP = new Set(["the", "and", "movie", "film", "season", "part"]);

/**
 * Whether a file could be this title: it names a word of the title, or its year. Addons sometimes list another film
 * with a close name (November 2026: "Wildwitch 2018" for Wildwood); playing it is a pick away, downloading it is a slot
 * and an hour. A year alone lets through titles whose files carry another language's name (Aadujeevitham for The
 * Goat Life).
 */
function namesTitle(o: SourceOption, name?: string, year?: string) {
  if (!name || !o.filename) return true;
  const file = new Set(words(o.filename));
  return words(name).some((w) => file.has(w)) || (!!year && o.filename.includes(year));
}

/** Whether a copy not on TorBox is worth downloading at all. */
function fetchable(o: SourceOption, ctx: RankContext, year?: string) {
  if (!o.uncached || o.unavailable || o.mismatch || o.quality === "CAM") return false;
  if (!namesTitle(o, ctx.name, year)) return false;
  // Fakes posing as a film: "khaleja-2010-1080p-webrip-yts-mx - Downloader.exe" (November 2026).
  if (o.filename && NOT_VIDEO.test(o.filename)) return false;
  if (ctx.type === "movie" && o.size !== undefined && o.size < MIN_FILM_BYTES) return false;
  if (o.seeders === 0) return false;
  if (o.speed === "buffer") return false;
  if (ctx.type === "movie" && (o.size ?? 0) > MAX_FILM_BYTES) return false;
  return true;
}

/**
 * What Krida can play now and what it could download. A weak ready copy only gets an offer when a download would be
 * clearly better: a step up in resolution, or the language that was asked for.
 */
export function offerFor(items: Listing[], ctx: RankContext, tried: string[] = [], year?: string): Offer {
  // Krida's pick is never a copy waiting to be downloaded.
  const { best, pick: ready } = rankSources(items, ctx);
  const why = ready && weakness(ready, ctx);
  const readiness: Readiness = !ready ? "none" : why ? "weak" : "good";
  const pickable = best
    .filter((o) => fetchable(o, ctx, year) && !o.keys.some((k) => tried.includes(k)))
    .sort((a, b) => fetchScore(b) - fetchScore(a));
  let copies = pickable;
  if (readiness === "good") copies = [];
  else if (ready) {
    copies = copies.filter((o) =>
      why === "language" ? !weakness(o, ctx) : rank(o.resolution) > rank(ready.resolution) || (why === "cam" && o.quality !== "CAM"),
    );
  }
  return { readiness, ready: ready && { resolution: ready.resolution, quality: ready.quality }, copies, pickable };
}

/** "1080p WEB-DL · 2.4 GB": a copy as Settings and the title page name it. */
export function copyLabel(o: Pick<SourceOption, "resolution" | "quality" | "size" | "packSize">) {
  const size = o.size ?? o.packSize;
  const gb = size ? `${size >= 1e9 ? (size / 1e9).toFixed(1) : (size / 1e9).toFixed(2)} GB` : undefined;
  return [[o.resolution === "SD" ? "SD" : o.resolution, o.quality].filter(Boolean).join(" "), gb].filter(Boolean).join(" · ") || "A copy";
}

/** One listing's key, as `tried` and the downloads table store it. */
export const listingKey = (item: Listing) => sourceKey(item);

// ---------- Following a copy on TorBox ----------

/** What TorBox says about one torrent (`/torrents/mylist?id=`), the fields this needs. */
export type TorboxTorrent = {
  id: number;
  hash?: string;
  download_state?: string;
  progress?: number;
  download_speed?: number;
  seeds?: number;
  peers?: number;
  eta?: number;
  download_finished?: boolean;
  download_present?: boolean;
  cached?: boolean;
  /** TorBox counts this torrent against its slots. */
  active?: boolean;
  updated_at?: string;
};

/** TorBox says it drops a download that hasn't moved in 2 days. */
const DEAD_MS = 2 * 24 * 60 * 60 * 1000;

/**
 * Whether a torrent on the account takes one of TorBox's slots: an unfinished one TorBox calls active, or one that
 * changed in the last 2 days, since TorBox may still be starting it. One stuck longer that TorBox doesn't call active
 * holds nothing (December 2026: 11 torrents at 0% "checking" for 2–4 weeks, none active, kept every Get it waiting).
 */
export function takesSlot(torrent: TorboxTorrent, now: number) {
  if (torrent.download_finished || torrent.cached || /expired|failed|error/i.test(torrent.download_state ?? "")) return false;
  if (torrent.active) return true;
  return !(now - Date.parse(torrent.updated_at ?? "") > DEAD_MS);
}

export type CopyState = {
  status: "adding" | "queued" | "downloading" | "done" | "stalled" | "removed";
  progress: number;
  /** When `progress` last moved, or when the copy was added. */
  movedAt: number;
  addedAt: number;
  seeds?: number;
  speed?: number;
  eta?: number;
  /** Why a stalled copy was dropped: "nobody" when TorBox never found anyone sharing it. */
  why?: "nobody";
};

/** Where a copy stands after TorBox's latest answer: finished, still moving, or stuck long enough to drop. */
export function follow(copy: CopyState, torrent: TorboxTorrent | undefined, now: number): CopyState {
  if (!torrent) return copy.status === "queued" ? copy : { ...copy, status: "removed" };
  const done = !!torrent.download_finished || !!torrent.cached || /^(cached|completed|uploading|seeding)/i.test(torrent.download_state ?? "");
  const progress = done ? 1 : Math.max(0, Math.min(1, torrent.progress ?? 0));
  const moved = progress > copy.progress + 0.001;
  const movedAt = moved ? now : copy.movedAt;
  const next: CopyState = {
    ...copy,
    status: done ? "done" : "downloading",
    progress,
    movedAt,
    seeds: torrent.seeds,
    speed: torrent.download_speed,
    eta: torrent.eta && torrent.eta > 0 ? torrent.eta : undefined,
  };
  if (done) return next;
  const age = now - copy.addedAt;
  if (progress > 0) return now - movedAt > STALL_MS ? { ...next, status: "stalled" } : next;
  if ((torrent.seeds ?? 0) === 0 && age > NO_SEEDS_MS) return { ...next, status: "stalled", why: "nobody" };
  return age > NO_START_MS ? { ...next, status: "stalled" } : next;
}

/** The title's progress: its furthest copy. */
export const furthest = (copies: Pick<CopyState, "progress" | "eta" | "status">[]) => {
  const live = copies.filter((c) => c.status === "downloading" || c.status === "done");
  const top = live.sort((a, b) => b.progress - a.progress)[0];
  return { progress: top?.progress ?? 0, eta: top?.eta };
};
