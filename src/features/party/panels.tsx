import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router";
import { useMutation } from "convex/react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import { AnimatePresence, motion } from "motion/react";
import { toast } from "sonner";
import {
  ArrowLeftIcon,
  CaretDownIcon,
  ChatTextIcon,
  CheckIcon,
  DotsThreeIcon,
  EyeIcon,
  HandPalmIcon,
  HandPointingIcon,
  InfoIcon,
  LinkIcon,
  ListNumbersIcon,
  PaperPlaneRightIcon,
  PlayIcon,
  PopcornIcon,
  QueueIcon,
  RepeatIcon,
  SignInIcon,
  SignOutIcon,
  SmileyIcon,
  SquaresFourIcon,
  StopCircleIcon,
  UserPlusIcon,
  XIcon,
} from "@phosphor-icons/react";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { useAuthed } from "../../lib/session";
import { art, episodeTitle, getMeta, nextEpisode, useAsync, type Video } from "../../lib/cinemeta";
import { episodeLabel, timeLeft } from "../../lib/format";
import { errorMessage, mediaFor, type Media } from "../../lib/play";
import { playAdd, playMessage, playRemove, playSend } from "../../lib/sound";
import { Art } from "../../components/artwork";
import { Avatar, Button, cx, IconButton, Spinner } from "../../components/ui";
import { mediaLabel, useServerNow, type Member, type RoomData, type Suggestion } from "./shared";
import { presenceLine, type Presence } from "./presence";
import { buildTimeline, timeLabel, type Activity, type ActivityKind, type TimelineItem } from "./timeline";
import { ReactionPicker } from "./soundboard";
import { TemporaryProfile } from "./TemporaryProfile";

/** Both side panels share one width, so the player makes room for them the same way. */
export const PANEL_WIDTH = "md:w-[372px]";

/** Header buttons: 32px for a mouse, 44px under a finger. */
const HEADER_ICON = "text-fg-muted pointer-coarse:size-11";

// ---------------------------------------------------------------------------------------------
// Small shared pieces

/**
 * Chat from other people since the panel was last open. Only one caller per screen passes `sound`,
 * so a message blips once however many places show the count.
 */
export function useUnread(roomId: Id<"rooms"> | undefined, open: boolean, sound = false) {
  const { token, me } = useAuthed();
  const messages = useQuery(api.messages.list, roomId ? { token, roomId } : "skip");
  const [seenAt, setSeenAt] = useState(() => Date.now());
  useEffect(() => {
    if (open) setSeenAt(Date.now());
  }, [open, messages]);
  const heard = useRef<number | null>(null);
  useEffect(() => {
    if (!messages || !sound) return;
    const latest = messages.filter((m) => m.kind === "chat" && m.profileId !== me._id).at(-1)?.createdAt ?? 0;
    if (heard.current !== null && latest > heard.current && !open) playMessage();
    heard.current = latest;
  }, [messages, me._id, open, sound]);
  return (messages ?? []).filter((m) => m.kind === "chat" && m.profileId !== me._id && m.createdAt > seenAt).length;
}

/** Chat over the picture is a preference: some people want the picture alone. */
const OVERLAY_KEY = "krida.chatOverlay";
export function useChatOverlayPref() {
  const [on, setOn] = useState(() => localStorage.getItem(OVERLAY_KEY) !== "off");
  useEffect(() => {
    const onStorage = (e: StorageEvent) => e.key === OVERLAY_KEY && setOn(e.newValue !== "off");
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);
  const set = (value: boolean) => {
    localStorage.setItem(OVERLAY_KEY, value ? "on" : "off");
    setOn(value);
  };
  return [on, set] as const;
}

/** The party's own address, wherever in the app you copy it from. */
function partyLink(roomId: string) {
  return `${location.origin}/watch/${roomId}`;
}

/**
 * A menu that drops down from its button: focus moves in, arrows move between the options, and Escape, Tab or a
 * click outside closes it. Solid, since it opens inside the panel's glass.
 */
function Menu({ label, children }: { label: string; children: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const items = () => [...(menu.current?.querySelectorAll<HTMLButtonElement>('[role^="menuitem"]') ?? [])];
  // Choosing something hands focus back to the button, since the option it was on disappears.
  useLayoutEffect(() => {
    if (!open && menu.current?.contains(document.activeElement)) trigger.current?.focus();
  }, [open]);
  useEffect(() => {
    if (!open) return;
    items()[0]?.focus();
    const onDown = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    // Capture first, so Escape closes the menu without also closing the panel underneath.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      setOpen(false);
      trigger.current?.focus();
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [open]);
  return (
    <div
      ref={root}
      className="relative"
      onBlur={(e) => {
        // Only when focus went somewhere: Safari and Firefox on macOS don't focus a clicked button, so a click
        // inside blurs to nothing, and clicks outside are already handled on pointerdown.
        if (open && e.relatedTarget && !root.current?.contains(e.relatedTarget)) setOpen(false);
      }}
    >
      <IconButton
        ref={trigger}
        label={label}
        size="sm"
        className={cx(HEADER_ICON, open && "bg-white/10 text-fg")}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <DotsThreeIcon weight="bold" />
      </IconButton>
      <div
        ref={menu}
        role="menu"
        aria-label={label}
        data-open={open || undefined}
        onKeyDown={(e) => {
          const list = items();
          const at = list.indexOf(document.activeElement as HTMLButtonElement);
          const to =
            e.key === "ArrowDown" ? (at + 1) % list.length
            : e.key === "ArrowUp" ? (at - 1 + list.length) % list.length
            : e.key === "Home" ? 0
            : e.key === "End" ? list.length - 1
            : null;
          if (to === null) return;
          e.preventDefault();
          list[to]?.focus();
        }}
        className={cx(
          "absolute top-full right-0 z-10 mt-2 w-60 origin-top-right rounded-menu bg-overlay p-1 shadow-overlay",
          "invisible scale-95 opacity-0 transition-[opacity,scale,visibility] duration-100 ease-in",
          // Visible at once on open (only the fade and scale animate), or focus can't move in.
          "data-open:visible data-open:scale-100 data-open:opacity-100 data-open:transition-[opacity,scale] data-open:duration-200 data-open:ease-snappy",
        )}
      >
        {children(() => setOpen(false))}
      </div>
    </div>
  );
}

function MenuItem({
  icon,
  children,
  onClick,
  danger,
  checked,
}: {
  icon: ReactNode;
  children: ReactNode;
  onClick: () => void;
  danger?: boolean;
  checked?: boolean;
}) {
  return (
    <button
      role={checked === undefined ? "menuitem" : "menuitemcheckbox"}
      aria-checked={checked}
      onClick={onClick}
      className={cx(
        "flex h-10 w-full items-center gap-3 rounded-control px-3 text-left text-body text-fg-muted pointer-coarse:h-11",
        "hover:bg-white/8 hover:text-fg focus-visible:bg-white/8 focus-visible:text-fg",
        danger && "hover:text-danger focus-visible:text-danger",
      )}
    >
      <span className="text-[18px]">{icon}</span>
      <span className="flex-1">{children}</span>
      {checked && <CheckIcon weight="bold" className="text-accent" />}
    </button>
  );
}

/** Back to picking, chat over video, leave: the things you do rarely. */
function PartyMenu({ room, inPlayer }: { room: RoomData; inPlayer?: boolean }) {
  const { token } = useAuthed();
  const navigate = useNavigate();
  const leave = useMutation(api.rooms.leave);
  const stop = useMutation(api.rooms.stop);
  const [overlay, setOverlay] = useChatOverlayPref();
  return (
    <Menu label="More party options">
      {(close) => (
        <>
          {inPlayer && (
            <MenuItem icon={<ChatTextIcon />} checked={overlay} onClick={() => setOverlay(!overlay)}>
              Show chat over the video
            </MenuItem>
          )}
          {room.kind === "party" && room.status !== "idle" && (
            <MenuItem
              icon={<SquaresFourIcon />}
              onClick={() => {
                close();
                void stop({ token, roomId: room._id });
              }}
            >
              Back to picking
            </MenuItem>
          )}
          {room.kind === "party" && (
            <>
              {(inPlayer || room.status !== "idle") && <div className="my-1 h-px bg-line" />}
              <MenuItem
                icon={<SignOutIcon />}
                danger
                onClick={async () => {
                  close();
                  await leave({ token, roomId: room._id, announce: true });
                  if (inPlayer) navigate("/");
                }}
              >
                Leave party
              </MenuItem>
            </>
          )}
        </>
      )}
    </Menu>
  );
}

function CopyLinkButton({ roomId }: { roomId: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <IconButton
      size="sm"
      className={HEADER_ICON}
      label={copied ? "Link copied" : "Copy party link (opens after signing in)"}
      onClick={async () => {
        await navigator.clipboard.writeText(partyLink(roomId)).catch(() => {});
        playAdd();
        setCopied(true);
        setTimeout(() => setCopied(false), 1600);
      }}
    >
      <span className="relative grid size-[1em] place-items-center">
        <AnimatePresence mode="popLayout" initial={false}>
          <motion.span
            key={copied ? "ok" : "link"}
            initial={{ opacity: 0, scale: 0.25, filter: "blur(4px)" }}
            animate={{ opacity: 1, scale: 1, filter: "blur(0px)" }}
            exit={{ opacity: 0, scale: 0.25, filter: "blur(4px)" }}
            transition={{ type: "spring", duration: 0.3, bounce: 0 }}
            className="grid place-items-center"
          >
            {copied ? <CheckIcon weight="bold" className="text-accent" /> : <LinkIcon />}
          </motion.span>
        </AnimatePresence>
      </span>
    </IconButton>
  );
}

// ---------------------------------------------------------------------------------------------
// The Party button

/**
 * Who's here, in one button, with a dot when there's chat you haven't read. In the player's controls it's an
 * icon in the capsule's glass, not glass of its own.
 */
export function PartyButton({
  room,
  online,
  active,
  onClick,
  tone = "glass",
  className,
}: {
  room: RoomData;
  online: Member[];
  active: boolean;
  onClick: () => void;
  tone?: "glass" | "capsule";
  className?: string;
}) {
  const unread = useUnread(room._id, active, true);
  const label = unread ? `Party, ${unread} new message${unread === 1 ? "" : "s"}` : "Party";
  const dot = unread > 0 && <span className="absolute top-1 right-1 size-2.5 rounded-full bg-accent ring-2 ring-black/60" />;
  if (tone === "capsule")
    return (
      <IconButton
        label={label}
        aria-pressed={active}
        onClick={onClick}
        className={cx("relative size-11", active ? "lens" : "hover:bg-white/14", className)}
      >
        <PopcornIcon weight={active ? "fill" : "regular"} />
        {dot}
      </IconButton>
    );
  return (
    <button
      onClick={onClick}
      aria-pressed={active}
      aria-label={label}
      className={cx("press relative flex h-10 items-center gap-2 rounded-full pr-4 pl-1.5 glass", active ? "bg-white/20!" : "hover:bg-white/14!", className)}
    >
      <span className="flex -space-x-2">
        {online.slice(0, 3).map((m) => (
          <Avatar key={m._id} name={m.name} hue={m.hue} size={28} ring className="ring-black/60" />
        ))}
      </span>
      <span className="text-body font-medium">Party</span>
      {unread > 0 && <span className="absolute -top-0.5 -right-0.5 size-3 rounded-full bg-accent ring-2 ring-black" />}
    </button>
  );
}

// ---------------------------------------------------------------------------------------------
// Panels

export function SidePanel({ label, onClose, children }: { label: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // A dialog on top handles its own Escape.
      if (e.key === "Escape" && !document.querySelector("dialog[open]")) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  // Closed, focus goes back to the button that opened it, unless it has already moved on.
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    const panel = ref.current;
    return () => {
      const at = document.activeElement;
      if ((!at || at === document.body || panel?.contains(at)) && opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);
  return (
    <motion.aside
      ref={ref}
      aria-label={label}
      initial={{ opacity: 0, x: 24 }}
      animate={{ opacity: 1, x: 0, transition: { duration: 0.24, ease: [0.23, 1, 0.32, 1] } }}
      exit={{ opacity: 0, x: 12, transition: { duration: 0.12, ease: "easeIn" } }}
      className={cx(
        "absolute inset-x-3 bottom-[calc(12px+env(safe-area-inset-bottom))] z-20 flex max-h-[80dvh] flex-col overflow-hidden rounded-sheet glass-thick",
        // The same pane, width and margin as the Party panel beside the app (Dock.tsx).
        "h-[70dvh] md:inset-y-3 md:right-3 md:left-auto md:h-auto md:max-h-none",
        PANEL_WIDTH,
      )}
    >
      {children}
    </motion.aside>
  );
}

export type UpNext =
  | { kind: "next"; media: Media; addedBy: Id<"profiles"> }
  | { kind: "episode"; media: Media; thumbnail?: string }
  | { kind: "stopped"; by: Id<"profiles"> }
  | { kind: "none" };

/**
 * What comes after this: whatever someone lined up, then the next episode, unless someone said stop.
 * `stoppedNext` is what would have played, for the end card's "Play it anyway".
 */
export function useUpNext(room: RoomData) {
  const media = room.media;
  const series = useAsync(media?.type === "series" ? `meta:series:${media.imdbId}` : null, () =>
    getMeta("series", media!.imdbId),
  );
  const nextEp = series.data && media ? nextEpisode(series.data, media.videoId) : undefined;
  const autoNext = series.data && nextEp ? mediaFor(series.data, nextEp) : undefined;
  const stopped = !!media && room.stopAfter?.videoId === media.videoId;
  const upNext: UpNext = !media
    ? { kind: "none" }
    : stopped
      ? { kind: "stopped", by: room.stopAfter!.by }
      : room.next
        ? { kind: "next", media: room.next.media as Media, addedBy: room.next.addedBy }
        : autoNext
          ? { kind: "episode", media: autoNext, thumbnail: nextEp?.thumbnail }
          : { kind: "none" };
  const stoppedNext = stopped ? ((room.next?.media as Media | undefined) ?? autoNext) : undefined;
  return { upNext, stoppedNext };
}

/** Each member and what they're doing right now. */
function usePresence(room: RoomData, online: Member[]): (Presence & { hue: number })[] {
  const onlineById = new Map(online.map((m) => [m._id as string, m]));
  return room.members.map((m) => {
    const here = onlineById.get(m._id);
    const status = !here
      ? "away"
      : here.buffering
        ? "buffering"
        : here.watching
          ? room.status === "idle"
            ? "here"
            : "watching"
          : "browsing";
    return { id: m._id, name: m.name, hue: m.hue, isMe: m.isMe, status };
  });
}

/**
 * "Party", the people in it and what they're doing, then the link, the rarely used options and a
 * way to close. The title row is as tall as the top nav, so the two read as one bar.
 */
function PartyHeader({
  room,
  online,
  inPlayer,
  onClose,
}: {
  room: RoomData;
  online: Member[];
  inPlayer?: boolean;
  onClose: () => void;
}) {
  const people = usePresence(room, online);
  const line = presenceLine(people);
  return (
    <div className="flex shrink-0 flex-col gap-2 px-4 pt-3 pb-4">
      <div className="-mr-2 flex h-10 items-center gap-1">
        <h2 className="min-w-0 flex-1 text-title font-semibold">Party</h2>
        <CopyLinkButton roomId={room._id} />
        <PartyMenu room={room} inPlayer={inPlayer} />
        <IconButton label="Close" size="sm" className={HEADER_ICON} onClick={onClose}>
          <XIcon />
        </IconButton>
      </div>
      <div className="flex min-w-0 items-center gap-2.5">
        <span className="flex shrink-0 -space-x-1.5">
          {people.slice(0, 4).map((p) => (
            <span key={p.id} className={cx("relative", p.status === "away" && "opacity-50")}>
              <Avatar name={p.name} hue={p.hue} size={24} className="ring-2 ring-surface" />
              {p.status !== "away" && (
                <span
                  aria-hidden
                  className={cx(
                    "absolute -right-0.5 -bottom-0.5 size-2.5 rounded-full ring-2 ring-surface",
                    p.status === "browsing" ? "bg-fg-faint" : "bg-success",
                  )}
                />
              )}
            </span>
          ))}
        </span>
        <p className="min-w-0 flex-1 truncate text-body text-fg-muted" title={line}>
          {line}
        </p>
      </div>
    </div>
  );
}

/**
 * The top of the panel: invites, then what's on the table or what's playing and next. It scrolls on
 * its own past half the panel, so the conversation always keeps room.
 */
function PanelTop({ children }: { children: ReactNode }) {
  return (
    <div className="flex max-h-[50%] min-h-0 shrink-0 flex-col gap-4 overflow-y-auto overscroll-contain px-2 pb-4">{children}</div>
  );
}

/**
 * The party inside the player: who isn't here, what comes next, and the conversation. Episodes
 * swaps in over the chat and back.
 */
export function PartyPanel({
  room,
  online,
  upNext,
  onClose,
}: {
  room: RoomData;
  online: Member[];
  upNext: UpNext;
  onClose: () => void;
}) {
  const [view, setView] = useState<"chat" | "episodes">("chat");
  const isSeries = room.media?.type === "series";
  return (
    <SidePanel label="Party" onClose={onClose}>
      {view === "episodes" && room.media ? (
        <EpisodesView room={room} online={online} onBack={() => setView("chat")} onClose={onClose} />
      ) : (
        <>
          <PartyHeader room={room} online={online} inPlayer onClose={onClose} />
          <PanelTop>
            <Invites room={room} />
            {room.media && <NextRow room={room} upNext={upNext} onEpisodes={isSeries ? () => setView("episodes") : undefined} />}
          </PanelTop>
          <ChatBody room={room} />
        </>
      )}
    </SidePanel>
  );
}

/** The show's episodes beside the picture, from the player's Episodes button, in a party or on your own. */
export function EpisodesPanel({ room, online, onClose }: { room: RoomData; online: Member[]; onClose: () => void }) {
  return (
    <SidePanel label="Episodes" onClose={onClose}>
      <EpisodesView room={room} online={online} onClose={onClose} />
    </SidePanel>
  );
}

/**
 * The party while you browse: who's here, then what's on the table (picking) or what's playing and
 * what's next (watching), then the conversation.
 */
export function BrowsePanel({ room, online, onClose }: { room: RoomData; online: Member[]; onClose: () => void }) {
  const navigate = useNavigate();
  const { upNext } = useUpNext(room);
  const media = room.media;
  return (
    <>
      <PartyHeader room={room} online={online} onClose={onClose} />
      <PanelTop>
        <Invites room={room} />
        {room.status === "idle" || !media ? (
          <Table room={room} online={online} />
        ) : (
          <div className="flex flex-col gap-1">
            <NowRow room={room} media={media as Media} />
            <NextRow
              room={room}
              upNext={upNext}
              onEpisodes={media.type === "series" ? () => navigate(`/title/series/${media.imdbId}`) : undefined}
            />
          </div>
        )}
      </PanelTop>
      <ChatBody room={room} />
      {/* Out here there's no picture to float over, so reactions rise over the panel instead. */}
      <ReactionLayer room={room} className="right-6 bottom-24 h-48 w-20" />
    </>
  );
}

/** What the party is watching right now; the whole row is the way back to it. */
function NowRow({ room, media }: { room: RoomData; media: Media }) {
  const navigate = useNavigate();
  const now = useServerNow(1000);
  const p = room.playback;
  const position = p.playing ? p.position + (now - p.anchorAt) / 1000 : p.position;
  const duration = room.stream?.duration;
  const failed = room.status === "error";
  const ready = room.status === "ready";
  const state = failed ? "Couldn’t start" : !ready ? "Getting it ready" : p.playing ? "Playing" : "Paused";
  const detail = failed ? room.error : !ready ? room.step : duration ? timeLeft(position, duration) : undefined;
  return (
    <button
      onClick={() => navigate(`/watch/${room._id}`)}
      aria-label={`Back to the player · ${mediaLabel(media)}`}
      className="press-soft group flex w-full items-center gap-3 rounded-card p-2 text-left hover:bg-white/5"
    >
      <Thumb media={media} />
      <span className="min-w-0 flex-1">
        <span className={cx("block truncate text-caption tabular-nums", failed ? "text-danger" : "text-fg-faint")}>
          {state}
          {detail && ` · ${detail}`}
        </span>
        <span className="block truncate text-body font-medium" title={mediaLabel(media)}>
          {mediaLabel(media)}
        </span>
      </span>
      <span
        aria-hidden
        title="Back to the player"
        className="grid size-10 shrink-0 place-items-center rounded-full bg-accent text-[18px] text-on-accent group-hover:bg-accent-hover"
      >
        <PlayIcon weight="fill" />
      </span>
    </button>
  );
}

// ---------------------------------------------------------------------------------------------
// The table: what's been suggested while picking

/** A small label over a group of rows, on the same edge as the text below it. */
function SectionLabel({ children }: { children: ReactNode }) {
  return <h3 className="flex items-baseline gap-1.5 px-2 pb-1 text-caption font-medium text-fg-faint">{children}</h3>;
}

/** What's been suggested, who's in for each, and the countdown when everyone is. */
function Table({ room, online }: { room: RoomData; online: Member[] }) {
  const here = online.filter((m) => m.watching || m.isMe);
  const list = room.suggestions;
  return (
    <section className="flex flex-col">
      <SectionLabel>
        On the table
        {list.length > 0 && <span className="tabular-nums">{list.length}</span>}
      </SectionLabel>
      {list.length === 0 ? (
        <p className="px-2 text-body text-pretty text-fg-muted">
          {here.length > 1
            ? "Nothing yet. Press Suggest on any title. It starts when you’re all in."
            : "Nothing yet. Suggest something for when they get here, or press Play to start now."}
        </p>
      ) : (
        <ul className="flex flex-col">
          {list.map((item, i) => (
            <SuggestionRow key={item.id} room={room} item={item} index={i} here={here} />
          ))}
        </ul>
      )}
    </section>
  );
}

function SuggestionRow({ room, item, index, here }: { room: RoomData; item: Suggestion; index: number; here: Member[] }) {
  const { token, me } = useAuthed();
  const profiles = useQuery(api.profiles.list);
  const vote = useMutation(api.rooms.vote);
  const play = useMutation(api.rooms.playSuggestion);
  const cancel = useMutation(api.rooms.cancelStart);
  const remove = useMutation(api.rooms.removeSuggestion);
  const restore = useMutation(api.rooms.restoreSuggestion);
  const now = useServerNow(250);
  const name = (id: string) => profiles?.find((p) => p._id === id)?.name ?? "Someone";

  const m = item.media;
  const starting = room.starting?.suggestionId === item.id ? room.starting : undefined;
  const countdown = starting ? Math.max(1, Math.ceil((starting.at - now) / 1000)) : 0;
  const someoneElseStarting = !!room.starting && !starting;
  const iAmIn = item.inIds.includes(me._id);
  const waitingOn = here.filter((p) => !item.inIds.includes(p._id));
  const alone = here.length < 2;
  const by = item.by === me._id ? "You suggested" : `${name(item.by)} suggested`;

  const status = starting
    ? `Starting in ${countdown}`
    : alone
      ? by
      : iAmIn
        ? waitingOn.length
          ? `You’re in · waiting for ${waitingOn.map((p) => p.name).join(" and ")}`
          : "Everyone’s in"
        : `${by} · waiting for you`;

  return (
    <li
      className={cx(
        "group flex items-center gap-2 rounded-card p-2",
        starting ? "bg-accent/10 ring-[1.5px] ring-accent ring-inset" : "hover:bg-white/5",
      )}
    >
      <Link
        to={`/title/${m.type}/${m.imdbId}`}
        aria-label={`Open ${m.name}`}
        className="flex min-w-0 flex-1 items-center gap-3 rounded-[6px] outline-offset-2"
      >
        <Thumb media={m} compact />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-body font-medium" title={mediaLabel(m)}>
            {mediaLabel(m)}
          </span>
          <span
            // Two lines rather than a cut: "waiting for …" is the part that says what to do.
            className={cx("line-clamp-2 text-caption tabular-nums", starting ? "font-semibold text-accent" : "text-fg-faint")}
            aria-live={starting ? "polite" : undefined}
          >
            {status}
          </span>
        </span>
      </Link>
      {starting ? (
        <Button variant="ghost" className="h-8 shrink-0 px-3" onClick={() => void cancel({ token, roomId: room._id })}>
          Cancel
        </Button>
      ) : alone || iAmIn ? (
        // Round, like the way back to the player: the title and who's waiting keep the row's width.
        <IconButton
          label={`Play ${m.name} now`}
          size="sm"
          className={cx(
            "size-9 shrink-0 text-[16px] pointer-coarse:size-11",
            alone && !someoneElseStarting ? "bg-accent text-on-accent hover:bg-accent-hover!" : "bg-white/10 hover:bg-white/15!",
          )}
          onClick={() => void play({ token, roomId: room._id, suggestionId: item.id })}
        >
          <PlayIcon weight="fill" />
        </IconButton>
      ) : (
        <Button
          variant={someoneElseStarting ? "secondary" : "primary"}
          className="h-8 shrink-0 px-3"
          onClick={() => {
            playAdd();
            void vote({ token, roomId: room._id, suggestionId: item.id, in: true });
          }}
        >
          I’m in
        </Button>
      )}
      {!starting && (
        <IconButton
          label={`Take ${m.name} off the table`}
          size="sm"
          // A 32px button with a 44px target under a finger, so the title keeps its room on phones.
          className="relative -mr-1 shrink-0 text-fg-faint pointer-coarse:after:absolute pointer-coarse:after:-inset-1.5 md:opacity-0 md:group-focus-within:opacity-100 md:group-hover:opacity-100"
          onClick={async () => {
            await remove({ token, roomId: room._id, suggestionId: item.id });
            playRemove();
            toast(`Took ${m.name} off the table`, {
              duration: 5000,
              action: { label: "Undo", onClick: () => void restore({ token, roomId: room._id, item, index }) },
            });
          }}
        >
          <XIcon />
        </IconButton>
      )}
    </li>
  );
}

// ---------------------------------------------------------------------------------------------
// Invites

/**
 * Everyone who isn't in the party, with an Invite and its countdown, and for the host a guest link. A lone
 * person gets their row; anything more folds behind one "Invite someone" row, so the top of the panel stays
 * about the party and a long profile list never pushes the chat away.
 */
function Invites({ room }: { room: RoomData }) {
  const { token, me } = useAuthed();
  const profiles = useQuery(api.profiles.list);
  const invites = useQuery(api.invites.forRoom, { token, roomId: room._id });
  const send = useMutation(api.invites.send);
  const now = useServerNow(1000);
  const [open, setOpen] = useState(false);
  const members = new Set(room.members.map((m) => m._id as string));

  const rows = (profiles ?? [])
    .filter((p) => !p.temporary && p._id !== me._id && !members.has(p._id))
    .map((p) => {
      const invite = invites?.filter((i) => i.toId === p._id).sort((a, b) => b.createdAt - a.createdAt)[0];
      const pending = invite?.status === "pending" && now < invite.expiresAt ? invite : undefined;
      const left = pending ? Math.max(0, Math.ceil((pending.expiresAt - now) / 1000)) : 0;
      const status = pending
        ? `Invited · expires in ${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`
        : invite?.status === "declined"
          ? "Said not now"
          : invite
            ? "Didn’t answer"
            : "Not in the party";
      return { p, pending, status };
    });
  const temporary = room.hostId === me._id && !me.temporary ? <TemporaryProfile roomId={room._id} /> : null;
  if (rows.length === 0 && !temporary) return null;

  const list = (
    <ul className="flex flex-col">
      {rows.map(({ p, pending, status }) => (
        <li key={p._id} className="flex items-center gap-3 rounded-card p-2">
          <Avatar name={p.name} hue={p.hue} size={28} className="opacity-60" />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-body font-medium" title={p.name}>
              {p.name}
            </span>
            <span className="block truncate text-caption text-fg-faint tabular-nums">{status}</span>
          </span>
          <Button
            variant={pending ? "ghost" : "secondary"}
            className="h-8 px-3"
            onClick={() =>
              void send({ token, roomId: room._id, toId: p._id as Id<"profiles"> }).catch((e) =>
                toast.error(errorMessage(e, "Couldn't send the invite")),
              )
            }
          >
            {pending ? "Invite again" : "Invite"}
          </Button>
        </li>
      ))}
    </ul>
  );
  if (rows.length === 1 && !temporary) return list;

  const invited = rows.filter((r) => r.pending).length;
  return (
    <section className="flex flex-col">
      <button
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="flex items-center gap-3 rounded-card p-2 text-left text-fg-muted hover:bg-white/5 hover:text-fg"
      >
        {rows.length > 0 ? (
          <span className="flex shrink-0 -space-x-2">
            {rows.slice(0, 3).map(({ p }) => (
              <Avatar key={p._id} name={p.name} hue={p.hue} size={24} className="opacity-80 ring-2 ring-surface" />
            ))}
          </span>
        ) : (
          <span className="grid size-6 shrink-0 place-items-center rounded-full bg-white/8 text-[14px]">
            <UserPlusIcon />
          </span>
        )}
        <span className="min-w-0 flex-1 truncate text-body">
          {rows.length > 0 ? "Invite someone" : "Invite a guest"}
          {invited > 0 && <span className="text-fg-faint tabular-nums"> · {invited} invited</span>}
        </span>
        <CaretDownIcon className={cx("shrink-0 text-fg-faint transition-transform duration-150 ease-out", open && "rotate-180")} />
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto", transition: { duration: 0.2, ease: [0.23, 1, 0.32, 1] } }}
            exit={{ opacity: 0, height: 0, transition: { duration: 0.12, ease: "easeIn" } }}
            // Clipped while it folds; the margin keeps focus rings inside the clip.
            className="-m-1 flex flex-col overflow-hidden p-1"
          >
            {list}
            {temporary}
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
}

// ---------------------------------------------------------------------------------------------
// What comes next

function NextRow({ room, upNext, onEpisodes }: { room: RoomData; upNext: UpNext; onEpisodes?: () => void }) {
  const { token, me } = useAuthed();
  const profiles = useQuery(api.profiles.list);
  const setStopAfter = useMutation(api.rooms.setStopAfter);
  const clearNext = useMutation(api.rooms.clearNext);
  const name = (id: string) => (id === me._id ? "You" : (profiles?.find((p) => p._id === id)?.name ?? "Someone"));
  const isSeries = room.media?.type === "series";
  // Quiet actions: what's next leads, these only adjust it.
  const episodes = onEpisodes && (
    <Button variant="ghost" className="h-8 px-3" icon={<ListNumbersIcon />} onClick={onEpisodes}>
      Episodes
    </Button>
  );

  let head: ReactNode;
  let actions: ReactNode;
  if (upNext.kind === "stopped") {
    head = (
      <>
        <Thumb media={room.media as Media} dim />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-caption text-fg-faint">Autoplay off · {name(upNext.by)} turned this on</span>
          <span className="block truncate text-body font-medium">Stopping after this{isSeries ? " episode" : ""}</span>
        </span>
      </>
    );
    actions = (
      <Button
        className="h-8 px-3"
        icon={<RepeatIcon />}
        onClick={() => void setStopAfter({ token, roomId: room._id, on: false, videoId: room.media!.videoId })}
      >
        Keep going
      </Button>
    );
  } else if (upNext.kind === "none") {
    head = (
      <p className="min-w-0 flex-1 text-body text-pretty text-fg-muted">
        Nothing after this. Use <QueueIcon aria-label="Play after this" className="inline align-[-2px]" /> on any title to
        line something up.
      </p>
    );
    actions = episodes;
  } else {
    const label =
      upNext.media.season !== undefined && upNext.media.imdbId === room.media?.imdbId
        ? `${episodeLabel(upNext.media.season, upNext.media.episode)}${upNext.media.episodeTitle ? ` · ${upNext.media.episodeTitle}` : ""}`
        : mediaLabel(upNext.media);
    head = (
      <>
        <Thumb media={upNext.media} thumbnail={upNext.kind === "episode" ? upNext.thumbnail : undefined} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-caption text-fg-faint">
            {upNext.kind === "next" ? `Up next · lined up by ${name(upNext.addedBy)}` : "Up next · plays automatically"}
          </span>
          <span className="block truncate text-body font-medium" title={mediaLabel(upNext.media)}>
            {label}
          </span>
        </span>
      </>
    );
    actions = (
      <>
        {episodes}
        {upNext.kind === "next" && (
          <Button variant="ghost" className="h-8 px-3" icon={<XIcon />} onClick={() => void clearNext({ token, roomId: room._id })}>
            Remove
          </Button>
        )}
        <Button
          variant="ghost"
          className="h-8 px-3"
          icon={<StopCircleIcon />}
          onClick={() => void setStopAfter({ token, roomId: room._id, on: true, videoId: room.media!.videoId })}
        >
          Stop after this
        </Button>
      </>
    );
  }
  return (
    <div className="flex flex-col gap-2 p-2">
      <div className="flex items-center gap-3">{head}</div>
      {actions && <div className="-mx-1 flex flex-wrap gap-1">{actions}</div>}
    </div>
  );
}

/** `compact` rows carry two controls, so on phones their art steps down to leave the title room. */
function Thumb({ media, thumbnail, dim, compact }: { media: Media; thumbnail?: string; dim?: boolean; compact?: boolean }) {
  return (
    <Art
      src={thumbnail ?? media.background ?? art.background(media.imdbId)}
      alt=""
      fallbackTitle={media.name}
      className={cx(
        "aspect-video shrink-0 rounded-[6px] img-outline",
        compact ? "w-16 md:w-20" : "w-20",
        dim && "brightness-50 grayscale",
      )}
    />
  );
}

/**
 * The show's episodes, inside the panel: play one now (picking up where you left it), or line it up for after
 * this. Opening an episode is intent enough to get its stream ready.
 */
function EpisodesView({
  room,
  online,
  onBack,
  onClose,
}: {
  room: RoomData;
  online: Member[];
  /** Reached from the Party panel, it goes back to the chat; from the player's own button it only closes. */
  onBack?: () => void;
  onClose: () => void;
}) {
  const { token } = useAuthed();
  const media = room.media!;
  const meta = useAsync(`meta:series:${media.imdbId}`, () => getMeta("series", media.imdbId));
  const progress = useQuery(api.progress.forTitle, { token, imdbId: media.imdbId });
  const requestSwitch = useMutation(api.rooms.requestSwitch);
  const setNext = useMutation(api.rooms.setNext);
  const warm = useMutation(api.rooms.warm);
  const seasons = useMemo(() => {
    const list = [...new Set((meta.data?.videos ?? []).map((v) => v.season))].sort((a, b) => a - b);
    return [...list.filter((s) => s > 0), ...list.filter((s) => s === 0)];
  }, [meta.data?.videos]);
  const [season, setSeason] = useState(media.season ?? 1);
  const [open, setOpen] = useState<string | null>(null);
  const byVideo = useMemo(() => new Map((progress ?? []).map((p) => [p.videoId, p])), [progress]);
  const episodes = (meta.data?.videos ?? []).filter((v) => v.season === season);
  const someoneElseWatching = online.some((m) => !m.isMe && m.watching);
  const current = useRef<HTMLLIElement>(null);
  const list = useRef<HTMLOListElement>(null);
  const tabs = useRef<HTMLDivElement>(null);
  // Opened from the keyboard, focus goes in: to the episode after this one, or the first that can be picked.
  const byKeyboard = useRef(!!document.activeElement?.matches(":focus-visible"));
  useEffect(() => {
    if (!meta.data) return;
    current.current?.scrollIntoView({ block: "center" });
    tabs.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest", inline: "nearest" });
    if (!byKeyboard.current) return;
    byKeyboard.current = false;
    const after = current.current?.nextElementSibling?.querySelector<HTMLButtonElement>("button:enabled");
    (after ?? list.current?.querySelector<HTMLButtonElement>("button:enabled"))?.focus({ preventScroll: true });
  }, [meta.data]);
  const warmed = useRef(new Set<string>());

  const playNow = async (v: Video) => {
    const row = byVideo.get(v.id);
    const result = await requestSwitch({
      token,
      roomId: room._id,
      media: mediaFor(meta.data!, v),
      startAt: row && !row.finished && row.position > 5 ? row.position : undefined,
    }).catch((e) => {
      toast.error(errorMessage(e, "Couldn't switch to that"));
      return null;
    });
    // Played, it's getting ready behind the panel; asked, the prompt waits for the others.
    if (result) onClose();
  };

  return (
    <>
      <div className={cx("flex h-16 shrink-0 items-center gap-1 pr-2", onBack ? "pl-2" : "pl-4")}>
        {onBack && (
          <IconButton label="Back to chat" size="sm" className={HEADER_ICON} onClick={onBack}>
            <ArrowLeftIcon />
          </IconButton>
        )}
        <h2 className="flex-1 text-title font-semibold">Episodes</h2>
        <IconButton label="Close" size="sm" className={HEADER_ICON} onClick={onClose}>
          <XIcon />
        </IconButton>
      </div>
      {seasons.length > 1 && (
        <div ref={tabs} role="tablist" aria-label="Seasons" className="flex shrink-0 gap-1 overflow-x-auto px-4 pb-3 scrollbar-none scroll-fade-x">
          {seasons.map((s) => (
            <button
              key={s}
              role="tab"
              aria-selected={s === season}
              onClick={() => {
                setSeason(s);
                setOpen(null);
              }}
              className={cx(
                "press h-9 shrink-0 rounded-full px-3.5 text-body font-medium pointer-coarse:h-11",
                s === season ? "lens text-fg" : "text-fg-muted hover:bg-white/8 hover:text-fg",
              )}
            >
              {s === 0 ? "Specials" : `Season ${s}`}
            </button>
          ))}
        </div>
      )}
      {!meta.data && (
        <p className="flex items-center gap-2 px-4 py-2 text-body text-fg-faint">
          {meta.error ? (
            "Couldn’t load the episodes. Close this and try again."
          ) : (
            <>
              <Spinner className="size-3.5" /> Loading episodes…
            </>
          )}
        </p>
      )}
      <ol ref={list} className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain px-2 pb-4 scroll-fade-y">
        {episodes.map((v) => {
          const row = byVideo.get(v.id);
          const isCurrent = v.id === media.videoId;
          const isNext = v.id === room.next?.media.videoId;
          const upcoming = v.released ? new Date(v.released).getTime() > Date.now() : false;
          const expanded = open === v.id && !isCurrent;
          return (
            <li
              key={v.id}
              ref={isCurrent ? current : undefined}
              // Anime seasons can run to a thousand episodes: rows out of view skip layout and paint.
              className={cx(
                "rounded-card [contain-intrinsic-size:auto_70px] [content-visibility:auto]",
                (isCurrent || expanded) && "bg-white/6",
              )}
            >
              <button
                disabled={upcoming || isCurrent}
                onClick={() => {
                  setOpen(expanded ? null : v.id);
                  if (expanded || warmed.current.has(v.id)) return;
                  warmed.current.add(v.id);
                  void warm({ token, media: mediaFor(meta.data!, v), roomId: room._id }).catch(() => {});
                }}
                aria-expanded={expanded}
                className={cx(
                  "flex w-full items-center gap-3 rounded-card p-2 text-left",
                  !expanded && "enabled:hover:bg-white/5",
                  row?.finished && !isCurrent && "opacity-55",
                )}
              >
                <Art
                  src={v.thumbnail ?? art.background(media.imdbId)}
                  alt=""
                  className="aspect-video w-24 shrink-0 rounded-[6px] img-outline"
                />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-body font-medium">
                    <span className="text-fg-faint tabular-nums">{v.episode}.</span> {episodeTitle(v)}
                  </span>
                  <span className={cx("block truncate text-caption", isCurrent || isNext ? "text-accent" : "text-fg-faint")}>
                    {isCurrent
                      ? "Watching now"
                      : isNext
                        ? "Lined up for after this"
                        : upcoming
                          ? "Not out yet"
                          : row?.finished
                            ? "Watched"
                            : row
                              ? timeLeft(row.position, row.duration)
                              : (v.overview ?? "")}
                  </span>
                </span>
              </button>
              {expanded && (
                <div className="flex flex-wrap gap-2 px-2 pb-2">
                  <Button variant="primary" className="h-9 px-3.5" icon={<PlayIcon weight="fill" />} onClick={() => void playNow(v)}>
                    {someoneElseWatching ? "Ask to play now" : "Play now"}
                  </Button>
                  {!isNext && (
                    <Button
                      className="h-9 px-3.5"
                      icon={<QueueIcon />}
                      onClick={() => {
                        playAdd();
                        void setNext({ token, roomId: room._id, media: mediaFor(meta.data!, v) });
                        setOpen(null);
                      }}
                    >
                      Play after this
                    </Button>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ol>
    </>
  );
}

// ---------------------------------------------------------------------------------------------
// Chat

const ACTIVITY_ICONS: Record<ActivityKind, typeof PlayIcon> = {
  start: PopcornIcon,
  join: SignInIcon,
  back: SignInIcon,
  leave: SignOutIcon,
  play: PlayIcon,
  picking: SquaresFourIcon,
  queue: QueueIcon,
  suggest: HandPointingIcon,
  in: CheckIcon,
  holdoff: HandPalmIcon,
  stop: StopCircleIcon,
  autoplay: RepeatIcon,
  keep: EyeIcon,
  other: InfoIcon,
};

/** Long runs of activity show their latest lines; the rest is one tap away. */
const ACTIVITY_SHOWN = 3;

/** One to a few emoji on their own read as a reaction, so they skip the bubble. */
const EMOJI_ONLY = /^(?:\p{Extended_Pictographic}|‍|️|\s){1,12}$/u;

/**
 * The conversation, top to bottom: messages grouped by person (yours on the right), and what
 * happened in the party as quiet lines with icons between them.
 */
export function ChatBody({ room }: { room: RoomData }) {
  const { token, me } = useAuthed();
  const messages = useQuery(api.messages.list, { token, roomId: room._id });
  const send = useMutation(api.messages.send);
  const profiles = useQuery(api.profiles.list);
  const [text, setText] = useState("");
  const [reacting, setReacting] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const byId = useMemo(() => new Map((profiles ?? []).map((p) => [p._id as string, p])), [profiles]);
  const nameOf = (id: string) => (id === me._id ? "You" : (byId.get(id)?.name ?? "Someone"));

  const items = useMemo(
    () => buildTimeline(messages ?? [], me._id, (id) => byId.get(id)?.name ?? "Someone"),
    [messages, me._id, byId],
  );
  const last = items.at(-1);

  // Follow new messages while you're at the bottom; reading back up stays put until you send.
  useLayoutEffect(() => {
    const el = list.current;
    if (el && (stick.current || (last?.type === "chat" && last.mine))) el.scrollTop = el.scrollHeight;
  }, [items.length, last]);

  const submit = () => {
    if (!text.trim()) return;
    void send({ token, roomId: room._id, kind: "chat", body: text });
    playSend();
    setText("");
  };

  return (
    <>
      <div
        ref={list}
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
        }}
        className={cx(
          "flex flex-1 flex-col gap-3 overflow-y-auto overscroll-contain border-t border-line px-4 pt-3 pb-4 scroll-fade-y",
          // The board is tall; on a phone sheet the conversation gives it room while it's open.
          reacting ? "min-h-16" : "min-h-40",
        )}
      >
        {messages && items.length === 0 && (
          <div className="flex flex-col gap-1 py-6 text-center">
            <p className="text-body font-medium text-fg-muted">No messages yet</p>
            <p className="mx-auto max-w-[30ch] text-body text-pretty text-fg-faint">
              Say something, or react with the smiley. Messages stay with this party.
            </p>
          </div>
        )}
        {items.map((item) => (
          <TimelineRow key={item.id} item={item} nameOf={nameOf} hueOf={(id) => byId.get(id)?.hue ?? 60} />
        ))}
      </div>
      <div className="flex shrink-0 flex-col gap-2 border-t border-line px-3 pt-3 pb-[max(12px,env(safe-area-inset-bottom))]">
        <AnimatePresence initial={false}>
          {reacting && (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: "auto", transition: { duration: 0.2, ease: [0.23, 1, 0.32, 1] } }}
              exit={{ opacity: 0, height: 0, transition: { duration: 0.12, ease: "easeIn" } }}
              className="overflow-hidden"
            >
              <ReactionPicker onReact={(emoji) => void send({ token, roomId: room._id, kind: "reaction", body: emoji })} />
            </motion.div>
          )}
        </AnimatePresence>
        <form
          className="flex items-center gap-1.5"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <IconButton
            type="button"
            label={reacting ? "Hide reactions" : "Reactions"}
            aria-pressed={reacting}
            onClick={() => setReacting((r) => !r)}
            className={cx("size-11", reacting ? "lens text-fg" : "text-fg-muted")}
          >
            <SmileyIcon weight={reacting ? "fill" : "regular"} />
          </IconButton>
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Message"
            aria-label="Message"
            maxLength={500}
            autoComplete="off"
            enterKeyHint="send"
            className="h-11 min-w-0 flex-1 rounded-full bg-white/8 px-4 text-subhead text-fg outline-none placeholder:text-fg-faint focus-visible:outline-2 focus-visible:outline-accent focus-visible:outline-solid"
          />
          {/* Lit only once there's something to send. */}
          <IconButton
            type="submit"
            label="Send"
            className={cx(
              "size-11",
              text.trim() ? "bg-accent text-on-accent hover:bg-accent-hover" : "bg-white/8 text-fg-faint hover:bg-white/10",
            )}
          >
            <PaperPlaneRightIcon weight="fill" />
          </IconButton>
        </form>
      </div>
    </>
  );
}

function TimelineRow({
  item,
  nameOf,
  hueOf,
}: {
  item: TimelineItem;
  nameOf: (id: string) => string;
  hueOf: (id: string) => number;
}) {
  if (item.type === "time")
    return <p className="pt-1 text-center text-caption text-fg-faint tabular-nums">{timeLabel(item.at)}</p>;
  if (item.type === "activity") return <ActivityBlock lines={item.lines} nameOf={nameOf} />;

  const name = nameOf(item.profileId);
  const bubbles = item.bubbles.map((b, i) => {
    const emoji = EMOJI_ONLY.test(b.body);
    return (
      <p
        key={b.id}
        title={timeLabel(b.at)}
        className={cx(
          "max-w-full text-body break-words whitespace-pre-wrap text-fg",
          emoji ? "px-1 text-[28px] leading-9" : "rounded-[16px] px-3 py-1.5",
          !emoji && (item.mine ? "bg-white/16 shadow-[inset_0_1px_0_oklch(1_0_0/0.14)]" : "bg-white/8 shadow-[inset_0_1px_0_oklch(1_0_0/0.06)]"),
          !emoji && i === 0 && (item.mine ? "rounded-tr-[6px]" : "rounded-tl-[6px]"),
        )}
      >
        {b.body}
      </p>
    );
  });
  if (item.mine)
    return (
      <div className="flex flex-col items-end gap-0.5 pl-10">
        {bubbles}
      </div>
    );
  return (
    <div className="flex gap-2 pr-10">
      <Avatar name={name} hue={hueOf(item.profileId)} size={24} />
      <div className="flex min-w-0 flex-col items-start gap-0.5">
        <p className="truncate pl-1 text-caption font-medium text-fg-faint">{name}</p>
        {bubbles}
      </div>
    </div>
  );
}

/** What happened, in the margin of the conversation: an icon where the avatars go, then the line. */
function ActivityBlock({ lines, nameOf }: { lines: Activity[]; nameOf: (id: string) => string }) {
  const [all, setAll] = useState(false);
  // Folding away a single line would cost as much room as showing it.
  const hidden = all || lines.length <= ACTIVITY_SHOWN + 1 ? 0 : lines.length - ACTIVITY_SHOWN;
  return (
    <ul className="flex flex-col gap-1 text-caption text-fg-faint">
      {hidden > 0 && (
        <li>
          <button
            onClick={() => setAll(true)}
            className="-my-1 flex items-center gap-2 rounded-[6px] py-1 pr-2 hover:text-fg-muted"
          >
            <span className="grid w-6 shrink-0 place-items-center">
              <DotsThreeIcon weight="bold" className="text-[14px]" />
            </span>
            {hidden === 1 ? "1 earlier update" : `${hidden} earlier updates`}
          </button>
        </li>
      )}
      {lines.slice(hidden).map((line) => {
        const Icon = ACTIVITY_ICONS[line.kind];
        return (
          <li key={line.id} className="flex gap-2">
            <span className="grid h-4 w-6 shrink-0 place-items-center text-[14px]">
              <Icon weight={line.kind === "play" ? "fill" : "regular"} />
            </span>
            <span className="min-w-0 text-pretty">
              <span className="font-medium text-fg-muted">{nameOf(line.profileId)}</span> {line.before}
              {line.title && <span className="text-fg-muted">{line.title}</span>}
              {line.after}
              {line.alsoIn.map((s) => ` · ${s}`).join("")}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

/** Reactions float up over the picture for a moment, then leave. `className` places and sizes the column. */
export function ReactionLayer({ room, className }: { room: RoomData; className: string }) {
  const { token } = useAuthed();
  const messages = useQuery(api.messages.list, { token, roomId: room._id });
  const mountedAt = useRef(Date.now());
  const [now, setNow] = useState(Date.now());
  const recent = (messages ?? []).filter(
    (m) => m.kind === "reaction" && m.createdAt > mountedAt.current - 1000 && now - m.createdAt < 2600,
  );
  useEffect(() => {
    if (recent.length === 0) return;
    const id = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(id);
  }, [recent.length]);
  useEffect(() => {
    setNow(Date.now());
  }, [messages]);
  return (
    <div className={cx("pointer-events-none absolute", className)}>
      <AnimatePresence>
        {recent.map((r, i) => (
          <motion.span
            key={r._id}
            initial={{ opacity: 0, y: 0, scale: 0.8 }}
            animate={{ opacity: [0, 1, 1, 0], y: -200, scale: 1, transition: { duration: 2.4, ease: "easeOut" } }}
            className="absolute bottom-0 text-[32px]"
            style={{ left: `${(i * 37) % 60}%` }}
          >
            {r.body}
          </motion.span>
        ))}
      </AnimatePresence>
    </div>
  );
}
