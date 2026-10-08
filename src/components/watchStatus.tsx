import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import { ConvexError } from "convex/values";
import { toast } from "sonner";
import { ArrowClockwiseIcon, BookmarkSimpleIcon, CaretDownIcon, CheckIcon, CheckCircleIcon, PauseCircleIcon, PlayCircleIcon, PlusIcon, XCircleIcon } from "@phosphor-icons/react";
import { api } from "../../convex/_generated/api";
import { useAuthed } from "../lib/session";
import { useSaved, useSetSaved, useSetStatus, useWatchStatus } from "../lib/mine";
import { statusLabel, WATCH_STATUSES, type WatchStatus } from "../lib/watchStatus";
import { simklListFor, syncableStatus, type TrackedStatus } from "../../convex/lib/watchStatus";
import { Button, cx, IconButton } from "./ui";

export type StatusItem = { id: string; type: "movie" | "series"; name: string; poster?: string; year?: string };
const icons = { plantowatch: BookmarkSimpleIcon, watching: PlayCircleIcon, completed: CheckCircleIcon,
  rewatching: ArrowClockwiseIcon, hold: PauseCircleIcon, dropped: XCircleIcon };

export function StatusButton({ item, size = "lg", undo }: { item: StatusItem; size?: "sm" | "lg"; undo?: boolean }) {
  const { token } = useAuthed();
  const status = useWatchStatus(item.id);
  const [open, setOpen] = useState(false);
  const details = useQuery(api.library.statusFor, open ? { token, id: item.id } : "skip");
  const setStatus = useSetStatus();
  const saved = useSaved(item.id);
  const setSaved = useSetSaved();
  const remove = async () => {
    const savedItem = { type: item.type, imdbId: item.id, name: item.name, poster: item.poster, year: item.year };
    const addedAt = await setSaved(savedItem, false);
    if (undo && addedAt !== null) toast(`Removed ${item.name} from My list`, { duration: 6000,
      action: { label: "Undo", onClick: () => void setSaved(savedItem, true, addedAt) } });
  };
  return <StatusMenu item={item} size={size} status={status} open={open} onOpenChange={setOpen}
    sync={details?.sync} syncError={details?.syncError} simkl={details?.simkl}
    onRemove={saved ? remove : undefined}
    onChange={(state) => setStatus(item, state)} />;
}

/** Plan to watch reads as the list it lives in, matching the "My list" it was added with. */
const triggerLabel = (status: WatchStatus) => (status === "plantowatch" ? "In My list" : statusLabel(status));

/**
 * The title page's one list control. It names where you stand (My list, Watching, Watched…) and opens
 * the status menu, which can also add or remove the bookmark.
 */
export function ListButton({ item, className }: { item: StatusItem; className?: string }) {
  const { token } = useAuthed();
  const status = useWatchStatus(item.id);
  const saved = useSaved(item.id);
  const [open, setOpen] = useState(false);
  const details = useQuery(api.library.statusFor, open ? { token, id: item.id } : "skip");
  const setStatus = useSetStatus();
  const setSaved = useSetSaved();
  const savedItem = { type: item.type, imdbId: item.id, name: item.name, poster: item.poster, year: item.year };
  const add = () => setSaved(savedItem, true);
  const remove = async () => {
    const addedAt = await setSaved(savedItem, false);
    if (addedAt !== null) toast(`Removed ${item.name} from My list`, { duration: 6000,
      action: { label: "Undo", onClick: () => void setSaved(savedItem, true, addedAt) } });
  };
  return <StatusMenu item={item} variant="labelled" className={className} status={status} open={open} onOpenChange={setOpen}
    sync={details?.sync} syncError={details?.syncError} simkl={details?.simkl}
    onAdd={saved === false && status ? add : undefined}
    onRemove={saved ? remove : undefined}
    onChange={(state) => setStatus(item, state)} />;
}

/** "On Simkl, Rewatching shows as Watched, and Watching and On hold as Plan to watch." */
function nearestLists(item: StatusItem, simkl?: TrackedStatus) {
  const groups = new Map<string, string[]>();
  for (const { value, label } of WATCH_STATUSES) if (!syncableStatus(item.type, item.id, value)) {
    const list = statusLabel(simklListFor(item.type, item.id, value, simkl));
    groups.set(list, [...groups.get(list) ?? [], label]);
  }
  const parts = [...groups].map(([list, labels], i) =>
    `${new Intl.ListFormat("en").format(labels)} ${i === 0 ? `show${labels.length === 1 ? "s" : ""} as ` : "as "}${list}`);
  return `On Simkl, ${parts.join(", and ")}.`;
}

/** Native popovers escape poster clipping and dismiss on outside click or Escape. */
export function StatusMenu({ item, size = "lg", variant = "icon", className, status, open, onOpenChange, loading, sync, syncError, simkl, onChange, onAdd, onRemove }: {
  item: StatusItem; size?: "sm" | "lg"; variant?: "icon" | "labelled"; className?: string; status: WatchStatus | null | undefined; open: boolean;
  onOpenChange: (open: boolean) => void; loading?: boolean; sync?: "on" | "off" | "disconnected" | "reconnect";
  syncError?: string; simkl?: TrackedStatus; onChange: (status: WatchStatus) => Promise<unknown>;
  onAdd?: () => Promise<unknown>;
  onRemove?: () => Promise<unknown>;
}) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const savingRef = useRef(false);
  const [saving, setSaving] = useState(false);
  const close = () => { menu.current?.hidePopover(); trigger.current?.focus(); };
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      if (!menu.current || !trigger.current) return;
      const rect = trigger.current.getBoundingClientRect();
      const height = menu.current.offsetHeight;
      const width = menu.current.offsetWidth;
      menu.current.style.left = `${Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8))}px`;
      menu.current.style.top = `${Math.max(8, Math.min(rect.bottom + 8 + height <= window.innerHeight - 8 ? rect.bottom + 8 : rect.top - height - 8, window.innerHeight - height - 8))}px`;
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => { window.removeEventListener("resize", place); window.removeEventListener("scroll", place, true); };
  }, [open, loading, syncError, sync]);
  useLayoutEffect(() => {
    if (open && !loading) (menu.current?.querySelector<HTMLButtonElement>('[aria-checked="true"]') ?? menu.current?.querySelector<HTMLButtonElement>('[role="menuitemradio"]'))?.focus();
  }, [open, loading]);
  const save = async (state: WatchStatus | "add" | null) => {
    if (savingRef.current || loading) return;
    savingRef.current = true; setSaving(true);
    close();
    try { if (state === null) await onRemove?.(); else if (state === "add") await onAdd?.(); else await onChange(state); }
    catch (e) { toast.error(e instanceof ConvexError && typeof e.data === "string" ? e.data : "Couldn't save your status. Try again."); }
    finally { savingRef.current = false; setSaving(false); }
  };
  const CurrentIcon = status ? icons[status] : PlusIcon;
  const icon = <CurrentIcon weight={status ? "fill" : "bold"} className={status ? "text-accent" : undefined} />;
  const triggerProps = {
    "aria-haspopup": "menu" as const, "aria-controls": id, "aria-expanded": open,
    onClick: () => menu.current?.togglePopover(),
    onKeyDown: (e: KeyboardEvent<HTMLButtonElement>) => { if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); menu.current?.showPopover(); } },
  };
  return <>
    {variant === "labelled" ? <Button ref={trigger} size="lg" variant="glass" icon={icon} aria-busy={saving || undefined}
      aria-label={status ? `${triggerLabel(status)}. Change watch status for ${item.name}` : `Add ${item.name} to My list or set a watch status`}
      title="Watch status and My list" className={cx("min-w-0", className)} {...triggerProps}>
      <span className="truncate">{status ? triggerLabel(status) : "My list"}</span>
      <CaretDownIcon weight="bold" aria-hidden className="-mr-1 shrink-0 text-[0.8em] text-fg-muted" />
    </Button> : <IconButton ref={trigger} size={size} tone="glass" className={size === "sm" ? "min-h-11 min-w-11" : undefined}
      label={`${status ? `${statusLabel(status)}. Change` : "Set"} watch status for ${item.name}`}
      aria-busy={saving} {...triggerProps}>
      {icon}
    </IconButton>}
    <div ref={menu} id={id} popover="auto" aria-busy={saving || loading}
      onToggle={(e) => onOpenChange(e.newState === "open")}
      onKeyDown={(e) => {
        const options = [...(menu.current?.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"], [role="menuitem"]') ?? [])];
        const index = options.indexOf(document.activeElement as HTMLButtonElement);
        const next = e.key === "ArrowDown" ? (index + 1) % options.length : e.key === "ArrowUp" ? (index - 1 + options.length) % options.length
          : e.key === "Home" ? 0 : e.key === "End" ? options.length - 1 : null;
        if (next !== null) { e.preventDefault(); options[next]?.focus(); }
        if (e.key === "Escape") { e.preventDefault(); close(); }
        if (e.key === "Tab") close();
      }}
      className="pointer-events-auto fixed m-0 max-h-[calc(100dvh-16px)] w-64 max-w-[calc(100vw-16px)] overflow-y-auto rounded-card border-0 bg-overlay p-1 text-fg shadow-overlay">
      <p className="truncate px-3 pt-2 pb-1 text-caption text-fg-muted" title={item.name}>{item.name}</p>
      <div role="menu" aria-label={`Watch status for ${item.name}`}>
      {WATCH_STATUSES.map(({ value, label }) => {
          const Icon = icons[value];
          return <button key={value} role="menuitemradio" aria-checked={status === value} aria-disabled={saving} tabIndex={-1}
            onClick={() => void save(value)} className={cx("flex min-h-11 w-full items-center gap-3 rounded-control px-3 py-2 text-left text-body hover:bg-white/8",
              status === value ? "text-accent" : "text-fg", saving && "opacity-60")}>
            <Icon className="shrink-0 text-[20px]" /><span className="flex-1">{label}</span>
            {status === value && <CheckIcon weight="bold" className="shrink-0" />}
          </button>;
        })}
      {!loading && onAdd && <button role="menuitem" tabIndex={-1} aria-disabled={saving}
        onClick={() => void save("add")} className="flex min-h-11 w-full items-center gap-3 rounded-control px-3 text-left text-body text-fg-muted hover:bg-white/8 hover:text-fg">
        <BookmarkSimpleIcon className="text-[20px]" />Add to My list
      </button>}
      {!loading && onRemove && <button role="menuitem" tabIndex={-1} aria-disabled={saving}
        onClick={() => void save(null)} className="flex min-h-11 w-full items-center gap-3 rounded-control px-3 text-left text-body text-fg-muted hover:bg-white/8 hover:text-fg">
        <XCircleIcon className="text-[20px]" />Remove from My list
      </button>}
      </div>
      <div className="mx-3 my-2 border-t border-line pt-2 text-caption text-fg-muted">
        {sync && <p>{sync === "on" ? "Changes sync to Simkl." : sync === "reconnect" ? "Reconnect Simkl in Settings to sync." : "Saved in Krida."}</p>}
        {/* Down here rather than on each option, so arriving late moves nothing under the pointer. */}
        {sync === "on" && <p className="mt-1">{nearestLists(item, simkl)}</p>}
        {syncError && <p role="alert" className="mt-2 text-warning">{syncError}</p>}
        {item.type === "series" && <p className="mt-1">Watched marks the whole show complete.</p>}
      </div>
    </div>
  </>;
}
