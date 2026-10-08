import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router";
import { useQuery } from "convex-helpers/react/cache/hooks";
import { AnimatePresence, motion } from "motion/react";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { useAuthed } from "../lib/session";
import { useParty } from "../lib/party";
import { usePartyPanel } from "../components/partyEntry";
import { cx } from "../components/ui";
import { BrowsePanel, useUnread } from "./panels";
import { ArrivalBanner, useEventToasts, useJoinMoments } from "./moments";
import { useReactionSounds } from "./soundboard";
import { ONLINE_MS, useNow, type RoomData } from "./shared";

function useMedia(query: string) {
  const [matches, setMatches] = useState(() => matchMedia(query).matches);
  useEffect(() => {
    const list = matchMedia(query);
    const onChange = () => setMatches(list.matches);
    list.addEventListener("change", onChange);
    return () => list.removeEventListener("change", onChange);
  }, [query]);
  return matches;
}

/**
 * Your party while you browse. On wide screens it sits beside the page, which makes room for it; on
 * smaller ones it opens over the page (a sheet on phones). Picking happens out here: when the party
 * starts something, everyone who was picking goes to the player together.
 */
export function PartyDock() {
  const party = useParty();
  if (!party) return null;
  return <Dock key={party._id} roomId={party._id} />;
}

function Dock({ roomId }: { roomId: Id<"rooms"> }) {
  const { token } = useAuthed();
  const room = useQuery(api.rooms.get, { token, roomId });
  if (!room || room.closedAt) return null;
  return <DockFor room={room} />;
}

function DockFor({ room }: { room: RoomData }) {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [open, setOpen] = usePartyPanel();
  const docked = useMedia("(min-width: 64rem)");
  const wide = useMedia("(min-width: 48rem)");
  // Following a title or navigation link should reveal that page on small screens.
  const previousPath = useRef(pathname);
  useEffect(() => {
    if (previousPath.current !== pathname && !docked) setOpen(false);
    previousPath.current = pathname;
  }, [pathname, docked, setOpen]);
  const now = useNow();
  const online = room.members.filter((m) => m.isMe || now - m.lastSeenAt < ONLINE_MS);
  const arrival = useJoinMoments(online);
  useEventToasts(room, open);
  // The header pill and the Party tab show the count; the blip plays from here, once.
  useUnread(room._id, open, true);
  useReactionSounds(room._id);

  // The party picked something: everyone who was picking with it goes to the player. Switching
  // titles mid-watch doesn't pull back someone who stepped out. Back to picking opens the panel.
  const was = useRef(room.status);
  useEffect(() => {
    const before = was.current;
    was.current = room.status;
    const target = `/watch/${room._id}`;
    if (before === "idle" && room.status !== "idle" && room.media && pathname !== target) navigate(target);
    if (before !== "idle" && room.status === "idle") setOpen(true);
  }, [room.status, room.media, room._id, pathname, navigate, setOpen]);

  // "Starting in 3" is a chance to say no, so it shouldn't happen behind a closed panel.
  useEffect(() => {
    if (room.starting) setOpen(true);
  }, [room.starting?.at]); // eslint-disable-line react-hooks/exhaustive-deps

  // Docked, the page makes room (and the toasts move over); overlaid, Escape closes it.
  useEffect(() => {
    if (!open || !docked) return;
    document.documentElement.dataset.dock = "";
    return () => {
      delete document.documentElement.dataset.dock;
    };
  }, [open, docked]);
  useEffect(() => {
    if (!open || docked) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !document.querySelector("dialog[open]")) setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, docked, setOpen]);

  const close = () => setOpen(false);
  const from = wide ? { x: 24, y: 0 } : { x: 0, y: 24 };
  return (
    <>
      <AnimatePresence>
        {open && !docked && (
          <motion.button
            key="scrim"
            aria-label="Close party"
            tabIndex={-1}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1, transition: { duration: 0.2 } }}
            exit={{ opacity: 0, transition: { duration: 0.12 } }}
            onClick={close}
            className="fixed inset-0 z-30 cursor-default bg-black/40 md:z-50"
          />
        )}
        {open && (
          <motion.aside
            key="panel"
            id="party-panel"
            aria-label="Party"
            initial={{ opacity: 0, ...from }}
            animate={{ opacity: 1, x: 0, y: 0, transition: { duration: 0.24, ease: [0.23, 1, 0.32, 1] } }}
            exit={{ opacity: 0, x: from.x / 2, y: from.y / 2, transition: { duration: 0.12, ease: "easeIn" } }}
            className={cx(
              "fixed z-30 flex flex-col overflow-hidden bg-surface",
              // Phones: a sheet above the tab bar.
              "inset-x-0 bottom-[calc(56px+env(safe-area-inset-bottom))] h-[min(640px,calc(100dvh-136px))] rounded-t-sheet shadow-overlay",
              // Tablets: a drawer over the page, the full height of the window.
              "md:inset-x-auto md:inset-y-0 md:right-0 md:z-50 md:h-auto md:w-[384px] md:rounded-none",
              // Desktops: a column beside the page (and the top nav), with a hairline between them.
              "lg:z-30 lg:shadow-[inset_1px_0_0_var(--color-line)]",
            )}
          >
            <BrowsePanel room={room} online={online} onClose={close} />
          </motion.aside>
        )}
      </AnimatePresence>
      <ArrivalBanner name={arrival} className="fixed top-20" />
    </>
  );
}
