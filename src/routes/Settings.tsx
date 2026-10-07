import { useEffect, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { toast } from "sonner";
import { ArrowDownIcon, ArrowUpIcon, SignOutIcon } from "@phosphor-icons/react";
import { api } from "../../convex/_generated/api";
import { useAuthed, useSession } from "../lib/session";
import { LANGUAGE_CHOICES } from "../lib/format";
import { errorMessage } from "../lib/play";
import { Avatar, Button, cx, IconButton, Spinner } from "../components/ui";
import { allRowsInOrder } from "../lib/homeRows";
import { simklRedirectUri } from "./ConnectSimkl";

const HUES = [28, 60, 145, 205, 255, 300, 340];

export function Settings() {
  const { token, me } = useAuthed();
  const { signOut } = useSession();
  const update = useMutation(api.profiles.update);
  // Back from Simkl: land on the connection, not the top of the page.
  useEffect(() => {
    if (location.hash !== "#connections") return;
    const t = setTimeout(() => document.getElementById("connections")?.scrollIntoView({ block: "start" }), 50);
    return () => clearTimeout(t);
  }, []);

  return (
    <main className="mx-auto flex w-full max-w-2xl flex-col gap-12 px-4 pt-20 pb-16 md:pt-24">
      <div className="flex items-center gap-4">
        <Avatar name={me.name} hue={me.hue} size={64} />
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-display font-semibold">{me.name}</h1>
          <p className="text-body text-fg-muted">Your profile, playback and password</p>
        </div>
      </div>

      <Section title="Profile">
        <NameField key={me.name} />
        <Field label="Color">
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Profile color">
            {HUES.map((h) => (
              <button
                key={h}
                role="radio"
                aria-checked={me.hue === h}
                aria-label={`Hue ${h}`}
                onClick={() => void update({ token, hue: h })}
                className={cx(
                  "press size-9 rounded-full ring-offset-2 ring-offset-page",
                  me.hue === h ? "ring-2 ring-fg" : "hover:ring-2 hover:ring-fg-faint",
                )}
                style={{ background: `linear-gradient(140deg in oklch, oklch(0.72 0.13 ${h}), oklch(0.5 0.14 ${h + 30}))` }}
              />
            ))}
          </div>
        </Field>
      </Section>

      <Section title="Playback">
        <Field label="Audio language" htmlFor="audioLang" hint="Picked automatically when a file has it.">
          <Select
            id="audioLang"
            value={me.prefs.audioLang}
            onChange={(v) => void update({ token, prefs: { ...me.prefs, audioLang: v } })}
            options={LANGUAGE_CHOICES.map((l) => ({ value: l.code, label: l.name }))}
          />
        </Field>
        <Field label="Subtitles" htmlFor="subLang" hint="Turned on automatically in this language.">
          <Select
            id="subLang"
            value={me.prefs.subLang ?? ""}
            onChange={(v) => void update({ token, prefs: { ...me.prefs, subLang: v || undefined } })}
            options={[{ value: "", label: "Off" }, ...LANGUAGE_CHOICES.map((l) => ({ value: l.code, label: l.name }))]}
          />
        </Field>
        <label className="flex min-h-12 cursor-pointer items-center justify-between gap-4">
          <span>
            <span className="block text-body font-medium">Sounds</span>
            <span className="block text-body text-fg-muted">Quiet cues for invites, people joining, messages and Up next. Never during playback controls.</span>
          </span>
          <Toggle
            checked={me.prefs.sounds}
            onChange={(sounds) => void update({ token, prefs: { ...me.prefs, sounds } })}
          />
        </label>
      </Section>

      <Section id="connections" title="Connections">
        <SimklConnection />
      </Section>

      <Section title="Home rows">
        <HomeRows />
      </Section>

      <Section title="Password">
        <PasswordForm />
      </Section>

      <div>
        <Button variant="danger" icon={<SignOutIcon />} onClick={() => void signOut()}>
          Sign out of {me.name}
        </Button>
      </div>
    </main>
  );
}

const count = (n: number, one: string, many: string) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

function ago(at: number) {
  const minutes = Math.round((Date.now() - at) / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  return new Date(at).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

/** This profile's Simkl account: connect, see what came in, keep it in sync, or let it go. */
function SimklConnection() {
  const { token } = useAuthed();
  const status = useQuery(api.simkl.status, { token });
  const start = useMutation(api.simkl.start);
  const syncNow = useMutation(api.simkl.syncNow);
  const setWriteBack = useMutation(api.simkl.setWriteBack);
  const disconnect = useMutation(api.simkl.disconnect);
  const [connecting, setConnecting] = useState(false);

  const connect = async () => {
    setConnecting(true);
    try {
      window.location.assign(await start({ token, redirectUri: simklRedirectUri() }));
    } catch (err) {
      setConnecting(false);
      toast.error(errorMessage(err, "Couldn’t start connecting Simkl. Try again."));
    }
  };

  if (status === undefined)
    return (
      <div className="grid h-24 place-items-center">
        <Spinner className="text-fg-faint" />
      </div>
    );

  if (status === null)
    return (
      <div className="flex flex-col items-start gap-4">
        <div className="flex flex-col gap-1">
          <p className="text-body font-medium">Simkl</p>
          <p className="max-w-[56ch] text-body text-fg-muted">
            Brings in what you’ve watched, rated and plan to watch, so your picks start from your real taste. What you
            finish in Krida is marked watched on Simkl.
          </p>
        </div>
        <Button variant="primary" loading={connecting} onClick={() => void connect()}>
          Connect Simkl
        </Button>
      </div>
    );

  const state = status.syncing
    ? status.imported
      ? "Syncing…"
      : "Importing your library…"
    : status.lastSyncAt
      ? `Synced ${ago(status.lastSyncAt)}`
      : "Waiting to import";
  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-start gap-4">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <p className="text-body font-medium">
            Simkl{status.account ? <span className="font-normal text-fg-muted"> · {status.account.name}</span> : null}
          </p>
          <p className="flex items-center gap-2 text-body text-fg-muted" aria-live="polite">
            {status.syncing && <Spinner className="size-4 text-fg-faint" />}
            {state}
          </p>
          {status.titles > 0 && (
            <p className="text-body text-fg-faint tabular-nums">
              {[
                count(status.watched, "watched", "watched"),
                count(status.rated, "rated", "rated"),
                count(status.planned, "on your watchlist", "on your watchlist"),
              ].join(" · ")}
            </p>
          )}
          {status.lastError && <p className="text-body text-danger">{status.lastError}</p>}
        </div>
        {status.needsReconnect ? (
          <Button variant="primary" loading={connecting} onClick={() => void connect()}>
            Connect again
          </Button>
        ) : (
          <Button loading={status.syncing} onClick={() => void syncNow({ token })}>
            Sync now
          </Button>
        )}
      </div>
      <label className="flex min-h-12 cursor-pointer items-center justify-between gap-4">
        <span>
          <span className="block text-body font-medium">Mark watched on Simkl</span>
          <span className="block text-body text-fg-muted">
            {status.canWrite
              ? "When you finish a movie or an episode here, it goes into your Simkl history."
              : "Simkl only allowed reading. Connect again to let Krida mark things watched."}
          </span>
        </span>
        <Toggle
          checked={status.writeBack && status.canWrite}
          onChange={(writeBack) => void setWriteBack({ token, writeBack })}
        />
      </label>
      <div>
        <Button
          variant="ghost"
          className="-ml-3"
          onClick={async () => {
            await disconnect({ token });
            toast("Simkl disconnected. Your Simkl account still has everything.");
          }}
        >
          Disconnect Simkl
        </Button>
      </div>
    </div>
  );
}

/** Which rows Home shows for this profile, and in what order. */
function HomeRows() {
  const { token, me } = useAuthed();
  const home = useQuery(api.catalogs.home, { token });
  const update = useMutation(api.profiles.update);
  if (!home)
    return (
      <div className="grid h-24 place-items-center">
        <Spinner className="text-fg-faint" />
      </div>
    );
  const rows = allRowsInOrder(
    [
      { key: "continue", title: "Continue watching" },
      { key: "mylist", title: "My list" },
      ...home.rows.map((r) => ({ key: r.key, title: r.title })),
      ...home.friends.map((r) => ({ key: r.key, title: r.title })),
    ],
    home.order,
  );
  const hidden = new Set(home.hidden);
  const save = (patch: { hiddenRows?: string[]; rowOrder?: string[] }) =>
    void update({ token, prefs: { ...me.prefs, ...patch } });
  const move = (i: number, by: number) => {
    const keys = rows.map((r) => r.key);
    const [k] = keys.splice(i, 1);
    keys.splice(i + by, 0, k);
    save({ rowOrder: keys });
  };
  return (
    <div className="flex flex-col gap-2">
      <p className="text-body text-fg-muted">
        Picks and “Because you watched” update as you watch. Hidden rows stay hidden; new rows appear at the end.
      </p>
      <ul className="-mx-2 flex flex-col">
        {rows.map((r, i) => (
          <li key={r.key} className="flex min-h-12 items-center gap-2 rounded-control px-2 hover:bg-white/4">
            <span className={cx("min-w-0 flex-1 truncate text-body", hidden.has(r.key) ? "text-fg-faint" : "text-fg")}>
              {r.title}
            </span>
            <IconButton size="sm" label={`Move ${r.title} up`} disabled={i === 0} onClick={() => move(i, -1)}>
              <ArrowUpIcon />
            </IconButton>
            <IconButton size="sm" label={`Move ${r.title} down`} disabled={i === rows.length - 1} onClick={() => move(i, 1)}>
              <ArrowDownIcon />
            </IconButton>
            <Toggle
              checked={!hidden.has(r.key)}
              onChange={(show) =>
                save({ hiddenRows: show ? home.hidden.filter((k) => k !== r.key) : [...home.hidden, r.key] })
              }
            />
          </li>
        ))}
      </ul>
      {(home.hidden.length > 0 || home.order.length > 0) && (
        <div>
          <Button variant="ghost" className="-ml-3" onClick={() => save({ hiddenRows: [], rowOrder: [] })}>
            Reset to the default rows
          </Button>
        </div>
      )}
    </div>
  );
}

function Section({ id, title, children }: { id?: string; title: string; children: React.ReactNode }) {
  return (
    <section id={id} className="flex scroll-mt-24 flex-col gap-4">
      <h2 className="text-caption font-semibold tracking-[0.08em] text-fg-faint uppercase">{title}</h2>
      <div className="flex flex-col gap-6 rounded-sheet bg-surface p-6 shadow-raised">{children}</div>
    </section>
  );
}

function Field({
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

const inputClass =
  "h-12 w-full rounded-control bg-white/6 px-4 text-subhead text-fg placeholder:text-fg-faint outline-none ring-1 ring-line ring-inset focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

function NameField() {
  const { token, me } = useAuthed();
  const update = useMutation(api.profiles.update);
  const [name, setName] = useState(me.name);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const dirty = name.trim() !== me.name;
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        if (!dirty) return;
        setSaving(true);
        try {
          await update({ token, name });
          setError(null);
        } catch (err) {
          setError(errorMessage(err, "Couldn't save the name"));
        } finally {
          setSaving(false);
        }
      }}
    >
      <Field label="Name" htmlFor="name" error={error ?? undefined}>
        <div className="flex gap-2">
          <input
            id="name"
            value={name}
            maxLength={24}
            autoComplete="nickname"
            onChange={(e) => setName(e.target.value)}
            className={inputClass}
          />
          {dirty && (
            <Button type="submit" variant="primary" className="h-12" loading={saving}>
              Save
            </Button>
          )}
        </div>
      </Field>
    </form>
  );
}

function PasswordForm() {
  const { token } = useAuthed();
  const change = useMutation(api.profiles.changePassword);
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [errors, setErrors] = useState<{ current?: string; next?: string }>({});
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setErrors({});
  }, [current, next]);

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!current) return setErrors({ current: "Enter your current password" });
        if (next.length < 6) return setErrors({ next: "Use at least 6 characters" });
        setSaving(true);
        try {
          const result = await change({ token, current, next });
          if (result.ok) {
            setCurrent("");
            setNext("");
            toast("Password changed. Other devices were signed out.");
          } else setErrors({ [result.field]: result.message });
        } finally {
          setSaving(false);
        }
      }}
    >
      <input type="text" autoComplete="username" className="hidden" readOnly value="" aria-hidden tabIndex={-1} />
      <Field label="Current password" htmlFor="current" error={errors.current ?? null}>
        <input
          id="current"
          type="password"
          autoComplete="current-password"
          value={current}
          onChange={(e) => setCurrent(e.target.value)}
          className={inputClass}
        />
      </Field>
      <Field label="New password" htmlFor="next" error={errors.next ?? null}>
        <input
          id="next"
          type="password"
          autoComplete="new-password"
          value={next}
          onChange={(e) => setNext(e.target.value)}
          className={inputClass}
        />
      </Field>
      <div>
        <Button type="submit" loading={saving}>
          Change password
        </Button>
      </div>
    </form>
  );
}

function Select({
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
    <select id={id} value={value} onChange={(e) => onChange(e.target.value)} className={cx(inputClass, "appearance-auto")}>
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

function Toggle({ checked, onChange }: { checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <span className="relative inline-flex shrink-0">
      <input
        type="checkbox"
        role="switch"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="peer absolute inset-0 cursor-pointer opacity-0"
      />
      <span
        aria-hidden
        className={cx(
          "h-7 w-12 rounded-full transition-colors duration-150 peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-accent",
          checked ? "bg-accent" : "bg-white/15",
        )}
      />
      <span
        aria-hidden
        className={cx(
          "pointer-events-none absolute top-1 left-1 size-5 rounded-full bg-white shadow-raised transition-transform duration-200 ease-snappy",
          checked && "translate-x-5",
        )}
      />
    </span>
  );
}
