import type { PreviewItem } from "../components/expandingPoster";
import { useAmbientTrailers } from "./ambient";
import { getMeta } from "./cinemeta";
import { warmYouTube } from "./trailerPlayer";
import { useAskImdb } from "./trailerSources";

// Titles in a row got ready as the pointer enters it: about what a screen shows.
const WARM_ROW = 10;

/** Whether a poster needs the title's details to preview it: for its trailer, or anime for its backdrop. */
export const needsMeta = (item: PreviewItem) => !item.trailer || !item.id.startsWith("tt");

/**
 * Gets a row's previews ready as a mouse enters it, before any poster is rested on: which titles IMDb has a
 * trailer file for (anime once its details give its IMDb id), and a YouTube player when some have none.
 * Undefined where posters don't preview.
 */
export function useWarmRow(items: PreviewItem[]) {
  const enabled = useAmbientTrailers("(hover: hover) and (pointer: fine)");
  const askImdb = useAskImdb();
  if (!enabled) return undefined;
  return (e: React.PointerEvent) => {
    if (e.pointerType !== "mouse") return;
    const reach = items.slice(0, WARM_ROW);
    for (const item of reach.filter(needsMeta)) getMeta(item.type, item.id).catch(() => {});
    // Asked together in one request; anime joins once its details say its IMDb id.
    const hasFile = (id: string) => askImdb(id).then((files) => files.length > 0);
    const found = reach.map((item) =>
      item.id.startsWith("tt")
        ? hasFile(item.id)
        : getMeta(item.type, item.id).then((m) => (m.imdb_id ? hasFile(m.imdb_id) : false), () => false),
    );
    void Promise.all(found).then((has) => has.includes(false) && warmYouTube("poster"));
  };
}
