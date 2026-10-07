import { useMutation, useQuery } from "convex/react";
import type { FunctionArgs } from "convex/server";
import { toast } from "sonner";
import { api } from "../../convex/_generated/api";
import type { Rating } from "../components/taste";
import { useAuthed } from "./session";

/*
 * What this profile has saved and rated, for every poster on the page. Convex keeps one subscription per
 * query however many cards ask, and the lookups below are built once per result, not once per card.
 */

type SaveItem = FunctionArgs<typeof api.library.toggle>["item"];
type RateItem = FunctionArgs<typeof api.feedback.set>["item"];

const savedSets = new WeakMap<string[], Set<string>>();
const ratingMaps = new WeakMap<object, Map<string, Rating>>();

export function useSaved(id: string): boolean | undefined {
  const { token } = useAuthed();
  const ids = useQuery(api.library.savedIds, { token });
  if (!ids) return undefined;
  let set = savedSets.get(ids);
  if (!set) savedSets.set(ids, (set = new Set(ids)));
  return set.has(id);
}

export function useRating(id: string): Rating | null {
  const { token } = useAuthed();
  const rows = useQuery(api.feedback.mine, { token });
  if (!rows) return null;
  let map = ratingMaps.get(rows);
  if (!map) ratingMaps.set(rows, (map = new Map(rows.map((r) => [r.id, r.value]))));
  return map.get(id) ?? null;
}

/** Add to or remove from My list. Every place showing it changes at once; resolves to when it was added, for Undo. */
export function useSetSaved() {
  const { token } = useAuthed();
  const toggle = useMutation(api.library.toggle).withOptimisticUpdate((store, { token, item, saved }) => {
    const id = item.imdbId;
    const ids = store.getQuery(api.library.savedIds, { token });
    if (ids) store.setQuery(api.library.savedIds, { token }, saved ? [id, ...ids.filter((x) => x !== id)] : ids.filter((x) => x !== id));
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
    const rows = store.getQuery(api.feedback.mine, { token });
    if (rows)
      store.setQuery(api.feedback.mine, { token }, [
        ...rows.filter((r) => r.id !== item.id),
        ...(value ? [{ id: item.id, value }] : []),
      ]);
    if (store.getQuery(api.feedback.forTitle, { token, id: item.id }) !== undefined)
      store.setQuery(api.feedback.forTitle, { token, id: item.id }, value);
  });
  return (item: RateItem, value: Rating | null) =>
    void set({ token, item, value }).catch(() => toast.error(`Couldn’t save your rating for ${item.name}`));
}
