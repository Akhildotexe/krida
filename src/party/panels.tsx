import { useEffect, useRef, useState, type ReactNode } from "react";
import { useNavigate } from "react-router";
import { useMutation, useQuery } from "convex/react";
import { AnimatePresence, motion } from "motion/react";
import { toast } from "sonner";
import {
  ArrowUpIcon,
  ChatCircleIcon,
  CheckIcon,
  LinkIcon,
  PaperPlaneRightIcon,
  PlayIcon,
  SignOutIcon,
  SquaresFourIcon,
  TrashIcon,
  XIcon,
} from "@phosphor-icons/react";
import { api } from "../../convex/_generated/api";
import { useAuthed } from "../lib/session";
import { art } from "../lib/cinemeta";
import { episodeLabel } from "../lib/format";
import type { Media } from "../lib/play";
import { playAdd, playMessage, playRemove, playSend } from "../lib/sound";
import { Art } from "../components/artwork";
import { Avatar, Button, cx, IconButton } from "../components/ui";
import { Finder, type Pick } from "./Finder";
import { mediaLabel, type Member, type RoomData } from "./shared";

export type PanelName = "party" | "chat";

/** Both side panels share one width, so the player makes room for either the same way. */
export const PANEL_WIDTH = "md:w-[380px]";

// ---------------------------------------------------------------------------------------------
// Buttons that open panels

/** Who's here and how much is lined up, in one button. */
export function PartyButton({
  online,
  count,
  active,
  onClick,
}: {
  online: Member[];
  count: number;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      aria-pressed={active}
      aria-label={count ? `Party: people and Up next, ${count} lined up` : "Party: people and Up next"}
      className={cx(
        "press flex h-10 items-center gap-2 rounded-full pr-3 pl-1.5 backdrop-blur-md",
        active ? "bg-white/20" : "bg-black/40 hover:bg-black/60",
      )}
    >
      <span className="flex -space-x-2">
        {online.slice(0, 3).map((m) => (
          <Avatar key={m._id} name={m.name} hue={m.hue} size={28} ring className="ring-black/60" />
        ))}
      </span>
      <span className="text-body font-medium">Party</span>
      {count > 0 && (
        <span className="grid h-5 min-w-5 place-items-center rounded-full bg-accent px-1 text-caption font-semibold text-on-accent tabular-nums">
          {count}
        </span>
      )}
    </button>
  );
}

export function ChatButton({ room, active, onClick }: { room: RoomData; active: boolean; onClick: () => void }) {
  const { token, me } = useAuthed();
  const messages = useQuery(api.messages.list, { token, roomId: room._id });
  const [seenAt, setSeenAt] = useState(() => Date.now());
  useEffect(() => {
    if (active) setSeenAt(Date.now());
  }, [active, messages]);
  const unread = (messages ?? []).filter((m) => m.kind === "chat" && m.profileId !== me._id && m.createdAt > seenAt).length;

  // News from someone else gets a soft blip (yours already made a sound when you sent it).
  const heard = useRef<number | null>(null);
  useEffect(() => {
    if (!messages) return;
    const latest = messages.filter((m) => m.kind === "chat" && m.profileId !== me._id).at(-1)?.createdAt ?? 0;
    if (heard.current !== null && latest > heard.current) playMessage();
    heard.current = latest;
  }, [messages, me._id]);

  return (
    <IconButton label={unread ? `Chat, ${unread} new` : "Chat"} tone="glass" onClick={onClick} className="relative">
      <ChatCircleIcon weight={active ? "fill" : "regular"} />
      {unread > 0 && <span className="absolute top-1.5 right-1.5 size-2.5 rounded-full bg-accent ring-2 ring-black" />}
    </IconButton>
  );
}

// ---------------------------------------------------------------------------------------------
// Panels

export function SidePanel({
  title,
  actions,
  onClose,
  children,
  footer,
}: {
  title: string;
  actions?: ReactNode;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // A dialog on top handles its own Escape.
      if (e.key === "Escape" && !document.querySelector("dialog[open]")) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <motion.aside
      initial={{ opacity: 0, x: 24 }}
      animate={{ opacity: 1, x: 0, transition: { duration: 0.24, ease: [0.23, 1, 0.32, 1] } }}
      exit={{ opacity: 0, x: 12, transition: { duration: 0.12, ease: "easeIn" } }}
      className={cx(
        "absolute inset-x-0 bottom-0 z-20 flex max-h-[80dvh] flex-col overflow-hidden rounded-t-sheet bg-raised/95 shadow-overlay backdrop-blur-xl",
        "md:inset-y-4 md:right-4 md:left-auto md:max-h-none md:rounded-sheet",
        PANEL_WIDTH,
      )}
    >
      <div className="flex shrink-0 items-center gap-1 py-3 pr-3 pl-5">
        <h2 className="flex-1 text-title font-semibold">{title}</h2>
        {actions}
        <IconButton label="Close" size="sm" onClick={onClose}>
          <XIcon />
        </IconButton>
      </div>
      {children}
      {footer && <div className="flex shrink-0 items-center gap-1 border-t border-line px-3 py-2">{footer}</div>}
    </motion.aside>
  );
}

/**
 * Everything about the party in one place: who's here, what's lined up, and finding the next thing.
 * One scroll, sections grouped by space rather than boxes.
 */
export function PartyPanel({
  room,
  online,
  autoNext,
  onPick,
  onClose,
}: {
  room: RoomData;
  online: Member[];
  autoNext?: Media;
  onPick: (pick: Pick) => void;
  onClose: () => void;
}) {
  const { token } = useAuthed();
  const navigate = useNavigate();
  const leave = useMutation(api.rooms.leave);
  const stop = useMutation(api.rooms.stop);
  const showStop = room.kind === "party" && room.status !== "idle";

  return (
    <SidePanel
      title="Party"
      onClose={onClose}
      actions={<CopyLinkButton />}
      footer={
        <>
          {showStop && (
            <Button variant="ghost" className="h-9 px-3" icon={<SquaresFourIcon />} onClick={() => void stop({ token, roomId: room._id })}>
              Pick something else
            </Button>
          )}
          {room.kind === "party" && (
            <Button
              variant="ghost"
              className="ml-auto h-9 px-3 hover:text-danger"
              icon={<SignOutIcon />}
              onClick={async () => {
                await leave({ token, roomId: room._id, announce: true });
                navigate("/");
              }}
            >
              Leave
            </Button>
          )}
        </>
      }
    >
      <div className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto overscroll-contain px-5 pb-5">
        <PeopleList room={room} online={online} />
        <section className="flex flex-col gap-1">
          <SectionHeading count={room.queue.length}>Up next</SectionHeading>
          <QueueList room={room} autoNext={autoNext} />
        </section>
        <section className="flex flex-col gap-2">
          <SectionHeading>Add something</SectionHeading>
          <Finder onPick={onPick} />
        </section>
      </div>
    </SidePanel>
  );
}

function SectionHeading({ children, count }: { children: ReactNode; count?: number }) {
  return (
    <h3 className="flex items-baseline gap-1.5 text-body font-medium text-fg-muted">
      {children}
      {count !== undefined && count > 0 && <span className="text-fg-faint tabular-nums">{count}</span>}
    </h3>
  );
}

function CopyLinkButton() {
  const [copied, setCopied] = useState(false);
  return (
    <IconButton
      size="sm"
      label={copied ? "Link copied" : "Copy party link (opens after signing in)"}
      onClick={async () => {
        await navigator.clipboard.writeText(location.href).catch(() => {});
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

/** Compact rows: who's here, what they're doing, and an Invite for anyone who isn't. */
function PeopleList({ room, online }: { room: RoomData; online: Member[] }) {
  const { token, me } = useAuthed();
  const profiles = useQuery(api.profiles.list);
  const invites = useQuery(api.invites.forRoom, { token, roomId: room._id });
  const send = useMutation(api.invites.send);
  const onlineById = new Map(online.map((m) => [m._id, m]));

  return (
    <section className="flex flex-col gap-1">
      <SectionHeading>People</SectionHeading>
      <ul className="-mx-2 flex flex-col">
        {(profiles ?? []).map((p) => {
          const here = onlineById.get(p._id);
          const invite = invites?.filter((i) => i.toId === p._id).sort((a, b) => b.createdAt - a.createdAt)[0];
          const status = here
            ? here.buffering
              ? "buffering"
              : here.watching
                ? "watching"
                : "browsing"
            : invite?.status === "pending"
              ? "invited"
              : invite?.status === "declined"
                ? "said not now"
                : "not here";
          return (
            <li key={p._id} className="flex h-11 items-center gap-3 rounded-control px-2">
              <span className="relative shrink-0">
                <Avatar name={p.name} hue={p.hue} size={28} />
                {here && (
                  <span
                    className={cx(
                      "absolute -right-0.5 -bottom-0.5 size-2.5 rounded-full ring-2 ring-raised",
                      here.watching ? "bg-success" : "bg-fg-faint",
                    )}
                  />
                )}
              </span>
              <span className="min-w-0 flex-1 truncate text-body">
                <span className="font-medium text-fg">{p._id === me._id ? "You" : p.name}</span>
                <span className="text-fg-faint"> · {status}</span>
              </span>
              {!here && p._id !== me._id && (
                <Button
                  variant={invite?.status === "pending" ? "ghost" : "secondary"}
                  className="h-8 px-3"
                  onClick={() => void send({ token, roomId: room._id, toId: p._id })}
                >
                  {invite?.status === "pending" ? "Invite again" : "Invite"}
                </Button>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function QueueList({ room, autoNext }: { room: RoomData; autoNext?: Media }) {
  const { token } = useAuthed();
  const profiles = useQuery(api.profiles.list);
  const play = useMutation(api.rooms.queuePlay);
  const remove = useMutation(api.rooms.queueRemove);
  const restore = useMutation(api.rooms.queueRestore);
  const move = useMutation(api.rooms.queueMove);
  const names = new Map((profiles ?? []).map((p) => [p._id, p.name]));

  if (room.queue.length === 0)
    return (
      <p className="text-body text-fg-faint">
        {autoNext ? `Nothing lined up. ${mediaLabel(autoNext)} plays when this ends.` : "Nothing lined up yet."}
      </p>
    );

  return (
    <div className="flex flex-col gap-1">
      <ol className="-mx-2 flex flex-col">
        <AnimatePresence initial={false}>
          {room.queue.map((item, i) => (
            <motion.li
              key={item.id}
              layout
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: "auto", transition: { duration: 0.2, ease: [0.23, 1, 0.32, 1] } }}
              exit={{ opacity: 0, height: 0, transition: { duration: 0.16, ease: "easeIn" } }}
              className="group overflow-hidden"
            >
              <div className="flex items-center gap-3 rounded-control p-2 hover:bg-white/6">
                <Art
                  src={item.media.background ?? art.background(item.media.imdbId)}
                  alt=""
                  fallbackTitle={item.media.name}
                  className="aspect-video w-16 shrink-0 rounded-[6px] img-outline"
                />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-body font-medium" title={item.media.name}>
                    {item.media.name}
                  </span>
                  <span className="block truncate text-caption text-fg-faint">
                    {item.media.season !== undefined ? `${episodeLabel(item.media.season, item.media.episode)} · ` : ""}
                    {names.get(item.addedBy) ?? "someone"}
                  </span>
                </span>
                <span className="flex shrink-0 md:opacity-0 md:group-focus-within:opacity-100 md:group-hover:opacity-100">
                  <IconButton size="sm" label={`Play ${item.media.name} now`} onClick={() => void play({ token, roomId: room._id, itemId: item.id })}>
                    <PlayIcon weight="fill" />
                  </IconButton>
                  {i > 0 && (
                    <IconButton size="sm" label="Move up" onClick={() => void move({ token, roomId: room._id, itemId: item.id, to: i - 1 })}>
                      <ArrowUpIcon />
                    </IconButton>
                  )}
                  <IconButton
                    size="sm"
                    label={`Remove ${item.media.name}`}
                    className="hover:text-danger"
                    onClick={async () => {
                      await remove({ token, roomId: room._id, itemId: item.id });
                      playRemove();
                      toast(`Removed ${item.media.name} from Up next`, {
                        duration: 5000,
                        action: { label: "Undo", onClick: () => void restore({ token, roomId: room._id, item, index: i }) },
                      });
                    }}
                  >
                    <TrashIcon />
                  </IconButton>
                </span>
              </div>
            </motion.li>
          ))}
        </AnimatePresence>
      </ol>
      {autoNext && <p className="text-caption text-fg-faint">Then {mediaLabel(autoNext)}.</p>}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Chat

export const REACTIONS = ["😂", "😮", "😍", "🔥", "😭", "👏"];

export function ChatPanel({ room, onClose }: { room: RoomData; onClose: () => void }) {
  return (
    <SidePanel title="Chat" onClose={onClose}>
      <ChatBody room={room} />
    </SidePanel>
  );
}

/** Messages, plus what happened in the party ("Friend put on Dune") as quiet lines between them. */
export function ChatBody({ room }: { room: RoomData }) {
  const { token, me } = useAuthed();
  const messages = useQuery(api.messages.list, { token, roomId: room._id });
  const send = useMutation(api.messages.send);
  const profiles = useQuery(api.profiles.list);
  const [text, setText] = useState("");
  const list = useRef<HTMLDivElement>(null);
  const byId = new Map((profiles ?? []).map((p) => [p._id, p]));
  const shown = (messages ?? []).filter((m) => m.kind !== "reaction");

  useEffect(() => {
    list.current?.scrollTo({ top: list.current.scrollHeight });
  }, [shown.length]);

  return (
    <>
      <div ref={list} className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain px-6 py-2">
        {shown.length === 0 && (
          <p className="m-auto max-w-[28ch] py-12 text-center text-body text-fg-faint">
            Messages stay with this party. Say something, or react from the bar below.
          </p>
        )}
        {shown.map((m) => {
          const author = byId.get(m.profileId);
          if (m.kind === "event")
            return (
              <p key={m._id} className="text-center text-caption text-fg-faint">
                <span className="text-fg-muted">{m.profileId === me._id ? "You" : (author?.name ?? "Someone")}</span> {m.body}
              </p>
            );
          const mine = m.profileId === me._id;
          return (
            <div key={m._id} className={cx("flex gap-2", mine && "flex-row-reverse")}>
              {author && <Avatar name={author.name} hue={author.hue} size={24} className="mt-0.5" />}
              <p
                className={cx(
                  "max-w-[80%] rounded-[14px] px-3 py-2 text-body break-words",
                  mine ? "bg-accent/20 text-fg" : "bg-white/8 text-fg",
                )}
              >
                {m.body}
              </p>
            </div>
          );
        })}
      </div>
      <div className="flex flex-col gap-3 border-t border-line px-6 py-4">
        <div className="flex gap-1">
          {REACTIONS.map((r) => (
            <button
              key={r}
              aria-label={`React ${r}`}
              onClick={() => void send({ token, roomId: room._id, kind: "reaction", body: r })}
              className="press grid size-10 place-items-center rounded-full text-[20px] hover:bg-white/8"
            >
              {r}
            </button>
          ))}
        </div>
        <form
          className="flex items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!text.trim()) return;
            void send({ token, roomId: room._id, kind: "chat", body: text });
            playSend();
            setText("");
          }}
        >
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Message"
            aria-label="Message"
            maxLength={500}
            className="h-11 min-w-0 flex-1 rounded-full bg-white/8 px-4 text-subhead text-fg outline-none placeholder:text-fg-faint focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-accent"
          />
          <IconButton type="submit" label="Send" className="bg-accent text-on-accent hover:bg-accent-hover">
            <PaperPlaneRightIcon weight="fill" />
          </IconButton>
        </form>
      </div>
    </>
  );
}

/** Reactions float up over the picture for a moment, then leave. */
export function ReactionLayer({ room }: { room: RoomData }) {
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
    <div className="pointer-events-none absolute right-8 bottom-28 h-64 w-24">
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
