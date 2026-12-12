// The phone remote's data: this profile's TVs (convex/screens.ts) and sending them a press.
import { useEffect, useState } from "react";
import { useMutation } from "convex/react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import { api } from "../../../convex/_generated/api";
import type { Doc, Id } from "../../../convex/_generated/dataModel";
import { useSession } from "../../data/session";
import { tv } from "../../ui/tv";

export type ScreenCommand = Doc<"screens">["commands"][number]["command"];
export type Screen = { _id: Id<"screens">; name: string; lastSeen: number; state: Doc<"screens">["state"] };

/** A TV reports every minute while it's on (HEARTBEAT_MS in convex/screens.ts); two missed reports and it's off. */
const ON_WITHIN_MS = 2 * 60_000 + 15_000;

/** This profile's TVs that are on now, the most recently heard first. None on a TV itself. */
export function useScreens(): Screen[] | undefined {
  const { token } = useSession();
  const all = useQuery(api.screens.mine, token && !tv ? { token } : "skip");
  const now = useNow(15_000);
  if (tv) return [];
  return all?.filter((s) => now - s.lastSeen < ON_WITHIN_MS).sort((a, b) => b.lastSeen - a.lastSeen);
}

export function useSendToScreen() {
  const { token } = useSession();
  const send = useMutation(api.screens.send);
  return (screenId: Id<"screens">, command: ScreenCommand) => (token ? send({ token, screenId, command }) : Promise.resolve(null));
}

/** Keep the phone pointed at the same TV even as another TV reports playback. */
export function useTargetScreen() {
  const screens = useScreens();
  const { me } = useSession();
  const key = "krida.target." + me?._id;
  const [chosen, setChosen] = useState(() => sessionStorage.getItem(key));
  const screen = chosen ? screens?.find((s) => s._id === chosen) : screens?.length === 1 ? screens[0] : undefined;
  const choose = (id: string) => {
    sessionStorage.setItem(key, id);
    setChosen(id);
  };
  return { screen, screens, choose };
}

function useNow(every: number) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), every);
    return () => clearInterval(timer);
  }, [every]);
  return now;
}
