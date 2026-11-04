import { CaretDownIcon } from "@phosphor-icons/react";
import { FIRST_YEAR, thisYear, type Years } from "../../shared/tags";
import { Film } from "./film";
import { cx } from "./ui";

/**
 * From and To, as two native selects. Either end can stay open ("Any" and "Now"), and picking ends the wrong way
 * round swaps them, so every pick is a range that makes sense.
 */
export function YearRange({ value, onChange, className }: { value?: Years; onChange: (v: Years | undefined) => void; className?: string }) {
  const now = thisYear();
  const years = Array.from({ length: now - FIRST_YEAR }, (_, i) => now - i);
  const from = value && value.from > FIRST_YEAR ? value.from : FIRST_YEAR;
  const to = value && value.to < now ? value.to : now;
  const set = (a: number, b: number) =>
    onChange(a <= FIRST_YEAR && b >= now ? undefined : { from: Math.min(a, b), to: Math.max(a, b) });
  const select = (label: string, at: number, open: { value: number; label: string }, pick: (y: number) => void) => (
    <label className="fill-quiet relative min-w-0 flex-1 rounded-full">
      <Film />
      <span className="sr-only">{label}</span>
      <select
        value={at}
        onChange={(e) => pick(Number(e.target.value))}
        // The pills' fill and edge, so the range reads as two more choices rather than a form. An open end is quiet.
        className={cx(
          "h-10 w-full cursor-pointer appearance-none rounded-full bg-white/6 pr-8 pl-3.5 text-body font-medium hover:bg-white/10 hover:text-fg",
          at === open.value ? "text-fg-muted" : "text-fg",
        )}
      >
        <option value={open.value} className="bg-overlay text-fg">{open.label}</option>
        {years.filter((y) => y !== open.value).map((y) => (
          <option key={y} value={y} className="bg-overlay text-fg">{y}</option>
        ))}
      </select>
      <CaretDownIcon aria-hidden className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-[14px] text-fg-faint" />
    </label>
  );
  return (
    <div className={cx("flex items-center gap-2", className)}>
      {select("From", from, { value: FIRST_YEAR, label: "Any year" }, (y) => set(y, to))}
      <span aria-hidden className="text-body text-fg-faint">to</span>
      {select("To", to, { value: now, label: "Now" }, (y) => set(from, y))}
    </div>
  );
}
