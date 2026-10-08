/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "../convex/_generated/api";
import schema from "../convex/schema";
import { sha256 } from "../convex/lib/auth";

const modules = import.meta.glob(["../convex/**/*.ts", "../convex/**/*.js", "!../convex/**/*.d.ts"]);
const token = "artwork-test-session";
const ANIMATION = 16;
const show = (id: number, first_air_date: string, genre_ids = [ANIMATION]) => ({
  id, name: `Show ${id}`, first_air_date, genre_ids, poster_path: `/p${id}.jpg`, backdrop_path: `/b${id}.jpg`,
});
let results: ReturnType<typeof show>[] = [];
const searches: URL[] = [];

async function fixture() {
  const t = convexTest(schema, modules);
  await t.run(async (ctx) => {
    const profileId = await ctx.db.insert("profiles", {
      name: "Artwork test", hue: 145, passwordHash: "unused", salt: "unused", order: 0,
      failedAttempts: 0, prefs: { audioLang: "en", sounds: false },
    });
    await ctx.db.insert("sessions", { profileId, tokenHash: await sha256(token), createdAt: Date.now() });
  });
  return t;
}
const kitsu = (t: ReturnType<typeof convexTest>, year = "2026-") =>
  t.action(api.titles.artwork, { token, id: "kitsu:50764", name: "Kyouran Reijou Nia Liston", year, type: "series" });

beforeEach(() => {
  results = [];
  searches.length = 0;
  vi.stubEnv("TMDB_API_KEY", "fake-key");
  vi.stubGlobal("fetch", vi.fn(async (input: string | URL) => {
    const url = new URL(input);
    searches.push(url);
    return Response.json({ results });
  }));
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe("artwork for anime known only to Kitsu", () => {
  test("is TMDB's when exactly one animated show from that year matches the name", async () => {
    results = [show(1, "2026-10-06"), show(2, "2019-04-01"), show(3, "2026-01-01", [18])];
    const art = await kitsu(await fixture());
    expect(art.background).toBe("https://image.tmdb.org/t/p/w1280/b1.jpg");
    expect(searches[0].pathname).toBe("/3/search/tv");
    expect(searches[0].searchParams.get("query")).toBe("Kyouran Reijou Nia Liston");
  });

  test("is none when it's ambiguous, from another year, or the year is unknown", async () => {
    const t = await fixture();
    results = [show(1, "2026-10-06"), show(2, "2026-04-01")];
    expect(await kitsu(t)).toEqual({ poster: null, background: null });
    results = [show(1, "2024-10-06")];
    expect(await kitsu(t)).toEqual({ poster: null, background: null });
    results = [show(1, "2026-10-06")];
    searches.length = 0;
    expect(await kitsu(t, "")).toEqual({ poster: null, background: null });
    expect(searches).toEqual([]);
  });

  test("isn't stored with titles keyed by IMDb id", async () => {
    results = [show(1, "2026-10-06")];
    const t = await fixture();
    await kitsu(t);
    expect(await t.run(async (ctx) => await ctx.db.query("titleInfo").collect())).toEqual([]);
  });
});
