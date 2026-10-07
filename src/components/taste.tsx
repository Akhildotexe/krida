import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { useMutation, useQuery } from "convex/react";
import { AnimatePresence, motion } from "motion/react";
import { HeartIcon, SparkleIcon, ThumbsDownIcon, ThumbsUpIcon } from "@phosphor-icons/react";
import { api } from "../../convex/_generated/api";
import { useAuthed } from "../lib/session";
import { useRate } from "../lib/mine";
import { art } from "../lib/cinemeta";
import { Art } from "./artwork";
import { Sheet } from "./sheet";
import { Button, buttonClass, cx, IconButton } from "./ui";

export type Rating = "down" | "up" | "love";
type Item = { id: string; type: "movie" | "series"; name: string; poster?: string };

const CHOICES: { value: Rating; label: string; icon: typeof ThumbsUpIcon }[] = [
  { value: "down", label: "Not for me", icon: ThumbsDownIcon },
  { value: "up", label: "I like this", icon: ThumbsUpIcon },
  { value: "love", label: "Love this", icon: HeartIcon },
];

/** The three ratings side by side. Pressing the current one clears it. */
export function RatePills({
  value,
  onChange,
  size = "md",
}: {
  value: Rating | null;
  onChange: (next: Rating | null) => void;
  size?: "sm" | "md";
}) {
  return (
    <div role="group" aria-label="Rate" className="flex items-center gap-1">
      {CHOICES.map(({ value: v, label, icon: Icon }) => {
        const on = value === v;
        return (
          <IconButton
            key={v}
            label={label}
            title={label}
            size={size}
            aria-pressed={on}
            onClick={() => onChange(on ? null : v)}
            className={cx(on && "bg-white/15 text-fg")}
          >
            <Icon weight={on ? "fill" : "regular"} className={cx(on && v !== "down" && "text-accent")} />
          </IconButton>
        );
      })}
    </div>
  );
}

/** The rate control on a title page. */
export function RateButton({ item }: { item: Item }) {
  const { token } = useAuthed();
  const saved = useQuery(api.feedback.forTitle, { token, id: item.id });
  const rate = useRate();
  return <RateMenu value={saved ?? null} loading={saved === undefined} onChange={(value) => rate(item, value)} />;
}

/**
 * One button showing your rating, which opens the three choices above it. Rating is occasional, so
 * the choices stay tucked away until asked for. `end` lines them up with the button's right edge,
 * for buttons in a corner.
 */
export function RateMenu({
  value,
  onChange,
  size = "lg",
  align = "center",
  loading = false,
}: {
  value: Rating | null;
  onChange: (next: Rating | null) => void;
  size?: "sm" | "lg";
  align?: "center" | "end";
  loading?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => !root.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      trigger.current?.focus();
    };
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);

  const current = CHOICES.find((c) => c.value === value);
  const Icon = current?.icon ?? ThumbsUpIcon;
  return (
    <div
      ref={root}
      className="relative"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false);
      }}
    >
      <IconButton
        ref={trigger}
        label={current ? `Your rating: ${current.label}. Change it` : "Rate this"}
        size={size}
        tone="glass"
        aria-expanded={open}
        aria-busy={loading}
        aria-disabled={loading}
        onClick={() => !loading && setOpen((o) => !o)}
      >
        <Icon weight={current ? "fill" : "regular"} className={cx(current && value !== "down" && "text-accent")} />
      </IconButton>
      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, scale: 0.9, y: 4 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, transition: { duration: 0.1 } }}
            transition={{ type: "spring", duration: 0.25, bounce: 0 }}
            style={{ transformOrigin: align === "end" ? "bottom right" : "bottom center" }}
            className={cx(
              "absolute bottom-[calc(100%+8px)] z-20 rounded-full bg-raised p-1 shadow-overlay",
              align === "end" ? "-right-1" : "left-1/2 -translate-x-1/2",
            )}
          >
            <RatePills
              size={size === "sm" ? "sm" : "md"}
              value={value}
              onChange={(next) => {
                setOpen(false);
                trigger.current?.focus();
                onChange(next);
              }}
            />
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/** A grid of well-known titles to rate, for a profile Krida knows nothing about yet. */
export function StarterSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { token } = useAuthed();
  const starter = useQuery(api.feedback.starter, open ? { token } : "skip");
  const set = useMutation(api.feedback.set);
  const [local, setLocal] = useState<Record<string, Rating | null>>({});
  const rated = starter
    ? starter.items.filter((x) => (x.id in local ? local[x.id] : x.value) !== null).length
    : 0;
  return (
    <Sheet
      open={open}
      onClose={onClose}
      variant="center"
      wide
      title={starter?.fromHistory ? "Rate what you’ve watched" : "Rate what you’ve seen"}
      description={
        starter?.fromHistory
          ? "Starting with what you watched but never rated on Simkl. With sync on, Love sends 9, Like 7, and Not for me 3 for watched titles."
          : "Skip anything you haven’t watched. A handful is enough to start; your picks update in a few seconds."
      }
      footer={
        <div className="flex items-center justify-between gap-4">
          <p className="text-body text-fg-muted tabular-nums">{rated === 0 ? "Nothing rated yet" : `${rated} rated`}</p>
          <Button variant="primary" onClick={onClose}>
            Done
          </Button>
        </div>
      }
    >
      <ul className="grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-4">
        {(starter?.items ?? []).map((x) => {
          const value = x.id in local ? local[x.id] : x.value;
          return (
            <li key={x.id} className="flex min-w-0 flex-col items-center gap-1">
              <Art
                src={x.poster ?? art.poster(x.id)}
                alt=""
                fallbackTitle={x.name}
                className={cx("aspect-2/3 w-full rounded-card img-outline transition-opacity", value === "down" && "opacity-40")}
              />
              <p className="w-full truncate text-center text-caption text-fg-muted" title={x.name}>
                {x.name}
              </p>
              <RatePills
                size="sm"
                value={value}
                onChange={(next) => {
                  setLocal((l) => ({ ...l, [x.id]: next }));
                  void set({ token, item: { id: x.id, type: x.type, name: x.name, poster: x.poster }, value: next });
                }}
              />
            </li>
          );
        })}
      </ul>
    </Sheet>
  );
}

/** On Home, for a profile with no history: two ways to make the picks about you. */
export function MakeItYours({ onRate, onDismiss }: { onRate: () => void; onDismiss: () => void }) {
  return (
    <section className="px-4 md:px-12">
      <div className="flex flex-wrap items-center gap-4 rounded-card bg-surface p-4 shadow-raised">
        <span className="grid size-12 shrink-0 place-items-center rounded-full bg-accent/15 text-[24px] text-accent">
          <SparkleIcon weight="fill" />
        </span>
        <div className="min-w-[200px] flex-1">
          <p className="text-body font-medium">Make Krida yours</p>
          <p className="text-body text-fg-muted">
            Rate a few titles you’ve seen, or bring in your history from Simkl, and your picks start from your taste.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="ghost" onClick={onDismiss}>
            Not now
          </Button>
          <Link to="/settings#connections" className={buttonClass()}>
            Connect Simkl
          </Link>
          <Button variant="primary" onClick={onRate}>
            Rate a few
          </Button>
        </div>
      </div>
    </section>
  );
}
