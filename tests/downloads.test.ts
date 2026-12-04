/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { internal } from "../convex/_generated/api";
import schema from "../convex/schema";
import { follow, NO_SEEDS_MS, NO_START_MS, offerFor, STALL_MS, type CopyState } from "../convex/lib/downloads";
import { sourceKey } from "../convex/lib/rank";

// What AIOStreams lists: ⚡ on TorBox now, ⏳ a torrent TorBox doesn't have yet.
type Copy = { ready?: boolean; res?: string; quality?: string; size?: number; seeders?: number; langs?: string };
const copy = (filename: string, { ready = false, res = "1080p", quality = "WEB-DL", size = 3e9, seeders, langs = "Telugu" }: Copy = {}) => ({
  url: `https://addon.invalid/${encodeURIComponent(filename)}`,
  name: `[TB${ready ? "⚡" : "⏳"}] MediaFusion ${res}`,
  description: `🎥 ${quality}\n📦 ${(size / 1e9).toFixed(2)} GB${seeders !== undefined ? ` 👥 ${seeders}` : ""}\n🌎 ${langs}`,
  filename,
  size,
});
const film = { type: "movie" as const, audioLang: "tel" };

describe("offerFor", () => {
  test("a title with nothing on TorBox offers the best copy to download, and Play picks nothing", () => {
    const items = [
      copy("Old.Film.2008.480p.DVDRip.mkv", { res: "480p", size: 1.5e9, seeders: 13 }),
      copy("Old.Film.2008.1080p.WEB-DL.mkv", { size: 3.4e9 }),
      copy("Old.Film.2008.720p.DVDRip.mkv", { res: "720p", size: 1.6e9, seeders: 2 }),
    ];
    const offer = offerFor(items, film);
    expect(offer.readiness).toBe("none");
    expect(offer.ready).toBeUndefined();
    expect(offer.copies.map((o) => o.filename)).toEqual([
      "Old.Film.2008.1080p.WEB-DL.mkv",
      "Old.Film.2008.720p.DVDRip.mkv",
      "Old.Film.2008.480p.DVDRip.mkv",
    ]);
  });

  test("a good copy on TorBox offers nothing to download, but a copy picked by hand can still be got", () => {
    const items = [copy("Film.1080p.WEB-DL.mkv", { ready: true }), copy("Film.2160p.WEB-DL.mkv", { res: "2160p", size: 9e9, seeders: 40 })];
    const offer = offerFor(items, film);
    expect([offer.readiness, offer.ready, offer.copies]).toEqual(["good", { resolution: "1080p", quality: "WEB-DL" }, []]);
    expect(offer.pickable.map((o) => o.filename)).toEqual(["Film.2160p.WEB-DL.mkv"]);
  });

  test("programs and tiny files posing as the film are never downloaded", () => {
    const items = [
      copy("khaleja-2010-1080p-webrip-yts-mx - Downloader.exe", { seeders: 90, size: 2e6 }),
      copy("Khaleja.2010.1080p.WEB-DL.sample.mkv", { seeders: 50, size: 50e6 }),
      copy("Khaleja.2010.1080p.WEB-DL.mkv", { seeders: 25, size: 2.9e9 }),
    ];
    expect(offerFor(items, { ...film, name: "Khaleja" }, [], "2010").pickable.map((o) => o.filename)).toEqual(["Khaleja.2010.1080p.WEB-DL.mkv"]);
  });

  test("only SD ready offers a sharper copy, never another SD one", () => {
    const items = [
      copy("Film.480p.DVDRip.mkv", { ready: true, res: "480p", size: 0.7e9 }),
      copy("Film.576p.DVDRip.mkv", { res: "576p", size: 1e9, seeders: 50 }),
      copy("Film.720p.WEB-DL.mkv", { res: "720p", size: 1.5e9, seeders: 5 }),
    ];
    const offer = offerFor(items, film);
    expect(offer.readiness).toBe("weak");
    expect(offer.ready).toEqual({ resolution: "SD", quality: "WEB-DL" });
    expect(offer.copies.map((o) => o.filename)).toEqual(["Film.720p.WEB-DL.mkv"]);
  });

  test("copies with nobody sharing, cams, and ones already tried are never offered", () => {
    const tried = copy("Film.1080p.WEB-DL.mkv", { seeders: 30 });
    const items = [
      tried,
      copy("Film.1080p.HDCAM.mkv", { quality: "HDCAM", seeders: 90 }),
      copy("Film.720p.WEB-DL.mkv", { res: "720p", seeders: 0 }),
      copy("Film.720p.BluRay.mkv", { res: "720p", quality: "BluRay", seeders: 4 }),
    ];
    expect(offerFor(items, film, [sourceKey(tried)]).copies.map((o) => o.filename)).toEqual(["Film.720p.BluRay.mkv"]);
  });

  test("another film with a close name isn't downloaded; another language's name for this one is", () => {
    const named = { ...film, name: "Wildwood" };
    const items = [copy("Wildwitch.2018.1080p.WEB-DL.mkv", { seeders: 40 }), copy("Wildwood.2025.720p.WEB-DL.mkv", { res: "720p", seeders: 5 })];
    expect(offerFor(items, named, [], "2025").copies.map((o) => o.filename)).toEqual(["Wildwood.2025.720p.WEB-DL.mkv"]);
    const goat = [copy("Aadujeevitham (2024) Malayalam 1080p WEB-DL.mkv", { seeders: 12 })];
    expect(offerFor(goat, { ...film, name: "The Goat Life" }, [], "2024").copies.map((o) => o.filename)).toEqual(["Aadujeevitham (2024) Malayalam 1080p WEB-DL.mkv"]);
  });

  test("a film too big to finish tonight isn't offered", () => {
    const items = [copy("Film.2160p.Remux.mkv", { res: "2160p", size: 60e9, seeders: 30 }), copy("Film.1080p.WEB-DL.mkv", { seeders: 3 })];
    expect(offerFor(items, film).copies.map((o) => o.filename)).toEqual(["Film.1080p.WEB-DL.mkv"]);
  });
});

describe("follow", () => {
  const added = 1_000_000;
  const start: CopyState = { status: "downloading", progress: 0, movedAt: added, addedAt: added };

  test("progress moves the copy along and keeps when it last moved", () => {
    const next = follow(start, { id: 1, download_state: "downloading", progress: 0.42, seeds: 8, download_speed: 2e6, eta: 600 }, added + 60_000);
    expect(next).toEqual({ status: "downloading", progress: 0.42, movedAt: added + 60_000, addedAt: added, seeds: 8, speed: 2e6, eta: 600 });
  });

  test("a finished or cached torrent is done", () => {
    expect(follow(start, { id: 1, download_state: "cached", progress: 1 }, added).status).toBe("done");
    expect(follow(start, { id: 1, download_state: "uploading", progress: 0.99, download_finished: true }, added).progress).toBe(1);
  });

  test("a copy nobody is sharing is dropped after 5 minutes, and says so", () => {
    const nobody = { id: 1, download_state: "checking", progress: 0, seeds: 0, peers: 2 };
    expect(follow(start, nobody, added + NO_SEEDS_MS - 1)).toMatchObject({ status: "downloading" });
    expect(follow(start, nobody, added + NO_SEEDS_MS + 1)).toMatchObject({ status: "stalled", why: "nobody" });
  });

  test("a copy with people sharing it gets 20 minutes to start, then stops moving for 45", () => {
    const shared = { id: 1, download_state: "metaDL", progress: 0, seeds: 3 };
    expect(follow(start, shared, added + NO_START_MS - 1).status).toBe("downloading");
    expect(follow(start, shared, added + NO_START_MS + 1)).toEqual({ status: "stalled", progress: 0, movedAt: added, addedAt: added, seeds: 3 });
    const moving = { ...start, progress: 0.3, movedAt: added };
    expect(follow(moving, { id: 1, download_state: "stalled", progress: 0.3 }, added + STALL_MS + 1).status).toBe("stalled");
  });

  test("a torrent TorBox dropped is removed", () => {
    expect(follow(start, undefined, added).status).toBe("removed");
  });
});

describe("following a download", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  test("each check books the next while something downloads, and moves its progress", async () => {
    vi.useFakeTimers();
    vi.stubEnv("TORBOX_API_KEY", "fake-key");
    vi.stubGlobal("fetch", async (url: string | URL) =>
      String(url).includes("/torrents/mylist?bypass_cache=true&id=7")
        ? Response.json({ success: true, data: { id: 7, download_state: "downloading", progress: 0.25, seeds: 5, eta: 900 } })
        : new Response("{}", { status: 500 }),
    );
    const t = convexTest(schema, import.meta.glob(["../convex/**/*.ts", "../convex/**/*.js", "!../convex/**/*.d.ts"]));
    const now = Date.now();
    await t.run(async (ctx) => {
      await ctx.db.insert("downloads", {
        key: "movie:tt1", media: { type: "movie", imdbId: "tt1", videoId: "tt1", name: "Old film" }, why: "asked", state: "getting",
        copies: [{ sourceKey: "a", label: "1080p WEB-DL · 3.4 GB", torrentId: 7, status: "downloading", progress: 0, movedAt: now, addedAt: now }],
        tried: [], progress: 0, createdAt: now, updatedAt: now,
      });
    });
    const ticks = () => t.run(async (ctx) =>
      (await ctx.db.system.query("_scheduled_functions").collect()).filter((j) => j.name.includes("tick")).map((j) => j.state.kind));
    await t.mutation(internal.downloads.bookTick, {});
    expect(await ticks()).toEqual(["pending"]);
    // The first check runs, and leaves the next one booked.
    vi.advanceTimersByTime(31_000);
    await t.finishInProgressScheduledFunctions();
    expect(await ticks()).toEqual(["success", "pending"]);
    const row = await t.run(async (ctx) => await ctx.db.query("downloads").unique());
    expect([row?.progress, row?.eta, row?.copies[0].seeds]).toEqual([0.25, 900, 5]);
  });

  /** A title on TorBox whose copy nobody shares, after `before` copies already failed the same way. */
  async function nobodySharing(before: number) {
    vi.useFakeTimers();
    vi.stubEnv("TORBOX_API_KEY", "fake-key");
    vi.stubGlobal("fetch", async (url: string | URL) =>
      String(url).includes("/torrents/mylist?bypass_cache=true&id=7")
        ? Response.json({ success: true, data: { id: 7, download_state: "checking", progress: 0, seeds: 0, peers: 1 } })
        : new Response("{}", { status: 500 }),
    );
    const t = convexTest(schema, import.meta.glob(["../convex/**/*.ts", "../convex/**/*.js", "!../convex/**/*.d.ts"]));
    const at = Date.now() - NO_SEEDS_MS - 60_000;
    const failed = Array.from({ length: before }, (_, i) => ({
      sourceKey: `old${i}`, label: "720p HDRip · 1.2 GB", torrentId: 100 + i, status: "stalled" as const, why: "nobody" as const, progress: 0, movedAt: at, addedAt: at,
    }));
    await t.run(async (ctx) => {
      await ctx.db.insert("downloads", {
        key: "movie:tt1", media: { type: "movie", imdbId: "tt1", videoId: "tt1", name: "Old film" }, why: "plan", state: "getting",
        copies: [...failed, { sourceKey: "a", label: "1080p WEB-DL · 3.4 GB", torrentId: 7, status: "downloading", progress: 0, movedAt: at, addedAt: at }],
        tried: failed.map((c) => c.sourceKey), candidates: 8, progress: 0, createdAt: at, updatedAt: at,
      });
    });
    await t.action(internal.downloads.tick, {});
    const row = await t.run(async (ctx) => await ctx.db.query("downloads").unique());
    const next = await t.run(async (ctx) =>
      (await ctx.db.system.query("_scheduled_functions").collect()).filter((j) => j.name.includes("next")).length);
    return { row, next };
  }

  test("a copy nobody shares for 5 minutes is dropped, and the next one is started", async () => {
    const { row, next } = await nobodySharing(1);
    expect([row?.state, row?.note, row?.tried, row?.copies.map((c) => [c.status, c.why])]).toEqual([
      "getting", "Nobody was sharing that copy. Trying the next one…", ["old0", "a"], [["stalled", "nobody"], ["stalled", "nobody"]],
    ]);
    expect(next).toBe(1);
  });

  test("after 8 copies nobody shares, the title says so and frees its slot", async () => {
    const { row, next } = await nobodySharing(7);
    expect([row?.state, row?.note]).toEqual(["failed", "Krida checked all 8 copies. Nobody is sharing any of them right now."]);
    expect(next).toBe(0);
  });
});

test("a second start that fails leaves a title whose copy is downloading as it was", async () => {
  const t = convexTest(schema, import.meta.glob(["../convex/**/*.ts", "../convex/**/*.js", "!../convex/**/*.d.ts"]));
  const now = Date.now();
  await t.run(async (ctx) => {
    await ctx.db.insert("downloads", {
      key: "movie:tt1", media: { type: "movie", imdbId: "tt1", videoId: "tt1", name: "Old film" }, why: "plan", state: "getting",
      copies: [{ sourceKey: "a", label: "1080p WEB-DL · 3.4 GB", torrentId: 7, status: "downloading", progress: 0, movedAt: now, addedAt: now }],
      tried: [], progress: 0, createdAt: now, updatedAt: now,
    });
  });
  await t.mutation(internal.downloads.settle, { key: "movie:tt1", state: "failed", note: "TorBox didn’t take this copy." });
  const row = await t.run(async (ctx) => await ctx.db.query("downloads").unique());
  expect([row?.state, row?.note, row?.copies[0].status]).toEqual(["getting", undefined, "downloading"]);
});

test("AIOStreams not answering a copy's link leaves the title waiting to try it again, not failed", async () => {
  vi.stubEnv("AIOSTREAMS_URL", "https://aio.test");
  vi.stubEnv("AIOSTREAMS_UUID", "uuid");
  vi.stubEnv("AIOSTREAMS_PASSWORD", "password");
  vi.stubEnv("TORBOX_API_KEY", "fake-key");
  vi.stubGlobal("fetch", async (url: string | URL) => {
    const u = String(url);
    if (u.includes("/api/v1/user")) return Response.json({ data: { encryptedPassword: "x" } });
    if (u.includes("/stream/movie/tt1.json"))
      return Response.json({ streams: [{
        name: "[TB⏳] Comet 1080p", description: "🎥 WEB-DL\n📦 3 GB", url: "https://aio.test/playback/1",
        behaviorHints: { filename: "Old.Film.2001.1080p.WEB-DL.mkv", videoSize: 3e9 },
      }] });
    if (u.includes("/torrents/mylist")) return Response.json({ success: true, data: [] });
    // The copy's link: AIOStreams didn't answer.
    throw new TypeError("fetch failed");
  });
  try {
    const t = convexTest(schema, import.meta.glob(["../convex/**/*.ts", "../convex/**/*.js", "!../convex/**/*.d.ts"]));
    const now = Date.now();
    await t.run(async (ctx) => {
      await ctx.db.insert("downloads", {
        key: "movie:tt1", media: { type: "movie", imdbId: "tt1", videoId: "tt1", name: "Old Film", year: "2001" }, why: "plan", state: "waiting",
        copies: [], tried: [], progress: 0, createdAt: now, updatedAt: now,
      });
    });
    await t.action(internal.downloads.next, { key: "movie:tt1" });
    const row = await t.run(async (ctx) => await ctx.db.query("downloads").unique());
    expect([row?.state, row?.note, row?.tried]).toEqual(["waiting", "AIOStreams didn’t answer. Krida tries again in a few minutes.", []]);
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});

describe("TorBox's slots", () => {
  /** Get it pressed on a title while `torrents` are on the account; its state and note after the start. */
  async function getIt(torrents: object[]) {
    vi.stubEnv("AIOSTREAMS_URL", "https://aio.test");
    vi.stubEnv("AIOSTREAMS_UUID", "uuid");
    vi.stubEnv("AIOSTREAMS_PASSWORD", "password");
    vi.stubEnv("TORBOX_API_KEY", "fake-key");
    vi.stubGlobal("fetch", async (url: string | URL) => {
      const u = String(url);
      if (u.includes("/api/v1/user")) return Response.json({ data: { encryptedPassword: "x" } });
      if (u.includes("/stream/movie/tt1.json"))
        return Response.json({ streams: [{
          name: "[TB⏳] Comet 1080p", description: "🎥 WEB-DL\n📦 3 GB", url: "https://aio.test/playback/1",
          behaviorHints: { filename: "Old.Film.2001.1080p.WEB-DL.mkv", videoSize: 3e9 },
        }] });
      if (u.includes("/torrents/mylist")) return Response.json({ success: true, data: torrents });
      // Past the slot check: the copy's link is where this stops.
      throw new TypeError("fetch failed");
    });
    try {
      const t = convexTest(schema, import.meta.glob(["../convex/**/*.ts", "../convex/**/*.js", "!../convex/**/*.d.ts"]));
      const now = Date.now();
      await t.run(async (ctx) => {
        await ctx.db.insert("downloads", {
          key: "movie:tt1", media: { type: "movie", imdbId: "tt1", videoId: "tt1", name: "Old Film", year: "2001" }, why: "asked", state: "waiting",
          copies: [], tried: [], progress: 0, createdAt: now, updatedAt: now,
        });
      });
      await t.action(internal.downloads.next, { key: "movie:tt1" });
      const row = await t.run(async (ctx) => await ctx.db.query("downloads").unique());
      return [row?.state, row?.note];
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  }
  const torrent = (id: number, fields: object) => ({ id, download_finished: false, cached: false, progress: 0, seeds: 0, ...fields });
  const weeksAgo = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000).toISOString();

  test("torrents stuck for weeks that TorBox doesn't call active take no slot", async () => {
    // December 2026: 11 like these held all 10 slots, and every Get it said "Waiting for a slot".
    const stuck = Array.from({ length: 11 }, (_, i) => torrent(i, { active: false, download_state: "checking", updated_at: weeksAgo }));
    expect(await getIt(stuck)).toEqual(["waiting", "AIOStreams didn’t answer. Krida tries again in a few minutes."]);
  });

  test("ten torrents TorBox calls active fill it, however old", async () => {
    const busy = Array.from({ length: 10 }, (_, i) => torrent(i, { active: true, download_state: "downloading", updated_at: weeksAgo }));
    expect(await getIt(busy)).toEqual(["waiting", "Waiting for a free TorBox slot"]);
  });

  test("a torrent TorBox hasn't called active yet takes a slot while it's new", async () => {
    const starting = Array.from({ length: 10 }, (_, i) => torrent(i, { active: false, download_state: "metaDL", updated_at: new Date().toISOString() }));
    expect(await getIt(starting)).toEqual(["waiting", "Waiting for a free TorBox slot"]);
  });
});

describe("TorBox's hourly limit", () => {
  test("counts every copy handed over in the last hour, dropped ones too, across titles, but not ones skipped unseen", async () => {
    const t = convexTest(schema, import.meta.glob(["../convex/**/*.ts", "../convex/**/*.js", "!../convex/**/*.d.ts"]));
    const now = Date.now();
    const hourAgo = now - 60 * 60 * 1000;
    await t.run(async (ctx) => {
      const copy = (addedAt: number, status: "downloading" | "stalled", handed = true) =>
        ({ sourceKey: `k${addedAt}`, label: "1080p", ...(handed ? { torrentId: addedAt } : {}), status, progress: 0, movedAt: addedAt, addedAt });
      const row = (key: string, state: "getting" | "failed" | "fine", copies: ReturnType<typeof copy>[], updatedAt: number) => ctx.db.insert("downloads", {
        key, media: { type: "movie", imdbId: key, videoId: key, name: key }, why: "plan", state, copies, tried: [], progress: 0, createdAt: hourAgo, updatedAt,
      });
      await row("a", "getting", [copy(now - 50 * 60_000, "stalled"), copy(now - 40 * 60_000, "stalled"), copy(now - 5 * 60_000, "downloading")], now - 5 * 60_000);
      // The last one was skipped for having nobody sharing it: it never reached TorBox.
      await row("b", "failed", [copy(now - 70 * 60_000, "stalled"), copy(now - 20 * 60_000, "stalled"), copy(now - 15 * 60_000, "stalled", false)], now - 15 * 60_000);
      await row("c", "fine", [], now);
    });
    expect(await t.query(internal.downloads.addsSince, { since: hourAgo })).toBe(4);
  });
});

describe("handing copies to TorBox", () => {
  test("goes one title at a time, and a turn its action never ended passes on after 3 minutes", async () => {
    vi.useFakeTimers();
    const t = convexTest(schema, import.meta.glob(["../convex/**/*.ts", "../convex/**/*.js", "!../convex/**/*.d.ts"]));
    expect(await t.mutation(internal.downloads.beginHandOff, { token: 1 })).toBe(true);
    expect(await t.mutation(internal.downloads.beginHandOff, { token: 2 })).toBe(false);
    // Only the holder ends its turn.
    await t.mutation(internal.downloads.endHandOff, { token: 2 });
    expect(await t.mutation(internal.downloads.beginHandOff, { token: 2 })).toBe(false);
    await t.mutation(internal.downloads.endHandOff, { token: 1 });
    expect(await t.mutation(internal.downloads.beginHandOff, { token: 2 })).toBe(true);
    vi.advanceTimersByTime(3 * 60 * 1000 + 1);
    expect(await t.mutation(internal.downloads.beginHandOff, { token: 3 })).toBe(true);
    vi.useRealTimers();
  });
});

describe("the overnight limit", () => {
  test("counts titles being handed to TorBox, not just downloading ones, and not the one asking", async () => {
    const t = convexTest(schema, import.meta.glob(["../convex/**/*.ts", "../convex/**/*.js", "!../convex/**/*.d.ts"]));
    const now = Date.now();
    await t.run(async (ctx) => {
      const row = (key: string, state: "adding" | "getting", why: "plan" | "asked") => ctx.db.insert("downloads", {
        key, media: { type: "movie", imdbId: key, videoId: key, name: key }, why, state, copies: [], tried: [], progress: 0, createdAt: now, updatedAt: now,
      });
      await row("a", "getting", "plan");
      await row("b", "getting", "plan");
      await row("c", "adding", "plan");
      await row("d", "adding", "plan");
      await row("e", "getting", "asked");
    });
    expect(await t.query(internal.downloads.autoGetting, { except: "d" })).toBe(3);
    expect(await t.query(internal.downloads.autoGetting, {})).toBe(4);
  });
});

describe("Play", () => {
  beforeEach(() => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal("fetch", async () => new Response("{}", { status: 500 }));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  test("never hands TorBox a copy it doesn't have, and offers Get it instead", async () => {
    const t = convexTest(schema, import.meta.glob(["../convex/**/*.ts", "../convex/**/*.js", "!../convex/**/*.d.ts"]));
    const fetched: string[] = [];
    vi.stubGlobal("fetch", async (url: string | URL) => {
      fetched.push(String(url));
      return new Response("{}", { status: 500 });
    });
    const roomId = await t.run(async (ctx) => {
      const profileId = await ctx.db.insert("profiles", {
        name: "Downloads test", hue: 145, passwordHash: "unused", salt: "unused", order: 0, failedAttempts: 0, prefs: { audioLang: "tel", sounds: false },
      });
      const now = Date.now();
      return await ctx.db.insert("rooms", {
        hostId: profileId, kind: "solo", media: { type: "movie", imdbId: "tt1210817", videoId: "tt1210817", name: "Old film" },
        status: "preparing", requestedBy: profileId, jobId: 1,
        playback: { playing: false, position: 0, anchorAt: now, seq: 0 }, createdAt: now, lastActiveAt: now,
      });
    });
    const file = await t.run(async (ctx) => await ctx.storage.store(new Blob([JSON.stringify([copy("Old.1080p.WEB-DL.mkv"), copy("Old.720p.WEB-DL.mkv", { res: "720p" })])])));
    await t.mutation(internal.sources.putList, { key: "movie:tt1210817", file });
    await t.action(internal.engine.prepare, { roomId, jobId: 1, startAt: 0 });
    expect(fetched.filter((u) => u.startsWith("https://addon.invalid/"))).toEqual([]);
    expect(await t.run(async (ctx) => await ctx.db.get(roomId))).toMatchObject({
      status: "error",
      error: "This isn’t on TorBox yet. Get it, and it plays once it’s downloaded.",
      fetchable: true,
    });
  });
});
