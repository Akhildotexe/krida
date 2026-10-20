// The controls along the bottom: the title, the timeline, and two capsules of glass with their menus.
import type { ReactNode } from "react";
import {
  ClockClockwiseIcon,
  ClockCounterClockwiseIcon,
  ClosedCaptioningIcon,
  CornersInIcon,
  CornersOutIcon,
  DotsThreeIcon,
  FilmStripIcon,
  GearSixIcon,
  ListNumbersIcon,
  PauseIcon,
  PictureInPictureIcon,
  PlayIcon,
  SkipForwardIcon,
  SmileyIcon,
  TranslateIcon,
} from "@phosphor-icons/react";
import { TitleArt } from "../../ui/artwork";
import { episodeLabel, languageName } from "../../ui/format";
import { cx, IconButton, Toggle } from "../../ui/ui";
import { mediaLabel, ReactionPicker, type RoomData, type UpNext } from "../party";
import { AUTO_ROWS, type AutoKey } from "./automatic";
import { CAP, CAPSULE, capOpen, fade, FOLDS } from "./chrome";
import { MenuLabel, MenuRow, Popover, SubtitleMenu, Timeline, Volume } from "./controls";
import type { FramePreview } from "./framePreview";
import type { PlayerMenu } from "./keys";
import { SPEEDS, speedLabel, type useSpeed } from "./playback";
import type { useSubtitles } from "./useSubtitles";

type Next = Extract<UpNext, { kind: "next" | "episode" }>;

export function PlayerControls(props: {
  room: RoomData;
  video: HTMLVideoElement | null;
  visible: boolean;
  panelOpen: boolean;
  paused: boolean;
  duration: number;
  marks: { start: number; end: number }[];
  preview: FramePreview | null;
  volume: number;
  muted: boolean;
  fullscreen: boolean;
  menu: PlayerMenu;
  setMenu: (menu: PlayerMenu) => void;
  closeMenu: () => void;
  nextUp: Next | undefined;
  episodesOpen: boolean;
  partyButton: ReactNode;
  audio: number;
  setAudio: (track: number) => void;
  subtitles: ReturnType<typeof useSubtitles>;
  automatic: { others: unknown[]; mine: (key: AutoKey) => boolean; setMine: (key: AutoKey, on: boolean) => void; whoHasIt: (key: AutoKey) => string };
  togglePlay: () => void;
  seekTo: (t: number) => void;
  skipBy: (seconds: number) => void;
  /** Where quick skips are headed before the picture goes there. */
  aim: number | null;
  setVolume: (volume: number) => void;
  /** Null where the player can't leave full screen (the Android app). */
  toggleFullscreen: (() => void) | null;
  playNext: () => void;
  /** Null in a party, which plays at 1×. */
  speed: ReturnType<typeof useSpeed>;
  /** Filling the screen, where the picture has bars to lose. */
  fill: { on: boolean; set: (on: boolean) => void } | null;
  pip: { on: boolean; toggle: () => void } | null;
  onEpisodes: () => void;
  onSources: () => void;
  onReact: (emoji: string) => void;
}) {
  const { room, video, visible, panelOpen, paused, duration, marks, preview, volume, muted, fullscreen, menu, setMenu, closeMenu, nextUp, episodesOpen, partyButton, audio, setAudio, subtitles, automatic, togglePlay, seekTo, skipBy, aim, setVolume, toggleFullscreen, playNext, speed, fill, pip, onEpisodes, onSources, onReact } = props;
  const m = room.media!;
  const stream = room.stream!;
  const isSeries = m.type === "series";
  const manyAudios = stream.audios.length > 1;
  const fold = FOLDS[Number(manyAudios) + Number(isSeries)];
  const { others, mine, setMine, whoHasIt } = automatic;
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
  // Playback: the speed, then the automatic switches, then the picture. Speed is a row of choices, as on YouTube.
  const playbackRows = (
    <>
      <MenuLabel>Speed</MenuLabel>
      {speed ? (
        <div role="group" aria-label="Speed" className="flex gap-1 px-1 pb-1">
          {SPEEDS.map((s) => (
            <button
              key={s}
              aria-pressed={speed.speed === s}
              aria-label={s === 1 ? "Normal speed" : `${s}× speed`}
              onClick={() => speed.setSpeed(s)}
              className={cx(
                "h-10 min-w-0 flex-1 rounded-full text-caption font-medium tabular-nums pointer-coarse:h-11",
                speed.speed === s ? "lens text-fg" : "text-fg-muted hover:bg-white/8 hover:text-fg",
              )}
            >
              {s === 1 ? "1×" : speedLabel(s)}
            </button>
          ))}
        </div>
      ) : (
        <p className="px-3 pb-2 text-caption text-fg-faint">A party plays at normal speed, so everyone stays together.</p>
      )}
      <MenuLabel>Automatic</MenuLabel>
      {autoRows}
      {(fill || pip) && <MenuLabel>Picture</MenuLabel>}
      {fill && (
        <label className="flex min-h-12 cursor-pointer items-center gap-3 rounded-control px-3 py-2 hover:bg-white/8">
          <span className="min-w-0 flex-1">
            <span className="block text-body">Fill the screen</span>
            <span className="block text-caption text-fg-muted">
              Crops the edges.<span className="hidden pointer-coarse:inline"> Pinch to switch.</span>
            </span>
          </span>
          <Toggle checked={fill.on} onChange={fill.set} />
        </label>
      )}
      {pip && (
        <button
          onClick={() => {
            setMenu(null);
            pip.toggle();
          }}
          className="flex min-h-10 w-full items-center gap-3 rounded-control px-3 py-2 text-left text-body text-fg-muted hover:bg-white/8 hover:text-fg pointer-coarse:min-h-11"
        >
          <PictureInPictureIcon className="size-4 shrink-0" />
          {pip.on ? "Back to the player" : "Picture in picture"}
        </button>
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

  return (
    // Each piece fades itself (see `fade`); this wrapper only lets taps through to the video.
    <div
      className={cx(
        "pointer-events-none absolute right-[var(--safe-right)] bottom-[var(--safe-bottom)] left-[var(--safe-left)] flex flex-col gap-2 px-3 pb-4 transition-[padding] duration-200 @container sm:px-4 stage:px-6 stage:pb-6",
        panelOpen && "stage:pr-[408px]",
      )}
    >
      {/* Like a cinema: the title's logo and the episode, a thin timeline with the time at each end, then two small
          capsules of glass. The file's details are in Change source, beside "Playing". */}
      <div className={cx("flex min-w-0 flex-col items-start gap-1.5 px-1", fade(visible))}>
        <TitleArt imdbId={m.imdbId} name={m.name} logo={m.logo} size="player" />
        {m.season !== undefined && (
          <p className="max-w-full truncate text-subhead [text-shadow:0_1px_2px_oklch(0_0_0/0.6)]">
            <span className="font-medium">{episodeLabel(m.season, m.episode)}</span>
            {m.episodeTitle && <span className="text-fg-muted"> · {m.episodeTitle}</span>}
          </p>
        )}
      </div>
      <Timeline
        video={video}
        duration={duration}
        marks={marks}
        preview={preview}
        aim={aim}
        onSeek={seekTo}
        onSkip={skipBy}
        className={cx("pointer-events-auto [text-shadow:0_1px_2px_oklch(0_0_0/0.6)]", fade(visible))}
      />
      {/*
        What shows depends on the room the controls get (a container query), so they fit beside the Party panel
        too. Every button is 44px and both capsules are 52px tall:
        - under 576px (phones from 360px): Play, ±10 | Subtitles, More, Party, Full screen: 140 + 8 + 184
        - 576 to 672px: adds Volume (+88 while its slider shows), React and Playback; More keeps Episodes,
          Audio and Source
        - from 672px: Next and Episodes too, at most 272 + 8 + 360. A show with several audio tracks keeps
          Audio and Source in More up to 768px, then shows everything: 272 + 8 + 404
        - on touch, the left capsule gives way to play and the skips in the middle of the picture
      */}
      <div className="flex items-center gap-2">
        {/* Touch has play and the skips in the middle of the picture instead (TouchTransport). */}
        <div className={cx(CAPSULE, "pointer-events-auto pointer-coarse:hidden", fade(visible))}>
          <IconButton label={paused ? "Play (Space)" : "Pause (Space)"} onClick={togglePlay} className={cx(CAP, "text-[24px]")}>
            {/* Phosphor's triangle sits right of its box's centre already; a pixel back balances it. */}
            {paused ? <PlayIcon weight="fill" className="-translate-x-px" /> : <PauseIcon weight="fill" />}
          </IconButton>
          <IconButton label="Back 10 seconds" onClick={() => skipBy(-10)} className={CAP}>
            <ClockCounterClockwiseIcon />
          </IconButton>
          <IconButton label="Forward 10 seconds" onClick={() => skipBy(10)} className={CAP}>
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
        {/* Menus open beside the capsule, not inside it: glass inside glass can't see the picture. Alone on touch,
            the capsule sits in the middle, under play and the skips. */}
        <div className="relative ml-auto pointer-coarse:mr-auto">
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
              label="Playback (A)"
              aria-haspopup="dialog"
              aria-expanded={menu === "auto"}
              onClick={() => setMenu(menu === "auto" ? null : "auto")}
              className={cx(capOpen(menu === "auto"), "@max-xl:hidden")}
            >
              <GearSixIcon weight={menu === "auto" ? "fill" : "regular"} />
            </IconButton>
            <IconButton
              label="Subtitles (C)"
              aria-haspopup="dialog"
              aria-expanded={menu === "subs"}
              onClick={() => setMenu(menu === "subs" ? null : "subs")}
              className={capOpen(menu === "subs")}
            >
              <ClosedCaptioningIcon weight={subtitles.subId ? "fill" : "regular"} />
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
            {toggleFullscreen && (
              <IconButton label={fullscreen ? "Exit full screen (F)" : "Full screen (F)"} onClick={toggleFullscreen} className={CAP}>
                {fullscreen ? <CornersInIcon /> : <CornersOutIcon />}
              </IconButton>
            )}
          </div>
          {menu === "react" && (
            <Popover title="React" onClose={closeMenu}>
              <ReactionPicker onReact={onReact} />
            </Popover>
          )}
          {menu === "auto" && (
            <Popover title="Playback" showTitle={false} onClose={closeMenu}>
              {playbackRows}
            </Popover>
          )}
          {menu === "subs" && (
            <Popover title="Subtitles" onClose={closeMenu}>
              <SubtitleMenu
                options={subtitles.subs}
                current={subtitles.subId ?? null}
                error={subtitles.subError}
                offset={subtitles.subOffset}
                onOffset={subtitles.setSubOffset}
                onPick={(id) => subtitles.setSubPick(id)}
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
              <div className="@xl:hidden">{playbackRows}</div>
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
  );
}
