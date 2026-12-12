import { useState, type ReactNode } from "react";
import { BubliFlat, BubliProvider, BubliTheme, Glass, type BubbleFamily, type BubbleTune } from "bubli";
import { browserBend, fromFrequency } from "bubli/engine";
import { useBubbleGlass } from "./surfaces";

/**
 * A body you read through. Firefox's frost isn't a given (it goes with software rendering), and the page's text would
 * then read straight through the panel's, so there the body carries it alone.
 */
function readable(opacity: number) {
  return browserBend() === "moz" ? Math.max(opacity, 0.9) : opacity;
}

/**
 * Krida's fit of bubli (vendor/bubli-*.tgz): the numbers that make its bubbles look like Krida's. Everything else lives in
 * the --bubli-* tokens in styles.css, so that menus portalled out of this tree see them too. Colour stays the artwork's:
 * a white accent, neutral bodies, and the film's rim as the only other colour on screen.
 */
const tune = (): BubbleTune => ({
  dark: {
    bar: { opacity: browserBend() === "moz" ? 0.55 : 0.25, frost: 12, iridescence: 2.1, reflectivity: 1.7, clearCenter: 0.5, bevel: 8, wobble: 0.53, filmMoves: false },
    menu: { ...panel(0.64, 22), wobble: 0.56, clearCenter: 0.74, iridescence: 1.85 },
    toast: { ...panel(0.6, 18), wobble: 0.62, clearCenter: 0.7, iridescence: 1.9 },
    sheet: panel(0.74, 26),
    dialog: { ...panel(0.84, 28), wobble: 0.22 },
  },
});

function panel(opacity: number, frost: number) {
  return { opacity: readable(opacity), frost, iridescence: 1.5, reflectivity: 1.45, clearCenter: 0.86, wobble: 0.32, filmMoves: false };
}

// A narrow bevel and breaks in the film keep the reflected light from tracing a second outline.
// Pause only the idle drift. Touch and pointer movement still wake the film.
const film = {
  paused: true, glass: 0.96, bevel: 8, floorLight: 0.25, oilCoverage: 0.8, swirl: 0.32,
  filmScale: 3.8, tilt: 1.25, glintIntensity: 0.55, glintSize: 0.9,
};
const panelMaterial = { ...film, tint: "oklch(0.17 0.008 60)", oilEdge: 11, maxDpr: 1.5 };
// A small overshoot on arrival. Close faster and without a second bounce.
const morph = { open: fromFrequency(4.8, 0.76), close: fromFrequency(6, 1) };

/** How much body a thin pane keeps: enough, with its frost, for text over a bright picture. */
const THIN_BODY = 0.5;

/**
 * A big panel you read, that stays put: a sheet's body, the Party panel, a card over the picture. A frosted bubble, whose
 * own controls are plain, since there's no bubble in a bubble. It fills what places it; `className` lays out what's inside.
 * `thin` lets the page show through: for something that sits beside what you're looking at rather than over it.
 */
export function Pane({ family = "sheet", radius = 28, thin = false, className, children }: { family?: BubbleFamily; radius?: number; thin?: boolean; className?: string; children: ReactNode }) {
  return (
    <Glass
      name="pane"
      look="frosted"
      preset="panel"
      // A family's dials would win over the thin body.
      family={thin ? undefined : family}
      bend={browserBend() !== "moz"}
      variant="bar"
      material={thin ? { radius, opacity: readable(THIN_BODY) } : { radius }}
      className={`bubble-panel flex min-h-0 w-full flex-1 flex-col${thin ? " bubble-thin" : ""}`}
      style={{ borderRadius: radius }}
    >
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
  const [bubbles] = useBubbleGlass();
  const [tuned] = useState(tune);
  return (
    <BubliProvider glass={bubbles ? "auto" : "plain"}>
      <BubliTheme theme="dark" surface="bubble" motion="default" tune={tuned} material={film} panelMaterial={panelMaterial} morph={bubbles ? morph : undefined}>
        {children}
      </BubliTheme>
    </BubliProvider>
  );
}
