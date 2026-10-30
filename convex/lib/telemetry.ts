import { scrub } from "../../shared/logs";
import { POSTHOG_HOST, POSTHOG_KEY } from "../../shared/posthog";
import { isProduction } from "./deployment";

/*
 * What actions did, for PostHog next to the browser's events (src/data/telemetry.ts): a Play's build step by step, a
 * Simkl sync, an action that failed. Only production sends, so dev, previews and QA backends stay quiet. Queries and
 * mutations can't call out; their errors reach the browser, which reports them.
 */

type Properties = Record<string, unknown>;

async function send(body: Record<string, unknown>) {
  if (!isProduction()) return;
  await fetch(`${POSTHOG_HOST}/i/v0/e/`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    // Errors can quote a provider's URL with its key in it; the event is scrubbed, not the project key beside it.
    body: JSON.stringify({ api_key: POSTHOG_KEY, timestamp: new Date().toISOString(), ...JSON.parse(scrub(JSON.stringify(body))) }),
  }).catch(() => {});
}

/** An event from the backend, about a profile (its id, as the browser identifies it) or about Krida itself. */
export function track(event: string, properties: Properties, profileId?: string) {
  return send({
    event,
    distinct_id: profileId ?? "krida-backend",
    // Only production sends; saying so puts these events on the dashboards and alerts, which filter on it.
    properties: { ...properties, source: "convex", environment: "production", ...(profileId ? {} : { $process_person_profile: false }) },
  });
}

/** An error for PostHog's error tracking, with its stack as it was thrown. */
export function trackError(error: unknown, properties: Properties, profileId?: string) {
  const e = error instanceof Error ? error : new Error(String(error));
  return track("$exception", { ...properties, $exception_list: [{ type: e.name, value: e.message, stack: e.stack }], stack: e.stack }, profileId);
}
