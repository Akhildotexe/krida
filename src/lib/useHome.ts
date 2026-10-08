import { useMemo } from "react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import type { FunctionReturnType } from "convex/server";
import { api } from "../../convex/_generated/api";

export type HomeData = FunctionReturnType<typeof api.catalogs.home>;

/**
 * Home's rows. They come from three queries so that playing something (which moves this profile's
 * progress, or a friend's) only re-runs the small ones, never the one holding every catalog row.
 */
export function useHome(token: string): HomeData | undefined {
  const rows = useQuery(api.catalogs.rows, { token });
  const mine = useQuery(api.catalogs.mine, { token });
  const friends = useQuery(api.catalogs.friends, { token });
  return useMemo(() => {
    if (!rows || !mine || !friends) return undefined;
    const { recRows, rows: list, ...rest } = rows;
    return { ...rest, rows: [...list.slice(0, recRows), ...mine, ...list.slice(recRows)], friends };
  }, [rows, mine, friends]);
}
