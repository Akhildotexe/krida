import { createContext, createElement, useContext, useEffect, useMemo, type ReactNode } from "react";
import { useMutation, usePaginatedQuery } from "convex/react";
import type { FunctionArgs } from "convex/server";
import { toast } from "sonner";
import { api } from "../../convex/_generated/api";
import type { Rating } from "../components/taste";
import { useAuthed } from "./session";

/*
 * One shared set of paged subscriptions for every poster, rather than requests from each card.
 */

type SaveItem = FunctionArgs<typeof api.library.toggle>["item"];
type RateItem = FunctionArgs<typeof api.feedback.set>["item"];

const PAGE_SIZE = 200;
const MineContext = createContext<{
  saved: Set<string>;
  ratings: Map<string, Rating>;
  savedReady: boolean;
  ratingsReady: boolean;
} | null>(null);

function useLoadAll({ status, loadMore }: { status: string; loadMore: (count: number) => void }) {
  useEffect(() => {
    if (status === "CanLoadMore") loadMore(PAGE_SIZE);
  }, [status, loadMore]);
  return status === "Exhausted";
}

export function MineProvider({ children }: { children: ReactNode }) {
  const { token } = useAuthed();
  const saved = usePaginatedQuery(api.library.savedIds, { token }, { initialNumItems: PAGE_SIZE });
  const thumbs = usePaginatedQuery(api.feedback.mine, { token, source: "krida" }, { initialNumItems: PAGE_SIZE });
  const imported = usePaginatedQuery(api.feedback.mine, { token, source: "simkl" }, { initialNumItems: PAGE_SIZE });
  const savedReady = useLoadAll(saved);
  const thumbsReady = useLoadAll(thumbs);
  const importedReady = useLoadAll(imported);
  const value = useMemo(() => ({
    saved: new Set(saved.results),
    // Same precedence as feedback.forTitle: an explicit Krida thumb wins.
    ratings: new Map([...imported.results, ...thumbs.results].map((r) => [r.id, r.value])),
    savedReady,
    ratingsReady: thumbsReady && importedReady,
  }), [saved.results, thumbs.results, imported.results, savedReady, thumbsReady, importedReady]);
  return createElement(MineContext.Provider, { value }, children);
}

function useMine() {
  const mine = useContext(MineContext);
  if (!mine) throw new Error("useMine outside MineProvider");
  return mine;
}

export function useSaved(id: string): boolean | undefined {
  const mine = useMine();
  return mine.saved.has(id) ? true : mine.savedReady ? false : undefined;
}

export function useRating(id: string): Rating | null | undefined {
  const mine = useMine();
  return mine.ratingsReady ? mine.ratings.get(id) ?? null : undefined;
}

/** Add to or remove from My list. Every place showing it changes at once; resolves to when it was added, for Undo. */
export function useSetSaved() {
  const { token } = useAuthed();
  const toggle = useMutation(api.library.toggle).withOptimisticUpdate((store, { token, item, saved }) => {
    const id = item.imdbId;
    for (const { args, value } of store.getAllQueries(api.library.savedIds)) {
      if (args.token !== token || !value) continue;
      const page = value.page.filter((x) => x !== id);
      if (saved && args.paginationOpts.cursor === null) page.unshift(id);
      store.setQuery(api.library.savedIds, args, { ...value, page });
    }
    if (store.getQuery(api.library.has, { token, imdbId: id }) !== undefined)
      store.setQuery(api.library.has, { token, imdbId: id }, saved);
    if (saved) return;
    // Removing is the one change a list can show without a server round trip.
    const list = store.getQuery(api.library.list, { token });
    if (list) store.setQuery(api.library.list, { token }, list.filter((r) => r.imdbId !== id));
    const overview = store.getQuery(api.library.overview, { token });
    if (overview) store.setQuery(api.library.overview, { token }, { ...overview, list: overview.list.filter((r) => r.id !== id) });
  });
  return (item: SaveItem, saved: boolean, addedAt?: number) =>
    toggle({ token, item, saved, addedAt }).catch(() => {
      toast.error(saved ? `Couldn’t add ${item.name} to My list` : `Couldn’t remove ${item.name} from My list`);
      return null;
    });
}

export function useRate() {
  const { token } = useAuthed();
  const set = useMutation(api.feedback.set).withOptimisticUpdate((store, { token, item, value }) => {
    for (const result of store.getAllQueries(api.feedback.mine)) {
      if (result.args.token !== token || !result.value) continue;
      const page = result.value.page.filter((r) => r.id !== item.id);
      if (value && result.args.source === "krida" && result.args.paginationOpts.cursor === null)
        page.push({ id: item.id, value });
      store.setQuery(api.feedback.mine, result.args, { ...result.value, page });
    }
    if (store.getQuery(api.feedback.forTitle, { token, id: item.id }) !== undefined)
      store.setQuery(api.feedback.forTitle, { token, id: item.id }, value);
  });
  return (item: RateItem, value: Rating | null) =>
    void set({ token, item, value }).catch(() => toast.error(`Couldn’t save your rating for ${item.name}`));
}
