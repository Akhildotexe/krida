import { useEffect, useRef, useState, type ReactNode } from "react";
import { useNavigate } from "react-router";
import { useMutation, useQuery } from "convex/react";
import { AnimatePresence, motion } from "motion/react";
import { toast } from "sonner";
import {
  ArrowUpIcon,
  ChatCircleIcon,
  CheckIcon,
  CopyIcon,
  ListIcon,
  PaperPlaneRightIcon,
  PlayIcon,
  SignOutIcon,
  SquaresFourIcon,
  TrashIcon,
  UserPlusIcon,
  XIcon,
} from "@phosphor-icons/react";
import { api } from "../../convex/_generated/api";
import { useAuthed } from "../lib/session";
import { art } from "../lib/cinemeta";
import { episodeLabel } from "../lib/format";
import type { Media } from "../lib/play";
import { Art } from "../components/artwork";
import { Avatar, Button, cx, IconButton, Segmented } from "../components/ui";
import { Finder, type Pick } from "./Finder";
import { mediaLabel, type Member, type RoomData } from "./shared";

export type PanelName = "people" | "chat" | "upnext";

// ---------------------------------------------------------------------------------------------
// Buttons that open panels

export function PeopleButton({ online, onClick }: { online: Member[]; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      aria-label="People in this party"
      className="press flex h-10 items-center gap-2 rounded-full bg-black/40 pr-3 pl-1.5 backdrop-blur-md hover:bg-black/60"
    >
      <span className="flex -space-x-2">
        {online.slice(0, 3).map((m) => (
          <Avatar key={m._id} name={m.name} hue={m.hue} size={28} ring className="ring-black/60" />
        ))}
      </span>
      <UserPlusIcon size={18} />
    </button>
  );
}

export function UpNextButton({ count, active, onClick }: { count: number; active: boolean; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      aria-label={count ? `Up next, ${count} lined up` : "Up next"}
      aria-pressed={active}
      className="press flex h-10 items-center gap-2 rounded-full bg-black/40 px-3 text-body font-medium backdrop-blur-md hover:bg-black/60"
    >
      <ListIcon size={18} weight={active ? "bold" : "regular"} />
      <span className="hidden sm:inline">Up next</span>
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
  onClose,
  children,
  padded = true,
  wide,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  padded?: boolean;
  wide?: boolean;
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
        "absolute inset-x-0 bottom-0 z-20 flex max-h-[75dvh] flex-col rounded-t-sheet bg-raised/95 shadow-overlay backdrop-blur-xl",
        "md:inset-y-4 md:right-4 md:left-auto md:max-h-none md:rounded-sheet",
        wide ? "md:w-[440px]" : "md:w-[360px]",
      )}
    >
      <div className="flex items-center justify-between px-6 pt-5 pb-3">
        <h2 className="text-title font-semibold">{title}</h2>
        <IconButton label="Close" size="sm" onClick={onClose} className="-mr-2">
          <XIcon />
        </IconButton>
      </div>
      <div className={cx("flex min-h-0 flex-1 flex-col", padded && "overflow-y-auto overscroll-contain px-4 pb-6")}>
        {children}
      </div>
    </motion.aside>
  );
}

export function PeoplePanel({
  room,
  online,
  onClose,
}: {
  room: RoomData;
  online: Member[];
  onClose: () => void;
}) {
  const { token, me } = useAuthed();
  const navigate = useNavigate();
  const profiles = useQuery(api.profiles.list);
  const invites = useQuery(api.invites.forRoom, { token, roomId: room._id });
  const send = useMutation(api.invites.send);
  const leave = useMutation(api.rooms.leave);
  const [copied, setCopied] = useState(false);
  const onlineById = new Map(online.map((m) => [m._id, m]));

  return (
    <SidePanel title="People" onClose={onClose}>
      <ul className="flex flex-col gap-1">
        {(profiles ?? []).map((p) => {
          const here = onlineById.get(p._id);
          const invite = invites?.filter((i) => i.toId === p._id).sort((a, b) => b.createdAt - a.createdAt)[0];
          const status = here
            ? here.buffering
              ? "Buffering…"
              : here.watching
                ? "Watching"
                : "Browsing, still in the party"
            : invite?.status === "pending"
              ? "Invited, waiting…"
              : invite?.status === "declined"
                ? "Said not now"
                : "Not here";
          return (
            <li key={p._id} className="flex h-14 items-center gap-3 rounded-control px-2">
              <span className="relative">
                <Avatar name={p.name} hue={p.hue} size={36} />
                {here && (
                  <span
                    className={cx(
                      "absolute -right-0.5 -bottom-0.5 size-3 rounded-full ring-2 ring-raised",
                      here.watching ? "bg-success" : "bg-fg-faint",
                    )}
                  />
                )}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-body font-medium">
                  {p.name}
                  {p._id === me._id && <span className="text-fg-faint"> (you)</span>}
                </span>
                <span className="block truncate text-caption text-fg-faint">{status}</span>
              </span>
              {!here && p._id !== me._id && (
                <Button
                  variant={invite?.status === "pending" ? "ghost" : "primary"}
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
      <div className="mt-6 flex flex-col gap-2 border-t border-line pt-6">
        <p className="text-body text-fg-muted">Or send the link. It only opens after signing in.</p>
        <Button
          className="self-start"
          icon={
            <span className="relative grid size-[1em] place-items-center">
              <AnimatePresence mode="popLayout" initial={false}>
                <motion.span
                  key={copied ? "ok" : "copy"}
                  initial={{ opacity: 0, scale: 0.25, filter: "blur(4px)" }}
                  animate={{ opacity: 1, scale: 1, filter: "blur(0px)" }}
                  exit={{ opacity: 0, scale: 0.25, filter: "blur(4px)" }}
                  transition={{ type: "spring", duration: 0.3, bounce: 0 }}
                  className="grid place-items-center"
                >
                  {copied ? <CheckIcon weight="bold" /> : <CopyIcon />}
                </motion.span>
              </AnimatePresence>
            </span>
          }
          onClick={async () => {
            await navigator.clipboard.writeText(location.href).catch(() => {});
            setCopied(true);
            setTimeout(() => setCopied(false), 1600);
          }}
        >
          {copied ? "Copied" : "Copy party link"}
        </Button>
      </div>
      {room.kind === "party" && (
        <div className="mt-6 border-t border-line pt-6">
          <Button
            variant="ghost"
            icon={<SignOutIcon />}
            className="-ml-3 hover:text-danger"
            onClick={async () => {
              await leave({ token, roomId: room._id, announce: true });
              navigate("/");
            }}
          >
            Leave the party
          </Button>
        </div>
      )}
    </SidePanel>
  );
}

/**
 * What plays next. The queue is shared: anyone can add, reorder, play or remove, and Find adds to it
 * without leaving the picture.
 */
export function UpNextPanel({
  room,
  autoNext,
  onPick,
  onClose,
}: {
  room: RoomData;
  autoNext?: Media;
  onPick: (pick: Pick) => void;
  onClose: () => void;
}) {
  const [tab, setTab] = useState<"queue" | "find">(room.queue.length ? "queue" : "find");
  return (
    <SidePanel title="Up next" onClose={onClose} wide padded={false}>
      <div className="px-6 pb-3">
        <Segmented
          label="Up next"
          value={tab}
          onChange={setTab}
          options={[
            { value: "queue", label: "Lined up", count: room.queue.length },
            { value: "find", label: "Find something" },
          ]}
        />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-6 pb-6">
        {tab === "queue" ? (
          <QueueList room={room} autoNext={autoNext} onFind={() => setTab("find")} />
        ) : (
          <Finder onPick={onPick} autoFocus />
        )}
      </div>
      {room.kind === "party" && room.status !== "idle" && (
        <div className="border-t border-line px-6 py-3">
          <StopButton room={room} />
        </div>
      )}
    </SidePanel>
  );
}

export function QueueList({
  room,
  autoNext,
  onFind,
}: {
  room: RoomData;
  autoNext?: Media;
  onFind?: () => void;
}) {
  const { token } = useAuthed();
  const profiles = useQuery(api.profiles.list);
  const play = useMutation(api.rooms.queuePlay);
  const remove = useMutation(api.rooms.queueRemove);
  const restore = useMutation(api.rooms.queueRestore);
  const move = useMutation(api.rooms.queueMove);
  const names = new Map((profiles ?? []).map((p) => [p._id, p.name]));

  return (
    <div className="flex flex-col gap-4">
      {room.queue.length === 0 ? (
        <div className="flex flex-col items-start gap-3 rounded-card bg-white/4 p-4">
          <p className="text-body font-medium">Nothing lined up</p>
          <p className="text-body text-fg-muted">
            {autoNext
              ? `When this ends, ${mediaLabel(autoNext)} plays next. Add anything to play it first.`
              : "Add movies or episodes and they play one after another."}
          </p>
          {onFind && (
            <Button className="h-9" onClick={onFind}>
              Find something
            </Button>
          )}
        </div>
      ) : (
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
                  <span className="w-4 shrink-0 text-center text-caption text-fg-faint tabular-nums">{i + 1}</span>
                  <Art
                    src={item.media.background ?? art.background(item.media.imdbId)}
                    alt=""
                    fallbackTitle={item.media.name}
                    className="aspect-video w-20 shrink-0 rounded-[6px] img-outline"
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-body font-medium" title={item.media.name}>
                      {item.media.name}
                    </span>
                    <span className="block truncate text-caption text-fg-faint">
                      {item.media.season !== undefined ? `${episodeLabel(item.media.season, item.media.episode)} · ` : ""}
                      added by {names.get(item.addedBy) ?? "someone"}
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
      )}
      {room.queue.length > 0 && autoNext && (
        <p className="text-caption text-fg-faint">After these, {mediaLabel(autoNext)} plays.</p>
      )}
    </div>
  );
}

/** Stops for everyone and goes back to the party's picking screen. */
function StopButton({ room }: { room: RoomData }) {
  const { token } = useAuthed();
  const stop = useMutation(api.rooms.stop);
  return (
    <Button variant="ghost" className="-ml-3" icon={<SquaresFourIcon />} onClick={() => void stop({ token, roomId: room._id })}>
      Stop and pick something else
    </Button>
  );
}

// ---------------------------------------------------------------------------------------------
// Chat

export const REACTIONS = ["😂", "😮", "😍", "🔥", "😭", "👏"];

export function ChatPanel({ room, onClose }: { room: RoomData; onClose: () => void }) {
  return (
    <SidePanel title="Chat" onClose={onClose} padded={false}>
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
            setText("");
          }}
        >
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Message"
            aria-label="Message"
            maxLength={500}
            className="h-11 min-w-0 flex-1 rounded-full bg-white/8 px-4 text-subhead text-fg outline-none placeholder:text-fg-faint focus-visible:outline-2 focus-visible:outline-accent"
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
