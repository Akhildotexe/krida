import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useNavigate, useParams } from "react-router";
import { useMutation, useQuery } from "convex/react";
import Hls from "hls.js";
import { AnimatePresence, motion } from "motion/react";
import {
  ArrowClockwiseIcon,
  ArrowLeftIcon,
  ChatCircleIcon,
  ClosedCaptioningIcon,
  CheckIcon,
  CopyIcon,
  CornersInIcon,
  CornersOutIcon,
  FilmStripIcon,
  PauseIcon,
  PlayIcon,
  SkipForwardIcon,
  SpeakerHighIcon,
  SpeakerSlashIcon,
  SpeakerLowIcon,
  UserPlusIcon,
  WarningCircleIcon,
  ClockCounterClockwiseIcon,
  ClockClockwiseIcon,
  PaperPlaneRightIcon,
  XIcon,
} from "@phosphor-icons/react";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { useAuthed } from "../lib/session";
import { art, getMeta, nextEpisode, useAsync } from "../lib/cinemeta";
import { episodeLabel, formatSize, formatTime, languageName } from "../lib/format";
import { errorMessage, mediaFor, type Media } from "../lib/play";
import { playJoin } from "../lib/sound";
import { useRoomSync, type Playback } from "../player/sync";
import { cuesAt, loadCues, useSubtitleOptions, type Cue } from "../player/subtitles";
import { Art } from "../components/artwork";
import { Avatar, Button, ButtonLink, cx, IconButton, Spinner } from "../components/ui";
import { SourcesSheet } from "../components/sources";
import { TitleArt } from "./Home";

const SITE = import.meta.env.VITE_CONVEX_SITE_URL as string;
const ONLINE_MS = 20_000;

type RoomData = NonNullable<ReturnType<typeof useRoomQuery>>;
function useRoomQuery(token: string, roomId: Id<"rooms">) {
  return useQuery(api.rooms.get, { token, roomId });
}

function useNow(every = 5000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), every);
    return () => clearInterval(id);
  }, [every]);
  return now;
}

export function Watch() {
  const { roomId } = useParams<{ roomId: string }>();
  const { token } = useAuthed();
  const id = roomId as Id<"rooms">;
  const room = useRoomQuery(token, id);
  const join = useMutation(api.rooms.join);
  const leave = useMutation(api.rooms.leave);
  const [joinError, setJoinError] = useState<string | null>(null);

  useEffect(() => {
    join({ token, roomId: id }).catch((e) => setJoinError(errorMessage(e, "Couldn't join this room")));
    const onHide = () => void leave({ token, roomId: id });
    window.addEventListener("pagehide", onHide);
    return () => {
      window.removeEventListener("pagehide", onHide);
      void leave({ token, roomId: id });
    };
  }, [id, token, join, leave]);

  useEffect(() => {
    if (!room) return;
    const m = room.media;
    document.title = m.episodeTitle ? `${m.name} · ${episodeLabel(m.season, m.episode)} — Krida` : `${m.name} — Krida`;
    return () => {
      document.title = "Krida";
    };
  }, [room?.media.videoId]); // eslint-disable-line react-hooks/exhaustive-deps

  if (room === undefined)
    return (
      <div className="grid h-dvh place-items-center bg-black">
        <Spinner className="text-fg-faint" />
      </div>
    );
  if (room === null || joinError)
    return (
      <div className="grid h-dvh place-items-center bg-page px-6 text-center">
        <div className="flex flex-col items-center gap-3">
          <p className="text-subhead font-medium">{joinError ?? "This room has ended"}</p>
          <p className="max-w-[40ch] text-body text-fg-muted">Start the title again from its page to open a new room.</p>
          <ButtonLink to="/" className="mt-2">
            Go home
          </ButtonLink>
        </div>
      </div>
    );
  return <Room room={room} />;
}

function Room({ room }: { room: RoomData }) {
  useEffect(() => {
    document.documentElement.dataset.player = "";
    return () => {
      delete document.documentElement.dataset.player;
    };
  }, []);
  const { token } = useAuthed();
  const navigate = useNavigate();
  const now = useNow();
  const [panel, setPanel] = useState<"people" | "chat" | null>(null);
  const [sourcesOpen, setSourcesOpen] = useState(false);
  const chooseSource = useMutation(api.rooms.chooseSource);
  const retry = useMutation(api.rooms.retry);

  const online = room.members.filter((m) => m.isMe || now - m.lastSeenAt < ONLINE_MS);
  const arrival = useJoinMoments(online);

  const exit = () => navigate(`/title/${room.media.type}/${room.media.imdbId}`);

  return (
    <div className="fixed inset-0 overflow-hidden bg-black text-fg">
      {room.status === "ready" && room.stream ? (
        <Player
          key={room.stream._id}
          room={room}
          online={online}
          panel={panel}
          setPanel={setPanel}
          onExit={exit}
          onSources={() => setSourcesOpen(true)}
        />
      ) : (
        <Preparing
          room={room}
          onExit={exit}
          onRetry={() => void retry({ token, roomId: room._id })}
          onSources={() => setSourcesOpen(true)}
          online={online}
          onPeople={() => setPanel(panel === "people" ? null : "people")}
        />
      )}

      <AnimatePresence>
        {panel === "people" && <PeoplePanel key="people" room={room} online={online} onClose={() => setPanel(null)} />}
        {panel === "chat" && <ChatPanel key="chat" room={room} onClose={() => setPanel(null)} />}
      </AnimatePresence>

      <SourcesSheet
        media={sourcesOpen ? (room.media as Media) : null}
        currentIndex={room.sourceIndex}
        onClose={() => setSourcesOpen(false)}
        onPick={(index) => {
          setSourcesOpen(false);
          void chooseSource({ token, roomId: room._id, index });
        }}
      />
      <AnimatePresence>
        {arrival && (
          <motion.div
            key={arrival}
            initial={{ opacity: 0, y: -8, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1, transition: { duration: 0.3, ease: [0.23, 1, 0.32, 1] } }}
            exit={{ opacity: 0, transition: { duration: 0.15, ease: "easeIn" } }}
            className="pointer-events-none absolute top-20 left-1/2 z-30 -translate-x-1/2 rounded-full bg-overlay/95 px-4 py-2 text-body shadow-overlay backdrop-blur-md"
          >
            <span className="font-medium">{arrival} joined</span>
            <span className="text-fg-muted"> · you’re watching together</span>
          </motion.div>
        )}
      </AnimatePresence>
      <span className="sr-only" aria-live="polite">
        {room.status === "preparing" ? room.step : arrival ? `${arrival} joined` : ""}
      </span>
    </div>
  );
}

/** Someone landing in your room is the rare moment that earns a sound and a little ceremony. */
function useJoinMoments(online: { _id: string; name: string; isMe: boolean }[]) {
  const seen = useRef<Set<string> | null>(null);
  const [arrival, setArrival] = useState<string | null>(null);
  useEffect(() => {
    const ids = new Set(online.filter((m) => !m.isMe).map((m) => m._id));
    if (seen.current === null) {
      seen.current = ids;
      return;
    }
    for (const m of online) {
      if (!m.isMe && !seen.current.has(m._id)) {
        setArrival(m.name);
        playJoin();
      }
    }
    seen.current = ids;
  }, [online]);
  useEffect(() => {
    if (!arrival) return;
    const t = setTimeout(() => setArrival(null), 4000);
    return () => clearTimeout(t);
  }, [arrival]);

  return arrival;
}

// ---------------------------------------------------------------------------------------------
// Preparing and errors

function Preparing({
  room,
  onExit,
  onRetry,
  onSources,
  online,
  onPeople,
}: {
  room: RoomData;
  onExit: () => void;
  onRetry: () => void;
  onSources: () => void;
  online: RoomData["members"];
  onPeople: () => void;
}) {
  const steps = ["Finding sources…", "Adding to TorBox…", "Starting stream…"];
  const current = steps.indexOf(room.step ?? "");
  const m = room.media;
  return (
    <div className="relative isolate flex h-full flex-col">
      <Art
        src={m.background ?? art.backgroundLarge(m.imdbId)}
        alt=""
        eager
        className="absolute inset-0 -z-10 bg-page"
        imgClassName="scale-105 blur-2xl brightness-[0.35]"
      />
      <div className="flex items-center gap-3 p-4 md:p-6">
        <IconButton label="Back" tone="glass" onClick={onExit}>
          <ArrowLeftIcon />
        </IconButton>
        <div className="ml-auto">
          <PeopleButton online={online} onClick={onPeople} />
        </div>
      </div>
      <div className="flex flex-1 flex-col items-center justify-center gap-8 px-6 pb-24 text-center">
        <div className="flex max-w-xl flex-col items-center gap-3">
          <TitleArt imdbId={m.imdbId} name={m.name} size="page" />
          {m.episodeTitle && (
            <p className="text-subhead text-fg-muted">
              {episodeLabel(m.season, m.episode)} · {m.episodeTitle}
            </p>
          )}
        </div>
        {room.status === "error" ? (
          <div className="flex max-w-md flex-col items-center gap-4">
            <p className="flex items-center gap-2 text-subhead font-medium text-fg">
              <WarningCircleIcon className="shrink-0 text-danger" size={20} />
              {room.error ?? "This stream couldn’t start"}
            </p>
            <div className="flex flex-wrap justify-center gap-3">
              <Button variant="primary" icon={<ArrowClockwiseIcon weight="bold" />} onClick={onRetry}>
                Try again
              </Button>
              <Button icon={<FilmStripIcon />} onClick={onSources}>
                Choose another source
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex flex-col items-center gap-5">
            <ol className="flex flex-col gap-2 text-left">
              {steps.map((s, i) => {
                const done = current > i;
                const active = current === i || (current === -1 && i === 0);
                return (
                  <li
                    key={s}
                    className={cx(
                      "flex items-center gap-3 text-subhead",
                      done ? "text-fg-muted" : active ? "text-fg" : "text-fg-faint",
                    )}
                  >
                    <span className="grid size-5 place-items-center">
                      {done ? <CheckIcon weight="bold" className="text-success" /> : active ? <Spinner /> : <span className="size-1.5 rounded-full bg-fg-faint" />}
                    </span>
                    {s.replace("…", "")}
                  </li>
                );
              })}
            </ol>
            <Button variant="ghost" icon={<FilmStripIcon />} onClick={onSources}>
              Pick a source myself
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// The player

type Menu = "audio" | "subs" | null;

function Player({
  room,
  online,
  panel,
  setPanel,
  onExit,
  onSources,
}: {
  room: RoomData;
  online: RoomData["members"];
  panel: "people" | "chat" | null;
  setPanel: (p: "people" | "chat" | null) => void;
  onExit: () => void;
  onSources: () => void;
}) {
  const { token, me } = useAuthed();
  const stream = room.stream!;
  const container = useRef<HTMLDivElement>(null);
  const [video, setVideo] = useState<HTMLVideoElement | null>(null);
  const heartbeat = useMutation(api.rooms.heartbeat);
  const saveProgress = useMutation(api.progress.save);
  const changeMedia = useMutation(api.rooms.changeMedia);

  // ----- audio track: the profile's language when the file has it
  const preferredAudio = useMemo(() => {
    const i = stream.audios.findIndex((a) => a.language === me.prefs.audioLang);
    return i === -1 ? 0 : i;
  }, [stream.audios, me.prefs.audioLang]);
  const [audio, setAudio] = useState(preferredAudio);
  const src = `${SITE}/hls/playlist.m3u8?s=${stream._id}&a=${audio}&t=${token}`;

  // ----- playback state mirrored from the element
  const [paused, setPaused] = useState(true);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(stream.duration ?? 0);
  const [buffered, setBuffered] = useState(0);
  const [waiting, setWaiting] = useState(true);
  const [volume, setVolume] = useState(() => Number(localStorage.getItem("krida.volume") ?? 1));
  const [muted, setMuted] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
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
        setTime(video.currentTime);
        const b = video.buffered;
        for (let i = 0; i < b.length; i++) {
          if (b.start(i) <= video.currentTime + 0.5 && b.end(i) >= video.currentTime) setBuffered(b.end(i));
        }
      }),
      on("durationchange", () => Number.isFinite(video.duration) && setDuration(video.duration)),
      on("waiting", () => setWaiting(true)),
      on("playing", () => setWaiting(false)),
      on("canplay", () => setWaiting(false)),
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
    const iAmStarter = room.hostId === me._id || online.filter((m) => !m.isMe).length === 0;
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
  const buffering = waiting && !paused;
  useEffect(() => {
    const beat = () => {
      if (!video) return;
      void heartbeat({ token, roomId: room._id, position: video.currentTime, buffering }).catch(() => {});
    };
    beat();
    const id = setInterval(beat, 5000);
    return () => clearInterval(id);
  }, [video, buffering, heartbeat, token, room._id]);

  const mediaRef = useRef(room.media);
  mediaRef.current = room.media;
  const save = useCallback(() => {
    if (!video) return;
    const d = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : stream.duration ?? 0;
    if (d > 0 && video.currentTime > 5) {
      void saveProgress({ token, media: mediaRef.current, position: video.currentTime, duration: d }).catch(() => {});
    }
  }, [video, stream.duration, saveProgress, token]);
  useEffect(() => {
    const id = setInterval(() => !paused && save(), 10_000);
    return () => clearInterval(id);
  }, [paused, save]);
  useEffect(() => {
    if (paused) save();
  }, [paused, save]);
  useEffect(() => () => save(), [save]);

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
    (t: number) => {
      if (!video) return;
      const target = Math.max(0, Math.min(t, (duration || Infinity) - 1));
      video.currentTime = target;
      setTime(target);
      sync.send("seek", !video.paused, target);
    },
    [video, duration, sync],
  );

  const toggleFullscreen = useCallback(() => {
    const el = container.current;
    if (!el) return;
    if (document.fullscreenElement) void document.exitFullscreen();
    else if (el.requestFullscreen) void el.requestFullscreen();
    else (video as HTMLVideoElement & { webkitEnterFullscreen?: () => void })?.webkitEnterFullscreen?.();
  }, [video]);
  useEffect(() => {
    const onChange = () => setFullscreen(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);

  // ----- subtitles
  const subs = useSubtitleOptions(room.media.type, room.media.videoId, stream.osHash, stream.size);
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

  // ----- next episode
  const series = useAsync(room.media.type === "series" ? `meta:series:${room.media.imdbId}` : null, () =>
    getMeta("series", room.media.imdbId),
  );
  const next = series.data ? nextEpisode(series.data, room.media.videoId) : undefined;
  const playNext = useCallback(() => {
    if (!series.data || !next) return;
    save();
    void changeMedia({ token, roomId: room._id, media: mediaFor(series.data, next) });
  }, [series.data, next, save, changeMedia, token, room._id]);
  const remaining = duration - time;
  const showUpNext = !!next && duration > 0 && (ended || remaining < 40);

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
      if (target.closest("input, textarea, select, [contenteditable], dialog")) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const key = e.key.toLowerCase();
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
      else if (key === "escape") setMenu(null);
      else return;
      wake();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [togglePlay, seekTo, toggleFullscreen, video, wake, subId, subs, me.prefs.subLang]);

  const othersBuffering = online.filter((m) => !m.isMe && m.buffering);
  const m = room.media;

  return (
    <div
      ref={container}
      className={cx("relative h-full w-full select-none", !visible && "cursor-none")}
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
            "pointer-events-none absolute inset-x-0 flex justify-center px-6 text-center transition-[bottom] duration-200 ease-snappy",
            visible ? "bottom-36" : "bottom-12",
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

      {/* Scrims keep controls readable on bright frames. */}
      <div
        aria-hidden
        className={cx(
          "pointer-events-none absolute inset-0 bg-[linear-gradient(to_bottom,oklch(0_0_0/0.6),transparent_22%,transparent_62%,oklch(0_0_0/0.8))] transition-opacity duration-200",
          visible ? "opacity-100" : "opacity-0",
        )}
      />

      {/* Top bar */}
      <div
        className={cx(
          "absolute inset-x-0 top-0 flex items-center gap-3 p-4 transition-[opacity,padding] duration-200 md:p-6",
          panel && "md:pr-[392px]",
          visible ? "opacity-100" : "pointer-events-none opacity-0",
        )}
      >
        <IconButton label="Back" onClick={onExit}>
          <ArrowLeftIcon />
        </IconButton>
        <div className="min-w-0 flex-1">
          <p className="truncate text-subhead font-semibold">{m.name}</p>
          <p className="truncate text-caption text-fg-muted">
            {m.episodeTitle ? `${episodeLabel(m.season, m.episode)} · ${m.episodeTitle} · ` : ""}
            {[room.source?.resolution === "2160p" ? "4K" : room.source?.resolution, room.source?.quality, formatSize(room.source?.size)]
              .filter(Boolean)
              .join(" · ")}
          </p>
        </div>
        {othersBuffering.length > 0 && (
          <span className="hidden items-center gap-2 rounded-full bg-black/50 px-3 py-1.5 text-caption text-fg-muted backdrop-blur-md sm:flex">
            <Spinner className="size-3" /> {othersBuffering.map((o) => o.name).join(", ")} is buffering
          </span>
        )}
        <PeopleButton online={online} onClick={() => setPanel(panel === "people" ? null : "people")} />
        <ChatButton room={room} active={panel === "chat"} onClick={() => setPanel(panel === "chat" ? null : "chat")} />
      </div>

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

      {/* Up next */}
      <AnimatePresence>
        {showUpNext && next && (
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0, transition: { duration: 0.24, ease: [0.23, 1, 0.32, 1] } }}
            exit={{ opacity: 0, transition: { duration: 0.12, ease: "easeIn" } }}
            className="absolute right-4 bottom-32 flex w-[min(360px,calc(100%-32px))] gap-3 rounded-card bg-overlay/95 p-3 shadow-overlay backdrop-blur-md md:right-6"
          >
            <Art
              src={next.thumbnail ?? art.background(m.imdbId)}
              alt=""
              className="aspect-video w-28 shrink-0 rounded-[8px] img-outline"
            />
            <div className="flex min-w-0 flex-1 flex-col justify-between gap-2">
              <div className="min-w-0">
                <p className="text-caption font-semibold tracking-[0.08em] text-accent uppercase">Up next</p>
                <p className="truncate text-body font-medium">
                  {episodeLabel(next.season, next.episode)} · {next.name ?? next.title}
                </p>
              </div>
              <Button variant="primary" className="h-8 self-start px-3" icon={<SkipForwardIcon weight="fill" />} onClick={playNext}>
                Play now
              </Button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Bottom controls */}
      <div
        className={cx(
          "absolute inset-x-0 bottom-0 flex flex-col gap-2 px-4 pb-4 transition-[opacity,padding] duration-200 md:px-6 md:pb-6",
          panel && "md:pr-[392px]",
          visible ? "opacity-100" : "pointer-events-none opacity-0",
        )}
      >
        <Seekbar time={time} duration={duration} buffered={buffered} onSeek={seekTo} />
        <div className="flex items-center gap-1">
          <IconButton label={paused ? "Play (Space)" : "Pause (Space)"} size="lg" onClick={togglePlay}>
            {paused ? <PlayIcon weight="fill" className="translate-x-px" /> : <PauseIcon weight="fill" />}
          </IconButton>
          <IconButton label="Back 10 seconds" onClick={() => seekTo(time - 10)}>
            <ClockCounterClockwiseIcon />
          </IconButton>
          <IconButton label="Forward 10 seconds" onClick={() => seekTo(time + 10)}>
            <ClockClockwiseIcon />
          </IconButton>
          <Volume volume={volume} muted={muted} onVolume={setVolume} onMute={() => video && (video.muted = !video.muted)} />
          <span className="ml-2 text-body text-fg-muted tabular-nums">
            <span className="text-fg">{formatTime(time)}</span> / {formatTime(duration)}
          </span>
          <div className="ml-auto flex items-center gap-1">
            {next && (
              <IconButton label="Next episode" onClick={playNext}>
                <SkipForwardIcon />
              </IconButton>
            )}
            <div className="relative">
              <IconButton
                label="Subtitles (C)"
                aria-expanded={menu === "subs"}
                onClick={() => setMenu(menu === "subs" ? null : "subs")}
                className={cx(subId && "text-accent")}
              >
                <ClosedCaptioningIcon weight={subId ? "fill" : "regular"} />
              </IconButton>
              {menu === "subs" && (
                <Popover title="Subtitles" onClose={() => setMenu(null)}>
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
            </div>
            {stream.audios.length > 1 && (
              <div className="relative">
                <IconButton label="Audio" aria-expanded={menu === "audio"} onClick={() => setMenu(menu === "audio" ? null : "audio")}>
                  <SpeakerHighIcon />
                </IconButton>
                {menu === "audio" && (
                  <Popover title="Audio" onClose={() => setMenu(null)}>
                    {stream.audios.map((a, i) => (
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
                        {a.title && !/^(stereo|surround)$/i.test(a.title) ? `${languageName(a.language)} · ${a.title}` : languageName(a.language)}
                      </MenuRow>
                    ))}
                  </Popover>
                )}
              </div>
            )}
            <IconButton label="Change source" onClick={onSources}>
              <FilmStripIcon />
            </IconButton>
            <IconButton label={fullscreen ? "Exit full screen (F)" : "Full screen (F)"} onClick={toggleFullscreen}>
              {fullscreen ? <CornersInIcon /> : <CornersOutIcon />}
            </IconButton>
          </div>
        </div>
      </div>
      <ReactionLayer room={room} />
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Controls

function Seekbar({
  time,
  duration,
  buffered,
  onSeek,
}: {
  time: number;
  duration: number;
  buffered: number;
  onSeek: (t: number) => void;
}) {
  const bar = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  const [drag, setDrag] = useState<number | null>(null);
  const shown = drag ?? time;
  const pct = (t: number) => (duration > 0 ? Math.min(100, Math.max(0, (t / duration) * 100)) : 0);
  const at = (clientX: number) => {
    const r = bar.current!.getBoundingClientRect();
    return Math.min(1, Math.max(0, (clientX - r.left) / r.width)) * duration;
  };
  return (
    <div
      ref={bar}
      role="slider"
      tabIndex={0}
      aria-label="Seek"
      aria-valuemin={0}
      aria-valuemax={Math.round(duration)}
      aria-valuenow={Math.round(shown)}
      aria-valuetext={`${formatTime(shown)} of ${formatTime(duration)}`}
      onKeyDown={(e) => {
        if (e.key === "ArrowLeft" || e.key === "ArrowRight") e.stopPropagation();
        if (e.key === "ArrowLeft") onSeek(time - 5);
        if (e.key === "ArrowRight") onSeek(time + 5);
      }}
      onPointerDown={(e) => {
        if (!duration) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        setDrag(at(e.clientX));
      }}
      onPointerMove={(e) => {
        if (!duration) return;
        const t = at(e.clientX);
        setHover(t);
        if (drag !== null) setDrag(t);
      }}
      onPointerUp={(e) => {
        if (drag !== null) onSeek(at(e.clientX));
        setDrag(null);
      }}
      onPointerLeave={() => setHover(null)}
      className="group/seek relative flex h-6 cursor-pointer touch-none items-center"
    >
      <div className="relative h-1 w-full overflow-hidden rounded-full bg-white/20 transition-[height] duration-100 group-hover/seek:h-1.5">
        <div className="absolute inset-y-0 left-0 bg-white/30" style={{ width: `${pct(buffered)}%` }} />
        <div className="absolute inset-y-0 left-0 bg-accent" style={{ width: `${pct(shown)}%` }} />
      </div>
      <div
        className="absolute size-3.5 -translate-x-1/2 rounded-full bg-accent opacity-0 shadow-raised group-hover/seek:opacity-100 group-focus-visible/seek:opacity-100"
        style={{ left: `${pct(shown)}%`, opacity: drag !== null ? 1 : undefined }}
      />
      {hover !== null && (
        <div
          className="pointer-events-none absolute bottom-full mb-2 -translate-x-1/2 rounded-[6px] bg-black/80 px-2 py-1 text-caption text-fg tabular-nums"
          style={{ left: `${pct(hover)}%` }}
        >
          {formatTime(hover)}
        </div>
      )}
    </div>
  );
}

function Volume({
  volume,
  muted,
  onVolume,
  onMute,
}: {
  volume: number;
  muted: boolean;
  onVolume: (v: number) => void;
  onMute: () => void;
}) {
  const level = muted ? 0 : volume;
  return (
    <div className="group/vol hidden items-center sm:flex">
      <IconButton label={muted ? "Unmute (M)" : "Mute (M)"} onClick={onMute}>
        {level === 0 ? <SpeakerSlashIcon /> : level < 0.5 ? <SpeakerLowIcon /> : <SpeakerHighIcon />}
      </IconButton>
      <input
        type="range"
        min={0}
        max={1}
        step={0.05}
        value={level}
        aria-label="Volume"
        onChange={(e) => onVolume(Number(e.target.value))}
        className="h-1 w-0 cursor-pointer appearance-none rounded-full bg-white/25 accent-fg opacity-0 transition-[width,opacity] duration-150 group-hover/vol:w-20 group-hover/vol:opacity-100 focus-visible:w-20 focus-visible:opacity-100"
        style={{ background: `linear-gradient(to right, var(--color-fg) ${level * 100}%, oklch(1 0 0 / 0.25) ${level * 100}%)` }}
      />
    </div>
  );
}

function Popover({ title, children, onClose }: { title: string; children: ReactNode; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      if (!ref.current?.parentElement?.contains(e.target as Node)) onClose();
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [onClose]);
  return (
    <motion.div
      ref={ref}
      initial={{ opacity: 0, scale: 0.95 }}
      animate={{ opacity: 1, scale: 1, transition: { duration: 0.18, ease: [0.23, 1, 0.32, 1] } }}
      className="absolute right-0 bottom-full mb-3 flex max-h-[min(420px,60dvh)] w-72 origin-bottom-right flex-col overflow-hidden rounded-card bg-overlay/95 shadow-overlay backdrop-blur-xl"
      role="dialog"
      aria-label={title}
    >
      <p className="px-4 pt-3 pb-1 text-caption font-semibold tracking-[0.08em] text-fg-faint uppercase">{title}</p>
      <div className="overflow-y-auto overscroll-contain p-1">{children}</div>
    </motion.div>
  );
}

function MenuRow({
  selected,
  onClick,
  hint,
  children,
}: {
  selected: boolean;
  onClick: () => void;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <button
      onClick={onClick}
      aria-pressed={selected}
      className="flex min-h-10 w-full items-center gap-3 rounded-[8px] px-3 py-2 text-left text-body hover:bg-white/8"
    >
      <span className="grid size-4 shrink-0 place-items-center text-accent">{selected && <CheckIcon weight="bold" />}</span>
      <span className={cx("min-w-0 flex-1 truncate", selected ? "text-fg" : "text-fg-muted")}>{children}</span>
      {hint && <span className="shrink-0 text-caption text-fg-faint">{hint}</span>}
    </button>
  );
}

function SubtitleMenu({
  options,
  current,
  error,
  offset,
  onOffset,
  onPick,
}: {
  options: { id: string; lang: string }[] | undefined;
  current: string | null;
  error: boolean;
  offset: number;
  onOffset: (n: number) => void;
  onPick: (id: string | null) => void;
}) {
  const grouped = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const o of options ?? []) map.set(o.lang, [...(map.get(o.lang) ?? []), o.id]);
    return [...map.entries()].sort(([a], [b]) =>
      a === "eng" ? -1 : b === "eng" ? 1 : languageName(a).localeCompare(languageName(b)),
    );
  }, [options]);
  return (
    <div className="flex flex-col">
      <MenuRow selected={current === null} onClick={() => onPick(null)}>
        Off
      </MenuRow>
      {options === undefined && (
        <p className="flex items-center gap-2 px-3 py-2 text-body text-fg-faint">
          <Spinner className="size-3" /> Looking for subtitles…
        </p>
      )}
      {options?.length === 0 && <p className="px-3 py-2 text-body text-fg-faint">No subtitles found for this video</p>}
      {grouped.map(([lang, ids]) =>
        ids.slice(0, 3).map((id, i) => (
          <MenuRow key={id} selected={current === id} onClick={() => onPick(id)} hint={ids.length > 1 ? `${i + 1}` : undefined}>
            {languageName(lang)}
          </MenuRow>
        )),
      )}
      {error && <p className="px-3 py-2 text-body text-danger">That subtitle file didn’t load. Try another.</p>}
      {current && (
        <div className="mt-1 flex items-center gap-2 border-t border-line px-3 pt-3 pb-2">
          <span className="flex-1 text-body text-fg-muted">Timing</span>
          <IconButton label="Show subtitles earlier" size="sm" onClick={() => onOffset(+(offset - 0.5).toFixed(1))}>
            −
          </IconButton>
          <span className="w-12 text-center text-body tabular-nums">{offset > 0 ? `+${offset}` : offset}s</span>
          <IconButton label="Show subtitles later" size="sm" onClick={() => onOffset(+(offset + 0.5).toFixed(1))}>
            +
          </IconButton>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// People, invites and chat

function PeopleButton({ online, onClick }: { online: RoomData["members"]; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      aria-label="People in this room"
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

function PeoplePanel({ room, online, onClose }: { room: RoomData; online: RoomData["members"]; onClose: () => void }) {
  const { token, me } = useAuthed();
  const profiles = useQuery(api.profiles.list);
  const invites = useQuery(api.invites.forRoom, { token, roomId: room._id });
  const send = useMutation(api.invites.send);
  const [copied, setCopied] = useState(false);
  const onlineIds = new Set(online.map((m) => m._id));

  return (
    <SidePanel title="People" onClose={onClose}>
      <ul className="flex flex-col gap-1">
        {(profiles ?? []).map((p) => {
          const here = onlineIds.has(p._id);
          const invite = invites?.filter((i) => i.toId === p._id).sort((a, b) => b.createdAt - a.createdAt)[0];
          const member = room.members.find((m) => m._id === p._id);
          return (
            <li key={p._id} className="flex h-14 items-center gap-3 rounded-control px-2">
              <span className="relative">
                <Avatar name={p.name} hue={p.hue} size={36} />
                {here && <span className="absolute -right-0.5 -bottom-0.5 size-3 rounded-full bg-success ring-2 ring-raised" />}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-body font-medium">
                  {p.name}
                  {p._id === me._id && <span className="text-fg-faint"> (you)</span>}
                </span>
                <span className="block truncate text-caption text-fg-faint">
                  {here
                    ? member?.buffering
                      ? "Buffering…"
                      : "Watching"
                    : invite?.status === "pending"
                      ? "Invited, waiting…"
                      : invite?.status === "declined"
                        ? "Said not now"
                        : "Not here"}
                </span>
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
        <p className="text-body text-fg-muted">Or send the room link. It only works after signing in.</p>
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
          {copied ? "Copied" : "Copy room link"}
        </Button>
      </div>
    </SidePanel>
  );
}

function ChatButton({ room, active, onClick }: { room: RoomData; active: boolean; onClick: () => void }) {
  const { token, me } = useAuthed();
  const messages = useQuery(api.messages.list, { token, roomId: room._id });
  const [seenAt, setSeenAt] = useState(() => Date.now());
  useEffect(() => {
    if (active) setSeenAt(Date.now());
  }, [active, messages]);
  const unread = (messages ?? []).filter((m) => m.kind === "chat" && m.profileId !== me._id && m.createdAt > seenAt).length;
  return (
    <IconButton label="Chat" tone="glass" onClick={onClick} className="relative">
      <ChatCircleIcon weight={active ? "fill" : "regular"} />
      {unread > 0 && <span className="absolute top-1.5 right-1.5 size-2.5 rounded-full bg-accent ring-2 ring-black" />}
    </IconButton>
  );
}

const REACTIONS = ["😂", "😮", "😍", "🔥", "😭", "👏"];

function ChatPanel({ room, onClose }: { room: RoomData; onClose: () => void }) {
  const { token, me } = useAuthed();
  const messages = useQuery(api.messages.list, { token, roomId: room._id });
  const send = useMutation(api.messages.send);
  const profiles = useQuery(api.profiles.list);
  const [text, setText] = useState("");
  const list = useRef<HTMLDivElement>(null);
  const byId = new Map((profiles ?? []).map((p) => [p._id, p]));
  const chats = (messages ?? []).filter((m) => m.kind === "chat");

  useEffect(() => {
    list.current?.scrollTo({ top: list.current.scrollHeight });
  }, [chats.length]);

  return (
    <SidePanel title="Chat" onClose={onClose} padded={false}>
      <div ref={list} className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain px-6 py-2">
        {chats.length === 0 && (
          <p className="m-auto max-w-[28ch] py-12 text-center text-body text-fg-faint">
            Messages stay with this room. Say something, or react from the bar below.
          </p>
        )}
        {chats.map((m) => {
          const author = byId.get(m.profileId);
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
    </SidePanel>
  );
}

function SidePanel({
  title,
  onClose,
  children,
  padded = true,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  padded?: boolean;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <motion.aside
      initial={{ opacity: 0, x: 24 }}
      animate={{ opacity: 1, x: 0, transition: { duration: 0.24, ease: [0.23, 1, 0.32, 1] } }}
      exit={{ opacity: 0, x: 12, transition: { duration: 0.12, ease: "easeIn" } }}
      className="absolute inset-x-0 bottom-0 z-20 flex max-h-[70dvh] flex-col rounded-t-sheet bg-raised/95 shadow-overlay backdrop-blur-xl md:inset-y-4 md:right-4 md:left-auto md:max-h-none md:w-[360px] md:rounded-sheet"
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

/** Reactions float up over the picture for a moment, then leave. */
function ReactionLayer({ room }: { room: RoomData }) {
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
