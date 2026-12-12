import { browserBend } from "bubli/engine";

/**
 * A bar's bubble: thin, so the picture passes under it. Firefox can only bend a live copy of the page, which washed a touched
 * bar out to grey, so there it's frosted by plain CSS instead (styles.css). On touch a bar over a playing video doesn't bend
 * either (`chrome.ts`): that costs a pass on every video frame.
 */
// Keep the colour close to text and video controls. The dock has room for a deeper curve.
const profiles = {
  bar: { glass: 0.7, oilEdge: 14, filmScale: 4.4 },
  toolbar: { glass: 0.82, oilEdge: 9, filmScale: 5 },
  "search-field": { glass: 0.87, oilEdge: 7, oilOpacity: 0.72 },
  capsule: { glass: 0.84, oilEdge: 8, oilOpacity: 0.78, maxDpr: 1.25 },
};

export const barBubble = (name: keyof typeof profiles = "bar", bend = true) =>
  ({ name, preset: "bar", look: "bar", bend: bend && browserBend() !== "moz", variant: "bar", material: { radius: 9999, ...profiles[name] } }) as const;
