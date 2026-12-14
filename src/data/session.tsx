import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import { useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useQuery } from "convex-helpers/react/cache/hooks";
import { api } from "../../convex/_generated/api";
import { onProduction } from "./backend";
import { forgetStored } from "./stored";
import { forgetSynced } from "./sync";
import { toast } from "../ui/toast";
import { deviceToken, rememberDevice } from "./device";

// One session per backend, so switching a preview between its own data and yours keeps both signed in.
const SESSION_KEY = onProduction ? "krida.session.production" : "krida.session";
export const readSession = () => localStorage.getItem(SESSION_KEY);

/** The signed-in profile as the server sends it (profiles.me), prefs included: one shape, written in convex/schema.ts. */
export type Me = NonNullable<FunctionReturnType<typeof api.profiles.me>>;

type Session = {
  token: string | null;
  me: Me | null | undefined;
  setToken: (token: string | null) => void;
  signOut: () => Promise<void>;
  switchProfile: () => Promise<void>;
};

const SessionContext = createContext<Session | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [token, setTokenState] = useState<string | null>(readSession);
  const me = useQuery(api.profiles.me, token ? { token } : "skip");
  const signOutMutation = useMutation(api.profiles.signOut);
  const forgetDevice = useMutation(api.profiles.forgetDevice);

  const setToken = useCallback((next: string | null) => {
    if (next) localStorage.setItem(SESSION_KEY, next);
    else {
      toast.dismiss();
      localStorage.removeItem(SESSION_KEY);
      forgetStored();
      void forgetSynced();
    }
    setTokenState(next);
  }, []);

  const switchProfile = useCallback(async () => {
    const current = token;
    setToken(null);
    if (current) await signOutMutation({ token: current }).catch(() => {});
  }, [token, setToken, signOutMutation]);

  const signOut = useCallback(async () => {
    const device = deviceToken();
    rememberDevice(null);
    await Promise.all([
      switchProfile(),
      device && forgetDevice({ deviceToken: device }).catch(() => toast.error("Couldn't remove this device. Check your connection.")),
    ]);
  }, [forgetDevice, switchProfile]);

  const value = useMemo<Session>(
    () => ({ token, me: token ? me : null, setToken, signOut, switchProfile }),
    [token, me, setToken, signOut, switchProfile],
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
