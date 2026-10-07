import type { OptimisticLocalStore, OptimisticUpdate } from "convex/browser";
import { getFunctionName, type FunctionArgs, type FunctionReturnType } from "convex/server";
import { describe, expect, test, vi } from "vitest";
import { api } from "../convex/_generated/api";
import { useRate } from "../src/lib/mine";

type RateArgs = FunctionArgs<typeof api.ratings.save>;
type PageArgs = FunctionArgs<typeof api.ratings.mine>;
type PageResult = FunctionReturnType<typeof api.ratings.mine>;
type Details = FunctionReturnType<typeof api.ratings.details>;
const captured = vi.hoisted(() => ({ update: null as OptimisticUpdate<RateArgs> | null }));

vi.mock("../src/lib/session", () => ({ useAuthed: () => ({ token: "me" }) }));
vi.mock("convex/react", () => ({
  usePaginatedQuery: vi.fn(),
  useMutation: () => ({
    withOptimisticUpdate: (update: OptimisticUpdate<RateArgs>) => {
      captured.update = update;
      return vi.fn().mockResolvedValue(null);
    },
  }),
}));

function cache() {
  const pages: { args: PageArgs; value: PageResult | undefined }[] = [
    { args: { token: "me", source: "krida", paginationOpts: { cursor: null, numItems: 1 } },
      value: { page: [{ id: "other", rating: 3 }], isDone: false, continueCursor: "next" } },
    { args: { token: "me", source: "krida", paginationOpts: { cursor: "next", numItems: 1 } },
      value: { page: [{ id: "title", rating: 7 }], isDone: true, continueCursor: "end" } },
    { args: { token: "me", source: "simkl", paginationOpts: { cursor: null, numItems: 1 } },
      value: { page: [{ id: "title", rating: 9 }], isDone: true, continueCursor: "end" } },
    { args: { token: "friend", source: "krida", paginationOpts: { cursor: null, numItems: 1 } },
      value: { page: [{ id: "title", rating: 3 }], isDone: true, continueCursor: "end" } },
    { args: { token: "me", source: "krida", paginationOpts: { cursor: "loading", numItems: 1 } }, value: undefined },
  ];
  let title: Details | undefined = { rating: 9, state: "completed", parts: [], sync: "on", syncError: undefined };
  const store = {
    getAllQueries: () => pages,
    getQuery: () => title,
    setQuery: (query: Parameters<typeof getFunctionName>[0], args: PageArgs, value: PageResult | Details) => {
      if (getFunctionName(query) === "ratings:details") title = value as Details;
      else pages.find((p) => p.args === args)!.value = value as PageResult;
    },
  } as unknown as OptimisticLocalStore;
  return { pages, store, title: () => title?.rating, unloadTitle: () => { title = undefined; } };
}

describe("optimistic card ratings", () => {
  test("scoped scores and status-only edits preserve whole-title caches", () => {
    const { store, pages, title } = cache();
    const original = structuredClone(pages);
    useRate();
    const item = { id: "title", type: "series" as const, name: "Title" };
    captured.update!(store, { token: "me", item, season: 1, episode: 2, rating: 6 });
    captured.update!(store, { token: "me", item, state: "rewatching" });
    expect(pages).toEqual(original);
    expect(title()).toBe(9);
  });
  test.each([null, 3, 5, 7, 9, 10] as const)("%s updates every loaded page and preserves profile isolation", (rating) => {
    const { store, pages, title } = cache();
    const original = structuredClone(pages);
    useRate();
    captured.update!(store, { token: "me", item: { id: "title", type: "movie", name: "Title" }, rating });
    const mine = pages.filter((p) => p.args.token === "me" && p.value);
    const ratings = new Map([
      ...mine.filter((p) => p.args.source === "simkl").flatMap((p) => p.value!.page),
      ...mine.filter((p) => p.args.source === "krida").flatMap((p) => p.value!.page),
    ].map((r) => [r.id, r.rating]));
    expect(ratings.get("title")).toBe(rating);
    expect(ratings.get("other")).toBe(3);
    expect(title()).toBe(rating);
    expect(pages[1].value!.page).toEqual([]);
    expect(pages[3]).toEqual(original[3]);
    expect(pages[4].value).toBeUndefined();
    expect(pages.map((p) => p.value?.continueCursor)).toEqual(original.map((p) => p.value?.continueCursor));
    expect(pages.map((p) => p.value?.isDone)).toEqual(original.map((p) => p.value?.isDone));
  });

  test("replaying a clear keeps one local override and does not invent an unloaded title query", () => {
    const { store, pages, title, unloadTitle } = cache();
    unloadTitle();
    useRate();
    const args: RateArgs = { token: "me", item: { id: "title", type: "movie", name: "Title" }, rating: null };
    captured.update!(store, args);
    captured.update!(store, args);
    expect(pages[0].value!.page.filter((r) => r.id === "title")).toEqual([{ id: "title", rating: null }]);
    expect(title()).toBeUndefined();
  });
});
