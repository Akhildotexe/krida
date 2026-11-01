import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { findById } from "../scripts/picks/find";
import { historyFor, historyLines, type Tables } from "../scripts/picks/people";
import { validate, type Facts, type Pick } from "../scripts/picks/validate";
import { tasteOf } from "../shared/taste";

const NOW = Date.UTC(2026, 10, 1);
const empty: Tables = { tracked: [], viewing: [], library: [], feedback: [], progress: [], unwatched: [] };

const play = (imdbId: string, over: Partial<Tables["progress"][number]> = {}): Tables["progress"][number] => ({
  profileId: "a", media: { type: "movie", imdbId, name: imdbId }, position: 50, duration: 100, finished: false, updatedAt: NOW, ...over,
});

describe("what the taste repo holds", () => {
  test("merges a title's Simkl row, status, plays and score into one line, under the id Simkl tracks it by", () => {
    const tables: Tables = {
      ...empty,
      tracked: [{ profileId: "a", id: "kitsu:1", imdb: "tt1", type: "series", name: "Frieren", year: "2023", status: "watching", rating: 8, watchedEpisodes: 10, totalEpisodes: 28, lastWatchedAt: NOW - 2000 }],
      viewing: [{ profileId: "a", id: "kitsu:1", type: "series", name: "Frieren", state: "completed", at: NOW - 1000 }],
      progress: [play("tt1", { media: { type: "series", imdbId: "tt1", name: "Frieren" }, position: 25, finished: true, updatedAt: NOW })],
      feedback: [{ profileId: "a", id: "kitsu:1", type: "series", name: "Frieren", value: null, rating: 10, at: NOW - 500 }],
    };
    expect(historyLines(tables, "a")).toEqual([{
      id: "kitsu:1", imdb: "tt1", name: "Frieren", year: "2023", type: "series", state: "completed", score: 10,
      episodes: "10/28", plays: { finished: true, watched: 0.25 }, last: "2026-11-01",
    }]);
  });

  test("leaves out private plays, other profiles and titles marked as not watched", () => {
    const tables: Tables = {
      ...empty,
      progress: [
        play("ttprivate", { private: true }),
        play("ttsomeone", { profileId: "b" }),
        play("ttunwatched", { updatedAt: NOW - 5000 }),
        play("ttkept"),
      ],
      unwatched: [{ profileId: "a", id: "ttunwatched", at: NOW - 1000 }],
    };
    expect(historyLines(tables, "a")).toEqual([
      { id: "ttkept", name: "ttkept", type: "movie", plays: { finished: false, watched: 0.5 }, last: "2026-11-01" },
    ]);
  });

  test("copies only named fields, so a sync error or token on a row never reaches the repo", () => {
    const row = { profileId: "a", id: "tt1", type: "movie", name: "Heat", status: "completed", syncError: "secret", accessToken: "secret" } as Tables["tracked"][number];
    expect(JSON.stringify(historyLines({ ...empty, tracked: [row] }, "a"))).toBe(JSON.stringify([{ id: "tt1", name: "Heat", type: "movie", state: "completed" }]));
  });

  test("a cleared score takes the imported one away", () => {
    const tables: Tables = {
      ...empty,
      tracked: [{ profileId: "a", id: "tt1", type: "movie", name: "Heat", status: "completed", rating: 9 }],
      feedback: [{ profileId: "a", id: "tt1", type: "movie", name: "Heat", value: null, rating: null, at: NOW }],
    };
    expect(historyLines(tables, "a")).toEqual([{ id: "tt1", name: "Heat", type: "movie", state: "completed" }]);
  });

  test("a private play still counts as seen, so it can't be picked", () => {
    const taste = tasteOf(historyFor({ ...empty, progress: [play("ttprivate", { private: true })] }, "a"), NOW);
    expect(taste.exclude).toEqual(["ttprivate"]);
  });
});

describe("what stands between Claude and Home", () => {
  const pick = (id: string, name: string, reason = "Your kind of slow burn"): Pick => ({ id, type: "movie", name, reason });
  const facts = new Map<string, Facts | null>([
    ["tt1", { name: "Heat", year: "1995", imdb: 8.3 }],
    ["tt2", { name: "Collateral", year: "2004", imdb: 7.5 }],
    ["tt3", { name: "Morbius", year: "2022", imdb: 5.2 }],
    ["tt4", { name: "Dune", year: "2021", imdb: 8.0 }],
    ["tt5", { name: "Dune: Part Two", year: "2024", imdb: 8.5 }],
    ["tt6", { name: "Amélie", year: "2001" }],
    ["tt7", null],
  ]);
  const rules = (over: Partial<Parameters<typeof validate>[2]> = {}) => ({ exclude: new Set<string>(), seenFranchises: new Set<string>(), size: 24, ...over });

  test("drops each kind of bad pick and says why", () => {
    const out = validate([
      pick("tt7", "Made up"),
      pick("tt1", "The Godfather"),
      pick("tt2", "Collateral"),
      pick("tt3", "Morbius"),
      pick("tt4", "Dune"),
      pick("tt5", "Dune: Part Two"),
    ], facts, rules({ exclude: new Set(["tt2"]) }));
    expect(out.kept.map((p) => p.name)).toEqual(["Dune"]);
    expect(out.dropped).toEqual([
      { id: "tt7", name: "Made up", why: "TMDB doesn't know this id" },
      { id: "tt1", name: "The Godfather", why: "The id is Heat" },
      { id: "tt2", name: "Collateral", why: "Already seen, saved or dropped" },
      { id: "tt3", name: "Morbius", why: "IMDb 5.2 is under 6.5" },
      { id: "tt5", name: "Dune: Part Two", why: "Franchise already seen or in this list" },
    ]);
  });

  test("skips a franchise the person has already watched", () => {
    expect(validate([pick("tt4", "Dune")], facts, rules({ seenFranchises: new Set(["dune"]) })).kept).toEqual([]);
  });

  test("keeps Claude's order, stops at the list's size, and takes TMDB's name and year", () => {
    const out = validate([pick("tt1", "HEAT!"), pick("tt6", "Amelie"), pick("tt2", "Collateral")], facts, rules({ size: 2 }));
    expect(out.kept).toEqual([
      { id: "tt1", type: "movie", name: "Heat", year: "1995", reason: "Your kind of slow burn" },
      { id: "tt6", type: "movie", name: "Amélie", year: "2001", reason: "Your kind of slow burn" },
    ]);
  });

  test("rewords a reason the hero would misread", () => {
    expect(validate([pick("tt1", "Heat", "Like Collateral, but slower")], facts, rules()).kept[0]?.reason).toBe("Similar to Collateral, but slower");
  });
});

describe("asking TMDB about a picked id", () => {
  const answer = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
  const noWait = async () => {};
  const heat = { id: 949, title: "Heat" };

  beforeEach(() => vi.stubEnv("TMDB_API_KEY", "test"));
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  test("a failed request is tried again, not read as an unknown title", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const fetchMock = vi.fn().mockRejectedValueOnce(new TypeError("fetch failed")).mockResolvedValueOnce(answer({ movie_results: [heat], tv_results: [] }));
    vi.stubGlobal("fetch", fetchMock);
    expect(await findById("tt0113277", noWait)).toEqual(heat);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  test("a request that keeps failing stops the run instead of dropping the pick", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("fetch failed")));
    await expect(findById("tt0113277", noWait)).rejects.toThrow("TMDB didn't answer for tt0113277 after 4 tries: fetch failed");
  });

  test("only TMDB saying it has nothing makes a title unknown", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(answer({ movie_results: [], tv_results: [] })));
    expect(await findById("tt9999999", noWait)).toBe(null);
  });
});
