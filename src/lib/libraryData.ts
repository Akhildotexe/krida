import { useMemo } from "react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import { api } from "../../convex/_generated/api";
import { overviewFrom, toRateFrom, type Backlog, type Overview } from "../../convex/lib/libraryViews";
import { useAuthed } from "./session";

/*
 * The Library, built here from one subscription per table (`library.simklRows`, `ownRows`, `progressRows`) with
 * the server's own rules. Every screen that shows it shares those subscriptions, so a rating re-reads the ratings
 * once, rather than the whole Simkl history once for each of three queries.
 */

export type { Backlog, Overview };

function useRows(enabled: boolean) {
  const { token } = useAuthed();
  const args = enabled ? { token } : "skip";
  const simkl = useQuery(api.library.simklRows, args);
  const own = useQuery(api.library.ownRows, args);
  const progress = useQuery(api.library.progressRows, args);
  return { simkl, own, progress };
}

/** My list and the collections. Undefined while loading, or when not `enabled`. */
export function useOverview(enabled = true): Overview | undefined {
  const { simkl, own, progress } = useRows(enabled);
  return useMemo(() => (simkl && own && progress ? overviewFrom(own, progress, simkl, true) : undefined), [simkl, own, progress]);
}

/** What's watched but not scored yet. */
export function useBacklog(): Backlog | undefined {
  const { simkl, own, progress } = useRows(true);
  return useMemo(() => (simkl && own && progress ? toRateFrom(own, progress, simkl) : undefined), [simkl, own, progress]);
}
