/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { describe, expect, test } from "vitest";
import { api, internal } from "../convex/_generated/api";
import schema from "../convex/schema";
import { sha256 } from "../convex/lib/auth";
import { cultureOf, togetherReason, type Seed } from "../convex/recs";
import type { CatalogItem } from "../convex/catalogs";
import { updatedLabel } from "../src/lib/homeRows";

const modules = import.meta.glob(["../convex/**/*.ts", "../convex/**/*.js", "!../convex/**/*.d.ts"]);
const token = "home-session";
const now = Date.parse("2026-10-07T20:00:00Z");
const item = (id: string, name = id): CatalogItem => ({
  id, type: "movie", name, genres: ["Drama"], cast: [], director: [], writer: [],
});
const items = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ id: `tt000000${i}`, type: "movie" as const, name: `Title ${i}`, genres: ["Drama"] }));
const prefs = { audioLang: "en", sounds: false };

async function fixture() {
  const t = convexTest(schema, modules);
  await t.run(async (ctx) => {
    const me = await ctx.db.insert("profiles", {
      name: "Kausthubh", hue: 60, passwordHash: "unused", salt: "unused", order: 0, failedAttempts: 0, prefs,
    });
    await ctx.db.insert("profiles", {
      name: "Sahir", hue: 205, passwordHash: "unused", salt: "unused", order: 1, failedAttempts: 0, prefs,
    });
    await ctx.db.insert("sessions", { profileId: me, tokenHash: await sha256(token), createdAt: now });
    const rec = { profileId: me, items: items(6), computedAt: now };
    await ctx.db.insert("recs", { ...rec, kind: "picks", title: "Top picks for you", order: 0 });
    await ctx.db.insert("recs", { ...rec, kind: "because", title: "Because you loved Dune: Part Two", seedId: "tt15239678", order: 1 });
    await ctx.db.insert("recs", { ...rec, kind: "because", title: "Because you watched Frieren", seedId: "kitsu:46474", order: 2 });
    await ctx.db.insert("recs", { ...rec, kind: "together", title: "For you and Sahir", order: 3 });
    await ctx.db.insert("metaCache", {
      item: { ...item("tt15239678", "Dune: Part Two"), poster: "https://example.com/dune.jpg" }, fetchedAt: now,
    });
    await ctx.db.insert("catalogCache", {
      key: "aio:netflix-top10:series", title: "Top 10", type: "series", source: "aio",
      items: Array.from({ length: 10 }, (_, i) => item(`tt100000${i}`)), fetchedAt: now - 3_600_000,
    });
  });
  return t;
}

describe("home rows", () => {
  test("rows say why they exist, with optional fields only where they apply", async () => {
    const t = await fixture();
    const home = await t.query(api.catalogs.home, { token });
    const row = (key: string) => home.rows.find((r) => r.key === key)!;

    expect(row("picks").subtitle).toBe("From what you watch and rate");
    expect(row("together")).toMatchObject({
      subtitle: "From what you both watch and rate",
      people: [{ name: "Kausthubh", hue: 60 }, { name: "Sahir", hue: 205 }],
    });
    // The seed's name comes from the row title; its poster and type from the cached meta when there is one.
    expect(row("because:1").seed).toEqual({
      id: "tt15239678", name: "Dune: Part Two", loved: true, type: "movie", poster: "https://example.com/dune.jpg",
    });
    expect(row("because:2").seed).toEqual({ id: "kitsu:46474", name: "Frieren", loved: false });
    const top10 = row("aio:netflix-top10:series");
    expect(top10).toMatchObject({ style: "top10", updatedAt: now - 3_600_000 });
    expect(top10.subtitle).toBeUndefined();
    expect(row("picks").seed).toBeUndefined();
  });
});

describe("split home queries", () => {
  const full = (n: number) => Array.from({ length: n }, (_, i) => ({
    ...item(`tt200000${i}`, `Show ${i}`), description: "A long synopsis", cast: ["Someone"], logo: "https://example.com/l.png",
  }));

  test("slim rows keep only what cards show, and an unchanged refresh rewrites nothing", async () => {
    const t = await fixture();
    const row = { key: "aio:nfx:series", title: "Netflix", type: "series" as const, source: "aio", url: "" };
    expect(await t.mutation(internal.catalogs.put, { ...row, items: full(30) })).toBe(true);
    const before = await t.run(async (ctx) => await ctx.db.query("catalogRows").collect());
    expect(await t.mutation(internal.catalogs.put, { ...row, items: full(30) })).toBe(false);
    const after = await t.run(async (ctx) => await ctx.db.query("catalogRows").collect());
    expect(after.map((r) => r.cacheId)).toEqual(before.map((r) => r.cacheId));
    expect(await t.run(async (ctx) => (await ctx.db.query("catalogCache").collect()).length)).toBe(2);

    const { rows } = await t.query(api.catalogs.rows, { token });
    const nfx = rows.find((r) => r.key === "aio:nfx:series")!;
    expect(nfx.items).toHaveLength(24);
    // No synopsis or logo outside a Top 10: only a Top 10's first title can lead the hero.
    expect(nfx.items[0]).toEqual({ id: "tt2000000", type: "movie", name: "Show 0", genres: ["Drama"] });
  });

  test("a decorated row carries each title's trailer, so a poster can play it without a lookup", async () => {
    const t = await fixture();
    const row = { key: "aio:nfx:series", title: "Netflix", type: "series" as const, source: "aio", url: "" };
    await t.mutation(internal.catalogs.put, { ...row, items: full(3) });
    await t.mutation(internal.catalogs.decorate, { key: row.key, scores: [], posters: [], trailers: [{ id: "tt2000001", trailer: "U2Qp5pL3ovA" }] });
    // A run from before trailers were sent leaves the ones a row has.
    await t.mutation(internal.catalogs.decorate, { key: row.key, scores: [], posters: [] });
    const { rows } = await t.query(api.catalogs.rows, { token });
    const items = rows.find((r) => r.key === row.key)!.items;
    expect(items.map((i) => i.trailer)).toEqual([undefined, "U2Qp5pL3ovA", undefined]);
  });

  test("the combined query matches the split ones", async () => {
    const t = await fixture();
    await t.mutation(internal.catalogs.put, { key: "aio:nfx:series", title: "Netflix", type: "series", source: "aio", url: "", items: full(5) });
    const home = await t.query(api.catalogs.home, { token });
    const rows = await t.query(api.catalogs.rows, { token });
    const mine = await t.query(api.catalogs.mine, { token });
    const friends = await t.query(api.catalogs.friends, { token });
    expect(home.rows).toEqual([...rows.rows.slice(0, rows.recRows), ...mine, ...rows.rows.slice(rows.recRows)]);
    expect(home.friends).toEqual(friends);
  });
});

describe("taste worlds", () => {
  test("anime and Indian cinema are their own worlds; other titles go by language", () => {
    expect(cultureOf({ id: "kitsu:1", genres: [] }, undefined)).toBe("anime");
    expect(cultureOf({ id: "tt1", genres: ["Animation"] }, "ja")).toBe("anime");
    expect(cultureOf({ id: "tt1", genres: ["Drama"] }, "ja")).toBe("ja");
    expect(cultureOf({ id: "tt1", genres: ["Drama"] }, "te")).toBe("indian");
    expect(cultureOf({ id: "tt1", genres: ["Drama"] }, "ml")).toBe("indian");
    expect(cultureOf({ id: "tt1", genres: ["Drama"] }, "en")).toBe("en");
    expect(cultureOf({ id: "tt1", genres: ["Drama"] }, undefined)).toBeUndefined();
  });
});

describe("reasons", () => {
  const seed = (id: string, name: string, extra: Partial<Seed> = {}): Seed => ({ item: item(id, name), weight: 1, seen: true, ...extra });

  test("together picks name what each of you liked", () => {
    const arcane = seed("tt1", "Arcane", { loved: true });
    expect(togetherReason("Sahir", arcane, { ...arcane })).toBe("Like Arcane, which you both loved");
    expect(togetherReason("Sahir", seed("tt1", "Arcane"), seed("tt1", "Arcane"))).toBe("Like Arcane, which you both watched");
    expect(togetherReason("Sahir", seed("tt1", "Dune"), seed("tt2", "Arcane"))).toBe("Like Dune and Sahir’s Arcane");
    expect(togetherReason("Sahir", undefined, seed("tt2", "Arcane"))).toBe("Like Sahir’s Arcane");
    expect(togetherReason("Sahir")).toBeUndefined();
  });

  test("catalog freshness reads in hours, then days", () => {
    expect(updatedLabel(now - 20 * 60_000, now)).toBe("Updated in the last hour");
    expect(updatedLabel(now - 3 * 3_600_000, now)).toBe("Updated 3 h ago");
    expect(updatedLabel(now - 30 * 3_600_000, now)).toBe("Updated yesterday");
    expect(updatedLabel(now - 80 * 3_600_000, now)).toBe("Updated 3 days ago");
  });
});
