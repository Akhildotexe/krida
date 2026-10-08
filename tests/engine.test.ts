/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import schema from "../convex/schema";
import { sourceKey } from "../convex/lib/rank";
import { sha256 } from "../convex/lib/auth";

const modules = import.meta.glob(["../convex/**/*.ts", "../convex/**/*.js", "!../convex/**/*.d.ts"]);
const videoId = "tt123:1:2";
const media = { type: "series" as const, imdbId: "tt123", videoId, season: 1, episode: 2, name: "Example" };
const item = (n: number) => ({
  url: `https://addon.invalid/play/${n}`,
  name: "⚡Addon 1080p",
  description: "",
  filename: `Example.S01E02.Copy${n}.1080p.mkv`,
  size: (n + 1) * 1e9,
});
const fetched: string[] = [];

beforeEach(() => {
  fetched.length = 0;
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
  // Every source fails, so a test sees which ones were tried and in what order.
  vi.stubGlobal("fetch", async (url: string | URL) => {
    fetched.push(String(url));
    return new Response("{}", { status: 500 });
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function fixture(audioLang = "eng", items = [item(0), item(1)]) {
  const t = convexTest(schema, modules);
  const roomId = await t.run(async (ctx) => {
    const profileId = await ctx.db.insert("profiles", {
      name: "Engine test", hue: 145, passwordHash: "unused", salt: "unused", order: 0,
      failedAttempts: 0, prefs: { audioLang, sounds: false },
    });
    const now = Date.now();
    return await ctx.db.insert("rooms", {
      hostId: profileId, kind: "solo", media, status: "preparing", requestedBy: profileId, jobId: 1,
      playback: { playing: false, position: 0, anchorAt: now, seq: 0 }, createdAt: now, lastActiveAt: now,
    });
  });
  await t.mutation(internal.sources.putList, { key: `series:${videoId}`, items });
  return { t, roomId };
}

const room = (t: ReturnType<typeof convexTest>, roomId: Id<"rooms">) => t.run(async (ctx) => await ctx.db.get(roomId));
const tried = () => fetched.filter((u) => u.startsWith("https://addon.invalid/")).map((u) => Number(u.split("/").pop()));
const streamFor = (rankedFor?: string) => ({
  torrentId: 1, fileId: 1, presignedToken: "unused", domain: "https://unused.invalid", audios: [],
  videoId, sourceIndex: 0, rankedFor, createdAt: Date.now(),
});

describe("a picked source", () => {
  test("is found by its key after the list comes back in another order", async () => {
    const { t, roomId } = await fixture("eng", [item(1), item(0)]);
    await t.action(internal.engine.prepare, { roomId, jobId: 1, index: 0, key: sourceKey(item(0)), startAt: 0 });
    expect(tried()[0]).toBe(0);
    expect((await room(t, roomId))?.status).toBe("error");
  });

  test("that is no longer listed fails instead of playing whatever took its place", async () => {
    const { t, roomId } = await fixture();
    await t.action(internal.engine.prepare, { roomId, jobId: 1, index: 0, key: sourceKey(item(7)), startAt: 0 });
    expect(tried()).toEqual([]);
    expect((await room(t, roomId))?.error).toMatch(/isn’t listed anymore/);
  });

  test("from an older tab, by position only, still plays that position", async () => {
    const { t, roomId } = await fixture();
    await t.action(internal.engine.prepare, { roomId, jobId: 1, index: 1, startAt: 0 });
    expect(tried()).toEqual([1]);
  });
});

describe("prepared streams", () => {
  test("start at once for the same languages", async () => {
    const { t, roomId } = await fixture("eng");
    const streamId = await t.run(async (ctx) => await ctx.db.insert("streams", streamFor("eng|")));
    await t.action(internal.engine.prepare, { roomId, jobId: 1, startAt: 0 });
    expect(tried()).toEqual([]);
    expect((await room(t, roomId))?.streamId).toBe(streamId);
  });

  test("ranked for other languages, or none, are not reused", async () => {
    const { t, roomId } = await fixture("jpn");
    await t.run(async (ctx) => {
      await ctx.db.insert("streams", streamFor("eng|"));
      await ctx.db.insert("streams", streamFor(undefined));
    });
    await t.action(internal.engine.prepare, { roomId, jobId: 1, startAt: 0 });
    expect(tried().length).toBeGreaterThan(0);
    expect((await room(t, roomId))?.status).toBe("error");
  });
});

describe("builds in flight", () => {
  test("one claim at a time per episode and languages; a dead one expires", async () => {
    const t = convexTest(schema, modules);
    const key = { videoId, rankedFor: "eng|" };
    const first = await t.mutation(internal.engine.claimBuild, key);
    expect(first).toMatchObject({ claimed: true });
    expect(await t.mutation(internal.engine.claimBuild, key)).toMatchObject({ claimed: false, stream: null });
    expect(await t.mutation(internal.engine.claimBuild, { videoId, rankedFor: "" })).toMatchObject({ claimed: true });
    await t.mutation(internal.engine.releaseBuild, { ...key, claimId: first.claimId! });
    expect(await t.mutation(internal.engine.claimBuild, key)).toMatchObject({ claimed: true });
    await t.run(async (ctx) => {
      for (const b of await ctx.db.query("streamBuilds").collect()) await ctx.db.patch(b._id, { startedAt: 0 });
    });
    expect(await t.mutation(internal.engine.claimBuild, key)).toMatchObject({ claimed: true });
  });

  test("an expired build cannot release its replacement's claim", async () => {
    const t = convexTest(schema, modules);
    const key = { videoId, rankedFor: "eng|" };
    const first = await t.mutation(internal.engine.claimBuild, key);
    await t.run(async (ctx) => { await ctx.db.patch(first.claimId!, { startedAt: 0 }); });
    const replacement = await t.mutation(internal.engine.claimBuild, key);
    await t.mutation(internal.engine.releaseBuild, { ...key, claimId: first.claimId! });
    expect(await t.mutation(internal.engine.claimBuild, key)).toMatchObject({ claimed: false });
    expect(await t.run(async (ctx) => await ctx.db.get(replacement.claimId!))).not.toBeNull();
  });

  test("a warm-up leaves a build already under way alone", async () => {
    const { t } = await fixture();
    const claim = await t.mutation(internal.engine.claimBuild, { videoId, rankedFor: "" });
    await t.action(internal.engine.warm, { media });
    expect(fetched).toEqual([]);
    // With nothing under way it builds, and lets go of its claim when done.
    await t.mutation(internal.engine.releaseBuild, { videoId, rankedFor: "", claimId: claim.claimId! });
    await t.action(internal.engine.warm, { media });
    expect(tried().length).toBeGreaterThan(0);
    expect(await t.run(async (ctx) => await ctx.db.query("streamBuilds").collect())).toEqual([]);
  });
});

describe("a build under way", () => {
  test("a Play waiting on it shows the step it has reached", async () => {
    const { t, roomId } = await fixture("");
    const claim = await t.mutation(internal.engine.claimBuild, { videoId, rankedFor: "" });
    await t.mutation(internal.engine.buildStep, { claimId: claim.claimId!, step: "Adding to TorBox…" });
    const prepare = t.action(internal.engine.prepare, { roomId, jobId: 1, startAt: 0 });
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect((await room(t, roomId))?.step).toBe("Adding to TorBox…");
    // When the warm-up lets go without a stream, the Play builds for itself.
    await t.mutation(internal.engine.releaseBuild, { videoId, rankedFor: "", claimId: claim.claimId! });
    await prepare;
    expect(tried().length).toBeGreaterThan(0);
  });
});

describe("source lists", () => {
  const listKey = `movie:tt999`;
  const aio = () => fetched.filter((u) => u.includes("/stream/movie/")).length;
  const stubAio = (status = 200) => {
    vi.stubEnv("AIOSTREAMS_URL", "https://aio.invalid");
    vi.stubEnv("AIOSTREAMS_UUID", "uuid");
    vi.stubEnv("AIOSTREAMS_PASSWORD", "password");
    vi.stubGlobal("fetch", async (url: string | URL) => {
      fetched.push(String(url));
      if (String(url).endsWith("/api/v1/user")) return Response.json({ data: { encryptedPassword: "enc" } });
      await new Promise((resolve) => setTimeout(resolve, 300));
      return status === 200 ? Response.json({ streams: [item(0)] }) : new Response("{}", { status });
    });
  };
  const signedIn = async (t: ReturnType<typeof convexTest>) => {
    const token = "warm-token";
    await t.run(async (ctx) => {
      const profileId = await ctx.db.insert("profiles", {
        name: "Warm test", hue: 145, passwordHash: "unused", salt: "unused", order: 0, failedAttempts: 0, prefs: { audioLang: "eng", sounds: false },
      });
      await ctx.db.insert("sessions", { profileId, tokenHash: await sha256(token), createdAt: Date.now() });
    });
    return token;
  };

  test("are fetched once when a prefetch and a Play ask at the same time", async () => {
    stubAio();
    const t = convexTest(schema, modules);
    await Promise.all([
      t.action(internal.sources.prefetch, { type: "movie", videoId: "tt999" }),
      t.action(internal.sources.prefetch, { type: "movie", videoId: "tt999" }),
    ]);
    expect(aio()).toBe(1);
    const [list, status] = await t.run(async (ctx) => [
      await ctx.db.query("sourceLists").withIndex("by_key", (q) => q.eq("key", listKey)).unique(),
      await ctx.db.query("sourceFetches").withIndex("by_key", (q) => q.eq("key", listKey)).unique(),
    ] as const);
    expect(list?.items).toHaveLength(1);
    expect(status?.fetchingSince).toBeUndefined();
  });

  test("a failed fetch lets go, so the next request tries again at once", async () => {
    stubAio(503);
    const t = convexTest(schema, modules);
    await t.action(internal.sources.prefetch, { type: "movie", videoId: "tt999" });
    expect(await t.mutation(internal.sources.claimList, { key: listKey })).toHaveProperty("claimedAt");
  });

  test("opening a title fetches only what isn't fresh or already on its way", async () => {
    stubAio();
    const t = convexTest(schema, modules);
    const token = await signedIn(t);
    const scheduled = () => t.run(async (ctx) => (await ctx.db.system.query("_scheduled_functions").collect()).length);
    await t.mutation(api.sources.warm, { token, type: "movie", videoId: "tt999" });
    expect(await scheduled()).toBe(1);
    // On its way: a second page open doesn't ask again.
    const claim = await t.mutation(internal.sources.claimList, { key: listKey });
    await t.mutation(api.sources.warm, { token, type: "movie", videoId: "tt999" });
    expect(await scheduled()).toBe(1);
    // Fresh: nor does one after it arrived.
    await t.mutation(internal.sources.releaseList, { key: listKey, ...(claim as { claimedAt: number }) });
    await t.action(internal.sources.prefetch, { type: "movie", videoId: "tt999" });
    await t.mutation(api.sources.warm, { token, type: "movie", videoId: "tt999" });
    expect(await scheduled()).toBe(1);
  });
});
