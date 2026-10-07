import type { Doc } from "../_generated/dataModel";

export type WatchStatus = Doc<"viewing">["state"];
export function syncableStatus(type: "movie" | "series", id: string, state: WatchStatus) {
  return state !== "rewatching" && !(type === "movie" && !id.startsWith("kitsu:") && (state === "watching" || state === "hold"));
}
