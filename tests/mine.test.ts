import type { OptimisticLocalStore, OptimisticUpdate } from "convex/browser";
import { getFunctionName, type FunctionArgs, type FunctionReturnType } from "convex/server";
import { describe, expect, test, vi } from "vitest";
import { api } from "../convex/_generated/api";
import { useRate } from "../src/lib/mine";

type RateArgs = FunctionArgs<typeof api.feedback.set>;
type PageArgs = FunctionArgs<typeof api.feedback.mine>;
type PageResult = FunctionReturnType<typeof api.feedback.mine>;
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
      value: { page: [{ id: "other", value: "down" }], isDone: false, continueCursor: "next" } },
    { args: { token: "me", source: "krida", paginationOpts: { cursor: "next", numItems: 1 } },
      value: { page: [{ id: "title", value: "up" }], isDone: true, continueCursor: "end" } },
    { args: { token: "me", source: "simkl", paginationOpts: { cursor: null, numItems: 1 } },
      value: { page: [{ id: "title", value: "love" }], isDone: true, continueCursor: "end" } },
    { args: { token: "friend", source: "krida", paginationOpts: { cursor: null, numItems: 1 } },
      value: { page: [{ id: "title", value: "down" }], isDone: true, continueCursor: "end" } },
    { args: { token: "me", source: "krida", paginationOpts: { cursor: "loading", numItems: 1 } }, value: undefined },
  ];
  let title: RateArgs["value"] | undefined = "love";
  const store = {
    getAllQueries: () => pages,
    getQuery: () => title,
    setQuery: (query: Parameters<typeof getFunctionName>[0], args: PageArgs, value: PageResult | RateArgs["value"]) => {
      if (getFunctionName(query) === "feedback:forTitle") title = value as RateArgs["value"];
      else pages.find((p) => p.args === args)!.value = value as PageResult;
    },
  } as unknown as OptimisticLocalStore;
  return { pages, store, title: () => title, unloadTitle: () => { title = undefined; } };
}

describe("optimistic card ratings", () => {
  test.each([null, "up", "down", "love"] as const)("%s updates every loaded page and preserves profile isolation", (value) => {
    const { store, pages, title } = cache();
    const original = structuredClone(pages);
    useRate();
    captured.update!(store, { token: "me", item: { id: "title", type: "movie", name: "Title" }, value });
    const mine = pages.filter((p) => p.args.token === "me" && p.value);
    const ratings = new Map([
      ...mine.filter((p) => p.args.source === "simkl").flatMap((p) => p.value!.page),
      ...mine.filter((p) => p.args.source === "krida").flatMap((p) => p.value!.page),
    ].map((r) => [r.id, r.value]));
    expect(ratings.get("title")).toBe(value);
    expect(ratings.get("other")).toBe("down");
    expect(title()).toBe(value);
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
    const args: RateArgs = { token: "me", item: { id: "title", type: "movie", name: "Title" }, value: null };
    captured.update!(store, args);
    captured.update!(store, args);
    expect(pages[0].value!.page.filter((r) => r.id === "title")).toEqual([{ id: "title", value: null }]);
    expect(title()).toBeUndefined();
  });
});
