import { useEffect, useLayoutEffect, useRef, useState, type ComponentProps, type ReactNode, type RefObject } from "react";
import { MorphPanel } from "bubli";

type GrowProps = Omit<ComponentProps<typeof MorphPanel>, "open" | "children"> & {
  open: boolean;
  children: ReactNode;
};

/**
 * A menu or popover: a frosted bubble that grows out of what opened it and shrinks back into it (bubli's MorphPanel).
 * It lives only from the moment it's first opened to the moment it has shrunk away, so a page full of cards holds no
 * idle bubbles. What's inside keeps rendering while it shrinks, so give `children` what was showing, not `open && …`.
 */
export function Grow({ open, onClosed, children, ...rest }: GrowProps) {
  const [alive, setAlive] = useState(open);
  useLayoutEffect(() => {
    if (open) setAlive(true);
  }, [open]);
  if (!alive && !open) return null;
  return (
    <MorphPanel
      {...rest}
      open={open}
      onClosed={() => {
        setAlive(false);
        onClosed?.();
      }}
    >
      {children}
    </MorphPanel>
  );
}

/**
 * A menu's manners, for one a button opens: a press anywhere else closes it, and so does Escape, which hands focus back.
 * Give it the trigger and the panel's ref.
 */
export function useDismiss(open: boolean, close: (refocus: boolean) => void, trigger: RefObject<HTMLElement | null>, panel: RefObject<HTMLElement | null>) {
  const latest = useRef(close);
  latest.current = close;
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (!panel.current?.contains(target) && !trigger.current?.contains(target)) latest.current(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      latest.current(true);
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [open, trigger, panel]);
}
