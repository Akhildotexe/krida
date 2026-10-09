import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { Link, NavLink, useLocation, useNavigate } from "react-router";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import {
  ArrowLeftIcon,
  BooksIcon,
  PopcornIcon,
  GearSixIcon,
  HouseIcon,
  MagnifyingGlassIcon,
  SignOutIcon,
  UserSwitchIcon,
} from "@phosphor-icons/react";
import { useSession } from "../lib/session";
import { canGoBack } from "../party/shared";
import { PartyNavButton, usePartyEntry } from "./partyEntry";
import { NavSearch } from "./search/NavSearch";
import { useLiquidLens } from "./lens";
import { useAnchorRect } from "../lib/anchor";
import { onProduction } from "../lib/backend";
import { Avatar, cx, IconButton } from "./ui";

export function Wordmark({ className }: { className?: string }) {
  return (
    <span className={cx("font-display font-semibold tracking-[-0.02em] text-fg", className)}>
      krida<span className="text-accent">.</span>
    </span>
  );
}

const links = [
  { to: "/", id: "home", label: "Home", icon: HouseIcon, end: true },
  { to: "/search", id: "search", label: "Search", icon: MagnifyingGlassIcon, end: false },
  { to: "/library", id: "library", label: "Library", icon: BooksIcon, end: false },
];

/** Which nav item the current page belongs to: the lens sits there. Title pages belong to none. */
function usePlace() {
  const { pathname } = useLocation();
  if (pathname === "/") return "home";
  if (pathname === "/search") return "search";
  if (pathname.startsWith("/library")) return "library";
  if (pathname === "/settings") return "you";
  return null;
}

/**
 * The item just pressed, until the page changes. Navigations render in a transition, so this lands first:
 * the lens leaves at once instead of waiting for the next page to render.
 */
function usePressed() {
  const { pathname } = useLocation();
  const [pressed, setPressed] = useState<{ id: string; from: string } | null>(null);
  const press = (id: string) => setPressed({ id, from: pathname });
  return [pressed?.from === pathname ? pressed.id : null, press] as const;
}

function useScrolled(past = 60) {
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > past);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, [past]);
  return scrolled;
}

/** Scrolling down into the rows folds the dock; scrolling back up, or near the top, opens it again. */
function useScrollingDown() {
  const [down, setDown] = useState(false);
  useEffect(() => {
    let last = window.scrollY;
    const onScroll = () => {
      const y = window.scrollY;
      if (y < 140) setDown(false);
      else if (y > last + 4) setDown(true);
      else if (y < last - 4) setDown(false);
      if (Math.abs(y - last) > 4) last = y;
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);
  return down;
}

/**
 * The top of every page: a way back on detail pages and the wordmark. The rest of the nav lives in the
 * dock at the bottom (the tab bar on phones). The wordmark belongs to the top of the page and steps
 * aside once you scroll into the rows; the back button stays.
 */
export function TopNav() {
  const scrolled = useScrolled();
  return (
    <header className="pointer-events-none fixed top-0 right-(--dock-width,0px) left-0 z-40">
      {/* The scroll edge: what scrolls up under the wordmark and the back button dims away instead of meeting them. */}
      <div aria-hidden className="absolute inset-x-0 top-0 h-28 bg-linear-to-b from-page/90 via-page/50 to-transparent" />
      <div className="relative flex h-16 items-center gap-2 px-4 md:h-20 md:px-12">
        <BackButton />
        <Link
          to="/"
          aria-label="Krida home"
          tabIndex={scrolled ? -1 : undefined}
          className={cx(
            "-ml-1 flex h-10 items-center rounded-control px-1 text-title transition-[opacity,translate] duration-300 ease-snappy",
            scrolled ? "pointer-events-none -translate-y-2 opacity-0" : "pointer-events-auto",
          )}
        >
          <Wordmark className="drop-shadow-[0_1px_12px_oklch(0_0_0/0.5)]" />
        </Link>
        {/* A branch preview running on your real account says so, so it's never mistaken for Krida itself. */}
        {onProduction && (
          <span className="glass ml-auto flex h-8 items-center gap-2 rounded-full px-3 text-caption font-medium text-fg-muted">
            <span aria-hidden className="size-2 rounded-full bg-warning" />
            Preview on your real account
          </span>
        )}
      </div>
    </header>
  );
}

/**
 * The bottom's scroll edge: rows dim as they pass under the dock (the tab bar on phones), so its glass can stay
 * clear and its labels still read over the brightest poster. A still gradient, so scrolling costs nothing.
 */
export function BottomEdge() {
  return (
    <div
      aria-hidden
      className="pointer-events-none fixed right-(--dock-width,0px) bottom-0 left-0 z-30 h-28 bg-linear-to-t from-page/75 via-page/30 to-transparent"
    />
  );
}

/** Detail pages get a way back to wherever you came from. */
function BackButton() {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const topLevel = ["/", "/search", "/library", "/settings"].includes(pathname);
  if (topLevel) return null;
  return (
    <IconButton
      label="Back"
      tone="glass"
      className="pointer-events-auto size-11 [--glass-tint:oklch(0.2_0.008_60/0.5)]"
      onClick={() => (canGoBack() ? navigate(-1) : navigate("/"))}>
      <ArrowLeftIcon />
    </IconButton>
  );
}

/**
 * The nav on wide screens: a glass dock at the bottom, the same on every page, like the tab bar on phones.
 * One pill holds the places (Home, Library, the party and you) with the lens on where you are; search is its own
 * round button beside it. Focused (click, Tab, / or ⌘K), search stretches into a field and the pill shrinks to
 * the place you're on, so you never lose where you are. Scrolling down folds the labels; scrolling up or reaching
 * the dock with the keyboard opens them. Hovering doesn't: the dock would grow around its centre and slide the
 * item you aimed at from under the pointer.
 */
export function NavDock() {
  const place = usePlace();
  const down = useScrollingDown();
  const [typing, setTyping] = useState(false);
  const [keyboard, setKeyboard] = useState(false);
  const compact = down && !keyboard;
  const [pressed, press] = usePressed();
  const nav = useRef<HTMLElement>(null);
  // The lens stays on the page you're on. The Party panel opens beside the page rather than over it, so
  // moving the lens there made it fly to each page you picked and straight back.
  const here = pressed ?? place;
  // While you type, the pill keeps only where you are (Home on pages that belong to no tab).
  const kept = here && here !== "search" ? here : "home";
  const { ref, lens, sync } = useLiquidLens<HTMLDivElement>(typing ? (kept === here ? kept : null) : here === "search" ? null : here);
  const folds = (id: string) => typing && id !== kept;
  const search = useRef<HTMLDivElement>(null);
  const glass = useRef<HTMLSpanElement>(null);
  useDockFlip(ref, glass, search, `${compact}:${typing}`, sync);

  return (
    <nav
      ref={nav}
      aria-label="Main"
      // w-max: centred with left 50%, it would otherwise get only half the window and squeeze its labels.
      className="fixed bottom-5 left-[calc((100%-var(--dock-width,0px))/2)] z-40 hidden w-max max-w-[calc(100vw-var(--dock-width,0px)-32px)] -translate-x-1/2 items-center gap-2.5 md:flex"
      onFocus={(e) => setKeyboard(e.target.matches(":focus-visible"))}
      onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setKeyboard(false)}
    >
      <div ref={ref} className="dock-pill relative flex h-14 items-center rounded-full p-[5px]">
        {/* Its own layer, so it can stretch to the new width while the places glide (useDockFlip). A little darker
            than buttons on artwork: its labels read over the brightest poster in a row. */}
        <span ref={glass} aria-hidden className="glass refract absolute inset-0 rounded-full [--glass-tint:oklch(0.2_0.008_60/0.5)]" />
        {lens}
        {links
          .filter((l) => l.id !== "search")
          .map((l) => (
            <Fold key={l.id} folded={folds(l.id)}>
              <DockLink {...l} compact={compact || typing} onPress={press} />
            </Fold>
          ))}
        <Fold folded={folds("party")}>
          <PartyNavButton compact={compact || typing} />
        </Fold>
        <Fold folded={folds("you")}>
          <ProfileMenu />
        </Fold>
      </div>
      <div ref={search} className="glass refract relative flex h-14 items-center rounded-full p-[5px] [--glass-tint:oklch(0.2_0.008_60/0.5)]">
        <NavSearch anchor={nav} onTyping={setTyping} />
      </div>
    </nav>
  );
}

/**
 * Folding or opening the dock without animating its width. Animating a width lays the bar out again on every
 * frame, and while you scroll Home that cost dropped frames. Here the layout jumps to the new shape at once and
 * the difference plays as movement the compositor runs: each place glides from where it was, the glass stretches
 * to its new edges, the lens comes along at its old size, and labels fade (`.dock-pill .fold` in styles.css).
 * A fold that arrives mid-flight starts from where everything is on screen.
 */
function useDockFlip(
  pill: RefObject<HTMLElement | null>,
  glass: RefObject<HTMLElement | null>,
  search: RefObject<HTMLElement | null>,
  shape: string,
  syncLens: () => void,
) {
  const reduce = useReducedMotion();
  // Where everything sits in the layout (no movement applied), as of the last change.
  const last = useRef<Map<Element, Box> | null>(null);
  const running = useRef<Animation[]>([]);
  // Kept current when the dock changes size for other reasons (a party starting, the window). A resize is
  // reported after layout, so measuring then costs nothing.
  useEffect(() => {
    const el = pill.current;
    if (!el) return;
    const observer = new ResizeObserver(() => {
      if (!running.current.length) last.current = measureDock(el, search.current);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [pill, search]);
  useLayoutEffect(() => {
    const el = pill.current;
    if (!el) return;
    const lens = el.querySelector<HTMLElement>(":scope > .lens");
    const lensWas = lens?.getBoundingClientRect();
    // How far each piece is still from its place, if the last fold hasn't finished.
    const offset = new Map<Element, number>();
    for (const a of running.current) {
      const target = (a.effect as KeyframeEffect | null)?.target;
      if (target && target !== lens) offset.set(target, parseFloat(getComputedStyle(target).translate) || 0);
    }
    const glassWas = glass.current && getComputedStyle(glass.current);
    const edges = glassWas && running.current.length ? [parseFloat(glassWas.left) || 0, parseFloat(glassWas.right) || 0] : [0, 0];
    running.current.forEach((a) => a.cancel());
    running.current = [];
    const before = last.current;
    // Only the dock changed, so this lays out the dock, not the page.
    const after = measureDock(el, search.current);
    last.current = after;
    if (!before || reduce) return;

    const timing = { duration: 360, easing: getComputedStyle(el).getPropertyValue("--ease-spring") || "ease-out" };
    const play = (e: Element, keyframes: Keyframe[]) => running.current.push(e.animate(keyframes, timing));
    const glide = (e: Element) => {
      const a = before.get(e);
      const b = after.get(e);
      if (!a || !b) return;
      const dx = a.left + (offset.get(e) ?? 0) - b.left;
      if (Math.abs(dx) >= 0.5) play(e, [{ translate: `${dx}px 0` }, { translate: "0 0" }]);
    };
    [...el.children].filter((e) => e !== glass.current && e !== lens).forEach(glide);
    if (search.current) glide(search.current);
    const a = before.get(el);
    const b = after.get(el);
    if (glass.current && a && b)
      play(glass.current, [
        { left: `${a.left + edges[0] - b.left}px`, right: `${b.right - a.right + edges[1]}px` },
        { left: "0px", right: "0px" },
      ]);
    // The lens lands on its place's new box straight away; carry it there from where it was, at its old size.
    // The lens lands on its place's new box now; carry it there from where it was, at the width it was. It sits
    // in the pill, which has already moved to its new centre, so where it was is that much further back.
    if (lens && lensWas?.width && a && b) {
      const wasLeft = lensWas.left - (b.left - a.left);
      syncLens();
      const now = lens.getBoundingClientRect();
      if (now.width && Math.abs(now.left - wasLeft) + Math.abs(now.width - lensWas.width) >= 0.5)
        play(lens, [
          { translate: `${wasLeft - now.left}px 0`, width: `${lensWas.width}px` },
          { translate: "0 0", width: `${now.width}px` },
        ]);
    }
    Promise.all(running.current.map((r) => r.finished)).then(
      () => {
        running.current = [];
        last.current = measureDock(el, search.current);
      },
      () => {},
    );
  }, [pill, glass, search, shape, reduce, syncLens]);
}

type Box = { left: number; right: number; width: number };

/** Where the dock's pill, its places, their lens targets and the search button sit on screen. */
function measureDock(pill: HTMLElement, search: HTMLElement | null) {
  const all = [pill, ...pill.children, ...pill.querySelectorAll("[data-lens]")];
  if (search) all.push(search);
  return new Map(
    all.map((e): [Element, Box] => {
      const r = e.getBoundingClientRect();
      return [e, { left: r.left, right: r.right, width: r.width }];
    }),
  );
}

/** A part of the dock that folds away to nothing while you type a search. */
function Fold({ folded, children }: { folded: boolean; children: ReactNode }) {
  return (
    <span className="fold" data-folded={folded || undefined} inert={folded}>
      <span>{children}</span>
    </span>
  );
}

function DockLink({
  to,
  id,
  end,
  label,
  icon: Icon,
  compact,
  onPress,
}: (typeof links)[number] & { compact: boolean; onPress: (id: string) => void }) {
  return (
    <NavLink
      to={to}
      end={end}
      data-lens={id}
      onClick={() => onPress(id)}
      title={compact ? label : undefined}
      className={({ isActive }) =>
        // 13px each side: folded, every place is a 46px circle like the search button, and the lens a circle.
        cx("press relative flex h-[46px] items-center rounded-full px-[13px] font-medium", isActive ? "text-fg" : "text-fg-muted hover:text-fg")
      }
    >
      {({ isActive }) => (
        <>
          <Icon aria-hidden size={20} weight={isActive ? "fill" : "regular"} className="shrink-0" />
          {/* Folded, the label stays in the accessibility tree, so it's still the link's name. */}
          <span className="fold" data-folded={compact || undefined}>
            <span>
              <span className="block pl-2">{label}</span>
            </span>
          </span>
        </>
      )}
    </NavLink>
  );
}

function ProfileMenu() {
  const { me, signOut } = useSession();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  // Following the button keeps the menu over it if the dock changes shape while it's open.
  const at = useAnchorRect(trigger, open);

  const close = (refocus = true) => {
    setOpen(false);
    if (refocus) trigger.current?.focus();
  };

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!menu.current?.contains(t) && !trigger.current?.contains(t)) setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [open]);
  // Focus goes into the menu once it's on screen, so arrow keys and Tab work from the first item.
  const shown = open && !!at;
  useEffect(() => {
    if (shown) menu.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
  }, [shown]);

  if (!me) return null;
  const go = (to: string) => {
    close(false);
    navigate(to);
  };
  const onKeyDown = (e: React.KeyboardEvent) => {
    const items = [...(menu.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
    const i = items.indexOf(document.activeElement as HTMLElement);
    const to =
      e.key === "ArrowDown" ? (i + 1) % items.length
        : e.key === "ArrowUp" ? (i - 1 + items.length) % items.length
          : e.key === "Home" ? 0
            : e.key === "End" ? items.length - 1
              : null;
    if (to !== null) {
      e.preventDefault();
      items[to]?.focus();
    } else if (e.key === "Escape" || e.key === "Tab") {
      e.preventDefault();
      close();
    }
  };

  return (
    <>
      <button
        ref={trigger}
        data-lens="you"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`${me.name}, profile menu`}
        onClick={() => setOpen(!open)}
        // The same 46px circle as every folded place, with faces at the party button's size.
        className={cx("press relative grid size-[46px] place-items-center rounded-full", open ? "bg-white/10" : "hover:bg-white/8")}
      >
        <Avatar name={me.name} hue={me.hue} size={28} />
      </button>
      {createPortal(
        <AnimatePresence>
          {open && at && (
            <motion.div
              ref={menu}
              role="menu"
              aria-label={me.name}
              onKeyDown={onKeyDown}
              initial={{ opacity: 0, scale: 0.96, y: 6 }}
              animate={{ opacity: 1, scale: 1, y: 0, transition: { type: "spring", duration: 0.25, bounce: 0 } }}
              exit={{ opacity: 0, scale: 0.98, transition: { duration: 0.12, ease: "easeIn" } }}
              className="glass-thick fixed z-50 w-60 origin-bottom rounded-sheet p-1.5"
              style={{
                bottom: window.innerHeight - at.top + 18,
                left: Math.min(window.innerWidth - 16 - 240, Math.max(16, at.left + at.width / 2 - 120)),
              }}
            >
              <div className="flex items-center gap-3 px-3 pt-2 pb-2.5">
                <Avatar name={me.name} hue={me.hue} size={32} />
                <span className="min-w-0 truncate text-body font-medium text-fg">{me.name}</span>
              </div>
              <div className="mb-1 h-px bg-line" />
              <MenuItem icon={<GearSixIcon />} onClick={() => go("/settings")}>
                Settings
              </MenuItem>
              <MenuItem
                icon={<UserSwitchIcon />}
                onClick={() => {
                  close(false);
                  void signOut();
                }}
              >
                Switch profile
              </MenuItem>
              <div className="my-1 h-px bg-line" />
              <MenuItem
                icon={<SignOutIcon />}
                onClick={() => {
                  close(false);
                  void signOut();
                }}
              >
                Sign out
              </MenuItem>
            </motion.div>
          )}
        </AnimatePresence>,
        document.body,
      )}
    </>
  );
}

function MenuItem({ icon, children, onClick }: { icon: React.ReactNode; children: React.ReactNode; onClick: () => void }) {
  return (
    <button
      role="menuitem"
      tabIndex={-1}
      onClick={onClick}
      className="flex h-11 w-full items-center gap-3 rounded-[14px] px-3 text-body text-fg-muted outline-offset-[-2px] hover:bg-white/8 hover:text-fg focus-visible:bg-white/8 focus-visible:text-fg"
    >
      <span className="text-[18px]">{icon}</span>
      {children}
    </button>
  );
}

/**
 * Phones: a floating glass tab bar. The lens follows your finger if you slide along the bar, and lets
 * go onto the tab you stop on.
 */
export function BottomNav() {
  const { me } = useSession();
  const place = usePlace();
  const { entry, go, panelOpen, unread } = usePartyEntry();
  const live = entry.kind !== "none";
  const current = entry.kind === "mine" && panelOpen;
  const [dragKey, setDragKey] = useState<string | null>(null);
  const [pressed, press] = usePressed();
  const { ref, lens } = useLiquidLens<HTMLUListElement>(dragKey ?? pressed ?? (current ? "party" : place));
  const drag = useRef<{ x: number; moved: boolean } | null>(null);
  const swallowClick = useRef(false);
  const tab = "relative flex h-14 w-full flex-col items-center justify-center gap-0.5 rounded-full text-caption font-medium";

  const itemAt = (x: number, y: number) => document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-lens]") ?? null;

  return (
    <nav
      aria-label="Main"
      className="fixed inset-x-3 bottom-[calc(12px+env(safe-area-inset-bottom))] z-40 md:hidden"
      onPointerDown={(e) => {
        drag.current = { x: e.clientX, moved: false };
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d || (!d.moved && Math.abs(e.clientX - d.x) < 8)) return;
        d.moved = true;
        const item = itemAt(e.clientX, e.clientY);
        if (item && ref.current?.contains(item)) setDragKey(item.dataset.lens ?? null);
      }}
      onPointerUp={(e) => {
        const d = drag.current;
        drag.current = null;
        if (!d?.moved) return;
        // The tap's own click would land on the tab you started on; take the one you let go on instead.
        swallowClick.current = true;
        const item = itemAt(e.clientX, e.clientY);
        setTimeout(() => {
          swallowClick.current = false;
          setDragKey(null);
          if (item && ref.current?.contains(item)) item.click();
        }, 0);
      }}
      onPointerCancel={() => {
        drag.current = null;
        setDragKey(null);
      }}
      onClickCapture={(e) => {
        if (!swallowClick.current) return;
        swallowClick.current = false;
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      <ul ref={ref} className="glass refract relative grid h-16 touch-pan-y grid-cols-5 rounded-full p-1 [--glass-tint:oklch(0.2_0.008_60/0.5)]">
        {lens}
        {links.map((l) => (
          <li key={l.to}>
            <NavLink
              to={l.to}
              end={l.end}
              data-lens={l.id}
              onClick={() => press(l.id)}
              className={({ isActive }) => cx(tab, isActive ? "text-fg" : "text-fg-muted")}
            >
              {({ isActive }) => (
                <>
                  <l.icon size={22} weight={isActive ? "fill" : "regular"} />
                  {l.label}
                </>
              )}
            </NavLink>
          </li>
        ))}
        <li>
          <button
            onClick={go}
            data-lens="party"
            aria-expanded={entry.kind === "mine" ? panelOpen : undefined}
            aria-controls={entry.kind === "mine" ? "party-panel" : undefined}
            aria-label={unread ? `Party, ${unread} new message${unread === 1 ? "" : "s"}` : undefined}
            className={cx(tab, current || live ? "text-fg" : "text-fg-muted")}
          >
            <span className="relative">
              <PopcornIcon size={22} weight={live ? "fill" : "regular"} />
              {/* Green while the party is live, white when there's chat you haven't read. */}
              {live && (
                <span
                  className={cx("absolute -top-0.5 -right-1 size-2 rounded-full ring-2 ring-black/40", unread ? "bg-accent" : "bg-success")}
                />
              )}
            </span>
            {entry.kind === "theirs" ? "Join" : "Party"}
          </button>
        </li>
        <li>
          <NavLink
            to="/settings"
            data-lens="you"
            onClick={() => press("you")}
            className={({ isActive }) => cx(tab, isActive ? "text-fg" : "text-fg-muted")}
          >
            {me && <Avatar name={me.name} hue={me.hue} size={22} />}
            You
          </NavLink>
        </li>
      </ul>
    </nav>
  );
}
