import type { PreviewItem } from "../components/expandingPoster";
import { useAmbientTrailers } from "./ambient";
import { getMeta } from "./cinemeta";
import { warmTrailers } from "./trailerPlayer";

// Titles in a row whose details are fetched as the pointer enters it: about what a screen shows.
const WARM_ROW = 10;

/** Whether a poster needs the title's details to preview it: for its trailer, or anime for its backdrop. */
export const needsMeta = (item: PreviewItem) => !item.trailer || !item.id.startsWith("tt");

/**
 * Gets a row's previews ready as a mouse enters it, before any poster is rested on: the poster player,
 * and the details of titles whose trailer the row doesn't carry. Undefined where posters don't preview.
 */
export function useWarmRow(items: PreviewItem[]) {
  const enabled = useAmbientTrailers("(hover: hover) and (pointer: fine)");
  if (!enabled) return undefined;
  return (e: React.PointerEvent) => {
    if (e.pointerType !== "mouse") return;
    warmTrailers("poster");
    for (const item of items.filter(needsMeta).slice(0, WARM_ROW)) getMeta(item.type, item.id).catch(() => {});
  };
}
