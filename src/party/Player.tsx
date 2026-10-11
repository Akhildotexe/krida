import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useMutation } from "convex/react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import Hls from "hls.js";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import {
  ArrowClockwiseIcon,
  ArrowLeftIcon,
  CheckIcon,
  ClockClockwiseIcon,
  ClockCounterClockwiseIcon,
  ClosedCaptioningIcon,
  CornersInIcon,
  CornersOutIcon,
  DotsThreeIcon,
  FastForwardIcon,
  FilmStripIcon,
  ListNumbersIcon,
  PauseIcon,
  PlayIcon,
  SignOutIcon,
  SkipForwardIcon,
  SmileyIcon,
  SquaresFourIcon,
  TranslateIcon,
  WarningCircleIcon,
} from "@phosphor-icons/react";
import { api } from "../../convex/_generated/api";
import { currentScreen } from "../lib/screen";
import { useAuthed } from "../lib/session";
import { canFullscreen, toggleFullscreen as toggleAppFullscreen, useFullscreen } from "../lib/fullscreen";
import { useUpdateProfile } from "../lib/profile";
import { art } from "../lib/cinemeta";
import { episodeLabel, formatSize, formatTime, languageName } from "../lib/format";
import type { Media } from "../lib/play";
import { inside, landing, skippedAt, type Part } from "../player/skips";
import { useRoomSync, type Playback } from "../player/sync";
import { cuesAt, loadCues, useSubtitleOptions, type Cue } from "../player/subtitles";
import { Art } from "../components/artwork";
import { Avatar, Button, cx, IconButton, Spinner, Toggle } from "../components/ui";
import { MenuLabel, MenuRow, Popover, SubtitleMenu, Timeline, Volume } from "./controls";
import { ReactionLayer, useChatOverlayPref, type UpNext } from "./panels";
import { ReactionPicker } from "./soundboard";
import { mediaLabel, SITE, useServerNow, type Member, type RoomData } from "./shared";

// ---------------------------------------------------------------------------------------------
// The player

type Menu = "audio" | "subs" | "auto" | "react" | "more" | null;

type AutoKey = "skipIntro" | "skipRecap" | "autoNext";
const AUTO_ROWS: { key: AutoKey; label: string }[] = [
  { key: "skipIntro", label: "Skip intros" },
  { key: "skipRecap", label: "Skip recaps" },
  { key: "autoNext", label: "Play next episode" },
];
/** Parts that skip themselves. Credits never do: films have scenes after them, and episodes get Up next. */
const AUTO_SKIPS = [
  { part: "intro", setting: "skipIntro" },
  { part: "recap", setting: "skipRecap" },
] as const;
type SkipPart = (typeof AUTO_SKIPS)[number]["part"];
/** Shorter "intros" are usually bad data. */
const MIN_AUTO_SKIP = 5;
/** How long "Skipped intro" offers Watch it. A toast with a button gets time to read and reach. */
const RECEIPT_SECONDS = 8;
// The controls: two small capsules of glass, not a bar across the picture. Every button is 44px, touching, so
// there's no dead gap between targets. Narrow players fold the rarer buttons into More (see the right capsule).
const CAPSULE = "glass refract flex shrink-0 items-center rounded-full p-1";
const CAP = "size-11 hover:bg-white/14";
/** A menu's button while its menu is open: lit, like the selected tab. */
const capOpen = (open: boolean) => cx("size-11", open ? "lens" : "hover:bg-white/14");
/**
 * Glass can't blur under an ancestor that is fading (it only sees the picture once the fade ends), so each piece
 * of glass fades itself. Once faded out it's hidden, so it stops blurring the video; it shows again at once.
 * Keeps `press`'s spring on release.
 */
const fade = (shown: boolean) =>
  shown
    ? "opacity-100 [transition:opacity_200ms,transform_320ms_var(--ease-spring)]"
    : "invisible opacity-0 [transition:opacity_200ms,visibility_0s_200ms,transform_320ms_var(--ease-spring)]";
const MotionButton = motion.create(Button);
/**
 * Where the right capsule stops folding buttons into More, by how many it has: Episodes (shows) and Audio
 * language (files with several tracks) each add one, and Change source folds with them.
 */
const FOLDS = [
  { more: "@xl:hidden", folded: "@max-xl:hidden" },
  { more: "@2xl:hidden", folded: "@max-2xl:hidden" },
  { more: "@3xl:hidden", folded: "@max-3xl:hidden" },
];
/** Titles in a row that may start on their own before asking whether anyone's still there. */
const STILL_WATCHING_AFTER = 3;
/** Up next's countdown, from the credits (or the end, after watching them). */
const AUTO_NEXT_SECONDS = 5;

function joinNames(names: string[]) {
  return names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

export function Player({
  room,
  online,
  panelOpen,
  partyButton,
  episodesOpen,
  onEpisodes,
  upNext,
  stoppedNext,
  onExit,
  onSources,
  onOpenParty,
}: {
  room: RoomData;
  online: Member[];
  panelOpen: boolean;
  /** The Party button, drawn for the controls' capsule. */
  partyButton: ReactNode;
  /** The show's episodes are open beside the picture. */
  episodesOpen: boolean;
  onEpisodes: () => void;
  upNext: UpNext;
  /** What would have played if nobody had stopped autoplay, for "Play it anyway". */
  stoppedNext?: Media;
  onExit: () => void;
  onSources: () => void;
  onOpenParty: () => void;
}) {
  const { token, me } = useAuthed();
  const stream = room.stream!;
  const [video, setVideo] = useState<HTMLVideoElement | null>(null);
  const heartbeat = useMutation(api.rooms.heartbeat);
  const saveProgress = useMutation(api.progress.save);
  const advance = useMutation(api.rooms.advance);
  const requestSwitch = useMutation(api.rooms.requestSwitch);
  const setStopAfter = useMutation(api.rooms.setStopAfter);
  const watchCreditsFor = useMutation(api.rooms.watchCredits);
  const stopParty = useMutation(api.rooms.stop);
  const leave = useMutation(api.rooms.leave);
  const sendMessage = useMutation(api.messages.send);
  const m = room.media!;
  const isSeries = m.type === "series";
  const nextUp = upNext.kind === "next" || upNext.kind === "episode" ? upNext : undefined;

  // ----- audio track: the profile's language when the file has it
  const preferredAudio = useMemo(() => {
    const i = stream.audios.findIndex((a) => a.language === me.prefs.audioLang);
    return i === -1 ? 0 : i;
  }, [stream.audios, me.prefs.audioLang]);
  const [audio, setAudio] = useState(preferredAudio);
  const src = `${SITE}/hls/playlist.m3u8?s=${stream._id}&a=${audio}&t=${token}`;

  // ----- playback state mirrored from the element
  const [paused, setPaused] = useState(true);
  // Half-second steps: enough for skips and Up next, and half the re-renders. The timeline keeps the exact time.
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(stream.duration ?? 0);
  const [waiting, setWaiting] = useState(true);
  /** The first frames are in: until then a paused video has nothing to play yet. */
  const [canPlay, setCanPlay] = useState(false);
  const [volume, setVolume] = useState(() => Number(localStorage.getItem("krida.volume") ?? 1));
  const [muted, setMuted] = useState(false);
  const fullscreen = useFullscreen();
  const [blocked, setBlocked] = useState(false);
  const [fatal, setFatal] = useState<string | null>(null);
  const [menu, setMenu] = useState<Menu>(null);
  const [active, setActive] = useState(true);
  const [ended, setEnded] = useState(false);

  const sync = useRoomSync({
    video,
    playback: room.playback as Playback,
    roomId: room._id,
    token,
    enabled: !!video && !fatal,
    onAutoplayBlocked: useCallback(() => setBlocked(true), []),
  });

  // ----- attach the stream
  useEffect(() => {
    if (!video) return;
    setFatal(null);
    const startAt = sync.expected();
    if (Hls.isSupported()) {
      let networkRetries = 0;
      const hls = new Hls({
        startPosition: startAt > 1 ? startAt : -1,
        maxBufferLength: 30,
        maxMaxBufferLength: 90,
        backBufferLength: 30,
        fragLoadPolicy: {
          default: {
            maxTimeToFirstByteMs: 20_000,
            maxLoadTimeMs: 60_000,
            timeoutRetry: { maxNumRetry: 4, retryDelayMs: 500, maxRetryDelayMs: 4000 },
            errorRetry: { maxNumRetry: 6, retryDelayMs: 1000, maxRetryDelayMs: 8000 },
          },
        },
      });
      hls.on(Hls.Events.ERROR, (_, data) => {
        if (!data.fatal) return;
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR && networkRetries < 3) {
          networkRetries++;
          setTimeout(() => hls.startLoad(), 1000 * networkRetries);
        } else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
          hls.recoverMediaError();
        } else {
          setFatal("The stream stopped loading.");
        }
      });
      hls.on(Hls.Events.FRAG_LOADED, () => (networkRetries = 0));
      hls.loadSource(src);
      hls.attachMedia(video);
      return () => hls.destroy();
    }
    if (video.canPlayType("application/vnd.apple.mpegurl")) {
      // Safari plays HLS natively.
      video.src = src;
      const seek = () => {
        if (startAt > 1) video.currentTime = startAt;
      };
      video.addEventListener("loadedmetadata", seek, { once: true });
      return () => {
        video.removeEventListener("loadedmetadata", seek);
        video.removeAttribute("src");
        video.load();
      };
    }
    setFatal("This browser can’t play HLS video.");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [video, src]);

  // ----- element events
  useEffect(() => {
    if (!video) return;
    video.volume = volume;
    const on = (type: string, fn: () => void) => {
      video.addEventListener(type, fn);
      return () => video.removeEventListener(type, fn);
    };
    const offs = [
      on("play", () => {
        setPaused(false);
        setBlocked(false);
        setEnded(false);
      }),
      on("pause", () => setPaused(true)),
      on("timeupdate", () => {
        const now = video.currentTime;
        setTime((t) => (Math.floor(t * 2) === Math.floor(now * 2) ? t : now));
      }),
      on("durationchange", () => Number.isFinite(video.duration) && setDuration(video.duration)),
      on("waiting", () => setWaiting(true)),
      on("playing", () => setWaiting(false)),
      on("canplay", () => {
        setWaiting(false);
        setCanPlay(true);
      }),
      on("seeking", () => setWaiting(true)),
      on("seeked", () => setWaiting(false)),
      on("ended", () => setEnded(true)),
      on("volumechange", () => setMuted(video.muted)),
    ];
    return () => offs.forEach((off) => off());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [video]);

  useEffect(() => {
    if (video) video.volume = volume;
    localStorage.setItem("krida.volume", String(volume));
  }, [video, volume]);

  // ----- start once the stream is ready: whoever started it presses play for everyone
  const autoStarted = useRef(false);
  useEffect(() => {
    if (!video || autoStarted.current) return;
    const p = room.playback;
    // Whoever picked this presses play for everyone. If they aren't in the player, the first person
    // who is does it instead, so nobody sits waiting.
    const watchers = online.filter((x) => x.watching).sort((a, b) => a._id.localeCompare(b._id));
    const pickerWatching = !!p.by && watchers.some((x) => x._id === p.by);
    const iAmStarter = pickerWatching ? p.by === me._id : (watchers[0]?._id ?? me._id) === me._id;
    if (p.action !== "ready" || p.playing || !iAmStarter) return;
    const start = () => {
      if (autoStarted.current) return;
      autoStarted.current = true;
      video.play().then(
        () => sync.send("play", true, video.currentTime),
        () => setBlocked(true),
      );
    };
    if (video.readyState >= 3) start();
    else {
      video.addEventListener("canplay", start, { once: true });
      return () => video.removeEventListener("canplay", start);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [video, room.playback.seq]);

  // ----- presence and progress
  // Buffering means "can't play here yet", whether or not we're paused, so a party that paused to
  // wait for us can tell when we've caught up.
  const roomRunning = room.playback.playing || room.playback.action === "wait";
  const buffering = waiting && (roomRunning || !paused);
  useEffect(() => {
    const beat = () => {
      if (!video) return;
      void heartbeat({
        token,
        roomId: room._id,
        position: video.currentTime,
        buffering,
        watching: true,
        screen: currentScreen(),
      }).catch(() => {});
    };
    beat();
    const id = setInterval(beat, 5000);
    return () => clearInterval(id);
  }, [video, buffering, heartbeat, token, room._id]);

  const mediaRef = useRef(m);
  mediaRef.current = m;
  // The server keeps a tick a minute; pausing, hiding the tab and leaving keep the exact spot.
  const save = useCallback((final = false) => {
    if (!video) return;
    const d = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : stream.duration ?? 0;
    if (d > 0 && video.currentTime > 5) {
      void saveProgress({ token, media: mediaRef.current, position: video.currentTime, duration: d, final }).catch(() => {});
    }
  }, [video, stream.duration, saveProgress, token]);
  useEffect(() => {
    const id = setInterval(() => !paused && save(), 30_000);
    return () => clearInterval(id);
  }, [paused, save]);
  useEffect(() => {
    if (paused) save(true);
  }, [paused, save]);
  useEffect(() => {
    const onHide = () => document.hidden && save(true);
    document.addEventListener("visibilitychange", onHide);
    return () => document.removeEventListener("visibilitychange", onHide);
  }, [save]);
  useEffect(() => () => save(true), [save]);

  // ----- controls
  const togglePlay = useCallback(() => {
    if (!video) return;
    if (video.paused) {
      video.play().catch(() => setBlocked(true));
      sync.send("play", true, video.currentTime);
    } else {
      video.pause();
      sync.send("pause", false, video.currentTime);
    }
  }, [video, sync]);

  const seekTo = useCallback(
    (t: number, action: "seek" | "skip" = "seek") => {
      if (!video) return;
      const target = Math.max(0, Math.min(t, (duration || Infinity) - 1));
      video.currentTime = target;
      setTime(target);
      sync.send(action, !video.paused, target);
    },
    [video, duration, sync],
  );

  // ----- skippable parts (IntroDB, or the file's own chapters): intro, recap, credits.
  // A skip is a seek, so in a party it moves everyone.
  const within = (seg?: { start: number; end: number }) => !!seg && time >= seg.start && time < seg.end - 1;
  const inIntro = within(stream.intro);
  const inRecap = within(stream.recap);
  const inOutro = within(stream.outro);
  const skip: { label: string; to: number; part: SkipPart | "outro" } | null = inIntro
    ? { label: "Skip intro", to: stream.intro!.end, part: "intro" }
    : inRecap
      ? { label: "Skip recap", to: stream.recap!.end, part: "recap" }
      : // With something up next or a stop, the credits get their own card.
        inOutro && !nextUp && upNext.kind !== "stopped"
        ? { label: "Skip credits", to: stream.outro!.end, part: "outro" }
        : null;

  // The whole app goes full screen, so the Party panel and toasts stay on screen and it lasts after you leave.
  // iPhones only let the video itself go full screen.
  const toggleFullscreen = useCallback(() => {
    if (canFullscreen()) toggleAppFullscreen();
    else (video as HTMLVideoElement & { webkitEnterFullscreen?: () => void })?.webkitEnterFullscreen?.();
  }, [video]);

  // ----- subtitles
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

  // ----- automatic playback: your own switches, or in a party everyone's. A skip or moving on
  // changes things for everyone, so it happens only when everyone watching has it on.
  const updateProfile = useUpdateProfile();
  const others = online.filter((x) => !x.isMe && x.watching);
  const mine = (key: AutoKey) => me.prefs[key] !== false;
  const allOn = (key: AutoKey) => mine(key) && others.every((x) => x.auto[key]);
  const setMine = (key: AutoKey, on: boolean) => void updateProfile({ token, prefsPatch: { [key]: on } });
  /** "On for both of you", or "On for you · off for Sam". */
  const whoHasIt = (key: AutoKey) => {
    const on = [...(mine(key) ? ["you"] : []), ...others.filter((x) => x.auto[key]).map((x) => x.name)];
    const off = [...(mine(key) ? [] : ["you"]), ...others.filter((x) => !x.auto[key]).map((x) => x.name)];
    const everyone = others.length === 1 ? "both of you" : "everyone";
    if (off.length === 0) return `On for ${everyone}`;
    if (on.length === 0) return `Off for ${everyone}`;
    return `On for ${joinNames(on)} · off for ${joinNames(off)}`;
  };
  const autoNextOn = allOn("autoNext");

  // The parts that would skip themselves right now. "Watch it" keeps one playing for the rest of the title.
  const declined = useRef(new Set<SkipPart>());
  const autoParts: Part<SkipPart>[] = AUTO_SKIPS.flatMap(({ part, setting }) => {
    const seg = stream[part];
    return seg && seg.end - seg.start >= MIN_AUTO_SKIP && !declined.current.has(part) && allOn(setting)
      ? [{ part, start: seg.start, end: seg.end }]
      : [];
  });
  // Pressing Skip recap also passes an intro it lands in, when intros skip themselves.
  const skipIntro = useCallback(() => {
    if (skip) seekTo(landing(autoParts, skip.to));
  }, [skip, seekTo, autoParts]);

  // ----- up next: what someone lined up, then the next episode. One decision for the whole room.
  // Skipping ahead mid-title is a switch, so it asks anyone else watching first.
  const playNext = useCallback(() => {
    if (!nextUp) return;
    save();
    void requestSwitch({ token, roomId: room._id, media: nextUp.media });
  }, [nextUp, save, requestSwitch, token, room._id]);
  // Warm the next episode a minute in, so moving on later starts at once. (Lined-up titles warm when chosen.)
  const warmNext = useMutation(api.rooms.warm);
  const warmed = useRef<string | null>(null);
  useEffect(() => {
    if (upNext.kind !== "episode" || time < 60 || warmed.current === upNext.media.videoId) return;
    warmed.current = upNext.media.videoId;
    void warmNext({ token, media: upNext.media, roomId: room._id }).catch(() => {});
  }, [upNext, time, token, warmNext, room._id]);

  const remaining = duration - time;
  // Once credits are reached, their last second must not restart the countdown.
  const atCredits = ended || (!!stream.outro && time >= stream.outro.start);
  // After a few titles started on their own, ask before starting another.
  const stillWatching =
    atCredits && !!nextUp && autoNextOn && room.autoStreak >= STILL_WATCHING_AFTER;
  // Watch credits puts Up next away until the end, for everyone. Here at once, before the room says so.
  const [creditsFor, setCreditsFor] = useState<string | null>(null);
  const watchingCredits = (room.credits?.videoId === m.videoId || creditsFor === m.videoId) && !ended;
  const watchCredits = () => {
    setCreditsFor(m.videoId);
    void watchCreditsFor({ token, roomId: room._id, videoId: m.videoId }).catch(() => {});
  };
  const showUpNext =
    !!nextUp && duration > 0 && !stillWatching && !watchingCredits && (atCredits || (!stream.outro && remaining < 40));
  const counting = atCredits && !!nextUp && autoNextOn && !stillWatching && !watchingCredits;

  // Count down and move on together. Every client counts; the server takes the first request. Watch credits
  // waits for the end, and "Stop here" turns autoplay off for the room; either ends everyone's countdown.
  const [countdown, setCountdown] = useState<number | null>(null);
  useEffect(() => {
    if (!counting) {
      setCountdown(null);
      return;
    }
    let left = AUTO_NEXT_SECONDS;
    setCountdown(left);
    // Stops at 0, where moving on takes over.
    const id = setInterval(() => {
      setCountdown(--left);
      if (left === 0) clearInterval(id);
    }, 1000);
    return () => clearInterval(id);
  }, [counting, nextUp?.media.videoId]); // eslint-disable-line react-hooks/exhaustive-deps
  const moveOn = useCallback(
    (media: Media, auto = false) => {
      save();
      void advance({ token, roomId: room._id, fromVideoId: m.videoId, media, auto });
    },
    [save, advance, token, room._id, m.videoId],
  );
  useEffect(() => {
    if (countdown === 0 && nextUp && counting) moveOn(nextUp.media, true);
  }, [countdown]); // eslint-disable-line react-hooks/exhaustive-deps

  // ----- who did what: someone else's pause, play or seek gets a short note with their name.
  const [note, setNote] = useState<{ key: number; who: Member | undefined; text: string } | null>(null);
  const lastSeq = useRef(room.playback.seq);
  useEffect(() => {
    const p = room.playback;
    if (p.seq === lastSeq.current) return;
    lastSeq.current = p.seq;
    if (!p.by || p.by === me._id) return;
    const text =
      p.action === "pause" ? "paused" : p.action === "play" ? "pressed play" : p.action === "seek" ? `skipped to ${formatTime(p.position)}` : null;
    if (text) setNote({ key: p.seq, who: room.members.find((x) => x._id === p.by), text });
  }, [room.playback.seq]); // eslint-disable-line react-hooks/exhaustive-deps
  const lastStop = useRef(room.stopAfter?.by ?? null);
  useEffect(() => {
    const by = room.stopAfter?.by ?? null;
    const was = lastStop.current;
    lastStop.current = by;
    if (!by || by === was || by === me._id) return;
    setNote({
      key: Date.now(),
      who: room.members.find((x) => x._id === by),
      text: `stopped autoplay after this${m.type === "series" ? " episode" : ""}`,
    });
  }, [room.stopAfter?.by]); // eslint-disable-line react-hooks/exhaustive-deps
  const lastCredits = useRef(room.credits?.by ?? null);
  useEffect(() => {
    const by = room.credits?.by ?? null;
    const was = lastCredits.current;
    lastCredits.current = by;
    if (!by || by === was || by === me._id || room.credits?.videoId !== m.videoId) return;
    setNote({ key: Date.now(), who: room.members.find((x) => x._id === by), text: "is watching the credits" });
  }, [room.credits?.by, room.credits?.videoId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!note) return;
    const t = setTimeout(() => setNote(null), 3000);
    return () => clearTimeout(t);
  }, [note]);

  // ----- chat over the picture while the panel is closed
  const [overlayOn] = useChatOverlayPref();
  const messages = useQuery(api.messages.list, { token, roomId: room._id });
  const serverNow = useServerNow(500);
  const mountedAt = useRef<number | null>(null);
  useEffect(() => {
    mountedAt.current ??= serverNow;
  }, [serverNow]);
  const floating = (messages ?? [])
    .filter(
      (x) =>
        x.kind === "chat" &&
        x.profileId !== me._id &&
        mountedAt.current !== null &&
        x.createdAt > mountedAt.current &&
        serverNow - x.createdAt < 6000,
    )
    .slice(-3);

  // ----- auto-hide
  const hideTimer = useRef<number | undefined>(undefined);
  const wake = useCallback(() => {
    setActive(true);
    window.clearTimeout(hideTimer.current);
    hideTimer.current = window.setTimeout(() => setActive(false), 2800);
  }, []);
  useEffect(() => {
    wake();
    return () => window.clearTimeout(hideTimer.current);
  }, [wake]);
  const visible = active || paused || menu !== null || blocked || !!fatal;

  // ----- keyboard
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (target.closest("dialog")) return;
      // Hidden controls can't take focus, so Tab brings them back before it moves.
      if (e.key === "Tab") {
        wake();
        return;
      }
      // Escape closes a menu even from a switch inside it, and hands focus back to the button that opened it.
      if (e.key === "Escape" && menu) {
        target.closest('[role="dialog"]')?.parentElement?.querySelector<HTMLElement>('[aria-expanded="true"]')?.focus();
        setMenu(null);
        wake();
        return;
      }
      if (target.closest("input, textarea, select, [contenteditable]")) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const key = e.key.toLowerCase();
      // Shift+N moves on, like YouTube; it asks the others first, as the button does.
      if (key === "n" && e.shiftKey) {
        if (!nextUp) return;
        playNext();
        wake();
        return;
      }
      // Space presses a focused button ("Switch now", "Keep watching"); it only plays or pauses from elsewhere.
      if (key === " " && target.closest('button, a[href], [role="button"], [role="switch"]')) return;
      if (key === " " || key === "k") {
        e.preventDefault();
        togglePlay();
      } else if (key === "arrowleft" || key === "j") {
        e.preventDefault();
        seekTo((video?.currentTime ?? 0) - 10);
      } else if (key === "arrowright" || key === "l") {
        e.preventDefault();
        seekTo((video?.currentTime ?? 0) + 10);
      } else if (key === "arrowup") {
        e.preventDefault();
        setVolume((v) => Math.min(1, +(v + 0.1).toFixed(2)));
      } else if (key === "arrowdown") {
        e.preventDefault();
        setVolume((v) => Math.max(0, +(v - 0.1).toFixed(2)));
      } else if (key === "f") toggleFullscreen();
      else if (key === "m" && video) video.muted = !video.muted;
      else if (key === "c") setSubPick(subId ? null : (subs?.find((s) => s.lang === (me.prefs.subLang ?? "eng"))?.id ?? null));
      else if (key === "s" && skip) skipIntro();
      else if (key === "a") setMenu(menu === "auto" ? null : "auto");
      else if (key === "e" && isSeries) {
        setMenu(null);
        onEpisodes();
      }
      // Reactions only exist in a party; elsewhere the menu would open nothing and hold the controls up.
      else if (key === "r" && room.kind === "party") setMenu((x) => (x === "react" ? null : "react"));
      else return;
      wake();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [togglePlay, seekTo, toggleFullscreen, video, wake, subId, subs, me.prefs.subLang, skip, skipIntro, menu, room.kind, nextUp, playNext, isSeries, onEpisodes]);

  const othersBuffering = online.filter((x) => !x.isMe && x.buffering);

  // ----- hold for whoever is buffering (yourself included), then carry on together. Without this, a
  // stalled viewer falls behind, jumps ahead to catch up, and lands somewhere TorBox hasn't converted yet.
  const isBuffering = (x: Member) => (x.isMe ? buffering : x.buffering);
  const watchers = online.filter((x) => x.watching || x.isMe).sort((a, b) => a._id.localeCompare(b._id));
  const holdFor = watchers.filter(isBuffering);
  const leader = watchers.find((x) => !isBuffering(x)) ?? watchers[0];
  const iLead = leader?._id === me._id;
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

  // ----- auto-skip. Only playback running into an intro or recap skips it (opening an episode inside
  // one counts); a seek into one never does. The leader seeks once, for everyone.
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

  // Everyone sees what was skipped, with a moment to bring it back.
  const [receipt, setReceipt] = useState<{ parts: SkipPart[]; seq: number } | null>(null);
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
  // In a party, say why a skip didn't happen on its own: you'd have skipped, someone else keeps it.
  const skipSetting = skip && skip.part !== "outro" ? AUTO_SKIPS.find((x) => x.part === skip.part)!.setting : null;
  const keepers = skipSetting && mine(skipSetting) ? others.filter((x) => !x.auto[skipSetting]) : [];
  const keepersNote =
    keepers.length > 0 && skip
      ? `${joinNames(keepers.map((x) => x.name))} ${keepers.length === 1 ? "keeps" : "keep"} ${skip.part}s on`
      : null;

  const reduceMotion = useReducedMotion();
  const marks = useMemo(
    () => [stream.recap, stream.intro, stream.outro].filter((x): x is NonNullable<typeof x> => !!x),
    [stream.recap, stream.intro, stream.outro],
  );
  const nextIsEpisode = !!nextUp && nextUp.media.type === "series" && nextUp.media.imdbId === m.imdbId;
  const episode = m.season !== undefined ? [episodeLabel(m.season, m.episode), m.episodeTitle].filter(Boolean).join(" · ") : "";
  const sourceInfo = [room.source?.resolution === "2160p" ? "4K" : room.source?.resolution, room.source?.quality, formatSize(room.source?.size)]
    .filter(Boolean)
    .join(" · ");
  const manyAudios = stream.audios.length > 1;
  const fold = FOLDS[Number(manyAudios) + Number(isSeries)];
  const closeMenu = useCallback(() => setMenu(null), []);
  const autoRows = (
    <>
      {AUTO_ROWS.map(({ key, label }) => (
        <label key={key} className="flex min-h-12 cursor-pointer items-center gap-3 rounded-control px-3 py-2 hover:bg-white/8">
          <span className="min-w-0 flex-1">
            <span className="block text-body">{label}</span>
            {others.length > 0 && <span className="block truncate text-caption text-fg-muted">{whoHasIt(key)}</span>}
          </span>
          <Toggle checked={mine(key)} onChange={(on) => setMine(key, on)} />
        </label>
      ))}
      {others.length > 0 && (
        <p className="mt-1 border-t border-line px-3 pt-2 pb-1.5 text-caption text-fg-faint">
          In a party, Krida only skips or moves on when everyone has it on.
        </p>
      )}
    </>
  );
  const audioRows = stream.audios.map((a, i) => (
    <MenuRow
      key={i}
      selected={i === audio}
      onClick={() => {
        setAudio(i);
        setMenu(null);
      }}
      hint={[a.codec?.toUpperCase(), a.channels ? `${a.channels === 6 ? "5.1" : a.channels === 8 ? "7.1" : `${a.channels} ch`}` : undefined]
        .filter(Boolean)
        .join(" · ")}
    >
      {/* Track titles that only restate the format ("AC3 / 5.1 Ch / 640 kbps") add nothing to the hint. */}
      {a.title && !/\b(ac-?3|e-?ac-?3|dts|aac|truehd|atmos|flac|opus|stereo|surround|kbps|\d\.\d|ch)\b/i.test(a.title)
        ? `${languageName(a.language)} · ${a.title}`
        : languageName(a.language)}
    </MenuRow>
  ));
  const doneForTonight = () => {
    if (video && !video.paused) {
      video.pause();
      sync.send("pause", false, video.currentTime);
    }
    onExit();
  };

  return (
    <div
      // Over the picture the glass is clearer than elsewhere, but still dims what's behind it by about a third
      // (Apple's figure for clear glass over bright media), so it reads over the brightest frame.
      className={cx("relative h-full w-full select-none [--glass-tint:oklch(0.18_0.006_60/0.36)]", !visible && "cursor-none")}
      onPointerMove={wake}
      onPointerDown={wake}
    >
      <video
        ref={setVideo}
        playsInline
        preload="auto"
        className="absolute inset-0 h-full w-full bg-black object-contain"
        onClick={() => {
          if (menu) setMenu(null);
          // On touch, the first tap only brings the controls back.
          else if (!visible) wake();
          else togglePlay();
        }}
        onDoubleClick={toggleFullscreen}
      />

      {/* Subtitles ride above the controls when they're showing. */}
      {cueHtml && (
        <div
          className={cx(
            "pointer-events-none absolute inset-x-0 bottom-12 flex justify-center px-6 text-center transition-transform duration-200 ease-snappy",
            visible && "-translate-y-36",
          )}
        >
          <p className="subtitle-cue max-w-[42ch] text-white" dangerouslySetInnerHTML={{ __html: cueHtml }} />
        </div>
      )}

      {(waiting && !paused) || (!video?.readyState && !fatal) ? (
        <div className="pointer-events-none absolute inset-0 grid place-items-center">
          <Spinner className="size-10 border-[3px] text-white/80" />
        </div>
      ) : null}

      {/* Scrims keep controls readable on bright frames: the bottom one reaches up behind the title. */}
      <div
        aria-hidden
        className={cx(
          "pointer-events-none absolute inset-0 bg-[linear-gradient(to_bottom,oklch(0_0_0/0.45),transparent_20%,transparent_55%,oklch(0_0_0/0.75))] transition-opacity duration-200",
          visible ? "opacity-100" : "opacity-0",
        )}
      />

      {/* Top bar: above the "Start watching" and error screens, so Back still answers there. Party is in the controls. */}
      <div
        className={cx(
          "pointer-events-none absolute inset-x-0 top-0 z-10 flex items-center gap-3 p-4 transition-[padding] duration-200 md:p-6",
          panelOpen && "md:pr-[408px]",
        )}
      >
        <IconButton label="Back" tone="glass" onClick={onExit} className={cx("pointer-events-auto", fade(visible))}>
          <ArrowLeftIcon />
        </IconButton>
        <span className="flex-1" />
        {othersBuffering.length > 0 && (
          <span
            className={cx("hidden items-center gap-2 rounded-full glass px-3 py-1.5 text-caption text-fg-muted sm:flex", fade(visible))}
          >
            <Spinner className="size-3" /> {othersBuffering.map((o) => o.name).join(", ")} is buffering
          </span>
        )}
      </div>

      {/* Paused: one glass play button in the middle of the picture. Not while there's nothing to play yet, at the
          end (its cards decide what's next), or while the party waits for someone: pressing it there would start
          everyone. Pausing is frequent, so it's quick and doesn't bounce. */}
      <AnimatePresence>
        {paused && canPlay && !ended && !waitingForOthers && !blocked && !fatal && (
          <motion.button
            key="paused"
            // A big target for a pointer; keyboards and screen readers have Play in the controls.
            aria-hidden
            tabIndex={-1}
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1, transition: { type: "spring", duration: 0.15, bounce: 0 } }}
            exit={{ opacity: 0, scale: 0.95, transition: { duration: 0.1, ease: "easeIn" } }}
            onClick={togglePlay}
            className={cx(
              "glass absolute top-1/2 left-1/2 grid size-24 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full text-[40px] text-fg",
              panelOpen && "md:left-[calc((100%-384px)/2)]",
            )}
          >
            {/* Phosphor's triangle sits right of its box's centre already; this brings its weight to the middle. */}
            <PlayIcon weight="fill" className="-translate-x-0.5" />
          </motion.button>
        )}
      </AnimatePresence>

      {/* Center: autoplay needs a tap, or the stream failed */}
      {blocked && !fatal && (
        <div className="absolute inset-0 grid place-items-center bg-black/40">
          <Button
            variant="primary"
            size="lg"
            icon={<PlayIcon weight="fill" />}
            onClick={() => {
              setBlocked(false);
              sync.apply(room.playback as Playback);
              if (video?.paused) togglePlay();
            }}
          >
            {room.playback.playing ? "Join playback" : "Start watching"}
          </Button>
        </div>
      )}
      {fatal && (
        <div className="absolute inset-0 grid place-items-center bg-black/70 px-6">
          <div className="flex max-w-md flex-col items-center gap-4 text-center">
            <p className="flex items-center gap-2 text-subhead font-medium">
              <WarningCircleIcon className="text-danger" size={20} /> {fatal}
            </p>
            <div className="flex flex-wrap justify-center gap-3">
              <Button variant="primary" icon={<ArrowClockwiseIcon weight="bold" />} onClick={() => location.reload()}>
                Reload
              </Button>
              <Button icon={<FilmStripIcon />} onClick={onSources}>
                Choose another source
              </Button>
            </div>
          </div>
        </div>
      )}

      <div
        className={cx(
          "pointer-events-none absolute inset-x-0 top-20 flex flex-col items-center gap-2 px-4",
          panelOpen && "md:pr-[408px]",
        )}
      >
        <AnimatePresence>
          {waitingForOthers && (
            <motion.div
              key="waiting"
              initial={{ opacity: 0, y: -8 }}
              animate={{ opacity: 1, y: 0, transition: { duration: 0.2, ease: [0.23, 1, 0.32, 1] } }}
              exit={{ opacity: 0, transition: { duration: 0.12, ease: "easeIn" } }}
              className="flex items-center gap-2 rounded-full glass px-4 py-2 text-body whitespace-nowrap"
              role="status"
            >
              <Spinner className="size-3.5" />
              {holdFor.some((x) => !x.isMe)
                ? `Waiting for ${holdFor.filter((x) => !x.isMe).map((x) => x.name).join(" and ")} to catch up`
                : holdFor.length
                  ? "Loading, everyone’s waiting for you…"
                  : "Starting again…"}
            </motion.div>
          )}
          {note && (
            <motion.div
              key={note.key}
              initial={{ opacity: 0, y: -8 }}
              animate={{ opacity: 1, y: 0, transition: { duration: 0.2, ease: [0.23, 1, 0.32, 1] } }}
              exit={{ opacity: 0, transition: { duration: 0.12, ease: "easeIn" } }}
              className="flex max-w-full items-center gap-2 rounded-full glass py-1.5 pr-4 pl-1.5 text-body"
              role="status"
            >
              {note.who && <Avatar name={note.who.name} hue={note.who.hue} size={24} />}
              <span className="truncate">
                <span className="font-medium">{note.who?.name ?? "Someone"}</span>{" "}
                <span className="text-fg-muted">{note.text}</span>
              </span>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Skip buttons, and what was skipped, stay visible on their own, even with the controls hidden. They make
          room for the controls by transform: moving glass by layout would re-blur it every frame. */}
      <div
        className={cx(
          "pointer-events-none absolute right-4 bottom-8 flex flex-col items-end gap-2 transition-transform duration-200 ease-snappy md:right-6",
          visible && "-translate-y-36",
          panelOpen && "md:right-[408px]",
        )}
      >
        <AnimatePresence>
          {receipt && !menu && (
            <motion.div
              key={`receipt-${receipt.seq}`}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0, transition: { duration: 0.2, ease: [0.23, 1, 0.32, 1] } }}
              exit={{ opacity: 0, transition: { duration: 0.12, ease: "easeIn" } }}
              onPointerEnter={() => setHeldSeq(receipt.seq)}
              onPointerLeave={() => setHeldSeq(null)}
              onFocus={() => setFocusedSeq(receipt.seq)}
              onBlur={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget)) setFocusedSeq(null);
              }}
              className="glass pointer-events-auto relative flex h-12 items-center gap-1 overflow-hidden rounded-full pr-1.5 pl-4 text-white"
              role="status"
            >
              <CheckIcon weight="bold" className="text-accent" />
              <span className="ml-1.5 text-body font-medium">Skipped {receipt.parts.join(" and ")}</span>
              <span aria-hidden className="mr-1 ml-2.5 h-5 w-px bg-white/20" />
              <button
                onClick={watchSkipped}
                className="press h-9 rounded-full px-3 text-body font-medium hover:bg-white/12 focus-visible:outline-2 focus-visible:outline-accent pointer-coarse:h-11"
              >
                Watch it
              </button>
              {/* The time left to undo. It is also the timer, so with reduced motion it runs unseen. */}
              <span
                aria-hidden
                onAnimationEnd={() => setReceipt(null)}
                className={cx("absolute inset-x-0 bottom-0 h-0.5 origin-left bg-white/45", reduceMotion && "opacity-0")}
                style={{
                  animation: `hero-progress ${RECEIPT_SECONDS}s linear reverse forwards`,
                  animationPlayState: heldSeq === receipt.seq || focusedSeq === receipt.seq ? "paused" : "running",
                }}
              />
            </motion.div>
          )}
        </AnimatePresence>
        {/* The wrapper rises; each piece of glass fades itself, so it blurs the picture the whole time. */}
        <AnimatePresence>
          {skip && !menu && (
            <motion.div
              key={skip.label}
              initial={{ y: 8 }}
              animate={{ y: 0, transition: { duration: 0.2, ease: [0.23, 1, 0.32, 1] } }}
              className="pointer-events-auto flex flex-col items-end gap-2"
            >
              {keepersNote && (
                <motion.span
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1, transition: { duration: 0.2, ease: [0.23, 1, 0.32, 1] } }}
                  exit={{ opacity: 0, transition: { duration: 0.12, ease: "easeIn" } }}
                  className="glass rounded-full px-2.5 py-0.5 text-caption text-white/80"
                >
                  {keepersNote}
                </motion.span>
              )}
              <MotionButton
                variant="overlay"
                size="lg"
                icon={<SkipForwardIcon weight="fill" />}
                onClick={skipIntro}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1, transition: { duration: 0.2, ease: [0.23, 1, 0.32, 1] } }}
                exit={{ opacity: 0, transition: { duration: 0.12, ease: "easeIn" } }}
              >
                {skip.label}
              </MotionButton>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* After a few in a row started on their own */}
      <AnimatePresence>
        {stillWatching && nextUp && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1, transition: { duration: 0.24, ease: [0.23, 1, 0.32, 1] } }}
            exit={{ opacity: 0, transition: { duration: 0.12, ease: "easeIn" } }}
            className="absolute inset-0 grid place-items-center bg-black/55 px-6"
            role="dialog"
            aria-label="Still watching?"
          >
            <div className="flex max-w-md flex-col items-center gap-1.5 text-center">
              <p className="font-display text-title font-semibold">Still watching?</p>
              <p className="text-body text-fg-muted">
                {room.autoStreak} in a row started on their own. Up next: {mediaLabel(nextUp.media)}
              </p>
              <div className="mt-4 flex flex-wrap justify-center gap-3">
                <Button variant="primary" size="lg" icon={<PlayIcon weight="fill" />} onClick={() => moveOn(nextUp.media)} autoFocus>
                  {nextIsEpisode ? "Play next episode" : "Play next"}
                </Button>
                <Button variant="ghost" size="lg" onClick={doneForTonight}>
                  Done for tonight
                </Button>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Up next */}
      <AnimatePresence>
        {showUpNext && nextUp && !skip && (
          <motion.div
            key="next"
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0, transition: { duration: 0.24, ease: [0.23, 1, 0.32, 1] } }}
            exit={{ opacity: 0, transition: { duration: 0.12, ease: "easeIn" } }}
            className={cx(
              "absolute right-4 bottom-44 flex w-[min(400px,calc(100%-32px))] gap-3 rounded-sheet glass-thick p-3 md:right-6",
              panelOpen && "md:right-[408px]",
            )}
          >
            <Art
              src={(upNext.kind === "episode" ? upNext.thumbnail : undefined) ?? nextUp.media.background ?? art.background(nextUp.media.imdbId)}
              alt=""
              className="aspect-video w-28 shrink-0 rounded-[8px] img-outline"
            />
            <div className="flex min-w-0 flex-1 flex-col justify-between gap-2">
              <div className="min-w-0">
                <p
                  className={cx(
                    "text-caption font-semibold tracking-[0.08em] uppercase",
                    countdown !== null ? "text-accent" : "text-fg-muted",
                  )}
                >
                  {countdown !== null ? (
                    <>
                      {upNext.kind === "episode" ? "Next episode" : "Up next"} in{" "}
                      <span className="tabular-nums">{Math.max(countdown, 0)}</span>
                    </>
                  ) : (
                    "Up next"
                  )}
                </p>
                <p className="truncate text-body font-medium" title={mediaLabel(nextUp.media)}>
                  {mediaLabel(nextUp.media)}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="primary"
                  className="relative isolate h-9 overflow-hidden px-3.5"
                  icon={<SkipForwardIcon weight="fill" />}
                  onClick={() => (atCredits ? moveOn(nextUp.media) : playNext())}
                >
                  {/* The countdown fills the button, so it's felt without reading the number. */}
                  {countdown !== null && !reduceMotion && (
                    <span
                      key={nextUp.media.videoId}
                      aria-hidden
                      className="absolute inset-0 -z-10 origin-left bg-accent-hover"
                      style={{ animation: `hero-progress ${AUTO_NEXT_SECONDS}s linear forwards` }}
                    />
                  )}
                  Play now
                </Button>
                {/* In the credits, waiting for the end; at the end (or before credits), turning autoplay off. */}
                {counting && !ended ? (
                  <Button variant="ghost" className="h-9 px-3.5" onClick={watchCredits}>
                    Watch credits
                  </Button>
                ) : (
                  autoNextOn && (
                    <Button
                      variant="ghost"
                      className="h-9 px-3.5"
                      onClick={() => void setStopAfter({ token, roomId: room._id, on: true, videoId: m.videoId })}
                    >
                      Stop here
                    </Button>
                  )
                )}
              </div>
            </div>
          </motion.div>
        )}
        {atCredits && upNext.kind === "stopped" && !skip && (
          <motion.div
            key="stopped"
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0, transition: { duration: 0.24, ease: [0.23, 1, 0.32, 1] } }}
            exit={{ opacity: 0, transition: { duration: 0.12, ease: "easeIn" } }}
            className={cx(
              "absolute right-4 bottom-44 flex w-[min(360px,calc(100%-32px))] flex-col gap-3 rounded-sheet glass-thick p-4 md:right-6",
              panelOpen && "md:right-[408px]",
            )}
          >
            <div>
              <p className="text-caption font-semibold text-fg-faint">
                End of {m.season !== undefined ? episodeLabel(m.season, m.episode) : m.name}
              </p>
              <p className="text-subhead font-medium">Stopping here, like you said</p>
            </div>
            <div className="flex flex-wrap gap-2">
              {stoppedNext && (
                <Button className="h-9 px-3.5" onClick={() => void requestSwitch({ token, roomId: room._id, media: stoppedNext })}>
                  Play {stoppedNext.imdbId === m.imdbId && stoppedNext.season !== undefined ? episodeLabel(stoppedNext.season, stoppedNext.episode) : stoppedNext.name} anyway
                </Button>
              )}
              {room.kind === "party" && (
                <Button variant="ghost" className="h-9 px-3.5" onClick={() => void stopParty({ token, roomId: room._id })}>
                  Back to picking
                </Button>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* A film that ended with nothing after it: nothing autoplays, the party decides. */}
      <AnimatePresence>
        {ended && upNext.kind === "none" && room.kind === "party" && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1, transition: { duration: 0.3, ease: [0.23, 1, 0.32, 1] } }}
            exit={{ opacity: 0, transition: { duration: 0.15, ease: "easeIn" } }}
            className={cx("absolute inset-0 grid place-items-center bg-black/70 px-6 backdrop-blur-sm", panelOpen && "md:pr-[384px]")}
          >
            <div className="flex max-w-md flex-col items-center gap-5 text-center">
              <div className="flex flex-col gap-1">
                <p className="text-body text-fg-muted">You finished {m.name} together</p>
                <p className="font-display text-display font-semibold">What’s next?</p>
              </div>
              <div className="flex flex-wrap justify-center gap-3">
                <Button variant="primary" icon={<SquaresFourIcon />} onClick={() => void stopParty({ token, roomId: room._id })}>
                  Back to picking
                </Button>
                <Button
                  variant="ghost"
                  icon={<SignOutIcon />}
                  onClick={async () => {
                    await leave({ token, roomId: room._id, announce: true });
                    onExit();
                  }}
                >
                  Leave party
                </Button>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Chat over the picture while the panel is closed: a glance, and a tap opens the conversation. */}
      {overlayOn && !panelOpen && floating.length > 0 && (
        <div
          className={cx(
            "absolute bottom-8 left-4 flex max-w-[min(420px,calc(100%-32px))] flex-col items-start gap-2 transition-transform duration-200 ease-snappy md:left-6",
            visible && "-translate-y-36",
          )}
        >
          <AnimatePresence initial={false}>
            {floating.map((x) => {
              const who = room.members.find((p) => p._id === x.profileId);
              return (
                <motion.button
                  key={x._id}
                  layout
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0, transition: { duration: 0.2, ease: [0.23, 1, 0.32, 1] } }}
                  exit={{ opacity: 0, transition: { duration: 0.2, ease: "easeIn" } }}
                  onClick={onOpenParty}
                  className="flex max-w-full items-center gap-2 rounded-full glass py-1.5 pr-4 pl-1.5 text-left text-body"
                >
                  {who && <Avatar name={who.name} hue={who.hue} size={24} />}
                  <span className="truncate">{x.body}</span>
                </motion.button>
              );
            })}
          </AnimatePresence>
        </div>
      )}

      {/* Bottom controls. Each piece fades itself (see `fade`); this wrapper only lets taps through to the video. */}
      <div
        className={cx(
          "pointer-events-none absolute inset-x-0 bottom-0 flex flex-col gap-2 px-3 pb-4 transition-[padding] duration-200 @container sm:px-4 md:px-6 md:pb-6",
          panelOpen && "md:pr-[408px]",
        )}
      >
        {/* Like a cinema: the title, a thin timeline with the time at each end, then two small capsules of glass. */}
        <div className={cx("flex min-w-0 items-baseline gap-3 px-1 [text-shadow:0_1px_2px_oklch(0_0_0/0.6)]", fade(visible))}>
          <p className="min-w-0 truncate text-title font-semibold">{m.name}</p>
          {(episode || sourceInfo) && (
            // The episode stays on phones; the file's details only where there's room.
            <p className="min-w-0 flex-1 truncate text-body text-fg-muted">
              {episode}
              {sourceInfo && (
                <span className="max-md:hidden">
                  {episode && " · "}
                  {sourceInfo}
                </span>
              )}
            </p>
          )}
        </div>
        <Timeline
          video={video}
          duration={duration}
          marks={marks}
          onSeek={seekTo}
          className={cx("pointer-events-auto [text-shadow:0_1px_2px_oklch(0_0_0/0.6)]", fade(visible))}
        />
        {/*
          What shows depends on the room the controls get (a container query), so they fit beside the Party panel
          too. Every button is 44px and both capsules are 52px tall:
          - under 576px (phones from 360px): Play, ±10 | Subtitles, More, Party, Full screen: 140 + 8 + 184
          - 576 to 672px: adds Volume (+88 while its slider shows), React and Automatic; More keeps Episodes,
            Audio and Source
          - from 672px: Next and Episodes too, at most 272 + 8 + 360. A show with several audio tracks keeps
            Audio and Source in More up to 768px, then shows everything: 272 + 8 + 404
        */}
        <div className="flex items-center gap-2">
          <div className={cx(CAPSULE, "pointer-events-auto", fade(visible))}>
            <IconButton label={paused ? "Play (Space)" : "Pause (Space)"} onClick={togglePlay} className={cx(CAP, "text-[24px]")}>
              {/* Phosphor's triangle sits right of its box's centre already; a pixel back balances it. */}
              {paused ? <PlayIcon weight="fill" className="-translate-x-px" /> : <PauseIcon weight="fill" />}
            </IconButton>
            <IconButton label="Back 10 seconds" onClick={() => seekTo((video?.currentTime ?? 0) - 10)} className={CAP}>
              <ClockCounterClockwiseIcon />
            </IconButton>
            <IconButton label="Forward 10 seconds" onClick={() => seekTo((video?.currentTime ?? 0) + 10)} className={CAP}>
              <ClockClockwiseIcon />
            </IconButton>
            <Volume
              volume={volume}
              muted={muted}
              onVolume={setVolume}
              onMute={() => video && (video.muted = !video.muted)}
              className="hidden @xl:flex"
              buttonClassName={CAP}
            />
          </div>
          {/* Menus open beside the capsule, not inside it: glass inside glass can't see the picture. */}
          <div className="relative ml-auto">
            <div className={cx(CAPSULE, "pointer-events-auto", fade(visible))}>
              {room.kind === "party" && (
                // Narrow players react from the Party panel, which has the same board.
                <IconButton
                  label="React (R)"
                  aria-haspopup="dialog"
                  aria-expanded={menu === "react"}
                  onClick={() => setMenu(menu === "react" ? null : "react")}
                  className={cx(capOpen(menu === "react"), "@max-xl:hidden")}
                >
                  <SmileyIcon weight={menu === "react" ? "fill" : "regular"} />
                </IconButton>
              )}
              {nextUp && (
                // Narrower, the up-next card offers it.
                <IconButton label={`Play next: ${mediaLabel(nextUp.media)}`} onClick={playNext} className={cx(CAP, "@max-2xl:hidden")}>
                  <SkipForwardIcon />
                </IconButton>
              )}
              {isSeries && (
                <IconButton
                  label="Episodes (E)"
                  aria-pressed={episodesOpen}
                  onClick={() => {
                    setMenu(null);
                    onEpisodes();
                  }}
                  className={cx(capOpen(episodesOpen), "@max-2xl:hidden")}
                >
                  <ListNumbersIcon weight={episodesOpen ? "fill" : "regular"} />
                </IconButton>
              )}
              <IconButton
                label="Automatic (A)"
                aria-haspopup="dialog"
                aria-expanded={menu === "auto"}
                onClick={() => setMenu(menu === "auto" ? null : "auto")}
                className={cx(capOpen(menu === "auto"), "@max-xl:hidden")}
              >
                <FastForwardIcon />
              </IconButton>
              <IconButton
                label="Subtitles (C)"
                aria-haspopup="dialog"
                aria-expanded={menu === "subs"}
                onClick={() => setMenu(menu === "subs" ? null : "subs")}
                className={capOpen(menu === "subs")}
              >
                <ClosedCaptioningIcon weight={subId ? "fill" : "regular"} />
              </IconButton>
              {manyAudios && (
                <IconButton
                  label="Audio language"
                  aria-haspopup="dialog"
                  aria-expanded={menu === "audio"}
                  onClick={() => setMenu(menu === "audio" ? null : "audio")}
                  className={cx(capOpen(menu === "audio"), fold.folded)}
                >
                  <TranslateIcon />
                </IconButton>
              )}
              <IconButton label="Change source" onClick={onSources} className={cx(CAP, fold.folded)}>
                <FilmStripIcon />
              </IconButton>
              <IconButton
                label="More"
                aria-haspopup="dialog"
                aria-expanded={menu === "more"}
                onClick={() => setMenu(menu === "more" ? null : "more")}
                className={cx(capOpen(menu === "more"), fold.more)}
              >
                <DotsThreeIcon weight="bold" />
              </IconButton>
              {partyButton}
              <IconButton label={fullscreen ? "Exit full screen (F)" : "Full screen (F)"} onClick={toggleFullscreen} className={CAP}>
                {fullscreen ? <CornersInIcon /> : <CornersOutIcon />}
              </IconButton>
            </div>
            {menu === "react" && (
              <Popover title="React" onClose={closeMenu}>
                <ReactionPicker onReact={(emoji) => void sendMessage({ token, roomId: room._id, kind: "reaction", body: emoji })} />
              </Popover>
            )}
            {menu === "auto" && (
              <Popover title="Automatic" onClose={closeMenu}>
                {autoRows}
              </Popover>
            )}
            {menu === "subs" && (
              <Popover title="Subtitles" onClose={closeMenu}>
                <SubtitleMenu
                  options={subs}
                  current={subId ?? null}
                  error={subError}
                  offset={subOffset}
                  onOffset={setSubOffset}
                  onPick={(id) => setSubPick(id)}
                />
              </Popover>
            )}
            {menu === "audio" && (
              <Popover title="Audio language" onClose={closeMenu}>
                {audioRows}
              </Popover>
            )}
            {menu === "more" && (
              // What the capsule had no room for: its settings, then its actions.
              <Popover title="More" showTitle={false} onClose={closeMenu}>
                <div className="@xl:hidden">
                  <MenuLabel>Automatic</MenuLabel>
                  {autoRows}
                </div>
                {manyAudios && (
                  <>
                    <MenuLabel>Audio language</MenuLabel>
                    {audioRows}
                  </>
                )}
                <div className="mt-1 border-t border-line pt-1">
                  {isSeries && (
                    <button
                      onClick={() => {
                        setMenu(null);
                        onEpisodes();
                      }}
                      className="flex min-h-10 w-full items-center gap-3 rounded-control px-3 py-2 text-left text-body text-fg-muted hover:bg-white/8 hover:text-fg pointer-coarse:min-h-11 @2xl:hidden"
                    >
                      <ListNumbersIcon className="size-4 shrink-0" />
                      Episodes
                    </button>
                  )}
                  <button
                    onClick={() => {
                      setMenu(null);
                      onSources();
                    }}
                    className="flex min-h-10 w-full items-center gap-3 rounded-control px-3 py-2 text-left text-body text-fg-muted hover:bg-white/8 hover:text-fg pointer-coarse:min-h-11"
                  >
                    <FilmStripIcon className="size-4 shrink-0" />
                    Change source
                  </button>
                </div>
              </Popover>
            )}
          </div>
        </div>
      </div>
      <ReactionLayer room={room} className={cx("right-8 bottom-40 h-64 w-24", panelOpen && "md:right-[408px]")} />
    </div>
  );
}

