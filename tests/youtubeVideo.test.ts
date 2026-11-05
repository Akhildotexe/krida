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
  let events: { onReady?: (event: { target: YouTubePlayer }) => void } = {};
  const player: YouTubePlayer = {
    mute() {},
    unMute() {},
    setVolume() {},
    playVideo() {},
    pauseVideo() {},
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
  return { video, report: (t: number) => (reported = t) };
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
});
