import { useRef, useState } from "react";
import { Link } from "react-router";
import { useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { ConvexError } from "convex/values";
import { SparkleIcon, StarIcon } from "@phosphor-icons/react";
import { api } from "../../convex/_generated/api";
import { useAuthed } from "../lib/session";
import { useRate, type RatingChange } from "../lib/mine";
import { art, getMeta, useAsync } from "../lib/cinemeta";
import { Art } from "./artwork";
import { Sheet } from "./sheet";
import { Button, buttonClass, cx, IconButton, Spinner } from "./ui";

type Item = { id: string; type: "movie" | "series"; name: string; poster?: string };
type Details = FunctionReturnType<typeof api.ratings.details>;
const fieldClass = "min-h-11 w-full rounded-control bg-surface px-3 py-2 text-body text-fg outline-offset-2";

export function RateButton({ item }: { item: Item }) {
  const { token } = useAuthed();
  const saved = useQuery(api.ratings.details, { token, id: item.id });
  const rate = useRate();
  return <RateMenu item={item} value={saved?.rating ?? null} loading={saved === undefined} onChange={(change) => rate(item, change)} />;
}

/** The dialog top layer stays reachable inside clipped heroes, rails and poster cards. */
export function RateMenu({ item, value, onChange, size = "lg", loading = false }: {
  item: Item;
  value: number | null;
  onChange: (change: RatingChange) => Promise<unknown>;
  size?: "sm" | "lg";
  align?: "center" | "end";
  loading?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const close = () => { setOpen(false); requestAnimationFrame(() => trigger.current?.focus()); };
  return <>
    <IconButton ref={trigger} label={value !== null ? `Your rating: ${value}/10. Rate ${item.name}` : `Rate ${item.name}`}
      size={size} tone="glass" aria-haspopup="dialog" aria-expanded={open} aria-busy={loading}
      onClick={() => setOpen(true)}>
      {value !== null ? <span className="text-caption font-semibold text-accent tabular-nums">{value}</span> : <StarIcon />}
    </IconButton>
    {open && <RatingEditor item={item} onClose={close} onSave={onChange} />}
  </>;
}

function RatingEditor({ item, onClose, onSave }: { item: Item; onClose: () => void; onSave: (change: RatingChange) => Promise<unknown> }) {
  const { token } = useAuthed();
  const details = useQuery(api.ratings.details, { token, id: item.id });
  return <Sheet open onClose={onClose} variant="center" title={item.name} description="Your rating">
    {details === undefined ? <div className="flex min-h-40 items-center justify-center gap-3"><Spinner /> Loading your rating...</div>
      : <RatingForm item={item} details={details} onClose={onClose} onSave={onSave} />}
  </Sheet>;
}

function RatingForm({ item, details, onClose, onSave }: {
  item: Item; details: Details; onClose: () => void; onSave: (change: RatingChange) => Promise<unknown>;
}) {
  const [scope, setScope] = useState<"show" | "season" | "episode">("show");
  const [season, setSeason] = useState(1);
  const [episode, setEpisode] = useState(1);
  const [draft, setDraft] = useState<number | null | undefined>(undefined);
  const [state, setState] = useState(details.state);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const sending = useRef(false);
  const meta = useAsync(item.type === "series" ? `meta:series:${item.id}` : null, () => getMeta("series", item.id));
  const seasons = [...new Set(meta.data?.videos?.map((v) => v.season) ?? [])];
  const episodes = meta.data?.videos?.filter((v) => v.season === season) ?? [];
  const current = scope === "show" ? details.rating : details.parts.find((r) =>
    r.season === season && r.episode === (scope === "episode" ? episode : undefined))?.rating ?? null;
  const value = draft === undefined ? current : draft;
  const chooseScope = (next: typeof scope) => { setScope(next); setDraft(undefined); setError(null); };
  const syncNote = details.sync === "on"
    ? scope === "show" ? "Your exact score syncs to Simkl." : state === "rewatching" ? "This score and your rewatch status stay in Krida. Your original history is kept."
      : "This score stays in Krida. The watched season or episode syncs to Simkl."
    : details.sync === "reconnect" ? "Saved in Krida. Reconnect Simkl in Settings to send changes."
      : details.sync === "off" ? "Saved in Krida. Turn on Keep Simkl up to date in Settings to send changes."
        : "Saved in Krida. Connect Simkl in Settings to sync your history.";
  const save = async () => {
    if (sending.current) return;
    sending.current = true; setSaving(true); setError(null);
    try {
      await onSave({ ...(draft !== undefined || current !== null ? { rating: value } : {}),
        ...(scope !== "show" ? { season, ...(scope === "episode" ? { episode } : {}) } : {}),
        ...(item.type === "series" && state !== details.state ? { state } : {}) });
      onClose();
    } catch (e) {
      setError(e instanceof ConvexError && typeof e.data === "string" ? e.data : "Couldn't save your rating. Try again.");
    } finally { sending.current = false; setSaving(false); }
  };
  return <div className="flex flex-col gap-5" aria-busy={saving}>
    {item.type === "series" && <>
      <label className="flex flex-col gap-2 text-caption text-fg-muted">Rate
        <select aria-label="Rating scope" className={fieldClass} value={scope} disabled={saving}
          onChange={(e) => chooseScope(e.target.value as typeof scope)}>
          <option value="show">Whole show</option><option value="season">A season</option><option value="episode">An episode</option>
        </select>
      </label>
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
    </>}
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between text-body"><span>Score</span><span className="text-accent tabular-nums">{value === null ? "Not rated" : `${value}/10`}</span></div>
      <div role="group" aria-label="Score out of 10" className="grid grid-cols-5 gap-2">
        {Array.from({ length: 10 }, (_, i) => i + 1).map((score) => <button key={score} type="button" aria-label={`${score} out of 10`}
          aria-pressed={value === score} aria-disabled={saving} onClick={() => !saving && setDraft(score)}
          className={cx("press min-h-11 rounded-control text-body font-medium tabular-nums outline-offset-2",
            value === score ? "bg-accent text-on-accent hover:bg-accent-hover" : "bg-surface text-fg hover:bg-white/15")}>
          {score}
        </button>)}
      </div>
      <div className="flex justify-between text-caption text-fg-faint"><span>Didn't enjoy it</span><span>A favorite</span></div>
    </div>
    {item.type === "series" ? <label className="flex flex-col gap-2 text-caption text-fg-muted">Show status
      <select aria-label="Show status" value={state} className={fieldClass} disabled={saving}
        onChange={(e) => setState(e.target.value as typeof state)}>
        <option value="watching">Watching</option><option value="rewatching">Rewatching</option><option value="completed">Done</option>
      </select>
      <span className="text-caption text-fg-faint">{state === "completed" ? "Done marks every episode of the show watched."
        : state === "rewatching" ? "Rewatching stays in Krida and keeps your original episode history."
          : scope === "show" ? "Rating the show keeps your episode progress."
            : `Saving a score marks this ${scope} watched.`}</span>
    </label> : <p className="text-caption text-fg-muted">Saving a score marks this movie watched. Clearing the score keeps your history.</p>}
    <p className="text-caption text-fg-faint">{syncNote}</p>
    {details.syncError && <p role="alert" className="text-caption text-warning">{details.syncError}</p>}
    <p role={error ? "alert" : "status"} className={cx("min-h-5 text-caption", error ? "text-danger" : "text-fg-muted")}>
      {error ?? (saving ? "Saving your changes..." : "\u00a0")}
    </p>
    <div className="sticky bottom-0 flex items-center justify-between gap-3 bg-raised py-2">
      <Button variant="ghost" disabled={saving || value === null} onClick={() => setDraft(null)}>Clear rating</Button>
      <Button variant="primary" loading={saving} onClick={() => void save()}
        disabled={!saving && draft === undefined && state === details.state}>Save changes</Button>
    </div>
  </div>;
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
  const rated = data?.items.filter((x) => (x.id in local ? local[x.id] : x.rating) !== null).length ?? 0;
  return <Sheet open onClose={onClose} variant="center" wide title="Rate what you've watched"
    description="Choose a title and score it from 1 to 10. These cards stay here while you rate."
    footer={<div className="flex items-center justify-between gap-4"><p className="text-body text-fg-muted tabular-nums">{rated} rated in this batch</p><Button variant="primary" onClick={onClose}>Done</Button></div>}>
    {!data ? <div className="flex min-h-48 items-center justify-center gap-3"><Spinner /> Loading titles...</div>
      : data.items.length === 0 ? <p className="py-8 text-body text-fg-muted">No unrated titles yet. You can rate any title from its page.</p>
        : <ul className="grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-4">
          {data.items.map((x) => {
            const value = x.id in local ? local[x.id] : x.rating;
            return <li key={x.id} className="flex min-w-0 flex-col items-center gap-2">
              <Art src={x.poster ?? art.poster(x.id)} alt="" fallbackTitle={x.name} className="aspect-2/3 w-full rounded-card img-outline" />
              <p className="w-full truncate text-center text-caption text-fg-muted" title={x.name}>{x.name}</p>
              <RateMenu item={x} value={value} size="sm" onChange={async (change) => {
                await rate({ id: x.id, type: x.type, name: x.name, poster: x.poster }, change);
                if (change.season === undefined && change.rating !== undefined) setLocal((l) => ({ ...l, [x.id]: change.rating! }));
              }} />
            </li>;
          })}
        </ul>}
  </Sheet>;
}

export function MakeItYours({ onRate, onDismiss }: { onRate: () => void; onDismiss: () => void }) {
  return <section className="px-4 md:px-12"><div className="flex flex-wrap items-center gap-4 rounded-card bg-surface p-4 shadow-raised">
    <span className="grid size-12 shrink-0 place-items-center rounded-full bg-accent/15 text-[24px] text-accent"><SparkleIcon weight="fill" /></span>
    <div className="min-w-[200px] flex-1"><p className="text-body font-medium">Make Krida yours</p><p className="text-body text-fg-muted">Rate a few titles you've seen, or bring in your history from Simkl, and your picks start from your taste.</p></div>
    <div className="flex flex-wrap items-center gap-2"><Button variant="ghost" onClick={onDismiss}>Not now</Button><Link to="/settings#connections" className={buttonClass()}>Connect Simkl</Link><Button variant="primary" onClick={onRate}>Rate a few</Button></div>
  </div></section>;
}
