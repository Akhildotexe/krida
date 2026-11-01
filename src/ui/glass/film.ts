import { android } from "../android";
import type { SoapBubbleRenderer, SoapBubbleTuning } from "./soap/soap-bubble-renderer";

/**
 * The soap film: ReactDrops' Bubble UI (soap/, a copy of its renderer) drawn on Krida's controls: thin-film colour at the
 * rim, the room's reflections, and the wobble under the pointer, with the page showing clear through the middle. Each host
 * gets a canvas as its first child, and marks: `data-soap` while it has one, `data-soap-ready` once the film has drawn,
 * when the stylesheet drops the CSS it stood in for. Without WebGL 2 nothing is marked, so the CSS stays.
 *
 * A film only draws when something happens to it. At rest it's a picture; only the control under the pointer moves.
 */

type Kind = {
  selector: string;
  material?: (el: HTMLElement) => Partial<SoapBubbleTuning>;
  /** Doesn't answer the pointer. */
  calm?: boolean;
  /** Answers the pointer with a wobble, but its oil doesn't flow: a film this big would cost too much to keep redrawing. */
  noFlow?: boolean;
  /** Only shows while the pointer's on it: there can be one on every card or row. */
  onDemand?: boolean;
  /** Always gets a canvas, whatever else is on the page. */
  always?: boolean;
  /** Over the host's children rather than under them, for a knob's white face. */
  over?: boolean;
  bevel?: number;
};

/** The catalog's dark page: Rainbow glass on the system defaults, Soft gradient reflections, a clear bottom shade. */
const CLEAR = "oklch(1 0 0 / 0)";
const RAINBOW: Partial<SoapBubbleTuning> = {
  glass: 0.95,
  iridescence: 2,
  filmScale: 4.85,
  oilOpacity: 1,
  oilCoverage: 1,
  oilEdge: 18,
  oilEdgeFade: 1,
  clearCenter: 0.73,
  thickness: 480,
  drainage: 0.35,
  swirl: 0.5,
  reflectivity: 1.3,
  mirage: 0.7,
  reach: 2,
  refraction: 0.15,
  dispersion: 1,
  environment: "studio",
  wobble: 0.4,
  windowStyle: "edge",
  windowWidth: 0.8,
  windowHead: 0.7,
  windowLength: 1.3,
  windowMargin: 0.85,
  windowBend: 0.75,
  windowSize: 0.75,
  windowTail: 0.6,
  windowIntensity: 0.85,
  windowGradient: 0.96,
  glintSize: 1.65,
  glintIntensity: 0,
  glintDistance: -0.45,
  glintHeight: 0.65,
  windowTwin: false,
  bottomShade: true,
  bottomShadeColor: CLEAR,
};
/** A tint only colours the base; left on auto it would tint the film and lay a second coat of oil over it. */
const BASE_ONLY = { soapColor: CLEAR, soapShadeColor: CLEAR, soapHighlightColor: CLEAR };

/** Menus grow out of a bubble, so they're one too, but there's only one bubble: what's inside them is a shade. */
const MENU = ".glass-thick[popover], .glass-thick[data-grow]";
/** A bubble inside a menu or sheet anyway, because it has to read as a button at rest: a panel's close. */
const ALWAYS = ".film-always";

const MENU_WOBBLE = 0.25;

const KINDS: Kind[] = [
  { selector: ALWAYS, always: true },
  // A small switch's knob, in the profile menu. The big ones are knob.ts.
  { selector: ".switch-pip", calm: true, always: true, over: true, bevel: 7 },
  // The one white action, as ReactDrops tints its green +: a solid base, the oil only on the rim and no extra coat of it.
  { selector: ".fill-primary", always: true, material: () => ({ tint: "oklch(0.97 0.004 60 / 0.8)", windowLight: true, windowIntensity: 1.1, reflectivity: 1.6, ...BASE_ONLY }) },
  // The oil stays on the rim. It's a big bubble, so a small wobble in radii is still a few pixels: it gives, gently.
  { selector: MENU, noFlow: true, always: true, material: () => ({ wobble: MENU_WOBBLE, iridescence: 1.2, clearCenter: 1, oilEdge: 12, oilEdgeFade: 2, reflectivity: 1, bottomShade: false }) },
  // Krida's pick: a big pane of the title's art, and the small facts floating on it, each bending the art under it.
  { selector: ".pick-bubble", calm: true, always: true, material: () => ({ wobble: 0, iridescence: 1.4, clearCenter: 1, oilEdge: 10, oilEdgeFade: 2, refraction: 0.2, bevel: 18, bottomShade: false }) },
  { selector: ".pick-fact", calm: true, always: true, bevel: 8, material: () => ({ tint: "oklch(0.12 0.006 60 / 0.55)", ...BASE_ONLY, refraction: 0.35, iridescence: 1.4 }) },
  { selector: ".lens", calm: true, always: true },
  { selector: ".refract, .glass", always: true },
  { selector: ".fill-raised", material: () => ({ iridescence: 1.2, clearCenter: 0.9, reflectivity: 1 }) },
  { selector: ".fill-quiet", material: () => ({ iridescence: 1.2, clearCenter: 0.85, reflectivity: 1 }) },
  {
    selector: ".fill-danger",
    material: (el) => ({ tint: `color-mix(in oklch, ${getComputedStyle(el).getPropertyValue("--color-danger").trim()} 20%, transparent)`, ...BASE_ONLY }),
  },
  { selector: ".fill-hover, .fill-scrim", onDemand: true },
];
const SELECTOR = KINDS.map((k) => k.selector).join(", ");
const ON_DEMAND = ".fill-hover, .fill-scrim";
// Fields can't hold a canvas. `film-none` is for a surface as wide as a list, where a bubble's rim only gets in the way.
const kindOf = (el: Element) => {
  if (el.matches("input, select, textarea, .film-none")) return undefined;
  const kind = KINDS.find((k) => el.matches(k.selector));
  return kind && !el.matches(`${MENU}, ${ALWAYS}, .switch-pip`) && el.closest(MENU) ? undefined : kind;
};
/** `film-answers` is for a wrapper that's one control, like the dock's search around its field. */
const HOST = `button, a, label, summary, form, [role=button], [role=tab], .press, .film-answers, span.fill-scrim, ${MENU}`;

/** Canvases beyond the ones that always get one. Past this a surface stays its CSS self until one's free. */
const BUDGET = android ? 12 : 40;
/** Wider than this, a hover is a plain shade: a row across a page, not a button or a row in a side list. */
const WIDEST_HOVER = 320;
/** A canvas is kept this long after it's scrolled away or its page is hidden, so coming back doesn't rebuild it. */
const KEEP_MS = 30_000;
/** How long a film keeps flowing after the pointer stops on it. */
const REST_MS = 3000;
/** How hard a bubble's pushed as the pointer arrives: about 1.5 px of wobble on a 44 px button. */
const ENTER_NUDGE = 1;
/** A bubble that changes size jiggles in proportion: this much change is the hardest push, this often at most. */
const RESIZE_FULL_PX = 40;
const RESIZE_NUDGE = 0.6;
const RESIZE_EVERY_MS = 120;
/** A pointer crossing a card on its way past doesn't build its buttons' films. */
const CARD_DELAY_MS = 80;
/** A driver that hasn't linked the shader by now isn't going to. */
const GIVE_UP_MS = 10_000;
const NEAR_PX = 120;

type Entry = {
  el: HTMLElement;
  kind: Kind;
  canvas: HTMLCanvasElement;
  renderer: SoapBubbleRenderer;
  hot: boolean;
  flowing: boolean;
  short: number;
  wide: number;
  tall: number;
  nudged: number;
  positioned: boolean;
  syncScroll: () => void;
  drop: number;
};

/** The same bubble wears the same film from one visit to the next, and neighbours differ. */
function seedOf(el: HTMLElement) {
  const name = el.getAttribute("aria-label") ?? el.textContent?.slice(0, 24) ?? "";
  let hash = 7;
  for (let i = 0; i < name.length; i++) hash = (hash * 31 + name.charCodeAt(i)) % 9973;
  return hash;
}

const nearScreen = (el: Element) => {
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.bottom > -NEAR_PX && r.top < innerHeight + NEAR_PX && r.right > -NEAR_PX && r.left < innerWidth + NEAR_PX;
};

/** WebGL gone for good this visit (context lost, no shader): the CSS bubble stays. */
let dead = false;

/** The renderer on a host, for what draws it at an in-between size as it opens (grow.ts). */
const renderers = new WeakMap<Element, SoapBubbleRenderer>();
export const filmOn = (el: Element) => renderers.get(el);

/** What a control with its own canvas needs to make a film (knob.ts). Null without WebGL 2. */
export async function filmKit() {
  const [{ createSoapBubbleRenderer, normalizeSoapBubble }, { soapBubbleContext }] = await Promise.all([
    import("./soap/soap-bubble-renderer"),
    import("./soap/soap-bubble-gl"),
  ]);
  if (dead || !soapBubbleContext()) return null;
  return { create: createSoapBubbleRenderer, tuning: (own: Partial<SoapBubbleTuning>) => normalizeSoapBubble({ ...RAINBOW, ...own }) };
}

/** Puts the film on the page's controls until the returned stop, which takes it off. */
export function film() {
  let stopped = false;
  let teardown = () => {};
  const begin = async () => {
    const [{ createSoapBubbleRenderer, normalizeSoapBubble }, { soapBubbleContext }] = await Promise.all([
      import("./soap/soap-bubble-renderer"),
      import("./soap/soap-bubble-gl"),
    ]);
    if (!stopped && !dead) teardown = run(createSoapBubbleRenderer, normalizeSoapBubble, soapBubbleContext);
  };
  // After the page has painted: the renderer's tables and shader aren't what anyone came for.
  const idle = window.requestIdleCallback?.(() => void begin(), { timeout: 1500 }) ?? window.setTimeout(() => void begin(), 200);
  return () => {
    stopped = true;
    window.cancelIdleCallback?.(idle);
    window.clearTimeout(idle);
    teardown();
  };
}

function run(
  createRenderer: typeof import("./soap/soap-bubble-renderer").createSoapBubbleRenderer,
  normalize: typeof import("./soap/soap-bubble-renderer").normalizeSoapBubble,
  context: typeof import("./soap/soap-bubble-gl").soapBubbleContext,
) {
  const known = new Map<HTMLElement, Kind>();
  const live = new Map<HTMLElement, Entry>();
  const waiting = new Set<HTMLElement>();
  let spent = 0;
  let anyReady = false;
  let over: Entry | null = null;
  let pressed: Entry | null = null;
  let resting = false;
  let restTimer = 0;
  let card: Element | null = null;
  let cardTimer = 0;

  const flowingOf = (e: Pick<Entry, "kind" | "hot">) => e.hot && !e.kind.calm && !e.kind.noFlow && !resting && !android;
  const tuning = (e: Pick<Entry, "el" | "kind" | "flowing">) => {
    const { el, kind } = e;
    const style = getComputedStyle(el);
    const em = (Number.parseFloat(style.fontSize) || 16) / 16;
    const half = Math.min(el.clientWidth, el.clientHeight) / 2 || 20;
    const corner = style.borderTopLeftRadius;
    return normalize({
      ...RAINBOW,
      // A small control gets a bevel in proportion, or it's all rim.
      bevel: Math.max(3, Math.min(kind.bevel ?? 14, half * 0.62)) / em,
      radius: (corner.endsWith("%") ? 9999 : Number.parseFloat(corner) || 0) / em,
      seed: seedOf(el),
      paused: !e.flowing,
      // ReactDrops' wobble is in radii, tuned on its catalog's 77 px buttons. On a 44 px one the same amount moves a
      // fraction of a pixel, so the small ones get enough to see.
      wobble: Math.min(1.3, ((RAINBOW.wobble ?? 0.4) * 38) / half),
      maxDpr: android ? 1.5 : kind.over ? 3 : 2,
      ...kind.material?.(el),
    });
  };

  const attach = (el: HTMLElement, kind: Kind) => {
    const had = live.get(el);
    if (had) {
      window.clearTimeout(had.drop);
      return;
    }
    if (dead) return;
    if (!kind.always && !kind.onDemand) {
      if (spent >= BUDGET) {
        waiting.add(el);
        return;
      }
      spent++;
    }
    waiting.delete(el);
    const style = getComputedStyle(el);
    const positioned = style.position === "static";
    if (positioned) el.style.position = "relative";
    const tight = style.overflowX !== "visible" || style.overflowY !== "visible";
    const canvas = document.createElement("canvas");
    canvas.className = "soap-film";
    el.dataset.soap = "";
    // A margin around a scroller's film would be something more to scroll to.
    if (tight) el.dataset.soapTight = "";
    if (kind.over) el.dataset.soapOver = "";
    if (kind.onDemand) el.dataset.soapCold = "";
    el.prepend(canvas);
    // Called as soon as it's drawn, which can be before this returns.
    const renderer = createRenderer(canvas, el, tuning({ el, kind, flowing: false }), () => {
      anyReady = true;
      if (el.dataset.soap !== undefined) el.dataset.soapReady = "";
    });
    if (!renderer) {
      canvas.remove();
      for (const mark of ["soap", "soapTight", "soapOver", "soapCold"]) delete el.dataset[mark];
      if (positioned) el.style.removeProperty("position");
      dead = true;
      return;
    }
    // It guesses the theme from the system's, but Krida is dark whatever the system says, and a light theme's oil coats
    // the whole surface instead of keeping to the rim.
    renderer.setLightTheme(false);
    renderers.set(el, renderer);
    // A pane with a picture of its own: its film, and the small ones floating on it, bend that picture. The canvas it's on
    // says it's drawn by changing an attribute, which is what makes the renderer capture it again.
    const scene = el.closest("[data-film-within]")?.querySelector<HTMLCanvasElement>("canvas[data-film-scene]");
    if (scene) renderer.setBackdrop(scene);
    // A film stays put in a panel that scrolls, as the panel's own edge does.
    const syncScroll = () => (canvas.style.transform = `translate(${el.scrollLeft}px, ${el.scrollTop}px)`);
    if (tight) el.addEventListener("scroll", syncScroll, { passive: true });
    live.set(el, { el, kind, canvas, renderer, hot: false, flowing: false, short: Math.min(el.clientWidth, el.clientHeight), wide: el.clientWidth, tall: el.clientHeight, nudged: 0, positioned, syncScroll, drop: 0 });
    size.observe(el);
  };
  const detach = (el: HTMLElement) => {
    waiting.delete(el);
    const e = live.get(el);
    if (!e) return;
    live.delete(el);
    size.unobserve(el);
    window.clearTimeout(e.drop);
    if (over === e) over = null;
    if (pressed === e) pressed = null;
    el.removeEventListener("scroll", e.syncScroll);
    renderers.delete(el);
    e.renderer.dispose();
    e.canvas.remove();
    for (const mark of ["soap", "soapReady", "soapTight", "soapOver", "soapCold"]) delete el.dataset[mark];
    if (e.positioned) el.style.removeProperty("position");
    if (!e.kind.always && !e.kind.onDemand) {
      spent--;
      const next = waiting.values().next().value;
      if (next) attach(next, known.get(next)!);
    }
  };
  const dropLater = (e: Entry) => {
    window.clearTimeout(e.drop);
    e.drop = window.setTimeout(() => detach(e.el), KEEP_MS);
  };
  const retune = (e: Entry) => {
    e.flowing = flowingOf(e);
    e.renderer.update(tuning(e));
  };
  const follow = (e: Entry) => {
    if (flowingOf(e) !== e.flowing) retune(e);
  };

  // A host that changes size may want another bevel. The renderer follows the size itself.
  const size = new ResizeObserver((entries) => {
    for (const { target } of entries) {
      const e = live.get(target as HTMLElement);
      if (!e) continue;
      // A bubble that changes shape jiggles, in proportion to how much: the dock's search as its text grows, a menu as its
      // results arrive. Not one that's only appearing, which is going from nothing.
      const wide = e.el.clientWidth;
      const tall = e.el.clientHeight;
      const change = Math.max(Math.abs(wide - e.wide), Math.abs(tall - e.tall));
      const now = performance.now();
      if (e.wide && e.tall && wide && tall && change >= 2 && now - e.nudged >= RESIZE_EVERY_MS) {
        e.nudged = now;
        e.renderer.nudge(Math.min(1, change / RESIZE_FULL_PX) * RESIZE_NUDGE);
      }
      e.wide = wide;
      e.tall = tall;
      const short = Math.min(wide, tall);
      if (short === 0 || Math.abs(short - e.short) < 2) continue;
      e.short = short;
      retune(e);
    }
  });
  const near = new IntersectionObserver(
    (entries) => {
      for (const { target, isIntersecting } of entries) {
        const el = target as HTMLElement;
        const kind = known.get(el);
        if (!kind) continue;
        if (isIntersecting) attach(el, kind);
        else if (live.has(el)) dropLater(live.get(el)!);
      }
    },
    { rootMargin: `${NEAR_PX}px` },
  );

  const add = (el: HTMLElement) => {
    const kind = kindOf(el);
    if (!kind) return;
    known.set(el, kind);
    if (kind.onDemand) return;
    near.observe(el);
    // Now, not when the observer next reports, so a new page's controls have their film in the frame they first show in.
    if (nearScreen(el)) attach(el, kind);
  };
  const remove = (el: HTMLElement) => {
    known.delete(el);
    near.unobserve(el);
    detach(el);
  };
  const each = (node: Node, f: (el: HTMLElement) => void) => {
    if (!(node instanceof HTMLElement)) return;
    if (node.matches(SELECTOR)) f(node);
    node.querySelectorAll<HTMLElement>(SELECTOR).forEach(f);
  };
  const reclass = (el: HTMLElement) => {
    const kind = kindOf(el);
    const was = known.get(el);
    if (kind === was) return;
    if (!kind) return remove(el);
    const e = live.get(el);
    // Between a surface that has a film and one that only earns it under the pointer (a tab being selected), start clean.
    if (was && (was.onDemand !== kind.onDemand || was.always !== kind.always || was.over !== kind.over)) remove(el);
    else if (e) {
      known.set(el, kind);
      e.kind = kind;
      retune(e);
      return;
    }
    add(el);
  };
  const tree = new MutationObserver((records) => {
    for (const record of records) {
      record.removedNodes.forEach((n) => {
        // React sets a lone string with textContent, which takes the canvas with it.
        if (n instanceof HTMLCanvasElement && n.classList.contains("soap-film") && record.target instanceof HTMLElement) {
          if (live.get(record.target)?.canvas === n) record.target.prepend(n);
        } else each(n, remove);
      });
      record.addedNodes.forEach((n) => each(n, add));
      if (record.type === "attributes" && record.target instanceof HTMLElement) reclass(record.target);
    }
  });

  const local = (e: PointerEvent, el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    const radius = Math.max(1, Math.min(el.clientWidth, el.clientHeight) / 2);
    return [(e.clientX - r.left - r.width / 2) / radius, -(e.clientY - r.top - r.height / 2) / radius] as const;
  };
  const answers = (e: Entry) => !e.kind.calm && e.el.matches(HOST);
  const earnsFilm = (el: HTMLElement, kind?: Kind): kind is Kind => !!kind?.onDemand && el.offsetWidth <= WIDEST_HOVER && !el.matches(":disabled");
  const leave = (e: Entry, ev: PointerEvent) => {
    e.hot = false;
    // Gone at once, but kept: the next hover only has to show it. Hidden, it has no reason to go on wobbling.
    if (e.kind.onDemand) {
      if (!e.el.closest("[data-card]")) e.el.dataset.soapCold = "";
      e.renderer.settle();
      dropLater(e);
    } else {
      const [x, y] = local(ev, e.el);
      e.renderer.pointer(x, y, false);
      e.renderer.press(false);
    }
    follow(e);
  };
  const warm = (el: HTMLElement) => {
    const kind = known.get(el) ?? kindOf(el);
    if (!earnsFilm(el, kind)) return null;
    known.set(el, kind);
    attach(el, kind);
    const e = live.get(el);
    if (e) {
      window.clearTimeout(e.drop);
      delete el.dataset.soapCold;
    }
    return e ?? null;
  };
  // A card's buttons are bubbles from the moment they show, not only the one under the pointer.
  const CARD_BUTTONS = `:is([data-card-actions], [data-hover-reveal]) :is(${ON_DEMAND}), span.fill-scrim`;
  const overCard = (next: Element | null) => {
    if (next === card) return;
    window.clearTimeout(cardTimer);
    card?.querySelectorAll<HTMLElement>(CARD_BUTTONS).forEach((el) => {
      const e = live.get(el);
      if (e?.kind.onDemand && e !== over) {
        el.dataset.soapCold = "";
        dropLater(e);
      }
    });
    card = next;
    if (next) cardTimer = window.setTimeout(() => next.querySelectorAll<HTMLElement>(CARD_BUTTONS).forEach(warm), CARD_DELAY_MS);
  };
  const enter = (ev: PointerEvent) => {
    if (!(ev.target instanceof Element)) return;
    if (ev.pointerType !== "touch") overCard(ev.target.closest("[data-card]"));
    // Continue watching's play sits in the middle of its card as a picture of a button, and the whole card is the button.
    const el = ev.target.closest<HTMLElement>(`[data-soap], ${ON_DEMAND}`) ?? ev.target.closest("[data-card]")?.querySelector<HTMLElement>("span.fill-scrim") ?? null;
    if (over?.el === el) return;
    if (over) leave(over, ev);
    over = null;
    if (!el || el.matches(":disabled")) return;
    // Touch has no hover, and a finger that's passing through shouldn't light anything.
    if (ev.pointerType !== "touch") warm(el);
    const e = live.get(el);
    if (!e || !answers(e)) return;
    over = e;
    e.hot = true;
    follow(e);
    const [x, y] = local(ev, el);
    e.renderer.pointer(x, y, true);
    // The pointer's own push is tuned for the catalog's big buttons. This is what makes a small one visibly give.
    e.renderer.nudge(ENTER_NUDGE);
  };
  const move = (ev: PointerEvent) => {
    if (!over) return;
    if (resting) {
      resting = false;
      follow(over);
    }
    window.clearTimeout(restTimer);
    restTimer = window.setTimeout(() => {
      resting = true;
      if (over) follow(over);
    }, REST_MS);
    const [x, y] = local(ev, over.el);
    over.renderer.pointer(x, y, true);
  };
  const down = (ev: PointerEvent) => {
    if (ev.button > 0 || !(ev.target instanceof Element)) return;
    const e = live.get(ev.target.closest<HTMLElement>("[data-soap]")!);
    // Pressing a tab: its hover bubble steps aside, so the selected tab's bubble has somewhere to travel to.
    if (e?.kind.onDemand && e.el.matches("[data-lens]")) {
      e.el.dataset.soapCold = "";
      e.renderer.settle();
      return;
    }
    if (!e || !answers(e) || e.el.matches(":disabled")) return;
    pressed = e;
    e.renderer.press(true);
  };
  const up = () => {
    pressed?.renderer.press(false);
    pressed = null;
  };
  const keyHost = (ev: KeyboardEvent) => {
    if ((ev.key !== " " && ev.key !== "Enter") || !(ev.target instanceof HTMLElement) || ev.target.matches("input, textarea, select, [contenteditable]")) return null;
    const e = live.get(ev.target);
    return e && answers(e) ? e : null;
  };
  const keyDown = (ev: KeyboardEvent) => {
    if (!ev.repeat) keyHost(ev)?.renderer.press(true);
  };
  const keyUp = (ev: KeyboardEvent) => keyHost(ev)?.renderer.press(false);
  // The dock's search widening into a field, or folding back: the bubble jiggles as it changes shape, and as it's typed in.
  const morph = (ev: Event) => {
    if (!(ev.target instanceof HTMLInputElement)) return;
    const el = ev.target.closest<HTMLElement>(".film-answers");
    if (el) live.get(el)?.renderer.nudge(ev.type === "input" ? 0.3 : 1);
  };

  const stop = () => {
    window.clearTimeout(giveUp);
    window.clearTimeout(restTimer);
    window.clearTimeout(cardTimer);
    tree.disconnect();
    near.disconnect();
    size.disconnect();
    removeEventListener("pointerover", enter, true);
    removeEventListener("pointermove", move, true);
    removeEventListener("pointerdown", down, true);
    removeEventListener("pointerup", up, true);
    removeEventListener("pointercancel", up, true);
    removeEventListener("keydown", keyDown, true);
    removeEventListener("keyup", keyUp, true);
    document.removeEventListener("focusin", morph);
    document.removeEventListener("focusout", morph);
    document.removeEventListener("input", morph);
    gl?.canvas.removeEventListener("webglcontextlost", lost);
    [...live.keys()].forEach(detach);
    known.clear();
  };
  const lost = () => {
    dead = true;
    stop();
  };
  const gl = context();
  if (!gl) {
    dead = true;
    return () => {};
  }
  gl.canvas.addEventListener("webglcontextlost", lost);
  const giveUp = window.setTimeout(() => !anyReady && live.size && lost(), GIVE_UP_MS);

  tree.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["class"] });
  addEventListener("pointerover", enter, { capture: true, passive: true });
  addEventListener("pointermove", move, { capture: true, passive: true });
  addEventListener("pointerdown", down, { capture: true, passive: true });
  addEventListener("pointerup", up, { capture: true, passive: true });
  addEventListener("pointercancel", up, { capture: true, passive: true });
  addEventListener("keydown", keyDown, true);
  addEventListener("keyup", keyUp, true);
  document.addEventListener("focusin", morph);
  document.addEventListener("focusout", morph);
  document.addEventListener("input", morph);
  each(document.body, add);
  return stop;
}
