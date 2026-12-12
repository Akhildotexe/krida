import { browserBend } from "bubli/engine";

// Let the rainbow reach further into the dock than it does behind text or video controls.
const profiles = {
  bar: { oilEdge: 16, filmScale: 4.4 },
  toolbar: { oilEdge: 11, filmScale: 5 },
  "search-field": { oilEdge: 7, oilOpacity: 0.72 },
  capsule: { oilEdge: 8, oilOpacity: 0.78, maxDpr: 1.25 },
};

// Firefox uses CSS frost. Touch players also skip the bend to avoid a pass on every video frame.
export const barBubble = (name: keyof typeof profiles = "bar", bend = true) =>
  ({ name, preset: "bar", look: "bar", bend: bend && browserBend() !== "moz", variant: "bar", material: { radius: 9999, ...profiles[name] } }) as const;
