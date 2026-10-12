import { useEffect, useRef } from "react";
import { useConvex, useMutation } from "convex/react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import { api } from "../../convex/_generated/api";
import { tasteDigest, tasteOf } from "../../shared/taste";
import type { BuiltRow } from "../../server/recs";
import { CONVEX_URL } from "./backend";
import { historyOf } from "./rows";
import { useAuthed } from "./session";
import { useTables } from "./sync";

// The catalogs refresh every 6 hours, so picks worked out longer ago than that are worked out again.
const STALE_MS = 6 * 60 * 60 * 1000;
// After a change (a rating, a status, a finished title) picks wait for things to settle, so ten ratings in a row are
// one recompute; on opening Krida a short wait lets the first screens load first.
const AFTER_CHANGE_MS = 60_000;
const ON_OPEN_MS = 5000;
// Never more often than this, whatever happens.
const MIN_GAP_MS = 2 * 60_000;

/**
 * Keeps this profile's picks up to date. Its taste is worked out here from its synced tables, the rows on the server
 * (POST /api/recs), and they're saved with the taste (recs.save), which the others' "For you and…" rows use. Nothing
 * reads the profile's history from the database.
 */
export function useRecsRefresh() {
  const { token } = useAuthed();
  const convex = useConvex();
  const tables = useTables();
  const saved = useQuery(api.recs.rows, { token });
  const save = useMutation(api.recs.save);
  const job = useRef<{ digest?: string; timer?: ReturnType<typeof setTimeout>; ranAt: number; opened: boolean }>({ ranAt: 0, opened: false });
  const known = saved !== undefined;
  const digest = saved?.digest ?? null;
  const computedAt = saved?.computedAt ?? 0;
  // The others' tastes now, and as these picks used them: "For you and…" follows theirs too.
  const others = saved?.others ?? "";
  const othersUsed = saved?.othersDigest ?? null;

  useEffect(() => {
    if (!tables || !known) return;
    const state = job.current;
    const taste = tasteOf(historyOf(tables), Date.now());
    const mine = tasteDigest(taste);
    const next = `${mine}|${others}`;
    if (mine === digest && others === othersUsed && Date.now() - computedAt < STALE_MS) {
      clearTimeout(state.timer);
      state.timer = undefined;
      return;
    }
    // Already waiting to work out this taste: a play saving its position doesn't push it back.
    if (state.timer && state.digest === next) return;
    clearTimeout(state.timer);
    state.digest = next;
    // The first look after opening waits briefly; a change waits for the next to settle.
    const delay = Math.max(state.opened ? AFTER_CHANGE_MS : ON_OPEN_MS, state.ranAt + MIN_GAP_MS - Date.now());
    state.opened = true;
    state.timer = setTimeout(async () => {
      state.ranAt = Date.now();
      try {
        const friends = await convex.query(api.recs.others, { token });
        const res = await fetch("/api/recs", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ backend: CONVEX_URL, token, taste, others: friends }),
        });
        if (!res.ok) throw new Error(`Recommendations answered ${res.status}`);
        const { rows } = (await res.json()) as { rows: BuiltRow[] };
        await save({ token, rows, taste, digest: mine, othersDigest: others });
      } catch (error) {
        // Picks stay as they were; the next change or visit tries again.
        console.warn("Couldn't refresh picks", error);
      } finally {
        state.timer = undefined;
      }
    }, delay);
  }, [tables, known, digest, computedAt, others, othersUsed, convex, token, save]);

  useEffect(() => () => clearTimeout(job.current.timer), []);
}
