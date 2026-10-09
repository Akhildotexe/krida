import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { useNavigate } from "react-router";
import { useConvex, useMutation } from "convex/react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import { toast } from "sonner";
import { PopcornIcon } from "@phosphor-icons/react";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { useAuthed } from "../lib/session";
import { useParty, type MyParty } from "../lib/party";
import { errorMessage, useStartParty, type Media } from "../lib/play";
import { useNow } from "../party/shared";
import { useUnread } from "../party/panels";
import { StartPartySheet } from "./together";
import { Avatar, cx } from "./ui";

type Ctx = {
  openStartParty: (media?: Media, startAt?: number) => void;
  panelOpen: boolean;
  setPanelOpen: (open: boolean | ((open: boolean) => boolean)) => void;
};
const PartyUIContext = createContext<Ctx | null>(null);

// The panel stays as you left it across a refresh.
const PANEL_KEY = "krida.partyPanel";

/** Owns the "Start a watch party" sheet and the Party panel, so any part of the app can open them. */
export function PartyUIProvider({ children }: { children: ReactNode }) {
  const start = useStartParty();
  const [state, setState] = useState<{ open: boolean; media?: Media; startAt?: number }>({ open: false });
  const [panelOpen, setPanelOpen] = useState(() => sessionStorage.getItem(PANEL_KEY) === "open");
  useEffect(() => {
    sessionStorage.setItem(PANEL_KEY, panelOpen ? "open" : "closed");
  }, [panelOpen]);
  const openStartParty = useCallback((media?: Media, startAt?: number) => setState({ open: true, media, startAt }), []);
  return (
    <PartyUIContext.Provider value={{ openStartParty, panelOpen, setPanelOpen }}>
      {children}
      <StartPartySheet
        open={state.open}
        media={state.media}
        onClose={() => setState((s) => ({ ...s, open: false }))}
        onStart={async (inviteIds) => {
          const roomId = await start(inviteIds, state.media, state.startAt);
          if (roomId && !state.media) setPanelOpen(true);
        }}
      />
    </PartyUIContext.Provider>
  );
}

function usePartyUI() {
  const ctx = useContext(PartyUIContext);
  if (!ctx) throw new Error("Party UI used outside PartyUIProvider");
  return ctx;
}

export function useOpenStartParty() {
  return usePartyUI().openStartParty;
}

/** Whether the Party panel is showing beside the page (or over it, on smaller screens). */
export function usePartyPanel() {
  const { panelOpen, setPanelOpen } = usePartyUI();
  return [panelOpen, setPanelOpen] as const;
}

/**
 * Into a party from an invite or the header: a party that's still picking is picked from right
 * here, with the panel open; one that's already watching opens the player.
 */
export function useEnterParty() {
  const { token } = useAuthed();
  const convex = useConvex();
  const navigate = useNavigate();
  const join = useMutation(api.rooms.join);
  const { setPanelOpen } = usePartyUI();
  return useCallback(
    async (roomId: Id<"rooms">) => {
      try {
        await join({ token, roomId });
        const room = await convex.query(api.rooms.get, { token, roomId });
        if (room && room.kind === "party" && room.status === "idle") setPanelOpen(true);
        else navigate(`/watch/${roomId}`);
      } catch (error) {
        toast.error(errorMessage(error, "Couldn't join this party"));
      }
    },
    [token, convex, join, navigate, setPanelOpen],
  );
}

type Profile = { _id: string; name: string; hue: number };
type LiveRoom = NonNullable<ReturnType<typeof useLiveRooms>>[number];

export type PartyEntry =
  | { kind: "mine"; party: MyParty }
  | { kind: "theirs"; room: LiveRoom }
  | { kind: "none"; others: Profile[] };

function useLiveRooms() {
  const { token } = useAuthed();
  const live = useQuery(api.rooms.live, { token });
  // Presence is a heartbeat, so "here" is judged on this clock rather than by the server.
  const now = useNow(10_000);
  return live
    ?.map((r) => ({ ...r, members: r.members.filter((m) => now - m.lastSeenAt < 60_000) }))
    .filter((r) => r.members.length > 0);
}

/**
 * The party, from anywhere: back to yours, into your friend's, or a new one with them. The header
 * button and the Party tab both read this, so they always agree.
 */
export function usePartyEntry() {
  const { me } = useAuthed();
  const party = useParty();
  const live = useLiveRooms();
  const profiles = useQuery(api.profiles.list);
  const start = useStartParty();
  const enter = useEnterParty();
  const { openStartParty, panelOpen, setPanelOpen } = usePartyUI();
  const others = (profiles ?? []).filter((p) => !p.temporary && p._id !== me._id);

  const entry: PartyEntry = party
    ? { kind: "mine", party }
    : live?.[0]
      ? { kind: "theirs", room: live[0] }
      : { kind: "none", others };

  const go = () => {
    // Your own party lives in the panel, wherever you are.
    if (entry.kind === "mine") setPanelOpen((o) => !o);
    else if (entry.kind === "theirs") void enter(entry.room._id);
    // With one friend there's nobody to choose: start and invite them.
    else if (others.length === 1)
      void start([others[0]._id]).then((roomId) => {
        if (roomId) setPanelOpen(true);
      });
    else openStartParty();
  };
  const unread = useUnread(party?._id, panelOpen);
  return { entry, go, panelOpen, unread, loading: party === undefined };
}

function whatLabel(media?: { name: string } | null) {
  return media ? media.name : "picking";
}

/**
 * The dock's party button: your party (it opens and closes the panel), your friend's, or a new one.
 * Compact (the dock folded while you scroll), only the faces or the icon show.
 */
export function PartyNavButton({ compact = false }: { compact?: boolean }) {
  const { entry, go, panelOpen, unread, loading } = usePartyEntry();
  if (loading) return null;
  const base = cx(
    // Below 1024px, or below 1280px beside the docked Party panel, only the faces or icon show, so the dock fits.
    // 9px around a 28px face: folded, one face is a 46px circle like the dock's other places.
    "press relative flex h-[46px] max-w-[min(320px,30vw)] min-w-0 items-center rounded-full pl-[9px] text-body font-medium text-fg",
    compact ? "pr-[9px]" : "max-lg:pr-[9px] lg:pr-4 [html[data-dock]_&]:max-xl:pr-[9px]",
  );
  const label = (children: ReactNode) => (
    <span className="fold max-lg:hidden [html[data-dock]_&]:max-xl:hidden" data-folded={compact || undefined}>
      <span>
        <span className="block truncate pl-2">{children}</span>
      </span>
    </span>
  );

  if (entry.kind === "mine") {
    const { party } = entry;
    const news = unread > 0 && !panelOpen;
    // Your own face is already at the end of the dock; beside it, it would read as two of you.
    const others = party.members.filter((m) => !m.isMe);
    return (
      <button
        onClick={go}
        // The dock's lens sits here while the panel is open.
        data-lens="party"
        className={cx(base, !panelOpen && "hover:bg-white/8")}
        aria-expanded={panelOpen}
        aria-controls="party-panel"
        aria-label={`Party, ${whatLabel(party.media)}${news ? `, ${unread} new message${unread === 1 ? "" : "s"}` : ""}`}
      >
        {others.length ? (
          <span className="flex shrink-0 -space-x-2">
            {others.slice(0, 3).map((m) => (
              <Avatar key={m._id} name={m.name} hue={m.hue} size={28} className="ring-2 ring-black/30" />
            ))}
          </span>
        ) : (
          // Waiting for the others to join.
          <PopcornIcon aria-hidden weight="fill" className="mx-1 shrink-0 text-[20px]" />
        )}
        {label(<>Party <span className="text-fg-muted">· {whatLabel(party.media)}</span></>)}
        {news && <span aria-hidden className="absolute -top-0.5 -right-0.5 size-3 rounded-full bg-accent ring-2 ring-page" />}
      </button>
    );
  }
  if (entry.kind === "theirs") {
    const { room } = entry;
    const names = room.members.map((m) => m.name).join(" and ");
    const what = room.media ? `is watching ${room.media.name}` : "is in a party";
    return (
      <button onClick={go} aria-label={`${names} ${what}. Join`} className={cx(base, "pr-[7px]! hover:bg-white/8")}>
        <Avatar name={room.members[0].name} hue={room.members[0].hue} size={28} className="ring-2 ring-success" />
        {label(<>{names} <span className="text-fg-muted">{what}</span></>)}
        <span className="ml-2 grid h-8 shrink-0 place-items-center rounded-full bg-accent px-3 text-on-accent">Join</span>
      </button>
    );
  }
  const friend = entry.others.length === 1 ? entry.others[0] : undefined;
  // Nobody's here yet, so no face: beside your own avatar, theirs read as a second you.
  return (
    <button
      onClick={go}
      aria-label={friend ? `Watch with ${friend.name}` : "Watch together"}
      className={cx(base, "pl-[13px]! text-fg-muted hover:bg-white/8 hover:text-fg", compact ? "pr-[13px]!" : "max-lg:pr-[13px]! [html[data-dock]_&]:max-xl:pr-[13px]!")}
    >
      <PopcornIcon aria-hidden className="shrink-0 text-[20px]" />
      {label(friend ? `Watch with ${friend.name}` : "Watch together")}
    </button>
  );
}
