import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Link, NavLink, useLocation, useNavigate } from "react-router";
import { motion } from "motion/react";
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
      <div aria-hidden className="absolute inset-x-0 top-0 h-24 bg-linear-to-b from-page/80 via-page/40 to-transparent" />
      <div className="relative flex h-16 items-center gap-2 px-4 md:h-20 md:px-8">
        <BackButton />
        <Link
          to="/"
          aria-label="Krida home"
          tabIndex={scrolled ? -1 : undefined}
          className={cx(
            "flex h-10 items-center rounded-control px-1 text-title transition-[opacity,translate] duration-300 ease-snappy",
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
    <IconButton label="Back" tone="glass" className="pointer-events-auto" onClick={() => (canGoBack() ? navigate(-1) : navigate("/"))}>
      <ArrowLeftIcon />
    </IconButton>
  );
}

/**
 * The nav on wide screens: one glass dock at the bottom, the same on every page, like the tab bar on
 * phones. Home and Library, search (it stretches into the field and the rest folds away while you type),
 * the party and you. Scrolling down folds the labels; scrolling up, hovering or focusing opens it.
 */
export function NavDock() {
  const place = usePlace();
  const down = useScrollingDown();
  const [typing, setTyping] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [focusWithin, setFocusWithin] = useState(false);
  const compact = down && !hovered && !typing && !menuOpen && !focusWithin;
  const [pressed, press] = usePressed();
  // While you type, everything but search folds away, and so does a lens sitting on it.
  const { ref, lens } = useLiquidLens<HTMLDivElement>(typing && place !== "search" ? null : (pressed ?? place));

  return (
    <nav
      aria-label="Main"
      // w-max: centred with left 50%, it would otherwise get only half the window and squeeze its labels.
      className="fixed bottom-5 left-[calc((100%-var(--dock-width,0px))/2)] z-40 hidden w-max -translate-x-1/2 md:block"
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      onFocus={() => setFocusWithin(true)}
      onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setFocusWithin(false)}
    >
      {/* A little darker than buttons on artwork: its labels read over the brightest poster in a row. */}
      <div ref={ref} className="glass refract relative flex h-14 items-center rounded-full p-[5px] [--glass-tint:oklch(0.2_0.008_60/0.5)]">
        {lens}
        {links
          .filter((l) => l.id !== "search")
          .map((l) => (
            <Fold key={l.id} folded={typing}>
              <DockLink {...l} compact={compact} onPress={press} />
            </Fold>
          ))}
        <NavSearch anchor={ref} compact={compact} onTyping={setTyping} />
        <Fold folded={typing}>
          <PartyNavButton compact={compact} />
        </Fold>
        <Fold folded={typing}>
          <ProfileMenu anchor={ref} onOpenChange={setMenuOpen} />
        </Fold>
      </div>
    </nav>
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
      className={({ isActive }) =>
        cx("press relative flex h-[46px] items-center rounded-full px-[15px] font-medium", isActive ? "text-fg" : "text-fg-muted hover:text-fg")
      }
    >
      {({ isActive }) => (
        <>
          <Icon aria-hidden size={20} weight={isActive ? "fill" : "regular"} className="shrink-0" />
          <span className="fold" data-folded={compact || undefined}>
            <span className="pl-2">{label}</span>
          </span>
          {compact && <span className="sr-only">{label}</span>}
        </>
      )}
    </NavLink>
  );
}

function ProfileMenu({ anchor, onOpenChange }: { anchor: React.RefObject<HTMLElement | null>; onOpenChange: (open: boolean) => void }) {
  const { me, signOut } = useSession();
  const navigate = useNavigate();
  // Settings lives in this menu, so the menu shows where you are while you're there.
  const inSettings = useLocation().pathname === "/settings";
  const [open, setOpenState] = useState(false);
  const [button, setButton] = useState<DOMRect | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const dock = useAnchorRect(anchor, open);
  const setOpen = (value: boolean) => {
    if (value) setButton(trigger.current?.getBoundingClientRect() ?? null);
    setOpenState(value);
    onOpenChange(value);
  };

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!menu.current?.contains(t) && !trigger.current?.contains(t)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        trigger.current?.focus();
      }
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  });

  if (!me) return null;
  const go = (to: string) => {
    setOpen(false);
    navigate(to);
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
        className={cx("press relative flex h-[46px] items-center rounded-full px-1.5", open ? "bg-white/10" : "hover:bg-white/8")}
      >
        <Avatar name={me.name} hue={me.hue} size={36} className={cx(inSettings && "ring-2 ring-accent ring-offset-2 ring-offset-page")} />
      </button>
      {open &&
        dock &&
        button &&
        createPortal(
          <motion.div
            ref={menu}
            role="menu"
            initial={{ opacity: 0, scale: 0.95, y: 6 }}
            animate={{ opacity: 1, scale: 1, y: 0, transition: { type: "spring", duration: 0.3, bounce: 0.2 } }}
            className="glass-thick fixed z-50 w-60 origin-bottom rounded-sheet p-1.5"
            style={{
              bottom: window.innerHeight - dock.top + 10,
              left: Math.min(window.innerWidth - 16 - 240, Math.max(16, button.left + button.width / 2 - 120)),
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
                setOpen(false);
                void signOut();
              }}
            >
              Switch profile
            </MenuItem>
            <div className="my-1 h-px bg-line" />
            <MenuItem
              icon={<SignOutIcon />}
              onClick={() => {
                setOpen(false);
                void signOut();
              }}
            >
              Sign out
            </MenuItem>
          </motion.div>,
          document.body,
        )}
    </>
  );
}

function MenuItem({ icon, children, onClick }: { icon: React.ReactNode; children: React.ReactNode; onClick: () => void }) {
  return (
    <button
      role="menuitem"
      onClick={onClick}
      className="flex h-11 w-full items-center gap-3 rounded-[14px] px-3 text-body text-fg-muted hover:bg-white/8 hover:text-fg"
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
  const tab = "relative flex h-14 w-full flex-col items-center justify-center gap-0.5 rounded-full text-[11px] font-medium";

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
            {({ isActive }) => (
              <>
                {me && <Avatar name={me.name} hue={me.hue} size={22} className={isActive ? "ring-2 ring-accent" : ""} />}
                You
              </>
            )}
          </NavLink>
        </li>
      </ul>
    </nav>
  );
}
