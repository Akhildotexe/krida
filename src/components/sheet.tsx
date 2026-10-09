import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useModalMark } from "../lib/modal";
import { XIcon } from "@phosphor-icons/react";
import { cx, IconButton } from "./ui";

/**
 * A modal panel on <dialog>: focus moves in and returns to the trigger, the page behind is inert,
 * Escape and the backdrop close it. A pane of glass floating with a margin, like the Party panel: rising from the
 * bottom on phones, and from 768px at the right, as tall as what's in it. `scroll={false}` hands scrolling to the
 * children, for lists with a toolbar above; a side sheet like that is full height from the start, so the list
 * arriving or filtering never resizes it.
 * `descriptionAction` sits at the end of the description's line, outside what the dialog is described by.
 */
export function Sheet({
  open,
  onClose,
  title,
  description,
  descriptionAction,
  leading,
  children,
  footer,
  variant = "side",
  wide = false,
  scroll = true,
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  description?: ReactNode;
  descriptionAction?: ReactNode;
  leading?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  variant?: "side" | "center";
  /** Centered sheets that hold a grid get more room. */
  wide?: boolean;
  scroll?: boolean;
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

  useModalMark(mounted);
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
        // Lists that scroll themselves leave the pane unclipped, so their menus can hang below a short one.
        "glass-thick fixed m-0 flex flex-col p-0 text-fg",
        scroll ? "overflow-hidden" : "overflow-visible",
        "backdrop:bg-black/50 backdrop:transition-opacity backdrop:duration-200",
        "opacity-0 backdrop:opacity-0 data-shown:opacity-100 data-shown:backdrop:opacity-100",
        "transition-[opacity,translate,scale] duration-120 ease-in data-shown:duration-240 data-shown:ease-snappy",
        variant === "side" &&
          "inset-x-3 top-auto bottom-[calc(12px+env(safe-area-inset-bottom))] max-h-[88dvh] w-auto max-w-none rounded-sheet translate-y-6 data-shown:translate-y-0 " +
            "md:top-3 md:right-3 md:bottom-auto md:left-auto md:max-h-[calc(100dvh-24px)] md:w-[460px] md:translate-x-6 md:translate-y-0 md:data-shown:translate-x-0",
        variant === "side" && !scroll && "h-[88dvh] md:h-[calc(100dvh-24px)]",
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
          {description && (
            <div className="mt-1 flex items-center gap-2">
              <div id={descriptionId} className="min-w-0 flex-1 text-body text-pretty text-fg-muted">{description}</div>
              {descriptionAction}
            </div>
          )}
        </div>
        <IconButton label="Close" size="sm" onClick={onClose} className="-mt-1 -mr-2 min-h-11 min-w-11">
          <XIcon />
        </IconButton>
      </div>
      <div className={cx("min-h-0 flex-1 px-6 pb-6", scroll ? "overflow-y-auto overscroll-contain" : "flex flex-col")}>{children}</div>
      {footer && <div className="shrink-0 border-t border-line px-6 py-4">{footer}</div>}
    </dialog>
  );
}
