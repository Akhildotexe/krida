import { useRef, type KeyboardEvent, type ReactNode } from "react";
import { Link } from "react-router";
import { StarIcon } from "@phosphor-icons/react";
import { art } from "../../lib/cinemeta";
import { Art } from "../artwork";
import { cx } from "../ui";
import type { Kind } from "../../lib/library";


/** Underline tabs: the Library's sections. Arrow keys move between them, like any tablist. */
export function LibraryTabs<T extends string>({ value, options, onChange, children }: {
  value: T;
  options: { value: T; label: string; count?: number }[];
  onChange: (value: T) => void;
  children?: ReactNode;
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
    <div className="flex flex-wrap items-end gap-x-6 gap-y-3 border-b border-line">
      <div role="tablist" aria-label="Library section" className="-mb-px flex min-w-0 max-w-full gap-6 overflow-x-auto scrollbar-none">
        {options.map((o, i) => {
          const active = o.value === value;
          return (
            <button key={o.value} id={`library-tab-${o.value}`} aria-controls={`library-panel-${o.value}`} ref={(el) => { refs.current[i] = el; }} role="tab" aria-selected={active} tabIndex={active ? 0 : -1}
              onClick={() => onChange(o.value)} onKeyDown={(e) => move(e, i)}
              className={cx("relative flex h-11 shrink-0 items-center gap-1.5 text-body font-medium outline-offset-[-2px]",
                active ? "text-fg after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 after:rounded-full after:bg-fg" : "text-fg-muted hover:text-fg")}>
              {o.label}
              {o.count !== undefined && <span className="text-caption text-fg-faint tabular-nums">{o.count.toLocaleString()}</span>}
            </button>
          );
        })}
      </div>
      {children && <div className="mb-2 ml-auto flex items-center gap-2">{children}</div>}
    </div>
  );
}

/** Small pill choices inside a section (watch statuses, type). */
export function Chips<T extends string>({ label, value, options, onChange }: {
  label: string; value: T; options: { value: T; label: string; count?: number }[]; onChange: (v: T) => void;
}) {
  return (
    <div role="group" aria-label={label} className="flex gap-2 overflow-x-auto scrollbar-none">
      {options.map((o) => {
        const active = o.value === value;
        return (
          <button key={o.value} aria-pressed={active} onClick={() => onChange(o.value)}
            className={cx("press inline-flex h-11 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-body font-medium",
              active ? "bg-fg text-page" : "bg-white/6 text-fg-muted hover:bg-white/10 hover:text-fg")}>
            {o.label}
            {o.count !== undefined && <span className={cx("text-caption tabular-nums", active ? "text-page/60" : "text-fg-faint")}>{o.count}</span>}
          </button>
        );
      })}
    </div>
  );
}

export function KindFilter({ value, onChange, counts }: { value: Kind; onChange: (k: Kind) => void; counts?: Record<Kind, number> }) {
  return (
    <div role="group" aria-label="Type" className="flex rounded-full bg-white/6 p-0.5">
      {(["all", "movie", "series"] as const).map((k) => (
        <button key={k} aria-pressed={value === k} onClick={() => onChange(k)}
          className={cx("h-11 rounded-full px-3 text-body font-medium", value === k ? "bg-overlay text-fg shadow-raised" : "text-fg-muted hover:text-fg")}>
          {{ all: "All", movie: "Movies", series: "Shows" }[k]}
          {counts && k !== "all" && <span className="ml-1.5 text-caption text-fg-faint tabular-nums">{counts[k]}</span>}
        </button>
      ))}
    </div>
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
      <h2 className="text-subhead font-semibold">{title}</h2>
      {note && <p className="text-caption text-fg-faint">{note}</p>}
      {action && <div className="ml-auto">{action}</div>}
    </div>
  );
}

/**
 * A 16:9 card for things in progress. Anime has no wide artwork on Metahub by Kitsu id, so it uses the
 * show's IMDb id when there is one, and otherwise its own poster, blurred, with the poster set inside.
 */
export function WideCard({ to, id, imdb, poster, title, subtitle, progress, left, actions }: {
  to: string; id: string; imdb?: string; poster?: string; title: string; subtitle?: string;
  progress?: number; left?: number; actions?: ReactNode;
}) {
  const wide = art.background(imdb ?? id);
  const tall = poster ?? art.poster(imdb ?? id);
  return (
    <div className="group/card relative min-w-0 transition-transform duration-100 ease-out has-[>a:active]:scale-[0.985]">
      <Link to={to} className="flex min-w-0 flex-col gap-2 rounded-card outline-offset-4">
        <div className="relative aspect-video overflow-hidden rounded-card img-outline">
          {wide ? <Art src={wide} alt="" fallbackTitle={title} className="absolute inset-0 group-hover/card:brightness-110" />
            : <>
              <Art src={tall} alt="" className="absolute inset-0" imgClassName="scale-125 blur-xl brightness-50" />
              <Art src={tall} alt="" fallbackTitle={title} className="absolute inset-y-3 left-3 aspect-2/3 rounded-control img-outline" />
            </>}
          <div className="absolute inset-0 bg-linear-to-t from-black/70 via-transparent to-transparent" />
          {left !== undefined && (
            <p className={cx("absolute bottom-4 flex items-baseline gap-1.5", wide ? "left-3" : "right-4")}>
              <span className="font-display text-display font-semibold tabular-nums">{left}</span>
              <span className="text-caption font-medium text-fg-muted">left</span>
            </p>
          )}
          {progress !== undefined && progress > 0 && left === undefined && (
            <div className="absolute inset-x-3 bottom-2.5 h-1 overflow-hidden rounded-full bg-white/20">
              <div className="h-full rounded-full bg-fg" style={{ width: `${Math.min(100, Math.max(2, progress * 100))}%` }} />
            </div>
          )}
        </div>
        <div className="min-w-0 px-0.5">
          <p className="truncate text-body font-medium" title={title}>{title}</p>
          {subtitle && <p className="truncate text-caption text-fg-faint">{subtitle}</p>}
        </div>
      </Link>
      {actions && (
        <div className={cx("pointer-events-none absolute top-2 right-2 flex gap-1.5 opacity-0 max-sm:pointer-events-auto max-sm:opacity-100",
          "group-hover/card:pointer-events-auto group-hover/card:opacity-100 group-has-focus-visible/card:pointer-events-auto group-has-focus-visible/card:opacity-100",
          "group-has-[[aria-expanded=true]]/card:pointer-events-auto group-has-[[aria-expanded=true]]/card:opacity-100")}>
          {actions}
        </div>
      )}
    </div>
  );
}
