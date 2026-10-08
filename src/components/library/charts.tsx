import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { Stats } from "../../../convex/lib/statsShape";
import { monthName } from "../../lib/library";
import { cx } from "../ui";

type Period = Stats["periods"][number];
const SERIES = [
  { key: "anime", label: "Anime", color: "var(--color-anime)" },
  { key: "show", label: "Shows", color: "var(--color-show)" },
  { key: "movie", label: "Movies", color: "var(--color-movie)" },
] as const;

/** Charts are drawn at their real width so text never stretches. */
function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.round(e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width] as const;
}

export function Legend({ only }: { only?: readonly string[] }) {
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1 text-caption text-fg-faint">
      {SERIES.filter((s) => !only || only.includes(s.key)).map((s) => (
        <span key={s.key} className="inline-flex items-center gap-1.5"><i className="size-2 rounded-[2px]" style={{ background: s.color }} />{s.label}</span>
      ))}
    </div>
  );
}

function Tip({ x, y, width, children }: { x: number; y: number; width: number; children: ReactNode }) {
  const left = Math.min(Math.max(8, x - 80), width - 168);
  return (
    <div role="status" className="pointer-events-none absolute z-10 w-40 rounded-control bg-overlay px-3 py-2 text-caption shadow-overlay" style={{ left, top: Math.max(0, y - 8), transform: "translateY(-100%)" }}>
      {children}
    </div>
  );
}

const hrs = (m: number) => (m >= 600 ? `${Math.round(m / 60)} h` : m >= 60 ? `${Math.round(m / 6) / 10} h` : `${Math.round(m)} min`);

/** Hours per month, stacked by kind. Bulk-logged history gets one "Before" column instead of a fake spike. */
export function HoursByMonth({ period, height = 220 }: { period: Period; height?: number }) {
  const [ref, width] = useWidth();
  const [hover, setHover] = useState<number | null>(null);
  const months = period.months;
  const bulk = period.bulkMinutes;
  const lead = bulk > 0 ? 76 : 0;
  const axis = 40, top = 12, bottom = 36;
  const plot = height - top - bottom;
  const max = Math.max(60, ...months.map((m) => m.anime + m.show + m.movie));
  const step = [60, 300, 600, 1200, 3000, 6000, 12000].find((s) => max / s <= 4) ?? 24000;
  const ceil = Math.ceil(max / step) * step;
  const y = (m: number) => (m / ceil) * plot;
  const bw = width ? (width - axis - lead) / Math.max(1, months.length) : 0;
  const total = months.reduce((a, m) => a + m.anime + m.show + m.movie, 0);
  return (
    <div ref={ref} className="relative" style={{ height }}>
      {width > 0 && <svg width={width} height={height} role="img" aria-label={`Hours watched by month. ${hrs(total)} across the months shown${bulk ? `, plus ${hrs(bulk)} logged in bulk` : ""}.`}>
        {Array.from({ length: ceil / step + 1 }, (_, i) => i * step).map((g) => (
          <g key={g}>
            <line x1={axis} x2={width} y1={top + plot - y(g)} y2={top + plot - y(g)} stroke="oklch(1 0 0 / 0.06)" />
            <text x={axis - 8} y={top + plot - y(g) + 4} textAnchor="end" className="fill-fg-faint text-[11px] tabular-nums">{Math.round(g / 60)} h</text>
          </g>
        ))}
        {bulk > 0 && <g>
          <rect x={axis + 6} y={top} width={lead - 22} height={plot} rx={6} fill="oklch(1 0 0 / 0.05)" />
          <text x={axis + 6 + (lead - 22) / 2} y={top + 20} textAnchor="middle" className="fill-fg text-[12px] font-semibold">Before</text>
          <text x={axis + 6 + (lead - 22) / 2} y={top + 36} textAnchor="middle" className="fill-fg-faint text-[11px] tabular-nums">{hrs(bulk)}</text>
          <text x={axis + 6 + (lead - 22) / 2} y={top + 50} textAnchor="middle" className="fill-fg-faint text-[11px]">logged</text>
          <text x={axis + 6 + (lead - 22) / 2} y={top + 64} textAnchor="middle" className="fill-fg-faint text-[11px]">at once</text>
        </g>}
        {months.map((m, i) => {
          const x = axis + lead + i * bw + 2, w = Math.max(2, bw - 4);
          let acc = 0;
          const parts = SERIES.map((s) => ({ ...s, v: m[s.key] })).filter((p) => p.v > 0);
          const [yy, mm] = m.month.split("-").map(Number);
          return (
            <g key={m.month} opacity={hover === null || hover === i ? 1 : 0.4}>
              {parts.length === 0 && <rect x={x} y={top + plot - 2} width={w} height={2} rx={1} fill="oklch(1 0 0 / 0.12)" />}
              {parts.map((p, j) => {
                const h = y(p.v);
                const r = <rect key={p.key} x={x} y={top + plot - acc - h} width={w} height={Math.max(1, h - 2)} rx={j === parts.length - 1 ? 3 : 1} fill={p.color} />;
                acc += h;
                return r;
              })}
              {(i % (width < 500 ? 6 : 3) === 0 || i === months.length - 1) && <text x={x + w / 2} y={height - 20} textAnchor="middle" className="fill-fg-faint text-[11px]">{monthName(mm - 1).slice(0, 3)}</text>}
              {(mm === 1 || i === 0) && <text x={x} y={height - 4} className="fill-fg-muted text-[11px] font-semibold">{yy}</text>}
              <rect x={x - 2} y={top} width={bw} height={plot} fill="transparent" onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)} />
            </g>
          );
        })}
      </svg>}
      {hover !== null && width > 0 && (() => {
        const m = months[hover];
        const [yy, mm] = m.month.split("-").map(Number);
        return <Tip x={axis + lead + hover * bw + bw / 2} y={top + plot - y(m.anime + m.show + m.movie)} width={width}>
          <p className="font-medium text-fg">{monthName(mm - 1)} {yy}</p>
          {SERIES.map((s) => <p key={s.key} className="flex justify-between text-fg-muted"><span>{s.label}</span><span className="tabular-nums">{hrs(m[s.key])}</span></p>)}
        </Tip>;
      })()}
    </div>
  );
}

/** How you score, 1 to 10. Your most common score is the one drawn in white. */
export function ScoreHistogram({ hist, height = 150 }: { hist: number[]; height?: number }) {
  const [ref, width] = useWidth();
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(1, ...hist);
  const mode = hist.indexOf(max);
  const plot = height - 40, bw = width / 10;
  return (
    <div ref={ref} className="relative" style={{ height }}>
      {width > 0 && <svg width={width} height={height} role="img" aria-label={`Your scores: ${hist.map((n, i) => `${n} scored ${i + 1}`).join(", ")}.`}>
        {hist.map((n, i) => {
          const h = Math.max(2, (n / max) * plot);
          return <g key={i} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
            <rect x={i * bw + 4} y={18 + plot - h} width={bw - 8} height={h} rx={3} fill={i === mode ? "var(--color-fg)" : "oklch(1 0 0 / 0.22)"} opacity={hover === null || hover === i ? 1 : 0.5} />
            {(i === mode || hover === i) && <text x={(i + 0.5) * bw} y={12 + plot - h} textAnchor="middle" className="fill-fg text-[12px] font-semibold tabular-nums">{n}</text>}
            <text x={(i + 0.5) * bw} y={height - 6} textAnchor="middle" className="fill-fg-faint text-[11px] tabular-nums">{i + 1}</text>
            <rect x={i * bw} y={0} width={bw} height={height} fill="transparent" />
          </g>;
        })}
      </svg>}
    </div>
  );
}

/** When you press Play, by hour of the day. Neutral bars, the busiest hour in white: the accent stays for actions. */
export function Clock({ clock, height = 120 }: { clock: number[]; height?: number }) {
  const [ref, width] = useWidth();
  const [hover, setHover] = useState<number | null>(null);
  // Start at 6 a.m. so the evening reads as one shape instead of wrapping at midnight.
  const order = Array.from({ length: 24 }, (_, i) => (i + 6) % 24);
  const max = Math.max(1, ...clock);
  const plot = height - 24, bw = width / 24;
  const label = (h: number) => (h === 0 ? "midnight" : h === 12 ? "noon" : `${h % 12} ${h < 12 ? "a.m." : "p.m."}`);
  return (
    <div ref={ref} className="relative" style={{ height }}>
      {width > 0 && <svg width={width} height={height} role="img" aria-label={`Sessions by starting hour. Most start at ${label(clock.indexOf(max))}.`}>
        {order.map((h, i) => {
          const v = clock[h], bh = Math.max(2, (v / max) * plot);
          return <g key={h} onMouseEnter={() => setHover(h)} onMouseLeave={() => setHover(null)}>
            <rect x={i * bw + 1.5} y={plot - bh} width={Math.max(2, bw - 3)} height={bh} rx={2}
              fill={v === max ? "var(--color-fg)" : `oklch(${0.32 + (v / max) * 0.4} 0.01 60)`} opacity={hover === null || hover === h ? 1 : 0.5} />
            {[6, 12, 18, 0].includes(h) && <text x={i * bw} y={height - 4} className="fill-fg-faint text-[11px]">{label(h)}</text>}
            <rect x={i * bw} y={0} width={bw} height={height} fill="transparent" />
          </g>;
        })}
      </svg>}
      {hover !== null && width > 0 && <Tip x={order.indexOf(hover) * bw + bw / 2} y={plot - (clock[hover] / max) * plot} width={width}>
        <p className="font-medium text-fg">{label(hover)}</p><p className="text-fg-muted tabular-nums">{clock[hover]} {clock[hover] === 1 ? "start" : "starts"}</p>
      </Tip>}
    </div>
  );
}

/**
 * Light to heavy, grounded to fantastical: where each title you've watched sits, by its genres. The dotted
 * line joins your average for each year.
 */
export function TasteMap({ taste, height = 380, friend }: { taste: Stats["taste"]; height?: number; friend?: ReactNode }) {
  const [ref, width] = useWidth();
  const [hover, setHover] = useState<Stats["taste"]["points"][number] | null>(null);
  const pad = 20;
  // The plot keeps a 24px band above and below for the axis words, so no dot or cluster label sits under them.
  const X = (x: number) => pad + x * (width - pad * 2), Y = (y: number) => 30 + (1 - y) * (height - 60);
  const color = { anime: "var(--color-anime)", show: "var(--color-show)", movie: "var(--color-movie)" };
  return (
    <div ref={ref} className="relative" style={{ height }}>
      {width > 0 && <svg width={width} height={height} role="img" aria-label={`Taste map of ${taste.points.length} titles.${taste.drift.length > 1 ? ` Your yearly average moves from ${taste.drift[0].year} to ${taste.drift.at(-1)!.year}.` : ""}`}>
        <line x1={X(0.5)} x2={X(0.5)} y1={Y(1)} y2={Y(0)} stroke="oklch(1 0 0 / 0.07)" />
        <line x1={X(0)} x2={X(1)} y1={Y(0.5)} y2={Y(0.5)} stroke="oklch(1 0 0 / 0.07)" />
        {taste.labels.map((l) => <text key={l.text + l.x + l.y} x={X(l.x)} y={Y(l.y)} textAnchor="middle" className="fill-fg-muted text-[12px]">{l.text}</text>)}
        {taste.points.map((p) => <circle key={p.id} cx={X(p.x)} cy={Y(p.y)} r={hover?.id === p.id ? 5 : 3.2} fill={color[p.kind]} fillOpacity={0.85}
          stroke="var(--color-surface)" strokeWidth={1.5} onMouseEnter={() => setHover(p)} onMouseLeave={() => setHover(null)} onClick={() => setHover(p)}><title>{p.name}{p.score !== undefined ? ` · scored ${p.score}` : ""}</title></circle>)}
        {taste.drift.length > 1 && <path d={`M${taste.drift.map((d) => `${X(d.x)} ${Y(d.y)}`).join(" L")}`} fill="none" stroke="var(--color-fg)" strokeWidth={2} strokeDasharray="1 5" strokeLinecap="round" />}
        {taste.drift.map((d, i) => <g key={d.year}>
          <circle cx={X(d.x)} cy={Y(d.y)} r={i === taste.drift.length - 1 ? 6 : 4} fill={i === taste.drift.length - 1 ? "var(--color-fg)" : "var(--color-page)"} stroke="var(--color-fg)" strokeWidth={2} />
          <text x={X(d.x) + 10} y={Y(d.y) + 4} className="fill-fg text-[12px] font-semibold">{d.year}</text>
        </g>)}
        <text x={X(0)} y={height - 2} className="fill-fg-faint text-[11px]">Light</text>
        <text x={X(1)} y={height - 2} textAnchor="end" className="fill-fg-faint text-[11px]">Heavy</text>
        <text x={X(0.5)} y={12} textAnchor="middle" className="fill-fg-faint text-[11px]">Fantastical</text>
        <text x={X(0.5)} y={height - 2} textAnchor="middle" className="fill-fg-faint text-[11px]">Grounded</text>
      </svg>}
      {hover && <Tip x={X(hover.x)} y={Y(hover.y) - 6} width={width}>
        <p className="truncate font-medium text-fg">{hover.name}</p>
        {hover.score !== undefined && <p className="text-fg-muted tabular-nums">You scored it {hover.score}</p>}
      </Tip>}
      {friend}
    </div>
  );
}

/** A thin bar for a share, with its label and number. */
export function ShareBar({ label, value, max, suffix = "" }: { label: string; value: number; max: number; suffix?: string }) {
  return (
    <div className="flex items-center gap-3">
      <span className="w-24 shrink-0 truncate text-body text-fg-muted">{label}</span>
      <div className="h-2 flex-1 overflow-hidden rounded-full bg-white/6">
        <div className={cx("h-full rounded-full bg-white/30")} style={{ width: `${Math.max(1, (value / Math.max(1, max)) * 100)}%` }} />
      </div>
      <span className="w-12 shrink-0 text-right text-body font-medium tabular-nums">{value.toLocaleString()}{suffix}</span>
    </div>
  );
}
