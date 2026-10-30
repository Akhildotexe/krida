import { useEffect, useRef, useState } from "react";
import { useMutation } from "convex/react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import { ConvexError } from "convex/values";
import { ArrowRightIcon, ArrowLeftIcon } from "@phosphor-icons/react";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { useSession } from "../../data/session";
import { Avatar, Button, cx, IconButton, Spinner } from "../../ui/ui";
import { Wordmark } from "../../ui/wordmark";
import { isPreviewBuild, onProduction, switchBackend } from "../../data/backend";

export function ProfileGate() {
  const profiles = useQuery(api.profiles.list)?.filter((p) => !p.temporary);
  const [selected, setSelected] = useState<Id<"profiles"> | null>(null);
  const profile = profiles?.find((p) => p._id === selected);

  return (
    <main className="relative grid min-h-dvh place-items-center overflow-hidden px-6 py-16">
      <Glow hue={profile?.hue} />
      <div className="relative flex w-full max-w-md flex-col items-center gap-12">
        <Wordmark className="text-display" />
        {profiles === undefined ? (
          <Spinner className="text-fg-faint" />
        ) : profile ? (
          <PasswordStep key={profile._id} profile={profile} onBack={() => setSelected(null)} />
        ) : (
          <div className="flex flex-col items-center gap-8">
            <h1 className="text-title font-medium text-fg-muted">Who’s watching?</h1>
            <ul className="flex flex-wrap justify-center gap-8">
              {profiles.map((p, i) => (
                <li key={p._id} className="rise-in" style={{ ["--i" as string]: i }}>
                  <button
                    onClick={() => setSelected(p._id)}
                    className="group press flex flex-col items-center gap-3 rounded-sheet p-2"
                  >
                    <Avatar
                      name={p.name}
                      hue={p.hue}
                      size={112}
                      className="ring-0 ring-fg/80 ring-offset-4 ring-offset-page group-hover:ring-2"
                    />
                    <span className="text-subhead text-fg-muted group-hover:text-fg">{p.name}</span>
                  </button>
                </li>
              ))}
            </ul>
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

function PasswordStep({
  profile,
  onBack,
}: {
  profile: { _id: Id<"profiles">; name: string; hue: number };
  onBack: () => void;
}) {
  const { setToken } = useSession();
  const signIn = useMutation(api.profiles.signIn);
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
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
      const result = await signIn({ profileId: profile._id, password });
      if (result.ok) setToken(result.token);
      else {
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
            className="fill-primary bg-accent text-on-accent hover:bg-accent-hover"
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
