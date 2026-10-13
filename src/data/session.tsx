import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import { useMutation } from "convex/react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { onProduction } from "./backend";
import { forgetStored } from "./stored";
import { forgetSynced } from "./sync";

// One session per backend, so switching a preview between its own data and yours keeps both signed in.
export const SESSION_KEY = onProduction ? "krida.session.production" : "krida.session";

export type Me = {
  _id: Id<"profiles">;
  name: string;
  hue: number;
  temporary?: boolean;
  prefs: {
    audioLang: string;
    subLang?: string;
    sounds: boolean;
    hiddenRows?: string[];
    rowOrder?: string[];
    // Automatic playback. Unset means on.
    skipIntro?: boolean;
    skipRecap?: boolean;
    autoNext?: boolean;
    // Muted trailers on Home. Unset means on.
    trailers?: boolean;
    // Private mode: the others don't see what this profile watches.
    private?: boolean;
  };
};

type Session = {
  token: string | null;
  me: Me | null | undefined;
  setToken: (token: string | null) => void;
  signOut: () => Promise<void>;
};

const SessionContext = createContext<Session | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [token, setTokenState] = useState<string | null>(() => localStorage.getItem(SESSION_KEY));
  const me = useQuery(api.profiles.me, token ? { token } : "skip");
  const signOutMutation = useMutation(api.profiles.signOut);

  const setToken = useCallback((next: string | null) => {
    if (next) localStorage.setItem(SESSION_KEY, next);
    else {
      localStorage.removeItem(SESSION_KEY);
      forgetStored();
      void forgetSynced();
    }
    setTokenState(next);
  }, []);

  const signOut = useCallback(async () => {
    const current = token;
    setToken(null);
    if (current) await signOutMutation({ token: current }).catch(() => {});
  }, [token, setToken, signOutMutation]);

  const value = useMemo<Session>(
    () => ({ token, me: token ? (me as Me | null | undefined) : null, setToken, signOut }),
    [token, me, setToken, signOut],
  );
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession() {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error("useSession outside SessionProvider");
  return ctx;
}

/** For screens behind the profile gate: the token is always present there. */
export function useAuthed() {
  const { token, me } = useSession();
  if (!token || !me) throw new Error("useAuthed outside the profile gate");
  return { token, me };
}
