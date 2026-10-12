import { useState, type ReactNode } from "react";
import { Link } from "react-router";
import { CheckIcon } from "@phosphor-icons/react";
import { cardScores, ScoreStack, type ScoreSource } from "./scores";
import { cx } from "./ui";
import { art as artUrls } from "../lib/cinemeta";
import { usePrefetchTitle } from "../lib/prefetch";
import { metahubRef, useArtFallback, type ArtLookup } from "../lib/artFallback";

/**
 * The surface missing art falls back to: the page's neutral, a step lighter at the top, so a card without a
 * picture still reads as a card. For boxes that set their own text over it.
 */
export const ART_FALLBACK = "bg-[linear-gradient(160deg_in_oklch,oklch(0.23_0.009_60),oklch(0.17_0.006_60))]";

/**
 * An image that never leaves a grey hole. A Metahub image that fails (it has nothing for many regional
 * films) is replaced by TMDB's; `titleId` asks TMDB when there's no image at all. When neither has one,
 * `fallbackTitle` is set on a neutral surface instead. TMDB is searched by `lookup` (else `fallbackTitle`), for
 * titles it has no IMDb link for.
 */
export function Art({
  src,
  alt,
  fallbackTitle,
  lookup,
  titleId,
  className,
  imgClassName,
  eager,
  onLoad,
}: {
  src?: string;
  alt: string;
  fallbackTitle?: string;
  lookup?: ArtLookup;
  titleId?: string;
  className?: string;
  imgClassName?: string;
  eager?: boolean;
  /** Called once an image (the first choice or its fallback) has loaded. */
  onLoad?: () => void;
}) {
  const [failed, setFailed] = useState<string[]>([]);
  const [loaded, setLoaded] = useState<string>();
  const ref = metahubRef(src) ?? (!src && titleId?.startsWith("tt") ? { kind: "poster" as const, id: titleId } : null);
  const fallback = useArtFallback(ref, !src || failed.includes(src), lookup ?? { name: fallbackTitle });
  const current = [src, fallback].find((u): u is string => !!u && !failed.includes(u));
  const showImage = !!current;
  // Callers may position the frame themselves (a full-bleed backdrop); don't fight their classes.
  const positioned = /(^|\s)(absolute|fixed)(\s|$)/.test(className ?? "");
  const painted = /(^|\s)bg-/.test(className ?? "");
  return (
    <div className={cx(!positioned && "relative", "overflow-hidden", !painted && "bg-surface", className)}>
      {showImage && (
        <img
          key={current}
          src={current}
          alt={alt}
          loading={eager ? "eager" : "lazy"}
          decoding="async"
          draggable={false}
          onLoad={() => {
            setLoaded(current);
            onLoad?.();
          }}
          onError={() => setFailed((f) => [...f, current])}
          className={cx(
            "absolute inset-0 size-full object-cover transition-opacity duration-300",
            loaded === current ? "opacity-100" : "opacity-0",
            imgClassName,
          )}
        />
      )}
      {!showImage && fallbackTitle && (
        <div className={cx("absolute inset-0 grid place-items-center p-3", ART_FALLBACK)}>
          <span className="line-clamp-4 text-center font-display text-subhead text-fg-muted">{fallbackTitle}</span>
        </div>
      )}
    </div>
  );
}

/**
 * A poster that opens its title. `actions` (status, rate) sit in its corner and show on hover or keyboard
 * focus, instantly, with the title's public scores stacked opposite them. Touch screens, which can't hover,
 * leave them to the title page instead of covering every poster's art.
 */
export function PosterCard({
  to,
  poster,
  title,
  subtitle,
  badge,
  progress,
  score,
  actions,
  style,
  className,
}: {
  to: string;
  poster?: string;
  title: string;
  /** A year, a reason, or a short line of facts (year · ★ 8.4). */
  subtitle?: ReactNode;
  badge?: ReactNode;
  progress?: number;
  score?: ScoreSource;
  actions?: ReactNode;
  style?: React.CSSProperties;
  className?: string;
}) {
  const hasProgress = progress !== undefined && progress > 0;
  const hasScores = !!score && cardScores(score).length > 0;
  const prefetch = usePrefetchTitle(to);
  // Pressing the poster gives under the pointer; pressing a button on it doesn't.
  return (
    <div
      className={cx("group/card @container relative min-w-0 transition-transform duration-100 ease-out has-[>a:active]:scale-[0.985]", className)}
      style={style}
      data-card
    >
      <Link to={to} className="flex min-w-0 flex-col gap-2 rounded-card outline-offset-4" {...prefetch}>
        <div className="relative">
          <Art
            src={poster}
            titleId={/^\/title\/[a-z]+\/(tt\d+)/.exec(to)?.[1]}
            alt=""
            fallbackTitle={title}
            className="aspect-2/3 w-full rounded-card img-outline group-hover/card:brightness-110"
          />
          {badge && <div className="absolute top-2 left-2">{badge}</div>}
          {hasProgress && (
            <div className="absolute inset-x-2 bottom-2 h-1 overflow-hidden rounded-full bg-black/50">
              <div className="h-full rounded-full bg-accent" style={{ width: `${Math.min(100, progress * 100)}%` }} />
            </div>
          )}
        </div>
        <div className="min-w-0 px-0.5">
          <p className="truncate text-body font-medium text-fg" title={title}>
            {title}
          </p>
          {subtitle && <p className="truncate text-caption text-fg-faint">{subtitle}</p>}
        </div>
      </Link>
      {(actions || hasScores) && (
        // Shown while hovered, while a key has focus inside, and while one of its menus is open.
        <div
          data-hover-reveal
          className={cx(
            "pointer-events-none absolute inset-x-0 top-0 aspect-2/3 opacity-0 [@media(hover:none)]:hidden",
            "group-hover/card:opacity-100 group-has-focus-visible/card:opacity-100 group-has-[[aria-expanded=true]]/card:opacity-100",
          )}
        >
          <div className="absolute inset-x-0 bottom-0 h-1/2 rounded-b-card bg-linear-to-t from-black/55 to-transparent" />
          {score && (
            <ScoreStack
              source={score}
              className={cx("absolute left-2", hasProgress ? "bottom-5" : "bottom-2")}
            />
          )}
          <div
            className={cx(
              "absolute right-2 flex items-center gap-1.5",
              hasProgress ? "bottom-5" : "bottom-2",
              "group-hover/card:pointer-events-auto group-has-focus-visible/card:pointer-events-auto group-has-[[aria-expanded=true]]/card:pointer-events-auto",
            )}
          >
            {actions}
          </div>
        </div>
      )}
    </div>
  );
}

export type TitleStatus = "watched" | "watching" | "saved" | "planned" | "dropped" | "hold" | "rewatching";

const STATUS_LABEL: Record<TitleStatus, string> = {
  watched: "Watched",
  watching: "Watching",
  saved: "Plan to watch",
  planned: "Plan to watch",
  dropped: "Dropped",
  hold: "On hold",
  rewatching: "Rewatching",
};

/** Where you stand with a title (from Krida or Simkl), on its poster. */
export function StatusBadge({ status }: { status: TitleStatus }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-black/70 px-2 py-0.5 text-caption font-medium text-fg">
      {status === "watched" && <CheckIcon weight="bold" className="-ml-0.5 text-accent" />}
      {STATUS_LABEL[status]}
    </span>
  );
}

export function TypeBadge({ type }: { type: "movie" | "series" }) {
  return (
    <span className="rounded-full bg-black/65 px-2 py-0.5 text-caption font-medium text-fg-muted">
      {type === "movie" ? "Movie" : "Show"}
    </span>
  );
}

/**
 * The title logo when one exists, set in the display face when it doesn't. It's the page's heading on hero
 * and title pages; a card passes `as` so the page keeps one h1.
 */
export function TitleArt({
  imdbId,
  name,
  logo,
  size = "hero",
  as: Heading = "h1",
}: {
  imdbId: string;
  name: string;
  logo?: string;
  size?: "hero" | "page" | "card" | "player";
  as?: "h1" | "h2" | "h3";
}) {
  const src = artUrls.logo(imdbId) ?? logo;
  const [failed, setFailed] = useState(false);
  if (failed || !src)
    return (
      <Heading
        className={cx(
          "font-display font-semibold text-fg",
          size === "hero" && "text-[length:clamp(2.25rem,1.5rem+3vw,3.5rem)] leading-[1.05] tracking-[-0.025em]",
          size === "page" && "text-hero",
          size === "card" && "line-clamp-2 text-display",
          size === "player" && "line-clamp-1 text-title md:text-display",
        )}
      >
        {name}
      </Heading>
    );
  return (
    <Heading className="m-0">
      <img
        src={src}
        alt={name}
        onError={() => setFailed(true)}
        className={cx(
          "w-auto object-contain object-left drop-shadow-[0_2px_12px_oklch(0_0_0/0.5)]",
          size === "hero" && "max-h-[120px] max-w-[80%] md:max-h-[150px]",
          size === "page" && "max-h-[100px] max-w-[80%] md:max-h-[140px]",
          size === "card" && "max-h-12 max-w-[60%] md:max-h-16",
          size === "player" && "max-h-10 max-w-[min(60vw,360px)] md:max-h-14",
        )}
      />
    </Heading>
  );
}
