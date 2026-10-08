import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router";
import { animate, AnimatePresence, motion, useMotionValue } from "motion/react";
import { PlayIcon, SpeakerHighIcon, SpeakerSlashIcon } from "@phosphor-icons/react";
import { Art } from "./artwork";
import { AmbientTrailer } from "./ambientTrailer";
import { POSTER_WIDTH } from "./rail";
import { cardScores, ScoreStack, type ScoreSource } from "./scores";
import { cx, IconButton, Spinner } from "./ui";
import { art, getMeta, useAsync, type MediaType } from "../lib/cinemeta";
import { trailerIds } from "../lib/trailers";
import { usePrefetchTitle } from "../lib/prefetch";
import { useWarmOnHover, type Media } from "../lib/play";
import { useAmbientTrailers, useMarkPreview, useTrailerSound } from "../lib/ambient";

// Resting this long on a poster opens it; once one is open, its neighbours open almost at once. Resting means
// settling on the artwork: drifting further than REST_PX starts the wait over, so travelling across a poster
// to its buttons never opens it (hover intent; 700 ms is Radix's hover card delay, for content this rich).
const DWELL_MS = 700;
const REST_PX = 12;
// Leaving keeps it open this long, so slipping off an edge and back doesn't fold the row and open it again.
const CLOSE_DELAY_MS = 300;
const WARM_MS = 180;
const WARM_FOR_MS = 600;
// YouTube's player starts loading early in the rest, out of sight: its own overlay only fades about 3 s after
// playback starts, so every moment before the poster opens is waiting the viewer doesn't see.
const PRIME_MS = 150;
// Grows with a little give and settles quietly; closing is quicker and doesn't bounce.
const OPEN = { type: "spring", visualDuration: 0.42, bounce: 0.25 } as const;
const CLOSE = { type: "spring", visualDuration: 0.3, bounce: 0 } as const;
// Buttons arriving with the preview settle from 0.9 by its right edge; leaving, they just fade, twice as fast.
const ARRIVE = { initial: { opacity: 0, scale: 0.9 }, animate: { opacity: 1, scale: 1 } } as const;
const LEAVE = { opacity: 0, transition: { duration: 0.1, ease: "easeIn" } } as const;

export type PreviewItem = {
  id: string;
  type: MediaType;
  name: string;
  poster?: string;
  background?: string;
  logo?: string;
  year?: string;
  genres?: string[];
};

/**
 * A poster that, after the pointer rests on it, widens in place into its backdrop and plays the
 * trailer muted. The row makes room (nothing is covered), and a poster near the row's end pulls the
 * row along so it opens fully on screen. Only with a mouse, never on touch, and not when the profile
 * turned trailers off or motion is reduced; then it is a plain poster.
 */
export function ExpandingPoster({
  item,
  subtitle,
  score,
  actions,
  onPlay,
  playMedia,
}: {
  item: PreviewItem;
  subtitle?: ReactNode;
  score?: ScoreSource;
  actions?: ReactNode;
  onPlay: () => Promise<void>;
  /** What Play would play, worked out on demand so it can be prepared while the pointer rests on Play. */
  playMedia?: () => Promise<Media | undefined>;
}) {
  const to = `/title/${item.type}/${item.id}`;
  const enabled = useAmbientTrailers("(hover: hover) and (pointer: fine)");
  const prefetch = usePrefetchTitle(to);
  const root = useRef<HTMLDivElement>(null);
  const width = useMotionValue(0);
  const motionRef = useRef<ReturnType<typeof animate> | null>(null);
  const geometry = useRef({ base: 0, target: 0, shift: 0 });
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const primer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const closer = useRef<ReturnType<typeof setTimeout>>(undefined);
  // Where the current rest began.
  const anchor = useRef<{ x: number; y: number } | null>(null);
  // Closes it now, while it's waiting out CLOSE_DELAY_MS.
  const closeNow = useRef<(() => void) | null>(null);
  const [warm, setWarm] = useState(false);
  const [primed, setPrimed] = useState(false);
  const [open, setOpen] = useState(false);
  const [sized, setSized] = useState(false);
  // The poster's resting width, while it is open or closing.
  const [rest, setRest] = useState(0);
  const [shown, setShown] = useState(false);
  // Many regional films and anime have no backdrop; then the poster stays, on a blurred copy of itself.
  const [backdrop, setBackdrop] = useState(false);
  const [sound, setSound] = useTrailerSound();
  useMarkPreview(open);

  const meta = useAsync(warm ? `meta:${item.type}:${item.id}` : null, () => getMeta(item.type, item.id));
  const ids = meta.data ? trailerIds(meta.data) : [];
  const hasScores = !!score && cardScores(score).length > 0;

  // The spring writes the width straight to the element: a motion component on every poster costs more to
  // mount than a row of them can afford. The row scrolls with the growth, in proportion, so a spring's overshoot
  // moves both together.
  useEffect(
    () =>
      width.on("change", (w) => {
        const el = root.current;
        if (!el) return;
        el.style.width = `${w}px`;
        const { base, target, shift } = geometry.current;
        const scroller = el.closest<HTMLElement>("[data-rail]");
        if (scroller && shift && target > base) setShift(scroller, el, (shift * (w - base)) / (target - base));
      }),
    [width],
  );

  useEffect(() => {
    const el = root.current;
    const scroller = el?.closest<HTMLElement>("[data-rail]");
    return () => {
      clearTimeout(timer.current);
      clearTimeout(primer.current);
      clearTimeout(closer.current);
      if (closeNow.current) leaving.delete(closeNow.current);
      motionRef.current?.stop();
      if (!el) return;
      if (scroller) setShift(scroller, el, 0);
      opened.delete(el);
    };
  }, []);

  const expand = () => {
    // One open poster at a time: another one still waiting to close goes now.
    for (const close of [...leaving]) close();
    const el = root.current;
    const scroller = el?.closest<HTMLElement>("[data-rail]");
    if (!el || !scroller) return;
    const base = opened.get(el) ?? el.offsetWidth;
    const target = Math.round(((base * 3) / 2) * (16 / 9));
    const shift = shiftFor(el, scroller, target);
    if (shift === null) {
      setPrimed(false);
      return;
    }
    geometry.current = { base, target, shift };
    if (!opened.has(el)) {
      width.set(base);
      el.style.width = `${base}px`;
    }
    setRest(base);
    setSized(true);
    setOpen(true);
    opened.set(el, base);
    motionRef.current = animate(width, target, OPEN);
  };

  const collapse = () => {
    clearTimeout(timer.current);
    clearTimeout(primer.current);
    setPrimed(false);
    const el = root.current;
    if (!open || !el) return;
    setOpen(false);
    lastClosedAt = performance.now();
    const controls = animate(width, geometry.current.base, CLOSE);
    motionRef.current = controls;
    void controls.then(() => {
      if (motionRef.current !== controls) return;
      const scroller = el.closest<HTMLElement>("[data-rail]");
      if (scroller) setShift(scroller, el, 0);
      opened.delete(el);
      el.style.width = "";
      setSized(false);
    });
  };

  /** Forgets the rest so far, and the trailer loading for it. */
  const cancelOpening = () => {
    clearTimeout(timer.current);
    clearTimeout(primer.current);
    timer.current = undefined;
    anchor.current = null;
    if (!open) setPrimed(false);
  };

  const onPointerMove = (e: React.PointerEvent) => {
    // Only a moving mouse counts: a poster that slides under a still pointer as the row makes room stays shut.
    if (!enabled || e.pointerType !== "mouse" || (e.movementX === 0 && e.movementY === 0)) return;
    if (!warm) setWarm(true);
    if (open) return;
    // The buttons act on the title without opening it, however long the pointer stays on them.
    if ((e.target as Element).closest("[data-card-actions]")) return cancelOpening();
    const at = { x: e.clientX, y: e.clientY };
    const from = anchor.current;
    if (timer.current && from && Math.hypot(at.x - from.x, at.y - from.y) <= REST_PX) return;
    clearTimeout(timer.current);
    clearTimeout(primer.current);
    anchor.current = at;
    const warmRow = opened.size > 0 || performance.now() - lastClosedAt < WARM_FOR_MS;
    if (!primed) primer.current = setTimeout(() => setPrimed(true), warmRow ? 0 : PRIME_MS);
    timer.current = setTimeout(() => {
      timer.current = undefined;
      // Not under a status or rating menu that's open.
      if (root.current?.querySelector("[aria-expanded=true]")) return cancelOpening();
      expand();
    }, warmRow ? WARM_MS : DWELL_MS);
  };

  /** Calls off a close that's waiting, when the pointer comes back in time. */
  const stay = () => {
    if (!closeNow.current) return;
    leaving.delete(closeNow.current);
    closeNow.current = null;
    clearTimeout(closer.current);
  };

  const onPointerLeave = () => {
    cancelOpening();
    // A rating or status menu opened from the card keeps it open until the pointer is really gone.
    if (root.current?.querySelector("[aria-expanded=true]")) {
      const watch = (e: PointerEvent) => {
        const el = root.current;
        if (el?.querySelector("[aria-expanded=true]") || el?.contains(e.target as Node)) return;
        document.removeEventListener("pointermove", watch);
        collapse();
      };
      document.addEventListener("pointermove", watch);
      return;
    }
    if (!open) return collapse();
    const close = () => {
      stay();
      collapse();
    };
    closeNow.current = close;
    leaving.add(close);
    closer.current = setTimeout(close, CLOSE_DELAY_MS);
  };

  const restHeight = (rest * 3) / 2;
  const scores = score ? cardScores(score).slice(0, 2) : [];
  const facts = [item.year, ...(item.genres ?? []).slice(0, 2)].filter(Boolean).join(" · ");

  return (
    <div
      ref={root}
      className={cx(
        "group/card relative min-w-0 transition-transform duration-100 ease-out has-[>a:active]:scale-[0.985]",
        POSTER_WIDTH,
      )}
      data-preview={open ? "open" : "closed"}
      onPointerMove={onPointerMove}
      onPointerEnter={stay}
      onPointerLeave={onPointerLeave}
      // A click anywhere on a closed poster (a button, or on the way to the title page) means it shouldn't open.
      onPointerDown={() => !open && cancelOpening()}
    >
      <Link
        to={to}
        className="flex min-w-0 flex-col gap-2 rounded-card outline-offset-4"
        {...prefetch}
      >
        <div
          className={cx("relative isolate w-full overflow-hidden rounded-card bg-surface img-outline", !sized && "aspect-2/3")}
          style={sized ? { height: restHeight } : undefined}
        >
          {/* Loaded while the pointer rests, so it's there when the poster opens. */}
          {warm && (
            <>
              <img
                src={item.poster ?? art.poster(item.id)}
                alt=""
                aria-hidden
                className="absolute inset-0 size-full scale-125 object-cover blur-2xl brightness-[0.45] saturate-150"
              />
              <Art
                src={item.background ?? art.background(item.id)}
                alt=""
                onLoad={() => setBackdrop(true)}
                className="absolute inset-0 bg-transparent"
              />
            </>
          )}
          {/* The poster keeps its size and fades to show the backdrop opening around it. */}
          <div
            className={cx("absolute inset-y-0 left-0 transition-opacity", open && backdrop ? "opacity-0 duration-200 ease-out" : "duration-150")}
            style={{ width: sized ? rest : "100%" }}
          >
            <Art
              src={item.poster ?? art.poster(item.id)}
              titleId={item.id}
              alt=""
              fallbackTitle={item.name}
              className="size-full group-hover/card:brightness-110"
            />
          </div>
          {(primed || sized) && ids.length > 0 && (
            <AmbientTrailer ids={ids} active={primed || open} muted={!sound || !open} onShown={setShown} className={open ? undefined : "opacity-0!"} />
          )}
          <div
            aria-hidden
            className={cx(
              "absolute inset-0 bg-linear-to-t from-black/80 via-black/25 via-45% to-transparent to-70% transition-opacity",
              open ? "opacity-100 duration-200" : "opacity-0 duration-100",
            )}
          />
          {sized && (
            <div
              // Beside the poster when there's no backdrop, clear of the buttons below.
              style={backdrop ? undefined : { left: rest + 14, right: 14, top: 14, bottom: "auto", maxWidth: "none" }}
              className={cx(
                "absolute bottom-3 left-3.5 flex max-w-[58%] flex-col items-start gap-1.5 transition-[opacity,translate]",
                open ? "translate-y-0 opacity-100 delay-100 duration-200 ease-snappy" : "translate-y-1 opacity-0 duration-100",
              )}
            >
              <PreviewLogo item={item} />
              <p className="truncate text-caption text-fg-muted">
                {scores.map((s) => (
                  <span key={s.key} title={s.label}>
                    <span className="font-semibold text-fg tabular-nums">{s.value}</span> {s.short} ·{" "}
                  </span>
                ))}
                {facts}
              </p>
            </div>
          )}
        </div>
        <div className="min-w-0 px-0.5">
          <p className="truncate text-body font-medium text-fg" title={item.name}>
            {item.name}
          </p>
          {subtitle && <p className="truncate text-caption text-fg-faint">{subtitle}</p>}
        </div>
      </Link>
      {/* Over the artwork, outside the link: shown while hovered, while a key has focus inside, and while a menu is open. */}
      <div
        className={cx(
          "pointer-events-none absolute inset-x-0 top-0 opacity-0 [@media(hover:none)]:opacity-100",
          "group-hover/card:opacity-100 group-has-focus-visible/card:opacity-100 group-has-[[aria-expanded=true]]/card:opacity-100",
          !sized && "aspect-2/3",
        )}
        style={sized ? { height: restHeight } : undefined}
      >
        {!sized && (
          <>
            <div className="absolute inset-x-0 bottom-0 h-1/2 rounded-b-card bg-linear-to-t from-black/55 to-transparent" />
            {/* With previews, scores wait for the preview, which shows them beside the title. */}
            {score && hasScores && !enabled && <ScoreStack source={score} className="absolute bottom-2 left-2 [@media(hover:none)]:hidden" />}
          </>
        )}
        <div
          data-card-actions
          className={cx(
            "absolute right-2 bottom-2 flex items-center gap-1.5 [@media(hover:none)]:pointer-events-auto",
            "group-hover/card:pointer-events-auto group-has-focus-visible/card:pointer-events-auto group-has-[[aria-expanded=true]]/card:pointer-events-auto",
          )}
        >
          <AnimatePresence initial={false}>
            {shown && (
              <motion.div key="sound" {...ARRIVE} exit={LEAVE} transition={{ duration: 0.2, ease: [0.23, 1, 0.32, 1] }}>
                <IconButton label={sound ? "Turn sound off" : "Turn sound on"} tone="glass" className="min-h-11 min-w-11" onClick={() => setSound(!sound)}>
                  {sound ? <SpeakerHighIcon /> : <SpeakerSlashIcon />}
                </IconButton>
              </motion.div>
            )}
          </AnimatePresence>
          {actions}
          {/* Play comes in last, in the corner: it grows its own room with the poster's spring, so the buttons
              beside it slide aside instead of jumping. The motion sits on the wrapper so the button keeps its press. */}
          <AnimatePresence initial={false}>
            {open && (
              <motion.div
                key="play"
                className="flex shrink-0 origin-right justify-end"
                initial={{ ...ARRIVE.initial, width: 0, marginLeft: -6 }}
                animate={{ ...ARRIVE.animate, width: 44, marginLeft: 0 }}
                exit={{ ...LEAVE, width: 0, marginLeft: -6, transition: { ...CLOSE, opacity: LEAVE.transition } }}
                transition={OPEN}
              >
                <PreviewPlay name={item.name} onPlay={onPlay} media={playMedia} />
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>
    </div>
  );
}

function PreviewPlay({ name, onPlay, media }: { name: string; onPlay: () => Promise<void>; media?: () => Promise<Media | undefined> }) {
  const [busy, setBusy] = useState(false);
  const warmPlay = useWarmOnHover(media);
  return (
    <button
      aria-label={`Play ${name}`}
      title="Play"
      disabled={busy}
      {...warmPlay}
      onClick={async () => {
        setBusy(true);
        await onPlay();
        setBusy(false);
      }}
      className="press grid size-11 shrink-0 place-items-center rounded-full bg-accent text-[18px] text-on-accent hover:bg-accent-hover"
    >
      {busy ? <Spinner /> : <PlayIcon weight="fill" className="translate-x-px" />}
    </button>
  );
}

/** The title's logo, or its name in the display face when there's none. */
function PreviewLogo({ item }: { item: PreviewItem }) {
  const src = art.logo(item.id) ?? item.logo;
  const [failed, setFailed] = useState(false);
  if (!src || failed) return <p className="line-clamp-2 font-display text-title font-semibold text-balance text-fg">{item.name}</p>;
  return (
    <img
      src={src}
      alt=""
      decoding="async"
      draggable={false}
      onError={() => setFailed(true)}
      className="max-h-11 w-auto max-w-full object-contain object-left-bottom drop-shadow-[0_2px_12px_oklch(0_0_0/0.5)]"
    />
  );
}

// ---------------------------------------------------------------------------------------------
// The row making room

/** Posters open or still closing, with their resting width, so a neighbour knows to open quickly and where it will end up. */
const opened = new Map<HTMLElement, number>();
let lastClosedAt = -Infinity;
/** Open posters waiting out their close delay, each with what closes it now. */
const leaving = new Set<() => void>();

/**
 * How far the row has to scroll for a poster growing to `target` to end up fully inside it (negative
 * scrolls back), or null when it can't fit at all. Measured against where things will settle: other
 * posters still closing give back their extra width, and their scrolling unwinds.
 */
function shiftFor(el: HTMLElement, scroller: HTMLElement, target: number) {
  const s = scroller.getBoundingClientRect();
  const style = getComputedStyle(scroller);
  const start = s.left + parseFloat(style.paddingLeft);
  const end = s.right - parseFloat(style.paddingRight);
  if (target > end - start) return null;
  let left = el.getBoundingClientRect().left;
  for (const [other, base] of opened) {
    if (other === el || !scroller.contains(other)) continue;
    const r = other.getBoundingClientRect();
    if (r.left < left) left -= r.width - base;
  }
  const shifting = shifts.get(scroller);
  if (shifting) for (const [other, part] of shifting.parts) if (other !== el) left += part;
  if (left < start) return left - start;
  return Math.max(0, left + target - end);
}

type Shifting = { base: number; written: number; parts: Map<HTMLElement, number>; onScroll: () => void };
const shifts = new WeakMap<HTMLElement, Shifting>();

/**
 * Sets one poster's share of the row's scroll. While any poster holds a share, snapping is off (it
 * would fight the per-frame scroll) and the row's own position is kept as `base`, so a wheel or an
 * arrow press in the meantime still counts. With no shares left the row is back where it was.
 */
function setShift(scroller: HTMLElement, el: HTMLElement, part: number) {
  let s = shifts.get(scroller);
  if (!s) {
    if (part === 0) return;
    const created: Shifting = {
      base: scroller.scrollLeft,
      written: scroller.scrollLeft,
      parts: new Map(),
      onScroll: () => {
        if (Math.abs(scroller.scrollLeft - created.written) <= 1) return;
        created.base += scroller.scrollLeft - created.written;
        created.written = scroller.scrollLeft;
      },
    };
    s = created;
    shifts.set(scroller, s);
    scroller.style.scrollSnapType = "none";
    scroller.addEventListener("scroll", s.onScroll, { passive: true });
  }
  if (part === 0) s.parts.delete(el);
  else s.parts.set(el, part);
  let total = 0;
  for (const p of s.parts.values()) total += p;
  scroller.scrollLeft = s.base + total;
  s.written = scroller.scrollLeft;
  if (s.parts.size === 0) {
    scroller.removeEventListener("scroll", s.onScroll);
    scroller.style.scrollSnapType = "";
    shifts.delete(scroller);
  }
}
