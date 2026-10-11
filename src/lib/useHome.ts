import { useMemo } from "react";
import type { FunctionReturnType } from "convex/server";
import { api } from "../../convex/_generated/api";
import type { PersonalRow } from "../../convex/recs";
import { useCatalogRows, type RecItem, type ShownRow } from "./api";
import { useStored, useStoredQuery } from "./stored";

type Personal = FunctionReturnType<typeof api.recs.rows>;
type SimklRows = FunctionReturnType<typeof api.catalogs.mine>;

export type HomeRow = Omit<PersonalRow, "style"> & {
  style: "poster" | "top10";
  /** When a catalog row was last fetched, for "Updated 3 h ago". */
  updatedAt?: number;
  items: RecItem[];
};
export type HomeData = Omit<Personal, "rows" | "taste"> & {
  rows: HomeRow[];
  friends: FunctionReturnType<typeof api.catalogs.friends>;
  /** No catalog rows at all: the catalogs couldn't be reached. */
  empty: boolean;
};

const NO_ROWS: ShownRow[] = [];
// Genre rows before Krida has learned what someone watches.
const DEFAULT_GENRES = ["Drama", "Comedy", "Action"];

/**
 * Home's rows in order: this profile's picks, its Simkl rows, the catalogs, the genres it watches most (movies and
 * shows alternating) and what's popular.
 */
function homeRows(personal: Personal, simkl: SimklRows, catalog: ShownRow[]) {
  const sourced = (source: string) => catalog.filter((r) => r.source === source);
  const lookup = (key: string) => catalog.find((r) => r.key === key);
  const shown = [...sourced("aio"), ...sourced("anime"), ...sourced("tmdb")];
  const rows: HomeRow[] = [...personal.rows, ...simkl,
    ...shown.map(({ key, title, style, updatedAt, items }) => ({ key, title, style, updatedAt, items }))];
  for (const [i, genre] of (personal.taste ?? DEFAULT_GENRES).slice(0, 3).entries()) {
    const c = lookup(`cinemeta:genre:${i % 2 === 0 ? "series" : "movie"}:${genre}`) ?? lookup(`cinemeta:genre:movie:${genre}`);
    // Only a claim about taste when it was learned, not the default genres.
    if (c) rows.push({ key: `genre:${i}`, title: c.title, subtitle: personal.taste ? "One of the genres you watch most" : undefined, style: "poster", items: c.items });
  }
  let popular = false;
  for (const type of ["movie", "series"] as const) {
    const c = lookup(`cinemeta:top:${type}`);
    if (c) rows.push({ key: `popular:${type}`, title: c.title, style: "poster", updatedAt: c.updatedAt, items: c.items });
    popular ||= !!c;
  }
  return { rows, empty: shown.length === 0 && !popular };
}

/**
 * Home's rows. The catalogs come from /api/rows (the same for everyone, cached by Vercel); this profile's picks,
 * Simkl rows and friends from three small queries, so playing something (which moves this profile's progress, or a
 * friend's) only re-runs the small ones. Opening Krida shows the rows it last saw while these load.
 */
export function useHome(token: string): HomeData | undefined {
  const personal = useStoredQuery(api.recs.rows, { token });
  const simkl = useStoredQuery(api.catalogs.mine, { token });
  const friends = useStoredQuery(api.catalogs.friends, { token });
  const fetched = useCatalogRows();
  const catalog = useStored("api.rows", {}, fetched ?? undefined);
  const rows = catalog?.rows ?? (fetched === null ? NO_ROWS : undefined);
  return useMemo(() => {
    if (!personal || !simkl || !friends || !rows) return undefined;
    const { taste: _taste, rows: _rows, ...rest } = personal;
    return { ...rest, ...homeRows(personal, simkl, rows), friends };
  }, [personal, simkl, friends, rows]);
}
