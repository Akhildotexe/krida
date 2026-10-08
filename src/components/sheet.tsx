import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { XIcon } from "@phosphor-icons/react";
import { cx, IconButton } from "./ui";

/**
 * A modal panel on <dialog>: focus moves in and returns to the trigger, the page behind is inert,
 * Escape and the backdrop close it. Bottom sheet on phones, side panel from 768px.
 */
export function Sheet({
  open,
  onClose,
  title,
  description,
  leading,
  children,
  footer,
  variant = "side",
  wide = false,
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  description?: ReactNode;
  leading?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  variant?: "side" | "center";
  /** Centered sheets that hold a grid get more room. */
  wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const descriptionId = useId();
  const [mounted, setMounted] = useState(open);
  const [shown, setShown] = useState(false);

  useEffect(() => {
    if (open) {
      setMounted(true);
      return;
    }
    setShown(false);
    const t = setTimeout(() => {
      ref.current?.close();
      setMounted(false);
    }, 140);
    return () => clearTimeout(t);
  }, [open]);

  useEffect(() => {
    const el = ref.current;
    if (!mounted || !open || !el) return;
    if (!el.open) el.showModal();
    const frame = requestAnimationFrame(() => setShown(true));
    return () => cancelAnimationFrame(frame);
  }, [mounted, open]);

  if (!mounted) return null;

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      aria-describedby={description ? descriptionId : undefined}
      data-shown={shown || undefined}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === ref.current) onClose();
      }}
      className={cx(
        "glass-thick fixed m-0 flex flex-col overflow-hidden p-0 text-fg [--glass-thick-tint:oklch(0.21_0.008_60/0.93)]",
        "backdrop:bg-black/45 backdrop:transition-opacity backdrop:duration-200",
        "opacity-0 backdrop:opacity-0 data-shown:opacity-100 data-shown:backdrop:opacity-100",
        "transition-[opacity,translate,scale] duration-120 ease-in data-shown:duration-240 data-shown:ease-snappy",
        variant === "side" &&
          "inset-x-0 top-auto bottom-0 max-h-[88dvh] w-full max-w-none rounded-t-sheet translate-y-6 data-shown:translate-y-0 " +
            "md:inset-y-0 md:right-0 md:left-auto md:h-dvh md:max-h-dvh md:w-[460px] md:rounded-none md:rounded-l-sheet md:translate-x-6 md:translate-y-0 md:data-shown:translate-x-0",
        variant === "center" &&
          cx(
            "inset-0 m-auto h-fit max-h-[85dvh] w-[calc(100%-32px)] rounded-sheet scale-95 data-shown:scale-100",
            wide ? "max-w-[760px]" : "max-w-[420px]",
          ),
      )}
    >
      <div className="flex shrink-0 items-start gap-3 px-6 pt-6 pb-4">
        {leading && <div className="shrink-0">{leading}</div>}
        <div className={cx("min-w-0 flex-1", !!leading && "self-center")}>
          <h2 id={titleId} className="text-title font-semibold">{title}</h2>
          {description && <div id={descriptionId} className="mt-1 text-body text-fg-muted">{description}</div>}
        </div>
        <IconButton label="Close" size="sm" onClick={onClose} className="-mt-1 -mr-2 min-h-11 min-w-11">
          <XIcon />
        </IconButton>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-6 pb-6">{children}</div>
      {footer && <div className="shrink-0 border-t border-line px-6 py-4">{footer}</div>}
    </dialog>
  );
}
