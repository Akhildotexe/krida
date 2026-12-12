import { useId, useRef, useState, type KeyboardEvent } from "react";
import { CaretDownIcon, CheckIcon } from "@phosphor-icons/react";
import { Glass } from "bubli";
import type { Bubble } from "bubli/engine";
import { useDismiss } from "./dismiss";
import { Grow } from "./grow";
import { QUIET } from "./materials";
import { cx } from "./ui";

/** A single choice. Focus stays on the trigger so Tab and mobile Back leave the list naturally. */
export function BubbleSelect<T extends string>({ id, label, value, options, onChange, className }: {
  id?: string;
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
  className?: string;
}) {
  const listId = useId();
  const trigger = useRef<HTMLElement>(null);
  const film = useRef<Bubble>(null);
  const panel = useRef<HTMLDivElement>(null);
  const typed = useRef({ at: 0, text: "" });
  const selected = options.findIndex((option) => option.value === value);
  const [active, setActive] = useState<number | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const open = active !== null;
  const expand = (index: number) => {
    const button = trigger.current;
    if (!button) return;
    setSize({ width: button.offsetWidth, height: button.offsetHeight });
    setActive(index);
  };
  const close = () => {
    setActive(null);
    typed.current.text = "";
  };
  useDismiss(open, close, trigger, panel);

  const choose = (index: number) => {
    close();
    if (index !== selected) onChange(options[index].value);
  };
  const show = (index: number) => {
    // Only scroll the list. scrollIntoView can also move the page under a top-layer popover.
    const row = document.getElementById(`${listId}-${index}`);
    const scroller = row?.parentElement;
    if (!row || !scroller) return;
    const top = row.offsetTop;
    const bottom = top + row.offsetHeight;
    if (top < scroller.scrollTop) scroller.scrollTop = top;
    if (bottom > scroller.scrollTop + scroller.clientHeight) scroller.scrollTop = bottom - scroller.clientHeight;
  };
  const keyDown = (event: KeyboardEvent) => {
    const { key } = event;
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    let next = active ?? Math.max(0, selected);
    if (key === "Enter" || key === " ") {
      event.preventDefault();
      if (open) choose(active);
      else expand(next);
      return;
    }
    if (key === "ArrowDown") next = open ? Math.min(options.length - 1, next + 1) : next;
    else if (key === "ArrowUp") next = open ? Math.max(0, next - 1) : next;
    else if (key === "Home") next = 0;
    else if (key === "End") next = options.length - 1;
    else if (key.length === 1) {
      const now = performance.now();
      const text = (now - typed.current.at < 600 ? typed.current.text : "") + key.toLowerCase();
      typed.current = { text, at: now };
      next = options.findIndex((option) => option.label.toLowerCase().startsWith(text));
    } else return;
    event.preventDefault();
    if (next < 0) return;
    if (open) {
      setActive(next);
      show(next);
    } else expand(next);
  };

  const face = (
    <span className="flex w-full items-center justify-between gap-3 px-4">
      <span className="truncate">{options[selected]?.label ?? value}</span>
      <CaretDownIcon aria-hidden weight="bold" className="shrink-0 text-[14px] text-fg-muted" />
    </span>
  );
  return (
    <span className={cx("bubli-menu", className)} data-open={open || undefined}>
      <Glass as="button" name="button" type="button" ref={trigger} material={QUIET}
        onBubble={(bubble) => { film.current = bubble; }}
        className="bubli-button bubli-menu-trigger h-11 w-full rounded-full px-0 text-body font-medium text-fg"
        id={id} role="combobox" aria-label={label} aria-expanded={open} aria-controls={open ? listId : undefined}
        aria-activedescendant={open ? `${listId}-${active}` : undefined}
        onClick={() => {
          trigger.current?.focus({ preventScroll: true });
          if (open) close();
          else expand(Math.max(0, selected));
        }}
        onKeyDown={keyDown} onBlur={close}>
        {face}
      </Glass>
      <Grow open={open} from={trigger} handOver={film} echo={face} ref={panel}
        placement="bottom-end" gap={-size.height} onPlaced={() => show(active ?? selected)}
        className="bubble-options w-44 max-w-[calc(100vw-16px)] text-body font-medium sm:w-56"
        style={{ minWidth: size.width }}>
        <div className="p-2" onMouseDown={(event) => event.preventDefault()}>
          <div id={listId} role="listbox" aria-label={label} className="relative overflow-y-auto overscroll-contain">
            <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-11 rounded-full bg-white/14 motion-safe:transition-transform motion-safe:duration-150 motion-safe:ease-snappy"
              style={{ transform: `translateY(${(active ?? selected) * 100}%)` }} />
            {options.map((option, index) => (
              <div key={option.value} id={`${listId}-${index}`} role="option" aria-selected={index === selected}
                className="relative flex h-11 cursor-pointer items-center justify-between gap-2 px-4"
                onPointerMove={(event) => { if (event.pointerType === "mouse" && active !== index) setActive(index); }}
                onClick={() => choose(index)}>
                <span className="truncate">{option.label}</span>
                {index === selected && <CheckIcon aria-hidden weight="bold" className="shrink-0 text-[18px]" />}
              </div>
            ))}
          </div>
        </div>
      </Grow>
    </span>
  );
}
