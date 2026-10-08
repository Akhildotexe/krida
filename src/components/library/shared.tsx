import { useRef, type KeyboardEvent, type ReactNode } from "react";
import { Link } from "react-router";
import { CaretDownIcon, MagnifyingGlassIcon, StarIcon, XIcon } from "@phosphor-icons/react";
import { art } from "../../lib/cinemeta";
import { Art } from "../artwork";
import { cx } from "../ui";
import type { Kind, Sort } from "../../lib/library";

/** Poster grids across the Library: 184px posters at 1280, the same as Home's rails. */
export const POSTER_GRID = "grid grid-cols-2 gap-x-4 gap-y-7 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 2xl:grid-cols-7 min-[106rem]:grid-cols-8 min-[118rem]:grid-cols-9";
/** Things in progress: rows on phones, 16:9 cards from 640px. */
export const WIDE_GRID = "grid grid-cols-1 gap-y-3 sm:grid-cols-2 sm:gap-x-4 sm:gap-y-7 lg:grid-cols-3 xl:grid-cols-4 min-[106rem]:grid-cols-5";

/** Underline tabs: the Library's sections. Arrow keys move between them, like any tablist. */
export function LibraryTabs<T extends string>({ value, options, onChange }: {
  value: T;
  options: { value: T; label: string; count?: number | null }[];
  onChange: (value: T) => void;
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const move = (e: KeyboardEvent, i: number) => {
    const next = e.key === "ArrowRight" ? i + 1 : e.key === "ArrowLeft" ? i - 1 : e.key === "Home" ? 0 : e.key === "End" ? options.length - 1 : null;
    if (next === null) return;
    e.preventDefault();
    const n = (next + options.length) % options.length;
    refs.current[n]?.focus();
    onChange(options[n].value);
  };
  return (
    <div role="tablist" aria-label="Library section" className="scroll-fade-x -mb-px flex min-w-0 gap-5 overflow-x-auto scrollbar-none md:gap-6">
      {options.map((o, i) => {
        const active = o.value === value;
        return (
          <button key={o.value} id={`library-tab-${o.value}`} aria-controls={`library-panel-${o.value}`} ref={(el) => { refs.current[i] = el; }} role="tab" aria-selected={active} tabIndex={active ? 0 : -1}
            onClick={() => onChange(o.value)} onKeyDown={(e) => move(e, i)}
            className={cx("relative flex h-12 shrink-0 items-center gap-1.5 text-body font-medium outline-offset-[-2px] md:text-subhead",
              active ? "text-fg after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 after:rounded-full after:bg-fg" : "text-fg-muted hover:text-fg")}>
            {o.label}
            {/* The count's slot is held while it loads, so the tabs never shift when it lands. */}
            {o.count === undefined ? <span aria-hidden className="skeleton h-3 w-5 rounded-full" />
              : o.count !== null && <span className="text-caption text-fg-faint tabular-nums">{o.count.toLocaleString()}</span>}
          </button>
        );
      })}
    </div>
  );
}

/** Pill choices for a view inside a section (watch statuses, diary or to rate). 36px pills, 44px targets. */
export function Chips<T extends string>({ label, value, options, onChange }: {
  label: string; value: T; options: { value: T; label: string; count?: number }[]; onChange: (v: T) => void;
}) {
  return (
    <div role="group" aria-label={label} className="scroll-fade-x -my-1 flex min-w-0 gap-2 overflow-x-auto py-1 scrollbar-none">
      {options.map((o) => {
        const active = o.value === value;
        return (
          <button key={o.value} aria-pressed={active} onClick={() => onChange(o.value)}
            className={cx("press relative inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-body font-medium after:absolute after:-inset-y-1 after:inset-x-0",
              active ? "bg-fg text-page" : "bg-white/6 text-fg-muted hover:bg-white/10 hover:text-fg")}>
            {o.label}
            {o.count !== undefined && <span className={cx("text-caption tabular-nums", active ? "text-page/60" : "text-fg-faint")}>{o.count.toLocaleString()}</span>}
          </button>
        );
      })}
    </div>
  );
}

/** All, Movies or Shows: a quieter track, since it narrows whatever view is showing. */
export function KindFilter({ value, onChange }: { value: Kind; onChange: (k: Kind) => void }) {
  return (
    <div role="group" aria-label="Type" className="flex shrink-0 rounded-full bg-white/6 p-1">
      {(["all", "movie", "series"] as const).map((k) => (
        <button key={k} aria-pressed={value === k} onClick={() => onChange(k)}
          className={cx("relative h-8 rounded-full px-2.5 text-body font-medium sm:px-3 after:absolute after:-inset-y-1.5 after:inset-x-0",
            value === k ? "bg-overlay text-fg shadow-raised" : "text-fg-muted hover:text-fg")}>
          {{ all: "All", movie: "Movies", series: "Shows" }[k]}
        </button>
      ))}
    </div>
  );
}

export function SearchField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <div className="relative min-w-44 flex-1 md:w-64 md:flex-none">
      <MagnifyingGlassIcon aria-hidden className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-[18px] text-fg-faint" />
      <input ref={ref} type="search" value={value} onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Escape" && value) { e.preventDefault(); onChange(""); } }}
        aria-label="Search your Library" placeholder="Search titles" autoComplete="off" spellCheck={false} enterKeyHint="search"
        className="h-11 w-full rounded-full bg-white/6 pr-10 pl-10 text-subhead text-fg placeholder:text-fg-faint hover:bg-white/8 md:text-body [&::-webkit-search-cancel-button]:hidden" />
      {value && <button aria-label="Clear search" onClick={() => { onChange(""); ref.current?.focus(); }}
        className="absolute top-1/2 right-1 grid size-9 -translate-y-1/2 place-items-center rounded-full text-fg-muted hover:bg-white/10 hover:text-fg">
        <XIcon className="text-[16px]" />
      </button>}
    </div>
  );
}

export function SortSelect({ value, options, onChange }: { value: Sort; options: Sort[]; onChange: (s: Sort) => void }) {
  const label: Record<Sort, string> = { recent: "Most recent", score: "Your score", title: "Title A–Z" };
  return (
    <label className="relative shrink-0">
      <span className="sr-only">Sort by</span>
      <select value={value} onChange={(e) => onChange(e.target.value as Sort)}
        className="h-11 cursor-pointer appearance-none rounded-full bg-white/6 pr-9 pl-4 text-body font-medium text-fg-muted hover:bg-white/8 hover:text-fg">
        {options.map((o) => <option key={o} value={o} className="bg-overlay text-fg">{label[o]}</option>)}
      </select>
      <CaretDownIcon aria-hidden className="pointer-events-none absolute top-1/2 right-3.5 -translate-y-1/2 text-[14px] text-fg-faint" />
    </label>
  );
}

export function ScoreBadge({ score }: { score: number }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-black/65 px-2 py-0.5 text-caption font-medium text-fg tabular-nums backdrop-blur-md">
      <StarIcon weight="fill" className="text-accent" aria-hidden />
      <span className="sr-only">Your score: </span>{score}
    </span>
  );
}

export function SectionHead({ title, note, action }: { title: string; note?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
      <h2 className="text-title font-semibold">{title}</h2>
      {note && <p className="text-body text-fg-faint tabular-nums">{note}</p>}
      {action && <div className="ml-auto">{action}</div>}
    </div>
  );
}

/**
 * Something in progress. A row with a 16:9 thumbnail on phones, a 16:9 card from 640px. Anime has no wide
 * artwork on Metahub by Kitsu id, so it uses the show's IMDb id when there is one, and otherwise its own
 * poster, blurred, with the poster set inside.
 */
export function WideCard({ to, id, imdb, poster, title, subtitle, progress, left, actions }: {
  to: string; id: string; imdb?: string; poster?: string; title: string; subtitle?: string;
  progress?: number; left?: number; actions?: ReactNode;
}) {
  const wide = art.background(imdb ?? id);
  const tall = poster ?? art.poster(imdb ?? id);
  return (
    <div className="group/card relative min-w-0 transition-transform duration-100 ease-out has-[>a:active]:scale-[0.985]">
      <Link to={to} className={cx("flex min-w-0 items-center gap-3 rounded-card outline-offset-4 sm:flex-col sm:items-stretch sm:gap-2", !!actions && "max-sm:pr-24")}>
        <div className="relative aspect-video w-32 shrink-0 overflow-hidden rounded-control img-outline sm:w-full sm:rounded-card">
          {wide ? <Art src={wide} alt="" fallbackTitle={title} className="absolute inset-0 group-hover/card:brightness-110" />
            : <>
              <Art src={tall} alt="" className="absolute inset-0" imgClassName="scale-125 blur-xl brightness-50" />
              <Art src={tall} alt="" fallbackTitle={title} className="absolute inset-y-2 left-2 aspect-2/3 rounded-[6px] img-outline sm:inset-y-3 sm:left-3 sm:rounded-control" />
            </>}
          <div className="absolute inset-0 bg-linear-to-t from-black/70 via-transparent to-transparent" />
          {left !== undefined && (
            <p className={cx("absolute bottom-2 flex items-baseline gap-1 sm:bottom-4 sm:gap-1.5", wide ? "left-2 sm:left-3" : "right-3 sm:right-4")}>
              <span className="font-display text-title font-semibold tabular-nums sm:text-display">{left}</span>
              <span className="text-caption font-medium text-fg-muted">left</span>
            </p>
          )}
          {progress !== undefined && progress > 0 && left === undefined && (
            <div className="absolute inset-x-2 bottom-2 h-1 overflow-hidden rounded-full bg-white/20 sm:inset-x-3 sm:bottom-3">
              <div className="h-full rounded-full bg-accent" style={{ width: `${Math.min(100, Math.max(2, progress * 100))}%` }} />
            </div>
          )}
        </div>
        <div className="min-w-0 flex-1 sm:px-0.5">
          <p className="line-clamp-2 text-body font-medium break-words sm:line-clamp-1" title={title}>{title}</p>
          {subtitle && <p className="line-clamp-2 text-caption text-fg-faint sm:line-clamp-1">{subtitle}</p>}
        </div>
      </Link>
      {actions && (
        <div className={cx("absolute flex gap-1.5 max-sm:top-1/2 max-sm:right-0 max-sm:-translate-y-1/2",
          "sm:pointer-events-none sm:top-2 sm:right-2 sm:opacity-0 [@media(hover:none)]:pointer-events-auto [@media(hover:none)]:opacity-100",
          "group-hover/card:pointer-events-auto group-hover/card:opacity-100 group-has-focus-visible/card:pointer-events-auto group-has-focus-visible/card:opacity-100",
          "group-has-[[aria-expanded=true]]/card:pointer-events-auto group-has-[[aria-expanded=true]]/card:opacity-100")}>
          {actions}
        </div>
      )}
    </div>
  );
}

/** Placeholders in the final shapes, so nothing jumps when the titles land. */
export function PosterSkeletons({ count = 12 }: { count?: number }) {
  return <ul aria-hidden className={POSTER_GRID}>{Array.from({ length: count }, (_, i) => (
    <li key={i} className="flex flex-col gap-2"><div className="skeleton aspect-2/3 rounded-card" /><div className="skeleton h-3.5 w-3/4 rounded-full" /><div className="skeleton h-3 w-1/3 rounded-full" /></li>
  ))}</ul>;
}

export function WideSkeletons({ count = 8 }: { count?: number }) {
  return <ul aria-hidden className={WIDE_GRID}>{Array.from({ length: count }, (_, i) => (
    <li key={i} className="flex items-center gap-3 sm:flex-col sm:items-stretch sm:gap-2"><div className="skeleton aspect-video w-32 shrink-0 rounded-control sm:w-full sm:rounded-card" />
      <div className="flex flex-1 flex-col gap-1.5"><div className="skeleton h-3.5 w-2/3 rounded-full" /><div className="skeleton h-3 w-1/3 rounded-full" /></div></li>
  ))}</ul>;
}
