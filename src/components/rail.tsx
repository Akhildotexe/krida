import { useEffect, useRef, useState, type ReactNode } from "react";
import { CaretLeftIcon, CaretRightIcon } from "@phosphor-icons/react";
import { cx } from "./ui";

export function Rail({
  title,
  action,
  children,
  itemWidth = "w-[38vw] sm:w-[160px] lg:w-[184px]",
}: {
  title: ReactNode;
  action?: ReactNode;
  children: ReactNode[];
  itemWidth?: string;
}) {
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
    <section className="group/rail flex flex-col gap-3">
      <div className="flex items-end justify-between gap-4 px-4 md:px-12">
        <h2 className="text-title font-semibold">{title}</h2>
        {action}
      </div>
      <div className="relative">
        <div
          ref={scroller}
          className="scroll-fade-x flex snap-x snap-mandatory scroll-px-4 gap-3 overflow-x-auto overscroll-x-contain px-4 pb-1 scrollbar-none md:scroll-px-12 md:gap-4 md:px-12"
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
