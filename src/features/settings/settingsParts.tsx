// What every settings section is built from: sections, fields, switches and selects.
import { CaretDownIcon } from "@phosphor-icons/react";
import { cx, Toggle } from "../../ui/ui";

export function Switch({ label, hint, checked, onChange }: { label: string; hint: string; checked: boolean; onChange: (on: boolean) => void }) {
  return (
    <label className="flex min-h-12 cursor-pointer items-center justify-between gap-4">
      <span>
        <span className="block text-body font-medium">{label}</span>
        <span className="block text-body text-fg-muted">{hint}</span>
      </span>
      <Toggle checked={checked} onChange={onChange} />
    </label>
  );
}

export function Section({ id, title, children }: { id?: string; title: string; children: React.ReactNode }) {
  return (
    <section id={id} className="flex scroll-mt-24 flex-col gap-4">
      <h2 className="text-caption font-semibold tracking-[0.08em] text-fg-faint uppercase">{title}</h2>
      <div className="flex flex-col gap-6 rounded-sheet bg-surface p-6 shadow-raised">{children}</div>
    </section>
  );
}

export function Field({
  label,
  htmlFor,
  hint,
  error,
  children,
}: {
  label: string;
  htmlFor?: string;
  hint?: string;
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
      {(hint || error !== undefined) && (
        <p className={cx("min-h-5 text-body", error ? "text-danger" : "text-fg-faint")}>{error || hint}</p>
      )}
    </div>
  );
}

// The same field as the Library's and Search's: 44px, a faint fill and a hairline edge that lights on focus.
export const inputClass =
  "h-11 w-full rounded-full bg-white/6 px-4 text-subhead text-fg placeholder:text-fg-faint ring-1 ring-line ring-inset hover:bg-white/8 focus:bg-white/8 focus:ring-white/25 focus-visible:outline-transparent";

export function Select({
  id,
  value,
  onChange,
  options,
}: {
  id: string;
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string }[];
}) {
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
