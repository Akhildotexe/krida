import { createContext, createElement, useContext, useEffect, useMemo, type ReactNode } from "react";
import { useMutation, usePaginatedQuery } from "convex/react";
import type { FunctionArgs } from "convex/server";
import { toast } from "sonner";
import { api } from "../../convex/_generated/api";
import { useAuthed } from "./session";
import type { WatchStatus } from "./watchStatus";

/*
 * One shared set of paged subscriptions for every poster, rather than requests from each card.
 */

type SaveItem = FunctionArgs<typeof api.library.toggle>["item"];
type RateItem = FunctionArgs<typeof api.ratings.save>["item"];
export type RatingChange = Omit<FunctionArgs<typeof api.ratings.save>, "token" | "item">;

const PAGE_SIZE = 200;
const MineContext = createContext<{
  saved: Set<string>;
  ratings: Map<string, number | null>;
  savedReady: boolean;
  ratingsReady: boolean;
  statuses: Map<string, WatchStatus>;
  statusesReady: boolean;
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
  const thumbs = usePaginatedQuery(api.ratings.mine, { token, source: "krida" }, { initialNumItems: PAGE_SIZE });
  const imported = usePaginatedQuery(api.ratings.mine, { token, source: "simkl" }, { initialNumItems: PAGE_SIZE });
  const localStatus = usePaginatedQuery(api.library.statuses, { token, source: "krida" }, { initialNumItems: PAGE_SIZE });
  const importedStatus = usePaginatedQuery(api.library.statuses, { token, source: "simkl" }, { initialNumItems: PAGE_SIZE });
  const savedReady = useLoadAll(saved);
  const thumbsReady = useLoadAll(thumbs);
  const importedReady = useLoadAll(imported);
  const localStatusReady = useLoadAll(localStatus);
  const importedStatusReady = useLoadAll(importedStatus);
  const value = useMemo(() => ({
    saved: new Set(saved.results),
    // An explicit Krida score or clear overrides the imported score.
    ratings: new Map([...imported.results, ...thumbs.results].map((r) => [r.id, r.rating])),
    savedReady,
    ratingsReady: thumbsReady && importedReady,
    statuses: new Map([...importedStatus.results, ...localStatus.results].map((r) => [r.id, r.state])),
    statusesReady: localStatusReady && importedStatusReady,
  }), [saved.results, thumbs.results, imported.results, savedReady, thumbsReady, importedReady,
    localStatus.results, importedStatus.results, localStatusReady, importedStatusReady]);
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

export function useRating(id: string): number | null | undefined {
  const mine = useMine();
  return mine.ratingsReady ? mine.ratings.get(id) ?? null : undefined;
}

export function useWatchStatus(id: string): WatchStatus | null | undefined {
  const mine = useMine();
  if (!mine.statusesReady || !mine.savedReady) return undefined;
  const status = mine.statuses.get(id);
  return status === "plantowatch" && !mine.saved.has(id) ? null : status ?? (mine.saved.has(id) ? "plantowatch" : null);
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
    for (const { args, value } of store.getAllQueries(api.library.overview))
      if (args.token === token && value) store.setQuery(api.library.overview, args, { ...value, list: value.list.filter((r) => r.id !== id) });
  });
  return (item: SaveItem, saved: boolean, addedAt?: number) =>
    toggle({ token, item, saved, addedAt }).catch(() => {
      toast.error(saved ? `Couldn’t add ${item.name} to My list` : `Couldn’t remove ${item.name} from My list`);
      return null;
    });
}

export function useRate() {
  const { token } = useAuthed();
  const set = useMutation(api.ratings.save).withOptimisticUpdate((store, { token, item, rating, season }) => {
    if (season !== undefined || rating === undefined) return;
    for (const result of store.getAllQueries(api.ratings.mine)) {
      if (result.args.token !== token || !result.value) continue;
      const page = result.value.page.filter((r) => r.id !== item.id);
      if (result.args.source === "krida" && result.args.paginationOpts.cursor === null)
        page.push({ id: item.id, rating });
      store.setQuery(api.ratings.mine, result.args, { ...result.value, page });
    }
    const details = store.getQuery(api.ratings.details, { token, id: item.id });
    if (details) store.setQuery(api.ratings.details, { token, id: item.id }, { ...details, rating });
  });
  // Leave errors to the open editor, where they remain visible and can be retried.
  return (item: RateItem, change: RatingChange) => set({ token, item, ...change });
}
