import { describe, expect, test } from "vitest";
import { contextFor, mismatchOf, rankSources, sourceKey } from "../convex/lib/rank";

const listing = (filename: string, { cached = true, size = 2e9, addon = "Addon" } = {}) => ({
  name: `${cached ? "⚡" : ""}${addon} 1080p`,
  description: "",
  filename,
  size,
});

describe("contextFor", () => {
  test("keeps season 0, the specials", () => {
    expect(contextFor("series", "tt123:0:2")).toEqual({ type: "series", season: 0, episode: 2 });
    expect(contextFor("series", "tt123:1:7")).toEqual({ type: "series", season: 1, episode: 7 });
  });

  test("Kitsu ids have an episode and no season", () => {
    expect(contextFor("series", "kitsu:12:7")).toEqual({ type: "series", episode: 7 });
    expect(contextFor("movie", "tt123")).toEqual({ type: "movie" });
  });
});

describe("mismatchOf", () => {
  const kitsu = contextFor("series", "kitsu:12:7");

  test("Kitsu episodes catch other episode numbers either way", () => {
    expect(mismatchOf("Show.S01E08.1080p.mkv", kitsu)).toBe("Episode 8");
    expect(mismatchOf("Show.S01E07.1080p.mkv", kitsu)).toBeUndefined();
    expect(mismatchOf("[Group] Show - 09 [1080p].mkv", kitsu)).toBe("Episode 9");
    expect(mismatchOf("[Group] Show - 05 [1080p].mkv", kitsu)).toBe("Episode 5");
    expect(mismatchOf("[Group] Show - 07 [1080p].mkv", kitsu)).toBeUndefined();
  });

  test("later seasons may count on from the first, so only lower numbers are wrong there", () => {
    const s2 = { type: "series" as const, season: 2, episode: 3 };
    expect(mismatchOf("[Group] Show - 15 [1080p].mkv", s2)).toBeUndefined();
    expect(mismatchOf("[Group] Show - 02 [1080p].mkv", s2)).toBe("Episode 2");
  });

  test("season 0 files are specials and OADs by name, not spin-offs", () => {
    const special = contextFor("series", "tt123:0:2");
    expect(mismatchOf("Show.S00E02.Special.1080p.mkv", special)).toBeUndefined();
    expect(mismatchOf("Show.S00E02.OVA.1080p.mkv", special)).toBeUndefined();
    expect(mismatchOf("Show.S01E02.1080p.mkv", special)).toBe("Season 1");
    expect(mismatchOf("Show.S01E02.Special.1080p.mkv", { type: "series", season: 1, episode: 2 })).toBe("Special");
  });
});

describe("rankSources", () => {
  const ctx = { type: "series" as const, season: 1, episode: 2 };

  test("a merged file plays its cached copy and keeps the others as fallbacks", () => {
    const items = [
      listing("Show.S01E02.1080p.mkv", { cached: false, addon: "First" }),
      listing("Show.S01E03.1080p.mkv"),
      listing("Show.S01E02.1080p.mkv", { cached: true, addon: "Second" }),
      listing("Show.S01E02.1080p.mkv", { cached: false, addon: "Third" }),
    ];
    const { options, pick } = rankSources(items, ctx);
    const merged = options.find((o) => o.filename === "Show.S01E02.1080p.mkv")!;
    expect(merged.cached).toBe(true);
    expect(merged.index).toBe(2);
    expect(merged.indices).toEqual([2, 0, 3]);
    expect(merged.key).toBe(sourceKey(items[2]));
    expect(merged.keys).toEqual([2, 0, 3].map((i) => sourceKey(items[i])));
    expect(pick?.index).toBe(2);
  });

  test("keys follow the file, not its position", () => {
    const a = listing("Show.S01E02.1080p.mkv");
    const b = listing("Show.S01E02.2160p.mkv", { size: 9e9 });
    const before = rankSources([a, b], ctx).options;
    const after = rankSources([b, a], ctx).options;
    expect(after.find((o) => o.key === before[0].key)?.filename).toBe(a.filename);
    expect(sourceKey(a)).not.toBe(sourceKey(b));
  });
});
