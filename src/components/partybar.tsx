import { createContext, useCallback, useContext, useState, type ReactNode } from "react";
import { useNavigate } from "react-router";
import { useMutation } from "convex/react";
import { AnimatePresence, motion } from "motion/react";
import { toast } from "sonner";
import { SignOutIcon, UsersThreeIcon } from "@phosphor-icons/react";
import { api } from "../../convex/_generated/api";
import { useAuthed } from "../lib/session";
import { useParty } from "../lib/party";
import { useStartParty, type Media } from "../lib/play";
import { mediaLabel, useNow } from "../party/shared";
import { StartPartySheet } from "./together";
import { Avatar, Button, cx, IconButton } from "./ui";

type Ctx = { openStartParty: (media?: Media, startAt?: number) => void };
const PartyUIContext = createContext<Ctx | null>(null);

/** Owns the "Start a watch party" sheet so any button in the app can open it. */
export function PartyUIProvider({ children }: { children: ReactNode }) {
  const start = useStartParty();
  const [state, setState] = useState<{ open: boolean; media?: Media; startAt?: number }>({ open: false });
  const openStartParty = useCallback((media?: Media, startAt?: number) => setState({ open: true, media, startAt }), []);
  return (
    <PartyUIContext.Provider value={{ openStartParty }}>
      {children}
      <StartPartySheet
        open={state.open}
        media={state.media}
        onClose={() => setState((s) => ({ ...s, open: false }))}
        onStart={(inviteIds) => start(inviteIds, state.media, state.startAt)}
      />
    </PartyUIContext.Provider>
  );
}

export function useOpenStartParty() {
  const ctx = useContext(PartyUIContext);
  if (!ctx) throw new Error("useOpenStartParty outside PartyUIProvider");
  return ctx.openStartParty;
}

/** Go to your party, or start one. */
export function usePartyEntry() {
  const party = useParty();
  const navigate = useNavigate();
  const openStartParty = useOpenStartParty();
  return () => (party ? navigate(`/watch/${party._id}`) : openStartParty());
}

/** Follows you while you browse, so the party is always one tap away. */
export function PartyBar() {
  const party = useParty();
  const { token } = useAuthed();
  const navigate = useNavigate();
  const leave = useMutation(api.rooms.leave);
  const join = useMutation(api.rooms.join);
  const now = useNow(10_000);

  const others = party?.members.filter((m) => !m.isMe) ?? [];
  const here = others.filter((m) => now - m.lastSeenAt < 40_000);
  const status = !party
    ? ""
    : party.media && party.status !== "idle"
      ? `${party.playing ? "Watching" : "Paused on"} ${mediaLabel(party.media)}`
      : "Picking something to watch";
  const who = here.length
    ? `With ${here.map((m) => m.name).join(" and ")}`
    : others.length
      ? `${others.map((m) => m.name).join(" and ")} stepped away`
      : "Just you so far";

  return (
    <AnimatePresence>
      {party && (
        <motion.div
          key={party._id}
          initial={{ opacity: 0, y: 12, scale: 0.98 }}
          animate={{ opacity: 1, y: 0, scale: 1, transition: { duration: 0.24, ease: [0.23, 1, 0.32, 1] } }}
          exit={{ opacity: 0, transition: { duration: 0.12, ease: "easeIn" } }}
          className={cx(
            "fixed inset-x-3 z-30 mx-auto flex max-w-[520px] items-center gap-3 rounded-full bg-overlay/95 py-2 pr-2 pl-3 shadow-overlay backdrop-blur-xl",
            "bottom-[calc(56px+env(safe-area-inset-bottom)+12px)] md:bottom-6",
          )}
          role="region"
          aria-label="Your watch party"
        >
          <button
            onClick={() => navigate(`/watch/${party._id}`)}
            className="flex min-w-0 flex-1 items-center gap-3 rounded-full text-left"
          >
            <span className="flex shrink-0 -space-x-2">
              {party.members.slice(0, 3).map((m) => (
                <Avatar key={m._id} name={m.name} hue={m.hue} size={28} ring className="ring-overlay" />
              ))}
            </span>
            <span className="min-w-0">
              <span className="block truncate text-body font-medium">{status}</span>
              <span className="block truncate text-caption text-fg-faint">{who}</span>
            </span>
          </button>
          <Button variant="primary" className="h-9 px-4" icon={<UsersThreeIcon weight="bold" />} onClick={() => navigate(`/watch/${party._id}`)}>
            Open
          </Button>
          <IconButton
            label="Leave party"
            size="sm"
            className="text-fg-muted"
            onClick={async () => {
              const roomId = party._id;
              await leave({ token, roomId, announce: true });
              toast("You left the party", {
                duration: 6000,
                action: { label: "Undo", onClick: () => void join({ token, roomId }) },
              });
            }}
          >
            <SignOutIcon />
          </IconButton>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
