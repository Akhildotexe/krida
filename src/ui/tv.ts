/**
 * Krida on a TV: the Android app on Google TV, driven by a remote. The remote has arrows, OK and Back, and no
 * pointer, so the arrows move focus to the nearest control in their direction, as every TV app does, and the focused
 * control glows. In a browser, `?tv` in dev shows the same.
 */
import { android } from "./android";

export const tv = android?.isTv?.() === true || (import.meta.env.DEV && new URLSearchParams(location.search).has("tv"));

/** The other apps the TV's dock can open, as the app reports them (none in a browser). */
export type TvApp = "youtube" | "settings";

export function tvApps(): TvApp[] {
  // A browser in dev shows the dock as the TV has it; pressing does nothing there.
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

type Direction = "up" | "down" | "left" | "right";
const directions: Record<string, Direction> = { ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right" };

export function startTv() {
  if (!tv) return;
  document.documentElement.dataset.tv = "";
  // Capture, so a move that lands is the arrow's only effect (the player's arrows seek). A move that finds nothing
  // carries on to whoever listens: the player's arrows still seek with nothing focused.
  window.addEventListener("keydown", onArrow, { capture: true });
  // Back on Home, Search or Library goes to the dock, the way out of a long page of rows. The page's own back
  // (android.ts: sheets, full screen) goes first.
  const page = window as { kridaBack?: () => boolean };
  const pageBack = page.kridaBack;
  page.kridaBack = () => pageBack?.() === true || toDock();
}

function toDock() {
  if (!["/", "/search", "/library"].includes(location.pathname) || document.documentElement.hasAttribute("data-player")) return false;
  if (document.activeElement?.closest('nav[aria-label="Main"]')) return false;
  const here = document.querySelector<HTMLElement>('nav[aria-label="Main"] [aria-current="page"]');
  if (!here) return false;
  move(here, "down");
  return true;
}

function onArrow(e: KeyboardEvent) {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const from = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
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
  if (from && keepsArrow(from, direction)) return;
  // In the player with nothing focused, the arrows are the player's: they seek, and up or down shows its controls.
  if (!from && document.documentElement.hasAttribute("data-player")) return;
  const next = from ? nearest(from, direction) : first();
  if (!next) return;
  e.preventDefault();
  e.stopPropagation();
  move(next, direction);
}

function move(to: HTMLElement, direction: Direction) {
  to.focus({ preventScroll: true });
  to.scrollIntoView({ block: direction === "up" || direction === "down" ? "center" : "nearest", inline: "nearest", behavior: "smooth" });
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
  // A field may be see-through until focused: the dock's Search is a round bubble that stretches into one.
  const checkOpacity = !(el instanceof HTMLInputElement);
  return b.width > 0 && b.height > 0 && el.checkVisibility({ checkOpacity, checkVisibilityCSS: true }) && !el.closest("[inert], [aria-hidden=true]");
}

/** Where a control sits. A collapsed Search field has no width of its own, so it takes its bubble's. */
function box(el: HTMLElement) {
  const own = el.getBoundingClientRect();
  if (own.width > 0 || !(el instanceof HTMLInputElement)) return own;
  return el.closest('[role="search"]')?.getBoundingClientRect() ?? own;
}

function candidates(not?: HTMLElement) {
  return [...scope().querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el !== not && !el.contains(not ?? null) && shown(el));
}

/** With nothing focused, the page's main action (Play, Resume), else the control nearest the top left on screen. */
function first() {
  const all = candidates();
  const main = all.find((el) => el.dataset.variant === "primary" && el.closest("main"));
  if (main) return main;
  const onScreen = all.filter((el) => {
    const b = box(el);
    return b.bottom > 0 && b.top < innerHeight && b.right > 0 && b.left < innerWidth;
  });
  return onScreen.sort((a, b) => score(box(a)) - score(box(b)))[0] ?? null;
  function score(box: DOMRect) {
    return box.top * 2 + box.left;
  }
}

/**
 * The control the arrow points at: past the focused one's edge in that direction, scored by how far it is along
 * the arrow plus three times how far off to the side, so the next card in a row beats a nearer one in the row
 * below.
 */
function nearest(from: HTMLElement, direction: Direction) {
  const a = box(from);
  let best: HTMLElement | null = null;
  let bestScore = Infinity;
  // Sideways in the dock stays in the dock: the page's cards pass under it.
  const bar = direction === "left" || direction === "right" ? from.closest("nav") : null;
  // Leaving Search leaves its buttons too: they fold away as the field loses focus.
  const search = from.closest('[role="search"]');
  const near = candidates(from).filter((el) => !search?.contains(el));
  const inBar = bar ? near.filter((el) => bar.contains(el)) : [];
  for (const el of inBar.length ? inBar : near) {
    const b = box(el);
    const along =
      direction === "right" ? b.left - a.right : direction === "left" ? a.left - b.right : direction === "down" ? b.top - a.bottom : a.top - b.bottom;
    // A little overlap counts: rounded pills and outlines touch.
    if (along < -8) continue;
    const off =
      direction === "left" || direction === "right" ? gap(a.top, a.bottom, b.top, b.bottom) : gap(a.left, a.right, b.left, b.right);
    const score = Math.max(0, along) + off * 3;
    if (score < bestScore) {
      bestScore = score;
      best = el;
    }
  }
  return best;
}

/** How far apart two spans are on one axis, 0 when they overlap. */
function gap(a1: number, a2: number, b1: number, b2: number) {
  return Math.max(0, b1 - a2, a1 - b2);
}
