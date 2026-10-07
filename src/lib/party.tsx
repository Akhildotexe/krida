import { createContext, useContext, useEffect, type ReactNode } from "react";
import { useLocation } from "react-router";
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "../../convex/_generated/api";
import { useAuthed } from "./session";

export type MyParty = NonNullable<FunctionReturnType<typeof api.rooms.mine>>;

const PartyContext = createContext<MyParty | null | undefined>(undefined);

/**
 * The party you're in follows you around the app. While you browse, a slower heartbeat keeps you
 * "in the party" without counting you as watching.
 */
export function PartyProvider({ children }: { children: ReactNode }) {
  const { token } = useAuthed();
  const party = useQuery(api.rooms.mine, { token });
  const heartbeat = useMutation(api.rooms.heartbeat);
  const { pathname } = useLocation();
  const onPartyPage = !!party && pathname === `/watch/${party._id}`;

  useEffect(() => {
    if (!party || onPartyPage) return;
    const beat = () => void heartbeat({ token, roomId: party._id, watching: false }).catch(() => {});
    beat();
    const id = setInterval(beat, 10_000);
    return () => clearInterval(id);
  }, [party?._id, onPartyPage, heartbeat, token]); // eslint-disable-line react-hooks/exhaustive-deps

  return <PartyContext.Provider value={party}>{children}</PartyContext.Provider>;
}

/** The party you're in: undefined while loading, null when you're not in one. */
export function useParty() {
  return useContext(PartyContext);
}
