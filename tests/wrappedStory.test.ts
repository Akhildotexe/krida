import { convexTest } from "convex-test";
import { describe, expect, test } from "vitest";
import { api, internal } from "../convex/_generated/api";
import { sha256 } from "../convex/lib/auth";
import { buildStats, type StatTitle } from "../convex/lib/stats";
import type { Story } from "../convex/lib/statsShape";
import schema from "../convex/schema";
import type { HistoryLine } from "../scripts/picks/people";
import { checkStory, factsOf, type Written } from "../scripts/picks/story";

const NOW = Date.parse("2026-10-07T20:00:00Z");
const at = (iso: string) => Date.parse(iso);
const evening = (id: string, start: string, n: number) =>
  Array.from({ length: n }, (_, i) => ({ t: at(start) + i * 25 * 60_000, key: `${id}:1:${i + 1}` }));
const titles: StatTitle[] = [
  { id: "kitsu:1", type: "series", name: "Frieren", anime: true, status: "completed", runtime: 25, score: 10, watchedEpisodes: 28, totalEpisodes: 28, events: evening("kitsu:1", "2026-03-02T01:00:00Z", 28) },
  { id: "tt2", type: "movie", name: "Premalu", anime: false, status: "completed", runtime: 90, score: 9, events: [{ t: at("2026-04-01T02:00:00Z"), key: "tt2", minutes: 90 }] },
];
const stats = buildStats({ now: NOW, titles, facts: new Map() });
const facts = factsOf(stats);
const history: HistoryLine[] = [
  { id: "kitsu:1", imdb: "tt22248376", name: "Frieren", year: "2023", type: "series", state: "completed", score: 10, episodes: "28/28" },
  { id: "tt2", name: "Premalu", year: "2024", type: "movie", state: "completed", score: 9 },
];
const posters = new Map([["kitsu:1", "https://media.kitsu.app/frieren.jpg"]]);
const check = (written: Written) => checkStory(written, { history, facts, posters, writtenAt: NOW });

const persona = { name: "The soft-hearted completist", line: "You finish what you start, and you rate it 10.", tags: ["Anime", "Romance"] };
const cover = { layout: "cover" as const, eyebrow: "Your year", title: "A year of slow, kind stories.", refs: [{ id: "tt22248376" }, { id: "tt2" }] };
const words = (title: string) => ({ layout: "words" as const, eyebrow: "Noticed", title, refs: [] });
const good: Written = {
  chapters: [
    cover,
    { layout: "title", eyebrow: "Your number one", title: "Frieren", detail: "28 episodes, and a 10 at the end.", refs: [{ id: "kitsu:1" }] },
    { layout: "figure", eyebrow: "Where your time went", figure: `${facts.allTime!.animePercent}%`, title: "Anime, mostly.", refs: [] },
    { layout: "titles", eyebrow: "Scored highest", title: "Two you loved", refs: [{ id: "kitsu:1", caption: "Rated 10" }, { id: "tt2", caption: "Rated 9" }] },
    words("You never leave a show half done."),
  ],
  persona,
};

describe("the facts Claude writes from", () => {
  test("rounds hours and shares the way a chapter may quote them", () => {
    expect(facts.allTime).toMatchObject({ hours: 13, episodes: 28, movies: 1, animePercent: 89, scores: { count: 2, average: 9.5, tens: 1 } });
    expect(facts.allTime!.top.map((t) => [t.name, t.hours, t.episodes])).toEqual([["Frieren", 12, 28], ["Premalu", 1.5, 0]]);
  });
});

describe("checking Claude's Wrapped", () => {
  test("keeps chapters whose titles and numbers are on record, with names and posters from the history", () => {
    const { story, dropped } = check(good);
    expect(dropped).toEqual([]);
    expect(story!.chapters[0]!.refs).toEqual([
      { id: "kitsu:1", type: "series", name: "Frieren", poster: "https://media.kitsu.app/frieren.jpg" },
      { id: "tt2", type: "movie", name: "Premalu" },
    ]);
    expect(story!.chapters.map((c) => c.layout)).toEqual(["cover", "title", "figure", "titles", "words"]);
    expect(story!.chapters[3]!.refs.map((r) => r.caption)).toEqual(["Rated 10", "Rated 9"]);
    expect(story!.persona).toEqual(persona);
  });

  test("drops a chapter with a number the record doesn't hold, a title outside the history, or the wrong number of titles", () => {
    const { story, dropped } = check({
      ...good,
      chapters: [
        ...good.chapters,
        words("You watched 412 hours this year."),
        { layout: "title", eyebrow: "A favourite", title: "Interstellar", refs: [{ id: "tt0816692" }] },
        { layout: "titles", eyebrow: "Two", title: "Just one", refs: [{ id: "tt2" }] },
        { layout: "figure", eyebrow: "Late nights", title: "No figure", refs: [] },
      ],
    });
    expect(dropped).toEqual([
      { chapter: 6, title: "You watched 412 hours this year.", why: "412 isn't in the stats or the history" },
      { chapter: 7, title: "Interstellar", why: "tt0816692 isn't in the history" },
      { chapter: 8, title: "Just one", why: "A titles chapter shows 2 to 5 titles, not 1" },
      { chapter: 9, title: "No figure", why: "A figure chapter needs its figure" },
    ]);
    expect(story!.chapters.length).toBe(5);
  });

  test("publishes nothing when the persona invents a number, the cover fails or too few chapters pass", () => {
    expect(check({ ...good, persona: { ...persona, line: "In the top 0.4% of watchers." } })).toEqual({ dropped: [], why: "The persona says 0.4, which isn't in the stats or the history" });
    expect(check({ ...good, chapters: [{ ...cover, refs: [{ id: "tt404" }] }, ...good.chapters.slice(1)] }).why).toBe("The opening chapter didn't pass");
    expect(check({ ...good, chapters: good.chapters.slice(0, 4) }).why).toBe("Only 4 chapters passed");
  });
});

describe("Claude's Wrapped in Krida", () => {
  const modules = import.meta.glob(["../convex/**/*.ts", "../convex/**/*.js", "!../convex/**/*.d.ts"]);

  test("Wrapped gets the story with the stats, only for its own profile, until it's cleared", async () => {
    const t = convexTest(schema, modules);
    const [me] = await t.run(async (ctx) => Promise.all(["me", "friend"].map(async (token, order) => {
      const id = await ctx.db.insert("profiles", { name: token, hue: 1, passwordHash: "x", salt: "x", order, failedAttempts: 0, prefs: { audioLang: "en", sounds: false } });
      await ctx.db.insert("sessions", { profileId: id, tokenHash: await sha256(token), createdAt: NOW });
      return id;
    })));
    const story: Story = check(good).story!;
    await t.mutation(internal.aiWrapped.publish, { profileId: me!, story });
    expect((await t.query(api.wrapped.get, { token: "me", now: NOW })).story).toEqual(story);
    expect((await t.query(api.wrapped.get, { token: "friend", now: NOW })).story).toBe(undefined);
    await t.mutation(internal.aiWrapped.publish, { profileId: me!, story: { ...story, writtenAt: NOW + 1 } });
    expect((await t.query(api.wrapped.get, { token: "me", now: NOW })).story?.writtenAt).toBe(NOW + 1);
    expect(await t.mutation(internal.aiWrapped.clear, { profileId: me! })).toBe(1);
    expect((await t.query(api.wrapped.get, { token: "me", now: NOW })).story).toBe(undefined);
  });
});
