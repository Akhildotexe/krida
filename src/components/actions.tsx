import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { useMutation } from "convex/react";
import { AnimatePresence, motion } from "motion/react";
import { toast } from "sonner";
import { CheckCircleIcon, CheckIcon, EyeSlashIcon, HandPalmIcon, PlusIcon, XIcon } from "@phosphor-icons/react";
import { api } from "../../convex/_generated/api";
import { useAuthed } from "../lib/session";
import { useRate, useRating, useSaved, useSetSaved } from "../lib/mine";
import { RateMenu } from "./taste";
import { cx, IconButton } from "./ui";

type CardItem = { id: string; type: "movie" | "series"; name: string; poster?: string; year?: string };

export function SaveButton({ saved, onToggle, size = "lg", loading = false }: {
  saved: boolean;
  onToggle: () => void;
  size?: "sm" | "lg";
  loading?: boolean;
}) {
  return (
    <IconButton
      label={saved ? "Remove from My list" : "Add to My list"}
      size={size}
      tone="glass"
      aria-pressed={saved}
      aria-busy={loading}
      aria-disabled={loading}
      onClick={() => !loading && onToggle()}
    >
      <span className={cx("relative grid place-items-center", size === "lg" ? "size-6" : "size-4")}>
        <AnimatePresence mode="popLayout" initial={false}>
          <motion.span
            key={saved ? "saved" : "add"}
            initial={{ opacity: 0, scale: 0.25, filter: "blur(4px)" }}
            animate={{ opacity: 1, scale: 1, filter: "blur(0px)" }}
            exit={{ opacity: 0, scale: 0.25, filter: "blur(4px)" }}
            transition={{ type: "spring", duration: 0.3, bounce: 0 }}
            className="grid place-items-center"
          >
            {saved ? <CheckIcon weight="bold" className="text-accent" /> : <PlusIcon weight="bold" />}
          </motion.span>
        </AnimatePresence>
      </span>
    </IconButton>
  );
}

/**
 * Save and rate from a poster, without opening the title. `undo` is for lists of saved titles, where
 * removing one makes its card leave: the toast is the only place left to take it back.
 */
export function CardActions({ item, undo }: { item: CardItem; undo?: boolean }) {
  const saved = useSaved(item.id);
  const rating = useRating(item.id);
  const setSaved = useSetSaved();
  const rate = useRate();
  const saveItem = { type: item.type, imdbId: item.id, name: item.name, poster: item.poster, year: item.year };
  return (
    <>
      <SaveButton
        size="sm"
        saved={saved ?? false}
        loading={saved === undefined}
        onToggle={() => {
          const removed = setSaved(saveItem, !saved);
          if (saved && undo)
            void removed.then((addedAt) => {
              if (addedAt === null) return;
              toast(`Removed ${item.name} from My list`, {
                duration: 6000,
                action: {
                  label: "Undo",
                  onClick: () => void setSaved(saveItem, true, addedAt),
                },
              });
            });
        }}
      />
      <RateMenu
        size="sm"
        align="end"
        item={item}
        value={rating ?? null}
        loading={rating === undefined}
        onChange={(change) => rate({ id: item.id, type: item.type, name: item.name, poster: item.poster }, change)}
      />
    </>
  );
}

const MOVES = [
  { move: "finished", label: "I finished it", icon: CheckCircleIcon, done: (name: string) => `Marked “${name}” finished` },
  { move: "stopped", label: "I stopped watching", icon: HandPalmIcon, done: (name: string) => `Stopped watching “${name}”` },
  { move: "hidden", label: "Hide from this row", icon: EyeSlashIcon, done: (name: string) => `Hid “${name}” from Still watching` },
] as const;

/**
 * Still watching on Home: say where you are with a show without opening it. The card leaves the row
 * at once and the toast offers Undo; the Simkl change waits in the outbox, so Undo usually cancels it.
 * The menu sits in the top layer (a popover), so the rail's scroll box can't clip it.
 */
export function StillWatchingMenu({ item }: { item: CardItem }) {
  const { token } = useAuthed();
  const moveOn = useMutation(api.ratings.moveOn);
  const undo = useMutation(api.ratings.undoMoveOn);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  // Escape gives focus back to the button; a click elsewhere leaves it where it landed.
  const refocus = useRef(false);

  useEffect(() => {
    const el = menu.current;
    if (!el) return;
    const onToggle = (e: Event) => {
      const opened = (e as ToggleEvent).newState === "open";
      setOpen(opened);
      if (opened) el.querySelector<HTMLButtonElement>("[role=menuitem]")?.focus();
      else if (refocus.current) trigger.current?.focus();
      refocus.current = false;
    };
    el.addEventListener("toggle", onToggle);
    return () => el.removeEventListener("toggle", onToggle);
  }, []);

  // Fixed to where the button was; scrolling the page or the rail would leave it behind, so it closes.
  useEffect(() => {
    if (!open) return;
    const close = () => menu.current?.hidePopover();
    window.addEventListener("scroll", close, { capture: true, passive: true });
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("scroll", close, { capture: true });
      window.removeEventListener("resize", close);
    };
  }, [open]);

  const show = () => {
    const el = menu.current;
    const at = trigger.current?.getBoundingClientRect();
    if (!el || !at) return;
    // Right-aligned to the button, kept inside the window (the first card in a rail sits near its edge).
    const width = 224;
    el.style.left = `${Math.max(8, Math.min(at.right - width, window.innerWidth - width - 8))}px`;
    // Below the button, or above it near the bottom of the window.
    const below = at.bottom + 8 + 140 < window.innerHeight;
    el.style.top = below ? `${at.bottom + 8}px` : "auto";
    el.style.bottom = below ? "auto" : `${window.innerHeight - at.top + 8}px`;
    el.showPopover();
  };

  const choose = async (move: (typeof MOVES)[number]) => {
    menu.current?.hidePopover();
    const title = { id: item.id, type: item.type, name: item.name, poster: item.poster };
    try {
      const previous = await moveOn({ token, item: title, move: move.move });
      toast(move.done(item.name), {
        duration: 6000,
        action: {
          label: "Undo",
          onClick: () => void undo({ token, item: title, move: move.move, previous }).catch(() => toast.error("Couldn't undo that. Try again from the title page.")),
        },
      });
    } catch {
      toast.error(`Couldn't update “${item.name}”. Try again.`);
    }
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape") refocus.current = true;
    const items = [...(menu.current?.querySelectorAll<HTMLButtonElement>("[role=menuitem]") ?? [])];
    const i = items.indexOf(document.activeElement as HTMLButtonElement);
    const to = e.key === "ArrowDown" ? (i + 1) % items.length : e.key === "ArrowUp" ? (i - 1 + items.length) % items.length
      : e.key === "Home" ? 0 : e.key === "End" ? items.length - 1 : -1;
    if (to < 0) return;
    e.preventDefault();
    items[to]?.focus();
  };

  return (
    <>
      <IconButton
        ref={trigger}
        label={`Update ${item.name}`}
        size="sm"
        tone="glass"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => (open ? menu.current?.hidePopover() : show())}
      >
        <XIcon />
      </IconButton>
      <div
        ref={menu}
        popover="auto"
        role="menu"
        aria-label={`Update ${item.name}`}
        onKeyDown={onKeyDown}
        className={cx(
          "pointer-events-auto fixed inset-auto m-0 w-56 rounded-card border-0 bg-overlay p-1 text-fg shadow-overlay",
          "transition-[opacity,scale] duration-200 ease-snappy starting:scale-95 starting:opacity-0",
          "origin-top-right",
        )}
      >
        {MOVES.map((m) => (
          <button
            key={m.move}
            type="button"
            role="menuitem"
            onClick={() => void choose(m)}
            className="flex h-10 w-full items-center gap-3 rounded-[8px] px-3 text-body text-fg-muted outline-offset-[-2px] hover:bg-white/8 hover:text-fg focus-visible:bg-white/8 focus-visible:text-fg"
          >
            <m.icon className="shrink-0 text-[16px]" />
            {m.label}
          </button>
        ))}
      </div>
    </>
  );
}
