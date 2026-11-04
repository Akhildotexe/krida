/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, describe, expect, test, vi } from "vitest";
import { internal } from "../convex/_generated/api";
import schema from "../convex/schema";
import { scrapeCounts } from "../convex/lib/providers";

const DEAD = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const LIVE = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const raw = (hex: string) => hex.match(/../g)!.map((b) => String.fromCharCode(parseInt(b, 16))).join("");
const bytes = (latin1: string) => Uint8Array.from(latin1, (c) => c.charCodeAt(0));
/** A tracker's scrape answer: the dead copy with nobody, the live one with 3 sharing it. */
const scrape = (live: number) =>
  bytes(`d5:filesd20:${raw(DEAD)}d8:completei0e10:downloadedi4e10:incompletei1ee20:${raw(LIVE)}d8:completei${live}e10:downloadedi9e10:incompletei0eeee`);

test("scrapeCounts reads each copy's sharers, and none for a copy the tracker has never seen", () => {
  const unseen = "cccccccccccccccccccccccccccccccccccccccc";
  expect(scrapeCounts(scrape(3), [DEAD, LIVE, unseen])).toEqual(new Map([[DEAD, 0], [LIVE, 3], [unseen, 0]]));
});

describe("choosing a copy to hand to TorBox", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  /** A film with two not-ready copies on Comet: the better one nobody shares, the other `live` share. */
  async function film(live: number) {
    vi.stubEnv("AIOSTREAMS_URL", "https://aio.test");
    vi.stubEnv("AIOSTREAMS_UUID", "uuid");
    vi.stubEnv("AIOSTREAMS_PASSWORD", "password");
    vi.stubEnv("TORBOX_API_KEY", "fake-key");
    const handed: string[] = [];
    vi.stubGlobal("fetch", async (url: string | URL) => {
      const u = String(url);
      if (u.includes("/api/v1/user")) return Response.json({ data: { encryptedPassword: "x" } });
      if (u.includes("/stream/movie/tt1.json"))
        return Response.json({ streams: [
          { name: "[TB⏳] Comet 1080p", description: "🎥 WEB-DL", url: "https://aio.test/playback/dead", behaviorHints: { filename: "Old.Film.2001.1080p.WEB-DL.mkv", videoSize: 3e9 } },
          { name: "[TB⏳] Comet 720p", description: "🎥 WEB-DL", url: "https://aio.test/playback/live", behaviorHints: { filename: "Old.Film.2001.720p.WEB-DL.mkv", videoSize: 1.5e9 } },
        ] });
      // AIOStreams' links point at Comet's, which name the copy's hash; following Comet's adds the copy.
      if (u === "https://aio.test/playback/dead") return new Response(null, { status: 302, headers: { location: `https://comet.test/x/playback/${DEAD}/0/n` } });
      if (u === "https://aio.test/playback/live") return new Response(null, { status: 302, headers: { location: `https://comet.test/x/playback/${LIVE}/0/n` } });
      if (u.startsWith("https://comet.test/")) {
        handed.push(u.includes(LIVE) ? "live" : "dead");
        return new Response(null, { status: 302, headers: { location: "https://slate.test/slate.m3u8" } });
      }
      if (u.startsWith("http://tracker.opentrackr.org:1337/scrape")) return new Response(scrape(live));
      if (u.includes("/torrents/mylist"))
        return Response.json({ success: true, data: handed.includes("live") ? [{ id: 5, name: LIVE, hash: LIVE, size: -1 }] : [] });
      return new Response("", { status: 200 });
    });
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
    return { row, handed };
  }

  test("skips a copy nobody is sharing, without handing it over, and starts one people are", async () => {
    const { row, handed } = await film(3);
    expect(handed).toEqual(["live"]);
    expect([row?.state, row?.copies.map((c) => [c.label, c.status, c.why, c.torrentId])]).toEqual([
      "getting", [["1080p WEB-DL · 3.0 GB", "stalled", "nobody", undefined], ["720p WEB-DL · 1.5 GB", "downloading", undefined, 5]],
    ]);
  });

  test("when nobody is sharing any copy, says so at once and hands nothing to TorBox", async () => {
    const { row, handed } = await film(0);
    expect(handed).toEqual([]);
    expect([row?.state, row?.note]).toEqual(["failed", "Krida checked all 2 copies. Nobody is sharing any of them right now."]);
  });
});
