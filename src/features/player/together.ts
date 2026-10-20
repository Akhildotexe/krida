// Watching in step: holding for whoever is buffering, and skipping intros and recaps once, for everyone.
import { useEffect, useRef, useState, type RefObject } from "react";
import type { Me } from "../../data/session";
import type { Member, RoomData } from "../party";
import type { useRoomSync } from "./playbackSync";
import { inside, landing, skippedAt, type Part } from "./skips";
import type { SkipPart } from "./automatic";

/** How long "Skipped intro" offers Watch it. A toast with a button gets time to read and reach. */
export const RECEIPT_SECONDS = 8;

/**
 * Who the room holds for, and who leads. The first viewer who isn't buffering leads, so the leader is the same on
 * every screen. Alone, you still hold for yourself: it stops the room's clock where the picture stalled, so it doesn't
 * jump ahead once it loads. Only `together` says anyone is waiting.
 */
export function bufferingHold(online: Member[], myId: string, buffering: boolean) {
  const isBuffering = (x: Member) => (x.isMe ? buffering : x.buffering);
  const watchers = online.filter((x) => x.watching || x.isMe).sort((a, b) => a._id.localeCompare(b._id));
  const holdFor = watchers.filter(isBuffering);
  const leader = watchers.find((x) => !isBuffering(x)) ?? watchers[0];
  return { holdFor, iLead: leader?._id === myId, together: watchers.length > 1 };
}

/**
 * Hold for whoever is buffering (yourself included), then carry on together. Without this, a stalled viewer falls
 * behind, jumps ahead to catch up, and lands somewhere TorBox hasn't converted yet. The leader pauses the room and
 * starts it again.
 */
export function useBufferingHold({ video, room, online, me, buffering, sync, setBlocked }: {
  video: HTMLVideoElement | null;
  room: RoomData;
  online: Member[];
  me: Me;
  buffering: boolean;
  sync: ReturnType<typeof useRoomSync>;
  setBlocked: (blocked: boolean) => void;
}) {
  const { holdFor, iLead, together } = bufferingHold(online, me._id, buffering);
  const waitingForOthers = room.playback.action === "wait" && !room.playback.playing;
  useEffect(() => {
    if (!iLead || !video) return;
    const p = room.playback;
    if (p.playing && holdFor.length > 0) {
      // A short stall right after starting or seeking is normal; only hold for a real one.
      const t = setTimeout(() => sync.send("wait", false, video.currentTime), 2500);
      return () => clearTimeout(t);
    }
    if (waitingForOthers) {
      // Carry on once everyone has caught up, or after 20 seconds so one bad connection can't stall the party.
      const waited = Date.now() - p.anchorAt;
      const delay = holdFor.length === 0 ? 600 : Math.max(0, 20_000 - waited);
      const t = setTimeout(() => {
        video.play().catch(() => setBlocked(true));
        sync.send("resume", true, video.currentTime);
      }, delay);
      return () => clearTimeout(t);
    }
  }, [iLead, video, room.playback.seq, holdFor.length, waitingForOthers]); // eslint-disable-line react-hooks/exhaustive-deps
  return { holdFor, iLead, waitingForOthers, together };
}

export type Receipt = { parts: SkipPart[]; seq: number };

/**
 * Only playback running into an intro or recap skips it (opening an episode inside one counts); a seek into one
 * never does. The leader seeks once, for everyone, and everyone sees what was skipped, with a moment to bring it back.
 */
export function useAutoSkip({ video, room, time, iLead, waitingForOthers, autoParts, declined, seekTo }: {
  video: HTMLVideoElement | null;
  room: RoomData;
  time: number;
  iLead: boolean;
  waitingForOthers: boolean;
  autoParts: Part<SkipPart>[];
  declined: RefObject<Set<SkipPart>>;
  seekTo: (t: number, action?: "seek" | "skip") => void;
}) {
  const stream = room.stream!;
  const lastTick = useRef<number | null>(null);
  useEffect(() => {
    if (!video || video.paused) return;
    const prev = lastTick.current;
    lastTick.current = time;
    if (prev !== null && Math.abs(time - prev) > 2) return;
    if (!iLead || waitingForOthers) return;
    for (const seg of autoParts) {
      if ((prev === null || prev < seg.start) && inside(seg, time)) {
        // One seek past this part and any it overlaps or nearly touches (a recap running into the intro).
        const to = landing(autoParts, seg.end);
        // Just before the end, so a part that starts later is run into, not jumped to.
        lastTick.current = to - 0.01;
        seekTo(to, "skip");
        return;
      }
    }
  }, [time]); // eslint-disable-line react-hooks/exhaustive-deps

  const [receipt, setReceipt] = useState<Receipt | null>(null);
  // Hovering or focusing it holds the timer. Keyed to one receipt, so a hover that never got its pointerleave
  // can't hold the next.
  const [heldSeq, setHeldSeq] = useState<number | null>(null);
  const [focusedSeq, setFocusedSeq] = useState<number | null>(null);
  useEffect(() => {
    const p = room.playback;
    if (p.action !== "skip" || Date.now() - p.anchorAt > RECEIPT_SECONDS * 1000) return;
    const parts = skippedAt(autoParts, p.position);
    if (parts.length > 0) setReceipt({ parts, seq: p.seq });
  }, [room.playback.seq]); // eslint-disable-line react-hooks/exhaustive-deps
  const watchSkipped = () => {
    if (!receipt) return;
    for (const part of receipt.parts) declined.current.add(part);
    const start = Math.min(...receipt.parts.map((part) => stream[part]?.start ?? Infinity));
    setReceipt(null);
    if (Number.isFinite(start)) seekTo(start);
  };
  return { receipt, dismissReceipt: () => setReceipt(null), held: !!receipt && (heldSeq === receipt.seq || focusedSeq === receipt.seq), setHeldSeq, setFocusedSeq, watchSkipped };
}
