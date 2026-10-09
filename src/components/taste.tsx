import { useId, useRef, useState } from "react";
import { Link } from "react-router";
import { useQuery } from "convex-helpers/react/cache/hooks";
import { ConvexError } from "convex/values";
import { CheckCircleIcon, CloudCheckIcon, MagnifyingGlassIcon, SparkleIcon, StarIcon } from "@phosphor-icons/react";
import { api } from "../../convex/_generated/api";
import { useAuthed } from "../lib/session";
import { useRate, type RatingChange } from "../lib/mine";
import { WATCH_STATUSES } from "../lib/watchStatus";
import { scoreLabels } from "../lib/scores";
import { art, getMeta, useAsync } from "../lib/cinemeta";
import { Art } from "./artwork";
import { Sheet } from "./sheet";
import { Button, buttonClass, cx, IconButton, Spinner, EmptyState } from "./ui";
import { toolbarItem } from "./watchStatus";

type Item = { id: string; type: "movie" | "series"; name: string; poster?: string; year?: string };
const fieldClass = "min-h-11 w-full rounded-control bg-surface px-3 py-2 text-body text-fg outline-offset-2";

export function RateButton({ item, variant = "pill", className }: { item: Item; variant?: "pill" | "toolbar"; className?: string }) {
  const { token } = useAuthed();
  const saved = useQuery(api.ratings.details, { token, id: item.id });
  const rate = useRate();
  return <RateMenu item={item} variant={variant} className={className} value={saved?.rating ?? null} loading={saved === undefined} onChange={(change) => rate({ id: item.id, type: item.type, name: item.name, poster: item.poster }, change)} />;
}

/** The dialog top layer stays reachable inside clipped heroes, rails and poster cards. */
export function RateMenu({ item, value, onChange, size = "lg", loading = false, variant = "icon", className }: {
  item: Item;
  value: number | null;
  onChange: (change: RatingChange) => Promise<unknown>;
  size?: "sm" | "lg";
  align?: "center" | "end";
  loading?: boolean;
  variant?: "icon" | "card" | "pill" | "toolbar";
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const close = () => { setOpen(false); requestAnimationFrame(() => trigger.current?.focus()); };
  const triggerProps = {
    "aria-haspopup": "dialog" as const, "aria-expanded": open, "aria-busy": loading || undefined, onClick: () => setOpen(true),
    "aria-label": value !== null ? `Your rating: ${value} out of 10. Change your rating for ${item.name}` : `Rate ${item.name}`,
    title: value !== null ? "Your rating" : "Rate it",
  };
  const star = <StarIcon weight={value !== null ? "fill" : "regular"} className={value !== null ? "text-accent" : undefined} />;
  return <>
    {variant === "card" ? <button ref={trigger} type="button"
      aria-label={value !== null ? `Your rating: ${value}/10. Rate ${item.name}` : `Rate ${item.name}`}
      aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}
      className="group flex w-full min-w-0 flex-col gap-2 rounded-card text-left outline-offset-4">
      <span className="relative block w-full overflow-hidden rounded-card">
        <Art src={item.poster ?? art.poster(item.id)} alt="" fallbackTitle={item.name} className="aspect-2/3 w-full img-outline" />
        <span className="absolute inset-x-0 bottom-0 flex items-center justify-between gap-2 bg-linear-to-t from-black/90 to-transparent px-3 pt-8 pb-3">
          <span className={cx("inline-flex min-h-8 items-center gap-1.5 rounded-full px-2.5 text-caption font-medium tabular-nums",
            value !== null ? "bg-accent text-on-accent" : "bg-black/65 text-white group-hover:bg-overlay")}>
            <StarIcon weight={value !== null ? "fill" : "regular"} />{value !== null ? `${value}/10` : "Rate"}
          </span>
          {value !== null && <CheckCircleIcon weight="fill" className="text-white" aria-label="Rated" />}
        </span>
      </span>
      <span data-rating-title className="line-clamp-2 min-h-10 w-full text-body font-medium underline-offset-4 group-hover:underline">{item.name}</span>
      <span className="text-caption text-fg-muted">{[item.type === "movie" ? "Movie" : "Show", item.year].filter(Boolean).join(" · ")}</span>
    </button> : variant === "pill" ? <Button ref={trigger} size="lg" variant="glass" className={className} icon={star} {...triggerProps}>
      {value !== null ? <span className="tabular-nums">{value}<span className="text-fg-muted">/10</span></span> : "Rate"}
    </Button> : variant === "toolbar" ? <button ref={trigger} type="button" {...triggerProps}
      // Phones keep the score and drop the word, so the toolbar fits beside the status.
      className={cx(toolbarItem, "pl-3.5", value === null ? "max-sm:w-10 max-sm:px-0" : "max-sm:pr-3.5", className)}>
      <span className="inline-flex shrink-0 text-[20px]">{star}</span>
      {value !== null ? <span className="tabular-nums">{value}<span className="text-fg-muted max-sm:sr-only">/10</span></span>
        : <span className="max-sm:sr-only">Rate</span>}
    </button> : <IconButton ref={trigger} label={value !== null ? `Your rating: ${value}/10. Rate ${item.name}` : `Rate ${item.name}`}
      size={size} tone="scrim" className="min-h-11 min-w-11" aria-haspopup="dialog" aria-expanded={open} aria-busy={loading}
      onClick={() => setOpen(true)}>
      {value !== null ? <span className="text-caption font-semibold text-accent tabular-nums">{value}</span> : <StarIcon />}
    </IconButton>}
    {open && <RatingEditor item={item} onClose={close} onSave={onChange} />}
  </>;
}


function RatingPoster({ item }: { item: Item }) {
  return <Art src={item.poster ?? art.poster(item.id)} alt="" fallbackTitle={item.name} className="aspect-2/3 w-10 rounded-control img-outline" />;
}

/** Native radios keep arrow keys, focus and selection consistent across both groups. */
function RatingChoices<T extends string>({ label, value, options, disabled, onChange }: {
  label: string; value: T | null; options: { value: T; label: string; icon?: typeof CheckCircleIcon }[];
  disabled: boolean; onChange: (value: T) => void;
}) {
  const name = useId();
  return <div role="radiogroup" aria-label={label} className="@container grid grid-cols-3 gap-1 rounded-card bg-surface p-1">
    {options.map((option) => <label key={option.value} className="relative block min-w-0 cursor-pointer">
      <input type="radio" name={name} value={option.value} checked={value === option.value} disabled={disabled}
        onChange={() => onChange(option.value)} className="peer absolute inset-0 h-full w-full cursor-pointer opacity-0" />
      <span className="flex min-h-11 flex-col items-center justify-center gap-1 rounded-[8px] px-1 text-caption @min-[320px]:flex-row font-medium text-fg-muted hover:bg-white/8 hover:text-fg peer-checked:lens peer-checked:text-fg peer-disabled:opacity-40 peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-accent">
        {option.icon && <option.icon className="shrink-0 text-[16px]" />}{option.label}
      </span>
    </label>)}
  </div>;
}

/** One sheet from the first frame: the form fills in under the same header once your rating arrives. */
function RatingEditor({ item, onClose, onSave }: { item: Item; onClose: () => void; onSave: (change: RatingChange) => Promise<unknown> }) {
  const { token } = useAuthed();
  const details = useQuery(api.ratings.details, { token, id: item.id });
  const [scope, setScope] = useState<"show" | "season" | "episode">("show");
  const [season, setSeason] = useState(1);
  const [episode, setEpisode] = useState(1);
  const [draft, setDraft] = useState<number | null | undefined>(undefined);
  const initialStatus = details && (details.watchStatus === undefined ? details.state : details.watchStatus);
  // Untouched until someone picks a status, so it shows the saved one whenever that arrives.
  const [picked, setState] = useState<typeof initialStatus>(undefined);
  const state = picked === undefined ? initialStatus : picked;
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const sending = useRef(false);
  const meta = useAsync(item.type === "series" ? `meta:series:${item.id}` : null, () => getMeta("series", item.id));
  const seasons = [...new Set(meta.data?.videos?.map((v) => v.season) ?? [])];
  const episodes = meta.data?.videos?.filter((v) => v.season === season) ?? [];
  const current = (scope === "show" ? details?.rating : details?.parts.find((r) =>
    r.season === season && r.episode === (scope === "episode" ? episode : undefined))?.rating) ?? null;
  const value = draft === undefined ? current : draft;
  const chooseScope = (next: typeof scope) => { setScope(next); setDraft(undefined); setError(null); };
  const syncNote = details?.sync === "on"
    ? scope === "show" ? "Your exact score syncs to Simkl." : state === "rewatching" ? "This score stays in Krida. Simkl keeps the show as Watched, with your original history."
      : "This score stays in Krida. The watched season or episode syncs to Simkl."
    : details?.sync === "reconnect" ? "Saved in Krida. Reconnect Simkl in Settings to send changes."
      : details?.sync === "off" ? "Saved in Krida. Turn on Keep Simkl up to date in Settings to send changes."
        : "Saved in Krida. Connect Simkl in Settings to sync your history.";
  const save = async () => {
    if (sending.current) return;
    sending.current = true; setSaving(true); setError(null);
    try {
      await onSave({ ...(draft !== undefined || current !== null ? { rating: value } : {}),
        ...(scope !== "show" ? { season, ...(scope === "episode" ? { episode } : {}) } : {}),
        ...(item.type === "series" && state !== null && state !== initialStatus ? { state } : {}) });
      onClose();
    } catch (e) {
      setError(e instanceof ConvexError && typeof e.data === "string" ? e.data : "Couldn't save your rating. Try again.");
    } finally { sending.current = false; setSaving(false); }
  };
  const actions = <div className="flex flex-col gap-1">
    <p role={error ? "alert" : "status"} className={cx("min-h-8 text-caption", error ? "text-danger" : "text-fg-muted")}>
      {error ?? (saving ? "Saving your changes…" : draft === undefined && state === initialStatus ? "Choose a score or change the status to save." : "Ready to save")}
    </p>
    <div className="flex items-center justify-between gap-3">
      <Button variant="ghost" className="min-h-11" disabled={saving || value === null} onClick={() => setDraft(null)}>Clear rating</Button>
      <Button variant="primary" className="min-h-11" loading={saving} onClick={() => void save()}
        disabled={!saving && draft === undefined && state === initialStatus}>Save changes</Button>
    </div>
  </div>;
  return <Sheet open onClose={onClose} variant="center" title={item.name} description="Your rating"
    leading={<RatingPoster item={item} />} footer={details && actions}>
    {details === undefined ? <div className="flex min-h-64 items-center justify-center gap-3"><Spinner /> Loading your rating…</div>
      : <div className="@container flex flex-col gap-4" aria-busy={saving}>
    {item.type === "series" && <div className="flex flex-col gap-3">
      <RatingChoices label="Rating scope" value={scope} disabled={saving} onChange={chooseScope}
        options={[{ value: "show", label: "Whole show" }, { value: "season", label: "Season" }, { value: "episode", label: "Episode" }]} />
      {scope !== "show" && <div className="grid grid-cols-2 gap-3">
        <label className="flex flex-col gap-2 text-caption text-fg-muted">Season
          {seasons.length ? <select aria-label="Season" value={season} className={fieldClass} disabled={saving}
            onChange={(e) => { setSeason(Number(e.target.value)); setEpisode(meta.data?.videos?.find((v) => v.season === Number(e.target.value))?.episode ?? 1); setDraft(undefined); }}>
            {!seasons.includes(season) && <option value={season}>Season {season}</option>}
            {seasons.map((s) => <option key={s} value={s}>{s === 0 ? "Specials" : `Season ${s}`}</option>)}
          </select> : <input aria-label="Season" type="number" min={0} max={1000} value={season} className={fieldClass} disabled={saving}
            onChange={(e) => { setSeason(Number(e.target.value)); setDraft(undefined); }} />}
        </label>
        {scope === "episode" && <label className="flex flex-col gap-2 text-caption text-fg-muted">Episode
          {episodes.length ? <select aria-label="Episode" value={episode} className={fieldClass} disabled={saving}
            onChange={(e) => { setEpisode(Number(e.target.value)); setDraft(undefined); }}>
            {!episodes.some((v) => v.episode === episode) && <option value={episode}>Episode {episode}</option>}
            {episodes.map((v) => <option key={v.episode} value={v.episode}>{v.episode}. {v.name ?? v.title ?? `Episode ${v.episode}`}</option>)}
          </select> : <input aria-label="Episode" type="number" min={1} max={10000} value={episode} className={fieldClass} disabled={saving}
            onChange={(e) => { setEpisode(Number(e.target.value)); setDraft(undefined); }} />}
        </label>}
      </div>}
    </div>}
    <div className="flex flex-col gap-2">
      <div className="flex min-h-12 items-center justify-between gap-4">
        <div><p className="text-body font-medium">Your score</p><p className="mt-1 text-caption text-fg-muted">{value === null ? "How was it?" : scoreLabels[value]}</p></div>
        <div className={cx("flex items-baseline gap-1 tabular-nums", value !== null ? "text-accent" : "text-fg-faint")}>
          <span className="text-display font-semibold">{value ?? "—"}</span><span className="text-body text-fg-muted">/10</span>
        </div>
      </div>
      <div role="group" aria-label="Score out of 10" className="grid grid-cols-5 rounded-card bg-surface @min-[244px]:gap-1 @min-[244px]:p-1">
        {Array.from({ length: 10 }, (_, i) => i + 1).map((score) => <button key={score} type="button" aria-label={`${score} out of 10`}
          aria-pressed={value === score} aria-disabled={saving} onClick={() => !saving && setDraft(score)}
          className={cx("press min-h-11 rounded-[8px] text-subhead font-medium tabular-nums outline-offset-2",
            value === score ? "bg-accent text-on-accent hover:bg-accent-hover" : "text-fg-muted hover:bg-white/8 hover:text-fg")}>
          {score}
        </button>)}
      </div>
      <div className="flex justify-between text-caption text-fg-faint"><span>Didn't enjoy it</span><span>A favorite</span></div>
    </div>
    {item.type === "series" ? <div className="flex flex-col gap-2">
      <p className="text-body font-medium">Watch status</p>
      <RatingChoices label="Show status" value={state ?? null} disabled={saving} onChange={setState}
        options={WATCH_STATUSES} />
      <p className="min-h-8 text-caption text-fg-muted">{state === "completed" ? "Marks every episode of the show watched."
        : state === "rewatching" ? "Keeps your original episode history. Shows as Watched on Simkl."
          : scope === "show" ? "Keeps your episode progress. Finish the show whenever you're ready."
            : `Saving a score marks this ${scope} watched.`}</p>
    </div> : <p className="text-caption text-fg-muted">Saving marks this movie watched. Clearing a score keeps your history.</p>}
    <div className="flex items-start gap-2 text-caption text-fg-muted">
      {details.sync === "on" ? <CloudCheckIcon className="mt-px shrink-0 text-[16px]" /> : <StarIcon className="mt-px shrink-0 text-[16px]" />}
      <p>{syncNote}</p>
    </div>
    {details.syncError && <p role="alert" className="rounded-control bg-warning/10 p-3 text-caption text-warning">{details.syncError}</p>}
    </div>}
  </Sheet>;
}

export function StarterSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  return open ? <StarterSession onClose={onClose} /> : null;
}

/** Keep the opening batch until dismissal so saving never moves another card under the pointer. */
function StarterSession({ onClose }: { onClose: () => void }) {
  const { token } = useAuthed();
  const starter = useQuery(api.feedback.starter, { token });
  const [batch, setBatch] = useState<typeof starter>(undefined);
  if (starter !== undefined && batch === undefined) setBatch(starter);
  const data = batch ?? starter;
  const rate = useRate();
  const [local, setLocal] = useState<Record<string, number | null>>({});
  const [search, setSearch] = useState("");
  const rated = data?.items.filter((x) => (x.id in local ? local[x.id] : x.rating) !== null).length ?? 0;
  const groups = data ? (data.fromHistory ? [
    { title: "From your watch history", items: data.items.slice(0, data.fromHistory) },
    { title: "More to rate", items: data.items.slice(data.fromHistory) },
  ] : [{ title: "Find something you've seen", items: data.items }]).filter((group) => group.items.length > 0)
    .map((group) => ({ ...group, items: group.items.filter((x) => x.name.toLowerCase().includes(search.trim().toLowerCase())) })) : [];
  const found = groups.some((group) => group.items.length > 0);
  return <Sheet open onClose={onClose} variant="center" wide title="Rate what you've watched"
    description="A few scores help us find your next favorite."
    footer={<div className="flex items-center justify-between gap-4">
      <p role="status" className="text-body text-fg-muted tabular-nums">{data?.items.length ? <><span className="font-medium text-fg">{rated}</span> of {data.items.length} rated</> : "Rate any title from its page"}</p>
      <Button variant="primary" className="min-h-11" onClick={onClose}>Done</Button>
    </div>}>
    <div className="flex flex-col gap-6">
      {data && data.items.length > 0 && <label className="relative block">
        <span className="sr-only">Find a title</span>
        <MagnifyingGlassIcon className="pointer-events-none absolute top-3.5 left-3 text-[18px] text-fg-muted" />
        <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Find a title in this list"
          className={cx(fieldClass, "pl-10")} />
      </label>}
      {!data ? <div aria-label="Loading titles" role="status" className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        {Array.from({ length: 8 }, (_, i) => <div key={i} className="flex flex-col gap-2">
          <div className="aspect-2/3 rounded-card bg-surface" /><div className="h-10 rounded-control bg-surface" />
        </div>)}<span className="sr-only">Loading titles…</span>
      </div> : data.items.length === 0 ? <EmptyState icon={<StarIcon />} title="Nothing to rate here yet"
        description="Find a movie or show you've seen and rate it from its page." action={<Link to="/search" onClick={onClose} className={buttonClass()}>Find a title</Link>} />
        : !found ? <EmptyState icon={<MagnifyingGlassIcon />} title="No titles found" description="Try another name in this list."
          action={<Button onClick={() => setSearch("")}>Clear search</Button>} />
          : groups.filter((group) => group.items.length > 0).map((group) => <section key={group.title} className="flex flex-col gap-3">
            <h3 className="text-body font-medium text-fg-muted">{group.title}</h3>
            <ul className="grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-4">
              {group.items.map((x) => <li key={x.id} className="min-w-0">
                <RateMenu item={x} value={x.id in local ? local[x.id] : x.rating} variant="card" onChange={async (change) => {
                  await rate({ id: x.id, type: x.type, name: x.name, poster: x.poster }, change);
                  if (change.season === undefined && change.rating !== undefined) setLocal((l) => ({ ...l, [x.id]: change.rating! }));
                }} />
              </li>)}
            </ul>
          </section>)}
    </div>
  </Sheet>;
}

export function MakeItYours({ onRate, onDismiss }: { onRate: () => void; onDismiss: () => void }) {
  return <section className="px-4 md:px-12"><div className="flex flex-wrap items-center gap-4 rounded-card bg-surface p-4 shadow-raised">
    <span className="grid size-12 shrink-0 place-items-center rounded-full bg-accent/15 text-[24px] text-accent"><SparkleIcon weight="fill" /></span>
    <div className="min-w-[200px] flex-1"><p className="text-body font-medium">Make Krida yours</p><p className="text-body text-fg-muted">Rate a few titles you've seen, or bring in your history from Simkl, and your picks start from your taste.</p></div>
    <div className="flex flex-wrap items-center gap-2"><Button variant="ghost" onClick={onDismiss}>Not now</Button><Link to="/settings#connections" className={buttonClass()}>Connect Simkl</Link><Button variant="primary" onClick={onRate}>Rate a few</Button></div>
  </div></section>;
}
