import { useMutation } from "convex/react";
import { ArrowLeftIcon, PlayIcon } from "@phosphor-icons/react";
import { api } from "../../convex/_generated/api";
import { useAuthed } from "../lib/session";
import { Button, IconButton } from "../components/ui";
import { Finder, type Pick } from "./Finder";
import { ChatBody, ChatButton, PartyButton, QueueList } from "./panels";
import type { Member, RoomData } from "./shared";

/**
 * The party with nothing playing yet: everyone lands here, looks for something together, and lines
 * things up. Chat sits beside it, because this is where the deciding happens.
 */
export function Lobby({
  room,
  online,
  onPick,
  onBack,
  onParty,
  partyOpen,
  onChat,
  chatOpen,
}: {
  room: RoomData;
  online: Member[];
  onPick: (pick: Pick) => void;
  onBack: () => void;
  onParty: () => void;
  partyOpen: boolean;
  onChat: () => void;
  chatOpen: boolean;
}) {
  const { token, me } = useAuthed();
  const queuePlay = useMutation(api.rooms.queuePlay);
  const others = online.filter((m) => !m.isMe);
  const who = others.length
    ? `You and ${others.map((m) => m.name).join(" and ")} are here.`
    : "Invite someone from Party, or start without them.";

  return (
    <div className="relative isolate h-full overflow-y-auto overscroll-contain bg-page">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-[60dvh]"
        style={{
          background: `radial-gradient(60% 70% at 15% 0%, oklch(0.36 0.07 ${me.hue} / 0.4), transparent 70%), radial-gradient(45% 60% at 85% 0%, oklch(0.36 0.07 ${others[0]?.hue ?? 75} / 0.3), transparent 70%)`,
        }}
      />
      <header className="sticky top-0 z-10 flex items-center gap-3 bg-page/80 px-4 py-3 backdrop-blur-xl md:px-8">
        <IconButton label="Back" onClick={onBack}>
          <ArrowLeftIcon />
        </IconButton>
        <p className="min-w-0 flex-1 truncate text-subhead font-semibold">Watch party</p>
        <PartyButton online={online} count={room.queue.length} active={partyOpen} onClick={onParty} />
        <span className="lg:hidden">
          <ChatButton room={room} active={chatOpen} onClick={onChat} />
        </span>
      </header>

      <div className="mx-auto flex w-full max-w-[1400px] gap-8 px-4 pt-6 pb-16 md:px-8">
        <main className="flex min-w-0 flex-1 flex-col gap-8">
          <div className="flex flex-col gap-2">
            <h1 className="font-display text-[length:clamp(2rem,1.4rem+2.4vw,3rem)] leading-[1.05] font-semibold tracking-[-0.025em]">
              What are we watching?
            </h1>
            <p className="text-subhead text-fg-muted">{who}</p>
          </div>

          {room.queue.length > 0 && (
            <section className="flex flex-col gap-3 lg:hidden">
              <QueueHeader room={room} onStart={() => void queuePlay({ token, roomId: room._id, itemId: room.queue[0].id })} />
              <QueueList room={room} />
            </section>
          )}

          <Finder onPick={onPick} />
        </main>

        <aside className="sticky top-20 hidden h-[calc(100dvh-104px)] w-[360px] shrink-0 flex-col gap-4 lg:flex">
          <section className="flex max-h-[45%] flex-col gap-3 rounded-sheet bg-surface p-5 shadow-raised">
            <QueueHeader room={room} onStart={() => void queuePlay({ token, roomId: room._id, itemId: room.queue[0].id })} />
            <div className="-mx-1 min-h-0 overflow-y-auto overscroll-contain px-1">
              <QueueList room={room} />
            </div>
          </section>
          <section className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-sheet bg-surface shadow-raised">
            <h2 className="px-6 pt-5 pb-1 text-title font-semibold">Chat</h2>
            <ChatBody room={room} />
          </section>
        </aside>
      </div>
    </div>
  );
}

function QueueHeader({ room, onStart }: { room: RoomData; onStart: () => void }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <h2 className="text-title font-semibold">Up next</h2>
      {room.queue.length > 0 && (
        <Button variant="primary" className="h-9 px-4" icon={<PlayIcon weight="fill" />} onClick={onStart}>
          Start
        </Button>
      )}
    </div>
  );
}
