import { afterEach, describe, expect, test, vi } from "vitest";
import { YouTubeVideo } from "../src/features/player/youtubeVideo";
import type { YouTubePlayer } from "../src/ui/youtube";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/**
 * A YouTubeVideo on a stand-in for YouTube's iframe player, which reports whatever time `report` last set, as the
 * real one does: its time comes from the iframe's messages, so right after a seek it can still say where it was.
 */
async function youtube() {
  vi.useFakeTimers();
  let reported = 0;
  let events: {
    onReady?: (event: { target: YouTubePlayer }) => void;
    onStateChange?: (event: { data: number; target: YouTubePlayer }) => void;
  } = {};
  const commands: string[] = [];
  const player: YouTubePlayer = {
    mute() {},
    unMute() {},
    setVolume() {},
    playVideo: () => void commands.push("play"),
    pauseVideo: () => void commands.push("pause"),
    stopVideo() {},
    loadVideoById() {},
    destroy() {},
    seekTo() {},
    setPlaybackRate() {},
    getCurrentTime: () => reported,
    getDuration: () => 9000,
    getVideoLoadedFraction: () => 0,
  };
  vi.stubGlobal("location", { origin: "https://krida.test" });
  vi.stubGlobal("document", { createElement: () => ({ isConnected: true }) });
  vi.stubGlobal("window", {
    YT: {
      loaded: 1,
      Player: class {
        constructor(_frame: unknown, options: { events: typeof events }) {
          events = options.events;
        }
      },
    },
  });
  const video = new YouTubeVideo({ append() {} } as unknown as HTMLElement, "mNtB5_2fEco");
  await vi.advanceTimersByTimeAsync(0);
  events.onReady?.({ target: player });
  return {
    video,
    commands,
    report: (t: number) => (reported = t),
    /** YouTube says what it's doing: 1 playing, 2 paused, 3 loading (buffering). */
    says: (state: number) => events.onStateChange?.({ data: state, target: player }),
  };
}

describe("YouTubeVideo", () => {
  test("a seek while paused keeps its place while YouTube still says where it was", async () => {
    const { video, report } = await youtube();
    report(4.4);
    await vi.advanceTimersByTimeAsync(250);
    expect(video.currentTime).toBe(4.4);

    video.currentTime = 2358.5;
    // Pressing Play now sends this time to the party; the old one would take everyone back to the start.
    await vi.advanceTimersByTimeAsync(500);
    expect(video.currentTime).toBe(2358.5);
  });

  test("once YouTube reports the new place, its time counts again", async () => {
    const { video, report } = await youtube();
    report(4.4);
    await vi.advanceTimersByTimeAsync(250);
    video.currentTime = 2358.5;
    await vi.advanceTimersByTimeAsync(250);
    report(2358.5);
    await vi.advanceTimersByTimeAsync(250);
    report(2359.2);
    await vi.advanceTimersByTimeAsync(250);
    expect(video.currentTime).toBe(2359.2);
  });

  test("a seek YouTube never reports gives way to YouTube's own time after 3 seconds", async () => {
    const { video, report } = await youtube();
    report(4.4);
    await vi.advanceTimersByTimeAsync(250);
    video.currentTime = 2358.5;
    await vi.advanceTimersByTimeAsync(3250);
    expect(video.currentTime).toBe(4.4);
  });

  test("a press of Play YouTube takes over 4 seconds to carry out plays, and isn't undone", async () => {
    const { video, commands, says } = await youtube();
    const played = video.play();
    says(3);
    // A slow connection, or a skip to a part it hasn't loaded: YouTube is loading for a while.
    await vi.advanceTimersByTimeAsync(6000);
    says(1);
    await expect(played).resolves.toBeUndefined();
    expect([video.paused, commands]).toEqual([false, ["play"]]);
  });

  test("a press of Play YouTube doesn't act on is refused after 4 seconds (autoplay)", async () => {
    const { video } = await youtube();
    const played = video.play();
    const refused = expect(played).rejects.toThrow("YouTube didn’t start playing");
    await vi.advanceTimersByTimeAsync(4100);
    await refused;
    expect(video.paused).toBe(true);
  });

  test("YouTube stopping while it loads a press of Play refuses it 4 seconds on", async () => {
    const { video, says } = await youtube();
    const played = video.play();
    const refused = expect(played).rejects.toThrow("YouTube didn’t start playing");
    says(3);
    await vi.advanceTimersByTimeAsync(6000);
    says(2);
    await vi.advanceTimersByTimeAsync(4100);
    await refused;
    expect(video.paused).toBe(true);
  });

  test("late reports from a skip and a pause don't undo a press of Play", async () => {
    const { video, commands, says } = await youtube();
    void video.play();
    says(1);
    video.currentTime = 600;
    video.pause();
    const played = video.play();
    // YouTube's reports while it loaded the skip, then its answers to the pause and the play, all a second late.
    says(1);
    says(2);
    says(3);
    says(1);
    await expect(played).resolves.toBeUndefined();
    expect([video.paused, commands]).toEqual([false, ["play", "pause", "play"]]);
  });

  test("YouTube stopping by itself while playing: Krida says paused 4 seconds on, unless it plays again", async () => {
    const { video, says } = await youtube();
    void video.play();
    says(1);
    says(2);
    await vi.advanceTimersByTimeAsync(3000);
    expect(video.paused).toBe(false);
    await vi.advanceTimersByTimeAsync(1100);
    expect(video.paused).toBe(true);
  });

  test("YouTube playing on after a pause it got while loading, without saying so, is asked to pause again", async () => {
    const { video, commands, says, report } = await youtube();
    void video.play();
    says(1);
    report(600);
    await vi.advanceTimersByTimeAsync(250);
    video.currentTime = 590;
    says(3);
    video.pause();
    // It loads the skip, ignores the pause, and plays on: its time moves, with no report.
    report(590.5);
    await vi.advanceTimersByTimeAsync(250);
    report(591);
    await vi.advanceTimersByTimeAsync(250);
    expect([video.paused, commands.slice(1)]).toEqual([true, ["pause", "pause"]]);
  });
});

