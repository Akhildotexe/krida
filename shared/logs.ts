// What a browser reports when something fails (convex/logs.ts keeps it, src/data/log.ts sends it).

/** Longest message and detail kept; a stack trace's first lines are enough. */
export const MESSAGE_MAX = 500;
export const DETAIL_MAX = 2000;

/**
 * Takes secrets out of text before it's kept: session tokens ride in stream URLs (`t=`), and provider links carry
 * API keys. Run in the browser before sending and again on the server, so a missed caller can't store one.
 */
export function scrub(text: string, max: number) {
  return text
    .replace(/([?&](?:t|token|key|apikey|api_key|password|ticket)=)[^&#\s"']+/gi, "$1<redacted>")
    .replace(/(x-krida-session["':\s]+)[\w-]+/gi, "$1<redacted>")
    .slice(0, max);
}
