import { useMemo } from "react";
import type { FunctionReturnType } from "convex/server";
import { api } from "../../convex/_generated/api";
import { useStoredQuery } from "./stored";

export type HomeData = FunctionReturnType<typeof api.catalogs.home>;

/**
 * Home's rows. They come from three queries so that playing something (which moves this profile's
 * progress, or a friend's) only re-runs the small ones, never the one holding every catalog row. Opening
 * Krida shows the rows it last saw while these load.
 */
export function useHome(token: string): HomeData | undefined {
  const rows = useStoredQuery(api.catalogs.rows, { token });
  const mine = useStoredQuery(api.catalogs.mine, { token });
  const friends = useStoredQuery(api.catalogs.friends, { token });
  return useMemo(() => {
    if (!rows || !mine || !friends) return undefined;
    const { recRows, rows: list, ...rest } = rows;
    return { ...rest, rows: [...list.slice(0, recRows), ...mine, ...list.slice(recRows)], friends };
  }, [rows, mine, friends]);
}
