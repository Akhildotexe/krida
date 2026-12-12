// What every settings section is built from: groups of rows, fields, switches and selects.
import { CaretDownIcon } from "@phosphor-icons/react";
import { useBubli } from "bubli";
import { BubbleSelect } from "../../ui/BubbleSelect";
import { cx, Toggle } from "../../ui/ui";

/** A setting's name and what it does, at the left of its row. */
function RowText({ label, hint, htmlFor, badge }: { label: string; hint?: string; htmlFor?: string; badge?: string }) {
  const Label = htmlFor ? "label" : "span";
  return (
    <span className="min-w-0 flex-1">
      <Label htmlFor={htmlFor} className="block text-body font-medium">
        {label}
        {/* A setting still being tried out says so beside its name. */}
        {badge && <span className="ml-1 text-caption font-normal text-fg-faint"> {badge}</span>}
      </Label>
      {hint && <span className="mt-0.5 block max-w-[56ch] text-caption text-fg-muted">{hint}</span>}
    </span>
  );
}

export function Switch({
  label,
  hint,
  badge,
  checked,
  onChange,
}: { label: string; hint?: string; badge?: string; checked: boolean; onChange: (on: boolean) => void }) {
  return (
    <label className="flex min-h-12 cursor-pointer items-center justify-between gap-4">
      <RowText label={label} hint={hint} badge={badge} />
      <Toggle checked={checked} onChange={onChange} />
    </label>
  );
}

/** Short choices fit beside the label on a phone. Longer descriptions need their own line. */
export function SelectRow({
  id,
  label,
  hint,
  ...select
}: { id: string; label: string; hint?: string; value: string; onChange: (v: string) => void; options: { value: string; label: string }[] }) {
  return (
    <div className={cx("flex min-h-12 items-center gap-3 sm:gap-4", hint && "max-sm:flex-col max-sm:items-stretch")}>
      <RowText label={label} hint={hint} htmlFor={id} />
      <span className={cx("min-w-0 sm:w-56", !hint && "max-sm:w-[52%]")}>
        <Select id={id} label={label} {...select} />
      </span>
    </div>
  );
}

/** Keep simple rows on the page. Forms and lists share a surface. */
export function Group({ children, flat = false }: { children: React.ReactNode; flat?: boolean }) {
  return (
    <div className={cx("flex flex-col divide-y divide-line [&:empty]:hidden",
      flat ? "*:py-3.5" : "rounded-sheet bg-surface shadow-raised *:px-5 *:py-4")}>
      {children}
    </div>
  );
}

export function Field({
  label,
  htmlFor,
  error,
  children,
}: {
  label: string;
  htmlFor?: string;
  error?: string | null;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-2">
      <label htmlFor={htmlFor} className="text-body font-medium">
        {label}
      </label>
      {children}
      {/* Fields that can fail keep their error line reserved, so nothing below jumps. */}
      {error !== undefined && <p className="min-h-5 text-body text-danger">{error}</p>}
    </div>
  );
}

// The same field as the Library's and Search's: 44px, a faint fill and a hairline edge that lights on focus.
export const inputClass =
  "h-11 w-full rounded-full fill-quiet bg-white/6 px-4 text-subhead text-fg placeholder:text-fg-faint ring-1 ring-line ring-inset hover:bg-white/8 focus:bg-white/8 focus:ring-white/25 focus-visible:outline-transparent";

export function Select({
  id,
  label,
  value,
  onChange,
  options,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string }[];
}) {
  if (useBubli().mode.glass === "bubble") {
    return <BubbleSelect className="w-full" id={id} label={label} value={value} onChange={onChange} options={options} />;
  }
  return (
    <span className="relative block">
      <select id={id} value={value} onChange={(e) => onChange(e.target.value)} className={cx(inputClass, "cursor-pointer appearance-none pr-10")}>
        {options.map((o) => (
          <option key={o.value} value={o.value} className="bg-overlay text-fg">
            {o.label}
          </option>
        ))}
      </select>
      <CaretDownIcon aria-hidden className="pointer-events-none absolute top-1/2 right-4 -translate-y-1/2 text-[14px] text-fg-faint" />
    </span>
  );
}
