import { useEffect, useRef, useState } from "react";
import { useMutation } from "convex/react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import { ConvexError } from "convex/values";
import { ArrowRightIcon, ArrowLeftIcon, BackspaceIcon, UserIcon } from "@phosphor-icons/react";
import { samsung } from "../../ui/tizen";
import { TvLauncher } from "../../ui/TvLauncher";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { useSession } from "../../data/session";
import { deviceToken, rememberDevice } from "../../data/device";
import { Avatar, Button, cx, IconButton, Spinner } from "../../ui/ui";
import { Wordmark } from "../../ui/wordmark";
import { isPreviewBuild, onProduction, switchBackend } from "../../data/backend";

export function ProfileGate() {
  const trusted = deviceToken();
  const profiles = useQuery(api.profiles.list)?.filter((p) => !p.temporary && (!p.sharedViewer || samsung || trusted));
  const signIn = useMutation(api.profiles.signIn);
  const { setToken } = useSession();
  const [notice, setNotice] = useState("");
  const busy = useRef(false);
  const openShared = async (profileId: Id<"profiles">, isGuest: boolean) => {
    if (!trusted && isGuest && samsung) return setGuest(true);
    if (!trusted) return setNotice("Use a personal profile and password once to enable one-tap access on this TV.");
    busy.current = true;
    setNotice("Opening…");
    try {
      const result = await signIn({ profileId, deviceToken: trusted, password: "" });
      if (result.ok) setToken(result.token);
      else setNotice(result.message);
    } catch (err) {
      if (err instanceof ConvexError && err.data.code === "UNTRUSTED") rememberDevice(null);
      setNotice(err instanceof ConvexError ? err.data.message : "Couldn’t open this profile. Try again.");
    } finally {
      busy.current = false;
    }
  };
  const [selected, setSelected] = useState<Id<"profiles"> | null>(null);
  const profile = profiles?.find((p) => p._id === selected);
  const [guest, setGuest] = useState(false);
  const [last, setLast] = useState(0);
  // A profile with a PIN gets the number pad in a browser that signed in with a password before. Set when the
  // person asks for the password instead, or the pad hands over with a notice of why (no longer trusted, no PIN).
  const [passwordInstead, setPasswordInstead] = useState<{ notice?: string } | null>(null);
  const pick = (id: Id<"profiles"> | null) => {
    setNotice("");
    setSelected(id);
    setPasswordInstead(null);
  };
  useEffect(() => {
    if (!samsung || guest) return;
    const back = () => {
      if (busy.current) return;
      if (selected) pick(null);
      else if (window.parent !== window) window.parent.postMessage("krida:exit", "*");
    };
    window.addEventListener("krida-back", back);
    return () => window.removeEventListener("krida-back", back);
  }, [selected, guest]);
  if (guest) return <TvLauncher onSwitch={() => setGuest(false)} />;

  return (
    <main className="relative grid min-h-dvh place-items-center overflow-hidden px-6 py-16">
      {(!samsung || profile) && <Glow hue={profile?.hue} />}
      <div className={cx("relative flex w-full flex-col items-center gap-12", samsung && !profile ? "max-w-[94vw]" : "max-w-md")}>
        <Wordmark className={samsung && !profile ? "fixed top-[4vw] left-[5vw] text-[2.5vw]" : "text-display"} />
        {profiles === undefined ? (
          <Spinner className="text-fg-faint" />
        ) : profile && profile.hasPin && !passwordInstead && deviceToken() ? (
          <PinStep key={profile._id} profile={profile} onBack={() => pick(null)} onPassword={(notice) => setPasswordInstead({ notice })} />
        ) : profile ? (
          <PasswordStep key={profile._id} profile={profile} notice={passwordInstead?.notice} onBack={() => pick(null)} />
        ) : (
          <div className={cx("flex flex-col items-center", samsung ? "gap-[5vw]" : "gap-8")}>
            <h1 className={samsung ? "text-[4.3vw] font-medium tracking-tight" : "text-title font-medium text-fg-muted"}>Who’s watching?</h1>
            <ul className={cx("flex flex-wrap justify-center gap-8", samsung && "tv-profiles")}>
              {profiles.map((p, i) => (
                <li key={p._id} className={samsung ? undefined : "rise-in"} style={{ ["--i" as string]: i }}>
                  {/* Focus rings the round avatar, in the TV's white glow, rather than the box around it. An outline, since
                      Avatar's own inline shadow hides any ring. */}
                  <button
                    autoFocus={samsung && last === i}
                    onClick={() => {
                      if (busy.current) return;
                      setLast(i);
                      if (p.sharedViewer) void openShared(p._id, p.sharedViewer === "guest");
                      else pick(p._id);
                    }}
                    className="group press flex flex-col items-center gap-3 rounded-sheet p-2 focus-visible:shadow-none focus-visible:outline-none"
                  >
                    {p.sharedViewer === "guest" ? (
                      <span className="grid size-28 place-items-center rounded-full bg-raised"><UserIcon size="1em" /></span>
                    ) : <Avatar
                      name={p.name}
                      hue={p.hue}
                      size={112}
                      className={cx(
                        "outline-0 outline-offset-4 outline-fg/80 group-hover:outline-2",
                        "group-focus-visible:outline-3 group-focus-visible:outline-fg group-focus-visible:drop-shadow-[0_0_12px_oklch(1_0_0/0.35)]",
                      )}
                    />}
                    <span className="text-subhead text-fg-muted group-hover:text-fg group-focus-visible:text-fg">{p.name}</span>
                  </button>
                </li>
              ))}
              {samsung && !profiles.some(p => p.sharedViewer === "guest") && (
                <li>
                  <button autoFocus={last === profiles.length} onClick={() => { setLast(profiles.length); setGuest(true); }}
                    className="flex flex-col items-center gap-3 rounded-sheet p-2">
                    <span className="grid size-28 place-items-center rounded-full bg-raised"><UserIcon size="1em" /></span>
                    <span className="text-subhead text-fg-muted">Guest</span>
                  </button>
                </li>
              )}
            </ul>
            {notice && <p role="status" className={cx("max-w-[45ch] text-center text-subhead text-fg-muted", samsung && "fixed bottom-[6vh]")}>{notice}</p>}
            {profiles.length === 0 && (
              <p className="max-w-[40ch] text-center text-body text-fg-muted">
                No profiles yet. They are created from the server with <code>profiles:seed</code>.
              </p>
            )}
          </div>
        )}
        {isPreviewBuild && <BackendSwitch />}
      </div>
    </main>
  );
}

/** Branch previews only: try the branch with throwaway preview profiles, or with your real account. */
function BackendSwitch() {
  return (
    <div className="flex w-full flex-col items-center gap-3 text-center">
      <div role="radiogroup" aria-label="Which account to use in this preview" className="flex rounded-full bg-surface p-1 shadow-raised">
        {(
          [
            ["preview", "Preview profiles"],
            ["production", "My real account"],
          ] as const
        ).map(([value, label]) => {
          const on = (value === "production") === onProduction;
          return (
            <button
              key={value}
              role="radio"
              aria-checked={on}
              onClick={() => !on && switchBackend(value)}
              className={cx("press h-10 rounded-full px-4 text-body font-medium", on ? "lens text-fg" : "text-fg-muted hover:text-fg")}
            >
              {label}
            </button>
          );
        })}
      </div>
      <p className="max-w-[44ch] text-caption text-fg-faint">
        {onProduction
          ? "This branch, on your real Krida: ratings, Plan to watch and what you watch are saved for real. If the branch changes the backend, use preview profiles."
          : "This branch, with its own throwaway profiles and data. Switch to try it on your real account."}
      </p>
    </div>
  );
}

type GateProfile = { _id: Id<"profiles">; name: string; hue: number };

function PasswordStep({ profile, notice, onBack }: { profile: GateProfile; notice?: string; onBack: () => void }) {
  const { setToken } = useSession();
  const signIn = useMutation(api.profiles.signIn);
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(notice ?? null);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    input.current?.focus();
  }, []);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (!password) {
      setError("Enter your password");
      input.current?.focus();
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const result = await signIn({ profileId: profile._id, password, deviceToken: deviceToken() ?? undefined });
      if (result.ok) {
        // Older backends don't send one; keep what this browser has.
        if (result.deviceToken) rememberDevice(result.deviceToken);
        setToken(result.token);
      } else {
        setError(result.message);
        setPassword("");
        input.current?.focus();
      }
    } catch (err) {
      setError(err instanceof ConvexError ? (err.data as { message: string }).message : "Couldn't sign in. Try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="rise-in flex w-full flex-col items-center gap-6">
      <div className="flex flex-col items-center gap-3">
        <Avatar name={profile.name} hue={profile.hue} size={96} />
        <h1 className="text-title font-semibold">{profile.name}</h1>
      </div>
      <div className="flex w-full max-w-xs flex-col gap-2">
        <label htmlFor="password" className="sr-only">
          Password
        </label>
        <div className="flex items-center gap-2">
          <input
            ref={input}
            id="password"
            type="password"
            name="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => {
              setPassword(e.target.value);
              if (error) setError(null);
            }}
            placeholder="Password"
            aria-invalid={!!error}
            aria-describedby="password-error"
            // The same field as Search's and Settings': it's focused on arrival, so focus lights its fill and edge
            // rather than drawing a ring. A wrong password turns the edge red until you type again.
            className={cx(
              "h-12 min-w-0 flex-1 rounded-full fill-quiet bg-white/6 px-5 text-subhead text-fg ring-1 ring-inset placeholder:text-fg-faint",
              "outline-2 outline-transparent hover:bg-white/8 focus:bg-white/8",
              error ? "ring-danger/70" : "ring-line focus:ring-white/25",
            )}
          />
          <IconButton
            type="submit"
            label="Sign in"
            size="lg"
            className="bg-accent text-on-accent hover:bg-accent-hover"
            aria-busy={busy || undefined}
          >
            {busy ? <Spinner /> : <ArrowRightIcon weight="bold" />}
          </IconButton>
        </div>
        <p id="password-error" role="alert" className="h-5 px-5 text-body text-danger">
          {error}
        </p>
      </div>
      <Button type="button" variant="ghost" icon={<ArrowLeftIcon />} onClick={onBack}>
        Switch profile
      </Button>
    </form>
  );
}

const KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "back", "0", "delete"] as const;

/**
 * A 4-digit PIN on a number pad, made for a TV remote: the arrows move between keys, OK presses one, and the
 * remote's (or a keyboard's) digit keys type. It signs in on the fourth digit; a wrong PIN shakes the dots.
 */
function PinStep({ profile, onBack, onPassword }: { profile: GateProfile; onBack: () => void; onPassword: (notice?: string) => void }) {
  const { setToken } = useSession();
  const signIn = useMutation(api.profiles.signInWithPin);
  const [digits, setDigits] = useState("");
  const [error, setError] = useState<string | null>(null);
  // Bumped on each wrong PIN, so the shake plays again.
  const [shakes, setShakes] = useState(0);
  const [busy, setBusy] = useState(false);
  // Read by the key handler between renders: two digits in one frame must both count.
  const typed = useRef("");
  const checking = useRef(false);
  const firstKey = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    firstKey.current?.focus();
  }, []);

  const set = (next: string) => {
    typed.current = next;
    setDigits(next);
  };

  const submit = async (pin: string) => {
    const device = deviceToken();
    if (!device) return onPassword();
    checking.current = true;
    setBusy(true);
    try {
      const result = await signIn({ profileId: profile._id, pin, deviceToken: device });
      if (result.ok) return setToken(result.token);
      setError(result.message);
      setShakes((n) => n + 1);
    } catch (err) {
      const data = err instanceof ConvexError ? (err.data as { code: string; message: string }) : null;
      if (data?.code === "UNTRUSTED") rememberDevice(null);
      if (data?.code === "UNTRUSTED" || data?.code === "NO_PIN") return onPassword(data.message);
      setError(data?.message ?? "Couldn't sign in. Try again.");
      setShakes((n) => n + 1);
    } finally {
      checking.current = false;
      setBusy(false);
    }
    set("");
  };

  const press = (key: (typeof KEYS)[number]) => {
    if (key === "back") return onBack();
    if (checking.current) return;
    if (key === "delete") return set(typed.current.slice(0, -1));
    if (typed.current.length >= 4) return;
    const next = typed.current + key;
    set(next);
    setError(null);
    if (next.length === 4) void submit(next);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (/^[0-9]$/.test(e.key)) press(e.key as (typeof KEYS)[number]);
      else if (e.key === "Backspace") press("delete");
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  return (
    <div className="rise-in flex w-full flex-col items-center gap-8 sm:flex-row sm:justify-center sm:gap-14">
      <div className="flex flex-col items-center gap-5">
        <div className="flex flex-col items-center gap-3">
          <Avatar name={profile.name} hue={profile.hue} size={96} />
          <h1 className="text-title font-semibold">{profile.name}</h1>
        </div>
        <div key={shakes} aria-hidden className={cx("flex gap-4", shakes > 0 && "shake")}>
          {[0, 1, 2, 3].map((i) => (
            <span
              key={i}
              className={cx(
                "size-3.5 rounded-full transition-colors duration-100",
                i < digits.length ? "bg-fg" : error ? "ring-2 ring-danger/70 ring-inset" : "ring-2 ring-fg-faint ring-inset",
              )}
            />
          ))}
        </div>
        <p role="alert" className="min-h-5 max-w-[26ch] text-center text-body text-danger">
          {error ?? <span className="text-fg-faint">{busy ? "Signing in…" : "Enter your PIN"}</span>}
        </p>
        <Button type="button" variant="ghost" onClick={() => onPassword()}>
          Use password
        </Button>
      </div>
      <div role="group" aria-label="PIN pad" aria-busy={busy || undefined} className="grid grid-cols-3 gap-3">
        {KEYS.map((key) => (
          <button
            key={key}
            ref={key === "1" ? firstKey : undefined}
            type="button"
            onClick={() => press(key)}
            aria-label={key === "back" ? "Switch profile" : key === "delete" ? "Delete" : undefined}
            className={cx(
              "press grid size-16 place-items-center rounded-full",
              key === "back" || key === "delete"
                ? "fill-hover text-[24px] text-fg-muted hover:bg-white/8 hover:text-fg"
                : "fill-quiet bg-white/6 font-display text-title font-medium text-fg tabular-nums",
            )}
          >
            {key === "back" ? <ArrowLeftIcon /> : key === "delete" ? <BackspaceIcon /> : key}
          </button>
        ))}
      </div>
    </div>
  );
}

/** A soft wash of light behind the gate: neutral until a profile is chosen, then that profile's color. */
function Glow({ hue }: { hue?: number }) {
  return (
    <div
      aria-hidden
      className="pointer-events-none absolute inset-0 transition-[background] duration-500"
      style={{
        background: `radial-gradient(60% 50% at 50% 0%, ${hue === undefined ? "oklch(0.4 0.01 60 / 0.3)" : `oklch(0.4 0.08 ${hue} / 0.35)`}, transparent 70%)`,
      }}
    />
  );
}
