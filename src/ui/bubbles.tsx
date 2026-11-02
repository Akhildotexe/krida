import type { ReactNode } from "react";
import { browserBend } from "bubli/engine";
import { BubliFlat, BubliProvider, BubliTheme, Glass, type BubbleFamily, type BubbleTune } from "bubli";
import { useSolidSurfaces } from "./surfaces";

/**
 * Krida's fit of bubli (vendor/bubli-*.tgz): the numbers that make its bubbles look like Krida's. Everything else lives in
 * the --bubli-* tokens in styles.css, so that menus portalled out of this tree see them too. Colour stays the artwork's:
 * a white accent, neutral bodies, and the film's rim as the only other colour on screen.
 */
const TUNE: BubbleTune = {
  dark: {
    // Floats over artwork all the time, so it stays thin and leans on the frost and the rim to hold its icons.
    bar: { opacity: 0.34, frost: 16, iridescence: 1.5, reflectivity: 1.6, clearCenter: 0.78, bevel: 13, wobble: 0.35, filmMoves: false },
    // Things you read: thicker, so a poster behind one never fights its text.
    menu: { opacity: 0.74, frost: 26, iridescence: 1.3, reflectivity: 1.5, clearCenter: 0.86, wobble: 0.45, filmMoves: false },
    sheet: { opacity: 0.8, frost: 30, iridescence: 1.1, reflectivity: 1.4, clearCenter: 0.9, wobble: 0.3, filmMoves: false },
    toast: { opacity: 0.72, frost: 22, iridescence: 1.3, reflectivity: 1.5, clearCenter: 0.86, wobble: 0.45, filmMoves: false },
    dialog: { opacity: 0.9, frost: 30, iridescence: 1, reflectivity: 1.4, clearCenter: 0.9, wobble: 0.3, filmMoves: false },
  },
};

/**
 * A bar's bubble: thin, so the picture passes under it. Firefox can only bend a live copy of the page, which washed a touched
 * bar out to grey, so there it's frosted by plain CSS instead (styles.css). On touch a bar over a playing video doesn't bend
 * either (`chrome.ts`): that costs a pass on every video frame.
 */
export const barBubble = (name = "bar", bend = true) =>
  ({ name, preset: "bar", look: "bar", bend: bend && browserBend() !== "moz", variant: "bar", material: { radius: 9999 } }) as const;

/**
 * A big panel you read, that stays put: a sheet's body, the Party panel, a card over the picture. A frosted bubble, whose
 * own controls are plain, since there's no bubble in a bubble. It fills what places it; `className` lays out what's inside.
 */
export function Pane({ family = "sheet", radius = 28, className, children }: { family?: BubbleFamily; radius?: number; className?: string; children: ReactNode }) {
  return (
    <Glass name="pane" look="frosted" preset="panel" family={family} bend variant="bar" material={{ radius }} className="bubble-panel flex min-h-0 w-full flex-1 flex-col" style={{ borderRadius: radius }}>
      <BubliFlat>
        <div className={className ?? "flex min-h-0 flex-1 flex-col overflow-hidden"} style={{ borderRadius: radius }}>
          {children}
        </div>
      </BubliFlat>
    </Glass>
  );
}

/** Wrap the app once. */
export function KridaBubbles({ children }: { children: ReactNode }) {
  const [solid] = useSolidSurfaces();
  return (
    <BubliProvider glass={solid ? "plain" : "auto"}>
      <BubliTheme theme="dark" surface="bubble" motion="default" tune={TUNE} panelMaterial={{ tint: "oklch(0.17 0.008 60)" }}>
        {children}
      </BubliTheme>
    </BubliProvider>
  );
}
