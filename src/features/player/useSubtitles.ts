// Subtitles: the options for this file, the one picked (or the profile's language), its cues, and the line on screen.
import { useEffect, useMemo, useState } from "react";
import type { Me } from "../../data/session";
import type { RoomData } from "../party";
import { cuesAt, loadCues, useSubtitleOptions, type Cue } from "./subtitles";

export function useSubtitles(video: HTMLVideoElement | null, room: RoomData, me: Me) {
  const m = room.media!;
  const stream = room.stream!;
  // Subtitles are indexed by IMDb; anime episodes look them up through their IMDb mapping.
  const subtitleId = m.ref
    ? m.ref.season !== undefined && m.ref.episode !== undefined
      ? `${m.ref.imdbId}:${m.ref.season}:${m.ref.episode}`
      : m.ref.imdbId
    : m.videoId;
  const subs = useSubtitleOptions(m.type, subtitleId, stream.osHash, stream.size);
  const [subPick, setSubPick] = useState<string | null | undefined>(undefined); // undefined = automatic
  const [subOffset, setSubOffset] = useState(0);
  const autoSub = useMemo(
    () => (me.prefs.subLang ? subs?.find((s) => s.lang === me.prefs.subLang)?.id ?? null : null),
    [subs, me.prefs.subLang],
  );
  const subId = subPick === undefined ? autoSub : subPick;
  const subOption = subs?.find((s) => s.id === subId);
  const [cues, setCues] = useState<Cue[]>([]);
  const [subError, setSubError] = useState(false);
  useEffect(() => {
    setCues([]);
    setSubError(false);
    if (!subOption) return;
    let alive = true;
    loadCues(subOption.url).then(
      (c) => alive && setCues(c),
      () => alive && setSubError(true),
    );
    return () => {
      alive = false;
    };
  }, [subOption]);
  const [cueHtml, setCueHtml] = useState("");
  useEffect(() => {
    if (!video || cues.length === 0) {
      setCueHtml("");
      return;
    }
    let frame = 0;
    let last = "";
    const tick = () => {
      const html = cuesAt(cues, video.currentTime - subOffset)
        .map((c) => c.html)
        .join("<br>");
      if (html !== last) {
        last = html;
        setCueHtml(html);
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [video, cues, subOffset]);
  return { subs, subId, setSubPick, subOffset, setSubOffset, subError, cueHtml };
}
