import { createContext, createElement, useCallback, useContext, useLayoutEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { useMutation } from "convex/react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import type { OptimisticLocalStore } from "convex/browser";
import type { FunctionArgs, FunctionReturnType } from "convex/server";
import { ConvexError } from "convex/values";
import { toast } from "sonner";
import { api } from "../../convex/_generated/api";
import { syncableStatus, watchStatusOf } from "../../convex/lib/watchStatus";
import { mineFrom, type MineRow, type OwnRows } from "../../convex/lib/libraryViews";
import { aliasesOf, canonicalWith } from "../../convex/lib/titleIds";
import { useAuthed } from "./session";
import type { WatchStatus } from "./watchStatus";

type Row = MineRow;
type Played = FunctionReturnType<typeof api.progress.started>[number];
type SaveItem = FunctionArgs<typeof api.library.toggle>["item"];
type RateItem = FunctionArgs<typeof api.ratings.save>["item"];
type StatusItem = FunctionArgs<typeof api.library.setStatus>["item"];
export type RatingChange = Omit<FunctionArgs<typeof api.ratings.save>, "token" | "item">;

type Entry = { status: WatchStatus | null; saved: boolean; rating: number | null };
const NOTHING: Entry = { status: null, saved: false, rating: null };

/**
 * Where this profile stands with every title, built from the Library's subscriptions (Simkl history, your own
 * choices, and playback) with the server's own status rule. Each poster listens to its own title, so a change re-renders only its cards.
 */
export class MineStore {
  private entries = new Map<string, Entry>();
  private listeners = new Map<string, Set<() => void>>();
  private ready = false;

  /** `aliases`: another id of a title (an anime's IMDb id) and the id its rows are under (lib/titleIds). */
  update(rows: Row[], played: Played[], aliases = new Map<string, string>()) {
    const canonical = canonicalWith(aliases);
    // A title played under both ids counts as played if either is unfinished.
    const playedById = new Map<string, Played>();
    for (const p of played) {
      const other = playedById.get(canonical(p.id));
      if (!other || other.finished) playedById.set(canonical(p.id), p);
    }
    const next = new Map<string, Entry>();
    const add = (row: Row) => {
      const entry = { status: watchStatusOf({ ...row, played: playedById.get(row.id) }), saved: !!row.saved, rating: row.rating ?? null };
      const old = this.entries.get(row.id);
      next.set(row.id, old && old.status === entry.status && old.saved === entry.saved && old.rating === entry.rating ? old : entry);
    };
    for (const row of rows) add(row);
    for (const id of playedById.keys()) if (!next.has(id)) add({ id });
    // A poster under the other id shows the same entry.
    for (const [alias, id] of aliases) {
      const entry = next.get(id);
      if (entry) next.set(alias, entry);
    }
    const changed = this.ready
      ? [...[...next].filter(([id, entry]) => this.entries.get(id) !== entry).map(([id]) => id),
        ...[...this.entries.keys()].filter((id) => !next.has(id))]
      : [...this.listeners.keys()];
    this.entries = next;
    this.ready = true;
    for (const id of changed) for (const listener of [...(this.listeners.get(id) ?? [])]) listener();
  }

  subscribe(id: string, listener: () => void) {
    const set = this.listeners.get(id) ?? new Set();
    this.listeners.set(id, set);
    set.add(listener);
    return () => {
      set.delete(listener);
      if (!set.size) this.listeners.delete(id);
    };
  }

  /** Undefined until both subscriptions have answered. */
  get(id: string): Entry | undefined {
    return this.ready ? this.entries.get(id) ?? NOTHING : undefined;
  }
}

const MineContext = createContext<MineStore | null>(null);

export function MineProvider({ children }: { children: ReactNode }) {
  const { token } = useAuthed();
  const simkl = useQuery(api.library.simklRows, { token });
  const own = useQuery(api.library.ownRows, { token });
  const rows = useMemo(() => (simkl && own ? mineFrom(simkl, own) : undefined), [simkl, own]);
  const aliases = useMemo(() => (simkl ? aliasesOf(simkl) : undefined), [simkl]);
  const played = useQuery(api.progress.started, { token });
  const [store] = useState(() => new MineStore());
  useLayoutEffect(() => {
    if (rows && played && aliases) store.update(rows, played, aliases);
  }, [store, rows, played, aliases]);
  return createElement(MineContext.Provider, { value: store }, children);
}

function useEntry<T>(id: string, pick: (entry: Entry) => T): T | undefined {
  const store = useContext(MineContext);
  if (!store) throw new Error("useMine outside MineProvider");
  const subscribe = useCallback((listener: () => void) => store.subscribe(id, listener), [store, id]);
  return useSyncExternalStore(subscribe, () => {
    const entry = store.get(id);
    return entry && pick(entry);
  });
}

export const useSaved = (id: string): boolean | undefined => useEntry(id, (entry) => entry.saved);
export const useRating = (id: string): number | null | undefined => useEntry(id, (entry) => entry.rating);
export const useWatchStatus = (id: string): WatchStatus | null | undefined => useEntry(id, (entry) => entry.status);

type Title = { id: string; type: "movie" | "series"; name: string; poster?: string; year?: string };

/**
 * Change this profile's cached rows, so every card and the Library show a change before the server answers:
 * the change is to one title's status, My list or score, and lands in the rows the server would write.
 */
function patchMine(store: OptimisticLocalStore, token: string, item: Title, change: (row: Row) => Row) {
  const own = store.getQuery(api.library.ownRows, { token });
  if (!own) return;
  // Like the server, the change lands under the title's canonical id, replacing any row under its alias.
  const tracked = store.getQuery(api.library.simklRows, { token }) ?? [];
  const canonical = canonicalWith(aliasesOf(tracked));
  const id = canonical(item.id);
  const simkl = tracked.filter((t) => t.id === id);
  const mine = (rows: OwnRows) => mineFrom(simkl, { ...rows, viewing: rows.viewing.filter((r) => canonical(r.id) === id),
    list: rows.list.filter((l) => canonical(l.imdbId) === id), feedback: rows.feedback.filter((f) => canonical(f.id) === id) })[0] ?? { id };
  const before = mine(own);
  const after = change(before);
  const now = Date.now();
  const next: OwnRows = { ...own };
  if (after.local !== before.local)
    next.viewing = [...own.viewing.filter((r) => canonical(r.id) !== id),
      ...(after.local ? [{ id, type: item.type, name: item.name, poster: item.poster, state: after.local, at: now }] : [])];
  if (!!after.saved !== !!before.saved)
    next.list = after.saved ? [{ imdbId: id, type: item.type, name: item.name, poster: item.poster, year: item.year, addedAt: now }, ...own.list]
      : own.list.filter((l) => canonical(l.imdbId) !== id);
  // A cleared score is a row too: it hides the one imported from Simkl.
  if (after.rating !== before.rating)
    next.feedback = [...own.feedback.filter((f) => canonical(f.id) !== id), { id, value: null, rating: after.rating ?? null }];
  store.setQuery(api.library.ownRows, { token }, next);
}

/** Mirrors an explicit status choice. Saving an already watched title can also keep a bookmark. */
const choose = (row: Row, item: { id: string; type: "movie" | "series" }, state: WatchStatus): Row => ({
  ...row,
  local: state,
  saved: state === "plantowatch" ? true : syncableStatus(item.type, item.id, state) ? undefined : row.saved,
});

const failure = (e: unknown, fallback: string) => e instanceof ConvexError && typeof e.data === "string" ? e.data : fallback;

/** Choose a watch status. Every place showing it changes at once; failures say so in a toast. */
export function useSetStatus() {
  const { token } = useAuthed();
  const set = useMutation(api.library.setStatus).withOptimisticUpdate((store, { token, item, state }) =>
    patchMine(store, token, item, (row) => choose(row, item, state)));
  return (item: StatusItem, state: WatchStatus) =>
    set({ token, item: { id: item.id, type: item.type, name: item.name, poster: item.poster, year: item.year }, state })
      .catch((e) => { toast.error(failure(e, `Couldn’t save your watch status for ${item.name}`)); });
}

/** Add to or remove from Plan to watch. Every place showing it changes at once; resolves to when it was added, for Undo. */
export function useSetSaved() {
  const { token } = useAuthed();
  const toggle = useMutation(api.library.toggle).withOptimisticUpdate((store, { token, item, saved }) => {
    const id = item.imdbId;
    const canonical = canonicalWith(aliasesOf(store.getQuery(api.library.simklRows, { token }) ?? []));
    const played = store.getQuery(api.progress.started, { token })?.find((p) => canonical(p.id) === canonical(id));
    patchMine(store, token, { ...item, id }, (row) => saved
      ? row.saved ? row : row.local === "completed" || row.local === "watching" || row.local === "rewatching" ||
        row.tracked === "completed" || row.tracked === "watching" || played?.finished ||
        watchStatusOf({ ...row, played }) === "watching"
        ? { ...row, saved: true } : choose(row, { id, type: item.type }, "plantowatch")
      : { ...row, saved: undefined, local: row.local === "plantowatch" ? undefined : row.local });
    if (saved) return;
    // Removing is the one change a list can show without a server round trip.
    const list = store.getQuery(api.library.list, { token });
    if (list) store.setQuery(api.library.list, { token }, list.filter((r) => canonical(r.imdbId) !== canonical(id)));
  });
  return (item: SaveItem, saved: boolean, addedAt?: number) =>
    toggle({ token, item, saved, addedAt }).catch(() => {
      toast.error(saved ? `Couldn’t add ${item.name} to Plan to watch` : `Couldn’t remove ${item.name} from Plan to watch`);
      return null;
    });
}

export function useRate() {
  const { token } = useAuthed();
  const set = useMutation(api.ratings.save).withOptimisticUpdate((store, { token, item, rating, season, state }) => {
    const whole = season === undefined && rating !== undefined;
    patchMine(store, token, item, (row) => {
      const scored = whole ? { ...row, rating: rating ?? undefined } : row;
      if (state) return choose(scored, item, state);
      // Mirrors ratings.save: scoring a movie you haven't marked means you saw it.
      return whole && rating !== null && item.type === "movie" && !row.local && row.tracked !== "completed"
        ? choose(scored, item, "completed") : scored;
    });
    if (!whole) return;
    const details = store.getQuery(api.ratings.details, { token, id: item.id });
    if (details) store.setQuery(api.ratings.details, { token, id: item.id }, { ...details, rating });
  });
  // Leave errors to the open editor, where they remain visible and can be retried.
  return (item: RateItem, change: RatingChange) => set({ token, item, ...change });
}
