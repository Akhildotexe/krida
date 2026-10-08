import type { OptimisticLocalStore, OptimisticUpdate } from "convex/browser";
import { getFunctionName, type FunctionReturnType } from "convex/server";
import { describe, expect, test, vi } from "vitest";
import { api } from "../convex/_generated/api";
import { MineStore, useRate, useSetSaved, useSetStatus } from "../src/lib/mine";

type Rows = FunctionReturnType<typeof api.library.mine>;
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

function cache(mine: Rows | undefined, friends: Rows = [{ id: "title", rating: 3 }]) {
  const queries: Record<string, unknown> = {
    "me:library:mine": mine,
    "friend:library:mine": friends,
    "me:ratings:details": { rating: 9, state: "completed", watchStatus: "completed", parts: [], sync: "on", syncError: undefined } satisfies Details,
  };
  const key = (query: Parameters<typeof getFunctionName>[0], args: { token: string }) => `${args.token}:${getFunctionName(query)}`;
  const store = {
    getQuery: (query: Parameters<typeof getFunctionName>[0], args: { token: string }) => queries[key(query, args)],
    setQuery: (query: Parameters<typeof getFunctionName>[0], args: { token: string }, value: unknown) => { queries[key(query, args)] = value; },
    getAllQueries: () => [],
  } as unknown as OptimisticLocalStore;
  return {
    store,
    mine: () => queries["me:library:mine"] as Rows | undefined,
    row: (id: string) => (queries["me:library:mine"] as Rows).find((r) => r.id === id),
    friends: () => queries["friend:library:mine"],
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
});
