// Krida's PostHog project (US cloud), where the browser, /api and Convex actions send errors, replays and timings.
// The project key only lets someone send events, so it ships in the page like any analytics key. Reading the data
// takes a personal API key, which lives only in Vercel's build env and the Mac mini's keychain (docs/ops.md).

export const POSTHOG_KEY = "phc_mJCjwe9YemGrXdrNHnADWQniJMQ2WnfGTHDnLMdFiy6w";
export const POSTHOG_PROJECT_ID = 692685;
export const POSTHOG_HOST = "https://us.i.posthog.com";
/** Where people read it. */
export const POSTHOG_APP = "https://us.posthog.com";
