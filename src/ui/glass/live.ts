import type * as Engine from "./engine.js";

/**
 * The engine, for the controls that hold glass of their own. It touches the browser as it loads, and `ui.tsx`, which
 * those controls sit under, is also imported by tests in Node, so bubble.ts hands it over rather than them importing it.
 * Those controls render only while bubble glass runs.
 */
let engine: typeof Engine | null = null;
export const handOverEngine = (e: typeof Engine) => {
  engine = e;
};
export const liveEngine = () => engine!;
