import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { CaretLeftIcon, CaretRightIcon } from "@phosphor-icons/react";
import { cx } from "./ui";

export const POSTER_WIDTH = "w-[38vw] sm:w-[160px] lg:w-[184px]";

/**
 * A titled, horizontally scrolling row. `subtitle` says why the row is here, quietly, on the title's
 * baseline. `hideTitle` keeps the heading for screen readers when the row's first tile says it instead.
 */
export function Rail({
  title,
  subtitle,
  hideTitle,
  action,
  children,
  itemWidth = POSTER_WIDTH,
  gap = "gap-3 md:gap-4",
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  hideTitle?: boolean;
  action?: ReactNode;
  children: ReactNode[];
  itemWidth?: string;
  gap?: string;
}) {
  const headingId = useId();
  const scroller = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ start: true, end: true });

  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const update = () =>
      setEdges({ start: el.scrollLeft <= 4, end: el.scrollLeft + el.clientWidth >= el.scrollWidth - 4 });
    update();
    el.addEventListener("scroll", update, { passive: true });
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => {
      el.removeEventListener("scroll", update);
      ro.disconnect();
    };
  }, [children.length]);

  const page = (dir: 1 | -1) => {
    const el = scroller.current;
    if (el) el.scrollBy({ left: dir * el.clientWidth * 0.85, behavior: "smooth" });
  };

  return (
    <section aria-labelledby={headingId} className="group/rail flex flex-col gap-3">
      {hideTitle && !subtitle && !action ? (
        <h2 id={headingId} className="sr-only">
          {title}
        </h2>
      ) : (
        <div className="flex items-baseline justify-between gap-4 px-4 md:px-12">
          <div className="flex min-w-0 flex-wrap items-baseline gap-x-3">
            <h2 id={headingId} className={hideTitle ? "sr-only" : "text-title font-semibold"}>
              {title}
            </h2>
            {subtitle && <p className="min-w-0 text-body text-fg-faint">{subtitle}</p>}
          </div>
          {action}
        </div>
      )}
      <div className="relative">
        <div
          ref={scroller}
          data-rail
          className={cx(
            "scroll-fade-x flex snap-x snap-mandatory scroll-px-4 overflow-x-auto overscroll-x-contain px-4 pb-1 scrollbar-none md:scroll-px-12 md:px-12",
            gap,
          )}
        >
          {children.map((child, i) => (
            <div key={i} className={cx("shrink-0 snap-start", itemWidth)}>
              {child}
            </div>
          ))}
        </div>
        <RailArrow side="left" hidden={edges.start} onClick={() => page(-1)} />
        <RailArrow side="right" hidden={edges.end} onClick={() => page(1)} />
      </div>
    </section>
  );
}

function RailArrow({ side, hidden, onClick }: { side: "left" | "right"; hidden: boolean; onClick: () => void }) {
  return (
    <button
      aria-label={side === "left" ? "Scroll back" : "Scroll forward"}
      tabIndex={-1}
      onClick={onClick}
      className={cx(
        "press absolute top-[calc(50%-24px)] hidden size-10 -translate-y-1/2 place-items-center rounded-full bg-raised text-[18px] text-fg shadow-overlay md:grid",
        side === "left" ? "left-3" : "right-3",
        hidden ? "pointer-events-none opacity-0" : "opacity-0 group-hover/rail:opacity-100",
      )}
    >
      {side === "left" ? <CaretLeftIcon /> : <CaretRightIcon />}
    </button>
  );
}
