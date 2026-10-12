import type { OptimisticLocalStore, OptimisticUpdate } from "convex/browser";
import { getFunctionName, type FunctionReturnType } from "convex/server";
import { describe, expect, test, vi } from "vitest";
import { api } from "../convex/_generated/api";
import { MineStore, useRate, useSetSaved, useSetStatus } from "../src/lib/mine";
import { mineFrom, type MineRow, type OwnRows, type SimklRow } from "../convex/lib/libraryViews";

type Rows = MineRow[];
type Details = FunctionReturnType<typeof api.ratings.details>;
const captured = vi.hoisted(() => ({ update: null as OptimisticUpdate<any> | null }));

vi.mock("../src/lib/session", () => ({ useAuthed: () => ({ token: "me" }) }));
vi.mock("sonner", () => ({ toast: { error: vi.fn() } }));
vi.mock("convex/react", () => ({
  useQuery: vi.fn(),
  useMutation: () => ({
    withOptimisticUpdate: (update: OptimisticUpdate<any>) => {
      captured.update = update;
      return vi.fn().mockResolvedValue(null);
    },
  }),
}));

/** The tables behind these poster rows: an imported status, your own status, My list and your score. */
function tables(rows: Rows): { own: OwnRows; simkl: SimklRow[] } {
  const title = (id: string) => ({ type: "movie" as const, name: id });
  return {
    simkl: rows.flatMap((r) => (r.tracked ? [{ id: r.id, ...title(r.id), status: r.tracked }] : [])),
    own: {
      viewing: rows.flatMap((r) => (r.local ? [{ id: r.id, ...title(r.id), state: r.local, at: 1 }] : [])),
      list: rows.flatMap((r) => (r.saved ? [{ imdbId: r.id, ...title(r.id), addedAt: 1 }] : [])),
      feedback: rows.flatMap((r) => (r.rating !== undefined ? [{ id: r.id, value: null, rating: r.rating }] : [])),
      unwatched: [],
    },
  };
}

function cache(mine: Rows | undefined, friends: Rows = [{ id: "title", rating: 3 }]) {
  const queries: Record<string, unknown> = {
    "me:library:ownRows": mine && tables(mine).own,
    "me:library:simklRows": mine && tables(mine).simkl,
    "friend:library:ownRows": tables(friends).own,
    "friend:library:simklRows": tables(friends).simkl,
    "me:ratings:details": { rating: 9, state: "completed", watchStatus: "completed", parts: [], sync: "on", syncError: undefined } satisfies Details,
  };
  const key = (query: Parameters<typeof getFunctionName>[0], args: { token: string }) => `${args.token}:${getFunctionName(query)}`;
  const store = {
    getQuery: (query: Parameters<typeof getFunctionName>[0], args: { token: string }) => queries[key(query, args)],
    setQuery: (query: Parameters<typeof getFunctionName>[0], args: { token: string }, value: unknown) => { queries[key(query, args)] = value; },
    getAllQueries: () => [],
  } as unknown as OptimisticLocalStore;
  const rows = (who: string) => {
    const own = queries[`${who}:library:ownRows`] as OwnRows | undefined;
    return own && mineFrom(queries[`${who}:library:simklRows`] as SimklRow[], own);
  };
  return {
    store,
    mine: () => rows("me"),
    // A title with nothing left has no row; either way, a missing field reads as undefined.
    row: (id: string): MineRow => ({ local: undefined, tracked: undefined, saved: undefined, rating: undefined, ...rows("me")!.find((r) => r.id === id), id }),
    friends: () => rows("friend"),
    details: () => queries["me:ratings:details"] as Details,
  };
}

const film = { id: "title", type: "movie" as const, name: "Title" };
const show = { ...film, type: "series" as const };

describe("optimistic poster state", () => {
  test("bookmarking a watched title preserves its status", () => {
    const c = cache([{ id: "title", local: "completed", tracked: "completed" }]);
    useSetSaved();
    captured.update!(c.store, { token: "me", item: { imdbId: "title", type: "movie", name: "Title" }, saved: true });
    expect(c.row("title")).toMatchObject({ local: "completed", tracked: "completed", saved: true });
  });

  test.each([null, 3, 5, 10] as const)("a whole-title score of %s updates my poster row and title details only", (rating) => {
    const c = cache([{ id: "other", rating: 3 }, { id: "title", tracked: "completed", rating: 9 }]);
    useRate();
    captured.update!(c.store, { token: "me", item: film, rating });
    expect(c.row("title")?.rating).toBe(rating ?? undefined);
    expect(c.row("other")).toEqual({ id: "other", rating: 3 });
    expect(c.details().rating).toBe(rating);
    expect(c.friends()).toEqual([{ id: "title", rating: 3 }]);
  });

  test("scoring an unmarked movie shows it Watched, as the server does", () => {
    const c = cache([{ id: "title", saved: true, local: "plantowatch" }, { id: "fresh" }]);
    useRate();
    captured.update!(c.store, { token: "me", item: { ...film, id: "new" }, rating: 8 });
    expect(c.row("new")).toEqual({ id: "new", rating: 8, local: "completed", saved: undefined });
    captured.update!(c.store, { token: "me", item: film, rating: 8 });
    expect(c.row("title")).toMatchObject({ local: "plantowatch", saved: true, rating: 8 });
  });

  test("scoped scores and status-only edits keep the whole-title score", () => {
    const c = cache([{ id: "title", tracked: "watching", rating: 9 }]);
    useRate();
    captured.update!(c.store, { token: "me", item: show, season: 1, episode: 2, rating: 6 });
    captured.update!(c.store, { token: "me", item: show, state: "rewatching" });
    expect(c.row("title")).toEqual({ id: "title", tracked: "watching", rating: 9, local: "rewatching", saved: undefined });
    expect(c.details().rating).toBe(9);
  });

  test("statuses mirror My list the way the server writes them", () => {
    const c = cache([{ id: "title", saved: true, local: "plantowatch" }]);
    useSetStatus();
    captured.update!(c.store, { token: "me", item: film, state: "watching" });
    // Simkl can't store Watching for a movie, so it stays in My list.
    expect(c.row("title")).toMatchObject({ local: "watching", saved: true });
    captured.update!(c.store, { token: "me", item: film, state: "dropped" });
    expect(c.row("title")).toMatchObject({ local: "dropped", saved: undefined });
    captured.update!(c.store, { token: "me", item: film, state: "plantowatch" });
    expect(c.row("title")).toMatchObject({ local: "plantowatch", saved: true });
  });

  test("removing from My list clears Plan to watch and keeps other choices", () => {
    const c = cache([{ id: "title", saved: true, local: "plantowatch" }, { id: "kept", saved: true, local: "watching" }]);
    useSetSaved();
    captured.update!(c.store, { token: "me", item: { imdbId: "title", type: "movie", name: "Title" }, saved: false });
    captured.update!(c.store, { token: "me", item: { imdbId: "kept", type: "movie", name: "Kept" }, saved: false });
    expect(c.row("title")).toMatchObject({ saved: undefined, local: undefined });
    expect(c.row("kept")).toMatchObject({ saved: undefined, local: "watching" });
  });

  test("an unloaded poster query is left alone", () => {
    const c = cache(undefined);
    useRate();
    captured.update!(c.store, { token: "me", item: film, rating: 7 });
    expect(c.mine()).toBeUndefined();
  });
});

describe("poster store", () => {
  test("a change notifies only the titles it touches", () => {
    const store = new MineStore();
    const heard: string[] = [];
    for (const id of ["a", "b", "c"]) store.subscribe(id, () => heard.push(id));
    expect(store.get("a")).toBeUndefined();
    store.update([{ id: "a", tracked: "watching" }, { id: "b", saved: true }], []);
    expect(heard.sort()).toEqual(["a", "b", "c"]);
    heard.length = 0;
    store.update([{ id: "a", tracked: "watching" }, { id: "b", saved: true, rating: 7 }], [{ id: "c", type: "series", finished: false }]);
    expect(heard.sort()).toEqual(["b", "c"]);
    expect(store.get("b")).toEqual({ status: "plantowatch", saved: true, rating: 7 });
    expect(store.get("c")?.status).toBe("watching");
    expect(store.get("unknown")).toEqual({ status: null, saved: false, rating: null });
  });

  test("a poster under an anime's IMDb id shows its Kitsu entry, played under either id", () => {
    const store = new MineStore();
    const heard: string[] = [];
    store.subscribe("tt1", () => heard.push("tt1"));
    const aliases = new Map([["tt1", "kitsu:1"]]);
    store.update([{ id: "kitsu:1", tracked: "plantowatch", saved: true, rating: 8 }], [], aliases);
    expect(store.get("tt1")).toEqual({ status: "plantowatch", saved: true, rating: 8 });
    heard.length = 0;
    store.update([{ id: "kitsu:1", tracked: "plantowatch", saved: true, rating: 8 }], [{ id: "tt1", type: "series", finished: false }], aliases);
    expect(heard).toEqual(["tt1"]);
    expect(store.get("tt1")).toBe(store.get("kitsu:1"));
    expect(store.get("kitsu:1")?.status).toBe("watching");
  });
});
