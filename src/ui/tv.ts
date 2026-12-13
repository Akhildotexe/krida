/**
 * Krida on a TV: the Android app on Google TV, driven by a remote. The remote has arrows, OK and Back, and no
 * pointer, so the arrows move focus to the nearest control in their direction, as every TV app does, and the focused
 * control glows. The places live in a rail at the left (TvRail in nav.tsx), as Google's TV guidelines have it. In a
 * browser, `?tv` in dev shows the same.
 */
import { android } from "./android";
import { samsung, startSamsung } from "./tizen";

export const tv =
  samsung ||
  android?.isTv?.() === true || (import.meta.env.DEV && typeof location !== "undefined" && new URLSearchParams(location.search).has("tv"));

/** The other apps the TV's rail can open, as the app reports them (none in a browser). */
export type TvApp = "youtube" | "settings";

export function tvApps(): TvApp[] {
  if (samsung) return [];
  // A browser in dev shows the rail as the TV has it; pressing does nothing there.
  if (!android?.tvApps) return tv ? ["youtube", "settings"] : [];
  return JSON.parse(android.tvApps()) as TvApp[];
}

export function openTvApp(app: TvApp) {
  android?.openTvApp?.(app);
}

const FOCUSABLE = [
  "a[href]",
  "button:not([disabled])",
  "input:not([type=hidden]):not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  '[tabindex]:not([tabindex="-1"])',
  '[role="button"]',
  '[role="switch"]',
  '[role="tab"]',
  '[role="option"]',
  '[role="menuitem"]',
].join(",");

const RAIL = 'nav[aria-label="Main"]';

type Direction = "up" | "down" | "left" | "right";
const directions: Record<string, Direction> = { ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right" };

/** Where focus was on the page before it went into the rail, so Right goes back to it. */
let lastOnPage: HTMLElement | null = null;
let libraryReturn: HTMLElement | null = null;

export function startTv() {
  if (!tv) return;
  if (samsung) startSamsung();
  document.documentElement.dataset.tv = samsung ? "samsung" : "";
  // Capture, so a move that lands is the arrow's only effect (the player's arrows seek). A move that finds nothing
  // carries on to whoever listens: the player's arrows still seek with nothing focused.
  window.addEventListener("keydown", onKey, { capture: true });
  document.addEventListener("focusin", (e) => mark(e.target instanceof HTMLElement ? e.target : null));
  document.addEventListener("focusout", (e) => !e.relatedTarget && mark(null));
  // The app hands the remote's arrows and OK to the page (from 1.7), so WebView's own focus moves stay out of it.
  if (android?.takeRemote) {
    (window as { kridaRemote?: (key: string) => string }).kridaRemote = pressRemote;
    android.takeRemote();
  }
  // Back on Home, Search or Library goes to the rail, the way out of a long page of rows. The page's own back
  // (android.ts: sheets, full screen) goes first.
  const page = window as { kridaBack?: () => boolean };
  const pageBack = page.kridaBack;
  page.kridaBack = () => pageBack?.() === true || toRail();
}

const marked: { row: Element | null; card: Element | null } = { row: null, card: null };

/**
 * Marks the row focus is in (`data-tv-row`) and the card in it (`data-tv-here`), so styles.css can dim the rest of
 * the row by touching two rows' attributes instead of matching :has(:focus) against every row on each press.
 */
function mark(at: HTMLElement | null) {
  const row = at?.closest("[data-rail]") ?? null;
  const card = row ? ([...row.children].find((child) => child.contains(at)) ?? null) : null;
  if (marked.row !== row) {
    marked.row?.removeAttribute("data-tv-row");
    row?.setAttribute("data-tv-row", "");
    marked.row = row;
  }
  if (marked.card !== card) {
    marked.card?.removeAttribute("data-tv-here");
    card?.setAttribute("data-tv-here", "");
    marked.card = card;
  }
}

/**
 * Focuses the page's main action (Play, Resume), as a new page does on a TV. Until a press, it may move focus again to
 * a main action that has only just loaded; `force` says so. Answers whether a main action has focus.
 */
export function focusFirst(force = false) {
  const now = document.activeElement;
  const focused = now instanceof HTMLElement && now !== document.body;
  if (focused && (!force || now.dataset.variant === "primary" || now.hasAttribute("data-tv-start") || now.closest("[data-tv-search]"))) return focused;
  const next = first();
  if (next && next !== now) move(next, "down");
  return next?.dataset.variant === "primary" || !!next?.hasAttribute("data-tv-start");
}

export function toRail() {
  if (!["/", "/search", "/library"].includes(location.pathname) || document.documentElement.hasAttribute("data-player")) return false;
  if (document.activeElement?.closest(RAIL)) return false;
  const here = document.querySelector<HTMLElement>(`${RAIL} [aria-current="page"]`) ?? document.querySelector<HTMLElement>(`${RAIL} a[href]`);
  if (!here) return false;
  if (document.activeElement instanceof HTMLElement && document.activeElement !== document.body) lastOnPage = document.activeElement;
  move(here, "left");
  return true;
}

function onKey(e: KeyboardEvent) {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const from = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
  if (samsung && e.key === "Enter" && e.repeat) {
    e.preventDefault();
    e.stopPropagation();
    return;
  }
  if (samsung && from?.matches(".tv-sources .source-list li > div:first-child > button:first-child")
    && (e.key === "ArrowRight" || e.key === "ArrowLeft")) {
    const details = from.nextElementSibling;
    if (details instanceof HTMLButtonElement && !e.repeat && (e.key === "ArrowRight") !== (details.getAttribute("aria-expanded") === "true")) {
      details.click();
      if (e.key === "ArrowRight") requestAnimationFrame(() => from.scrollIntoView({ block: "start", behavior: "instant" }));
    }
    e.preventDefault();
    e.stopPropagation();
    return;
  }
  // A new page starts with nothing focused: OK, like an arrow, lands on its main action.
  if (e.key === "Enter" && !from && !document.documentElement.hasAttribute("data-player")) {
    const next = first();
    if (!next) return;
    e.preventDefault();
    e.stopPropagation();
    move(next, "down");
    return;
  }
  const direction = directions[e.key];
  if (!direction) return;
  if (samsung && from?.matches("[data-tv-skip]") && (direction === "left" || direction === "right")) return;
  if (from && (from.closest("[data-tv-home], [data-tv-search]") || keepsArrow(from, direction))) return;
  // In the player with nothing focused, the arrows are the player's: they seek, and up or down shows its controls.
  if (!from && document.documentElement.hasAttribute("data-player") && document.querySelector("[data-player-play]")) return;
  const next = from ? target(from, direction) : first();
  // At a boundary the TV browser mustn't scroll or seek underneath a focused control.
  if (!next && (!samsung || !from)) return;
  e.preventDefault();
  e.stopPropagation();
  if (next) move(next, direction);
}

/**
 * Where an arrow goes. On the page, only Left reaches the rail; in the rail, up and down stay in it and Right goes
 * back to where you were on the page.
 */
function adjacent(root: Element, from: HTMLElement, direction: Direction) {
  const stops = root.querySelectorAll<HTMLElement>("a[href],button:enabled");
  const index = Array.prototype.indexOf.call(stops, from);
  return stops[index + (direction === "right" ? 1 : -1)] ?? null;
}

function target(from: HTMLElement, direction: Direction) {
  const rail = from.closest<HTMLElement>(RAIL);
  if (rail?.classList.contains("tv-tabs")) {
    if (direction === "down") {
      if (lastOnPage?.isConnected && shown(lastOnPage)) return lastOnPage;
      return first();
    }
    return direction === "up" ? null : adjacent(rail, from, direction);
  }
  if (!rail) {
    if (samsung) {
      // A source list has one stop per row. Walking siblings also skips
      // disabled files without asking for the layout of the entire sheet.
      if (from.matches(".tv-sources .source-list li > div:first-child > button:first-child")
          && (direction === "down" || direction === "up")) {
        const side = direction === "down" ? "nextElementSibling" : "previousElementSibling";
        for (let row = from.closest("li")?.[side]; row; row = row[side]) {
          const button = row.querySelector<HTMLElement>(":scope > div:first-child > button:first-child:enabled");
          if (button) return button;
        }
      }
      const grid = from.closest<HTMLElement>("[data-tv-library] ul.grid");
      if (grid && from.matches('a[href^="/title/"]')) {
        const columns = Number(getComputedStyle(grid).getPropertyValue("--tv-columns"));
        const cell = from.closest("li");
        if (columns && cell?.parentElement === grid) {
          const index = Array.prototype.indexOf.call(grid.children, cell);
          const column = index % columns;
          if (direction === "left" && !column) {
            libraryReturn = from;
            return grid.closest("main")?.querySelector<HTMLElement>('nav [aria-current="page"]') ?? null;
          }
          if (direction === "right" && column === columns - 1) return null;
          const step = { up: -columns, down: columns, left: -1, right: 1 }[direction];
          const dest = direction === "down" && index - column + columns < grid.childElementCount
            ? Math.min(index + step, grid.childElementCount - 1) : index + step;
          const link = grid.children[dest]?.querySelector<HTMLElement>('a[href^="/title/"]');
          if (link) return link;
          if (direction === "right") return null;
        }
      }
      const layer = from.closest("dialog, [role=dialog], [role=menu], [data-tv-panel]");
      if (layer) return nearest(from, direction, undefined, layer);
      const library = from.closest('nav[aria-label="Library"]');
      if (library && (direction === "up" || direction === "down")) {
        const items = library.querySelectorAll<HTMLElement>("a,button");
        const index = Array.prototype.indexOf.call(items, from);
        const item = items[index + (direction === "down" ? 1 : -1)];
        if (item) return item;
        if (direction === "down") return null;
        lastOnPage = from;
        return document.querySelector<HTMLElement>(`${RAIL} [aria-current="page"]`);
      }
      if (library && direction === "right") {
        if (libraryReturn?.isConnected && libraryReturn.closest("main") === library.closest("main")) return libraryReturn;
        const poster = library.closest("main")?.querySelector<HTMLElement>('a[href^="/title/"]');
        if (poster) return poster;
      }
      const settings = from.closest('nav[aria-label="Settings"]');
      if (settings && direction === "right") {
        return document.querySelector<HTMLElement>('section[aria-labelledby="settings-title"] :is(input,button,select,a[href],[role=switch]):not(:disabled)');
      }
      const controls = from.closest("[data-tv-controls]");
      if (controls) {
        if (direction === "up") return from.matches('[role=slider]') ? null : controls.querySelector<HTMLElement>('[role=slider]');
        if (direction === "down") return controls.querySelector<HTMLElement>("[data-player-play]");
        return adjacent(controls.querySelector("[data-tv-transport]") ?? controls, from, direction);
      }
      if (from.closest("[data-tv-next], [data-tv-skip]")) {
        if (direction === "down") return document.querySelector<HTMLElement>("[data-player-play]");
        if (direction === "up") return document.querySelector<HTMLElement>('[data-tv-controls] [role="slider"]');
        return nearest(from, direction, undefined, from.closest("[data-tv-next], [data-tv-skip]")!);
      }
      const seasons = from.closest('section[aria-labelledby="episodes-heading"]');
      if (seasons && from.matches("ol li > button") && (direction === "up" || direction === "down")) {
        const sibling = from.closest("li")?.[direction === "up" ? "previousElementSibling" : "nextElementSibling"];
        const episode = sibling?.querySelector<HTMLElement>(":scope > button:enabled");
        if (episode) return episode;
      }
      if (seasons && from.closest('[aria-label="Seasons"]') && direction === "down") {
        return seasons.querySelector<HTMLElement>("ol li > button:enabled");
      }
      if (direction === "down" && from.closest("[data-tv-actions]")) {
        const episodes = document.querySelector('section[aria-labelledby="episodes-heading"]');
        const next = episodes?.querySelector<HTMLElement>('[aria-selected=true], ol li > button:enabled');
        if (next) return next;
      }
    }
    // Sideways in a row stays in that row: at its end nothing happens, and Left from its first card opens the rail.
    // The row's own cards come first, however far: a Top 10 card's numeral leaves a wide gap to the one before it.
    const row = direction === "left" || direction === "right" ? from.closest("[data-rail]") : null;
    if (samsung && document.querySelector(".tv-tabs")) {
      const next = nearest(from, direction, el => !el.closest(RAIL), row ?? undefined);
      if (next || (direction !== "up" && direction !== "left")) return next;
      lastOnPage = from;
      return document.querySelector<HTMLElement>(`${RAIL} [aria-current="page"]`);
    }
    const next = row
      ? (nearest(from, direction, undefined, row) ??
        (direction === "left" ? nearest(from, direction, undefined, document.querySelector(RAIL) ?? undefined) : null))
      : nearest(from, direction, (el) => direction === "left" || !el.closest(RAIL));
    if (next?.closest(RAIL)) lastOnPage = from;
    return next;
  }
  if (direction === "right") {
    if (lastOnPage?.isConnected && shown(lastOnPage)) return lastOnPage;
    return nearest(from, direction, (el) => !rail.contains(el));
  }
  if (direction === "left") return null;
  return nearest(from, direction, undefined, rail);
}

/**
 * Focuses it and brings it into view the way TV apps do. In a row the card slides to the row's left edge, the key
 * line focus holds while the row moves under it. Going up and down, the page scrolls so the row sits in the upper
 * part of the screen with its heading in view; anything near the top of the page brings the page back to its top,
 * so the hero is never cut off.
 */
function move(to: HTMLElement, direction: Direction) {
  to.focus({ preventScroll: true });
  if (to.closest("[data-tv-home], .tv-tabs, [data-tv-search]")) return;
  if (samsung && to.closest("[data-tv-library] :is(ul.grid,nav)")) {
    to.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
    return;
  }
  if (samsung && to.closest('dialog, [role=dialog], [role=menu], [data-tv-panel], [data-tv-controls]')) {
    to.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
    return;
  }
  const row = to.closest<HTMLElement>("[data-rail]");
  const behavior = samsung ? "instant" : "smooth";
  if (row) {
    // The row's own slot for the card lines up, so a Top 10 card's numeral stays in view beside it.
    const slot = [...row.children].find((child) => child.contains(to)) ?? to;
    const pad = parseFloat(getComputedStyle(row).paddingLeft) || 0;
    const by = slot.getBoundingClientRect().left - row.getBoundingClientRect().left - pad;
    if (Math.abs(by) > 1) row.scrollBy({ left: by, behavior });
    // A card can start on screen while its title and progress are below the fold.
    // Check both edges, including on Right from the sidebar and when returning up.
    if (samsung) {
      const section = row.closest("section") ?? row;
      const bounds = section.getBoundingClientRect();
      const margin = innerHeight * 0.04;
      if (bounds.top < margin || box(to).bottom > innerHeight - margin) {
        scrollBy({ top: bounds.top - innerHeight * 0.15, behavior });
      }
      return;
    }
  }
  if (direction === "left" || direction === "right") {
    if (!row) to.scrollIntoView({ block: "nearest", inline: "nearest", behavior });
    return;
  }
  if (to.closest(RAIL)) return;
  const top = box(to).top + scrollY;
  if (samsung ? box(to).bottom + scrollY <= innerHeight * 0.96 : top < innerHeight * 0.9) {
    scrollTo({ top: 0, behavior });
    return;
  }
  const section = row?.closest("section");
  if (section) scrollTo({ top: section.getBoundingClientRect().top + scrollY - innerHeight * 0.2, behavior: "smooth" });
  else to.scrollIntoView({ block: "center", behavior });
}

/**
 * One press of the remote, from the app (or the phone's remote, src/features/remote): the same keydown a keyboard sends, to the page's listeners (this file, the
 * player's keys, menus). Nothing does a key's default for an event a page made, so OK presses the focused control
 * here, a field's arrows move its caret, and a slider's step it. Answers "type" for OK on a text field, so the app
 * brings up the TV's keyboard.
 */
export function pressRemote(key: string) {
  const at = document.activeElement instanceof HTMLElement ? document.activeElement : document.body;
  const event = new KeyboardEvent("keydown", { key, code: key, bubbles: true, cancelable: true });
  at.dispatchEvent(event);
  at.dispatchEvent(new KeyboardEvent("keyup", { key, code: key, bubbles: true }));
  if (event.defaultPrevented || at === document.body) return "";
  const field = at instanceof HTMLInputElement || at instanceof HTMLTextAreaElement ? at : null;
  if (key === "Enter") {
    if (field && !(field instanceof HTMLInputElement && ["range", "checkbox", "radio", "button", "submit"].includes(field.type))) return "type";
    at.click();
    return "";
  }
  if (field instanceof HTMLInputElement && field.type === "range") {
    if (key === "ArrowRight" || key === "ArrowUp") field.stepUp();
    else field.stepDown();
    field.dispatchEvent(new Event("input", { bubbles: true }));
  } else if (field && (key === "ArrowLeft" || key === "ArrowRight")) {
    const caret = Math.max(0, Math.min(field.value.length, (field.selectionStart ?? 0) + (key === "ArrowLeft" ? -1 : 1)));
    field.setSelectionRange(caret, caret);
  }
  return "";
}

/** A field keeps the arrows that move its caret, and a slider the ones that move it. */
function keepsArrow(el: HTMLElement, direction: Direction) {
  const sideways = direction === "left" || direction === "right";
  if (el instanceof HTMLInputElement && el.type === "range") return sideways;
  if (el instanceof HTMLTextAreaElement) return true;
  if (el instanceof HTMLInputElement && sideways) {
    const caret = el.selectionStart ?? 0;
    return direction === "left" ? caret > 0 : caret < el.value.length;
  }
  return el.getAttribute("role") === "slider" && sideways;
}

/** Only the top layer can take focus: an open sheet or menu, else the page. */
function scope(): ParentNode {
  const layers = [...document.querySelectorAll<HTMLElement>('dialog[open], [role="dialog"], [role="menu"]')].filter(shown);
  return layers.pop() ?? document;
}

function shown(el: HTMLElement) {
  const b = box(el);
  // A field may be see-through until focused.
  const checkOpacity = !(el instanceof HTMLInputElement);
  return b.width > 0 && b.height > 0 && (el.checkVisibility?.({ checkOpacity, checkVisibilityCSS: true }) ?? getComputedStyle(el).visibility === "visible") && !el.closest("[inert], [aria-hidden=true]");
}

/** Where a control sits. A collapsed Search field has no width of its own, so it takes its bubble's. */
function box(el: HTMLElement) {
  const own = el.getBoundingClientRect();
  if (own.width > 0 || !(el instanceof HTMLInputElement)) return own;
  return el.closest('[role="search"]')?.getBoundingClientRect() ?? own;
}

/** With nothing focused, the page's main action (Play, Resume), else the control nearest the top left on screen. */
function first() {
  // A toast's buttons stay in reach of the arrows (an invite waits to be answered), but never take a new page's focus.
  const ok = (el: HTMLElement) => !el.closest(RAIL) && !el.closest("[data-sonner-toaster]") && shown(el);
  const layer = scope();
  if (samsung && location.pathname === "/library" && layer === document) {
    const selected = document.querySelector<HTMLElement>('[data-tv-library] nav [aria-current="page"]');
    if (selected && ok(selected)) return selected;
  }
  const start = [...layer.querySelectorAll<HTMLElement>("[data-tv-start]")].find(ok);
  if (start) return start;
  const main = [...layer.querySelectorAll<HTMLElement>('main [data-variant="primary"]')].find(ok);
  if (main) return main;
  const onScreen: [number, HTMLElement][] = [];
  for (const el of layer.querySelectorAll<HTMLElement>(FOCUSABLE)) {
    const b = box(el);
    if (b.width && b.height && b.bottom > 0 && b.top < innerHeight && b.right > 0 && b.left < innerWidth) onScreen.push([b.top * 2 + b.left, el]);
  }
  onScreen.sort((x, y) => x[0] - y[0]);
  return onScreen.find(([, el]) => ok(el))?.[1] ?? null;
}

/**
 * The control the arrow points at: past the focused one's edge in that direction, scored by how far it is along
 * the arrow plus three times how far off to the side, so the next card in a row beats a nearer one in the row
 * below.
 */
function nearest(from: HTMLElement, direction: Direction, keep: (el: HTMLElement) => boolean = () => true, within: ParentNode = scope()) {
  const a = box(from);
  // Leaving Search leaves its buttons too: they fold away as the field loses focus.
  const search = from.closest('[role="search"]');
  // Where each one is first, which is cheap; whether it shows (a style check) only for the closest few. Home has
  // hundreds of controls, and a TV's chip felt every one of them on each press.
  const ranked: [number, HTMLElement][] = [];
  for (const el of within.querySelectorAll<HTMLElement>(FOCUSABLE)) {
    if (el === from || el.contains(from)) continue;
    const b = box(el);
    if (!b.width || !b.height) continue;
    const along =
      direction === "right" ? b.left - a.right : direction === "left" ? a.left - b.right : direction === "down" ? b.top - a.bottom : a.top - b.bottom;
    // A little overlap counts: rounded pills and outlines touch.
    if (along < -8) continue;
    const off =
      direction === "left" || direction === "right" ? gap(a.top, a.bottom, b.top, b.bottom) : gap(a.left, a.right, b.left, b.right);
    ranked.push([Math.max(0, along) + off * 3, el]);
  }
  ranked.sort((x, y) => x[0] - y[0]);
  for (const [, el] of ranked) if (!search?.contains(el) && keep(el) && shown(el)) return el;
  return null;
}

/** How far apart two spans are on one axis, 0 when they overlap. */
function gap(a1: number, a2: number, b1: number, b2: number) {
  return Math.max(0, b1 - a2, a1 - b2);
}
