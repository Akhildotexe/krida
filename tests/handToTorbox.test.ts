import { afterEach, describe, expect, test, vi } from "vitest";
import { handToTorbox, type RawSource } from "../convex/lib/providers";

const HASH = "29720c583311194e75815b905c9b31c9eb67ec30";
const source: RawSource = {
  url: "https://aiostreams.test/playback/sealed", name: "[TB⏳] StremThru 720p", description: "",
  filename: "Oohalu Gusagusalade (2014) 720p.mkv", size: 1.4e9,
};
const torrent = (id: number, name: string, hash?: string) => ({ id, name, hash, size: -1, created_at: "2026-11-04T22:15:00Z" });

/** AIOStreams' link redirects to StremThru, whose address names the hash, then to ElfHosted's placeholder clip. */
function links(onTorbox: ReturnType<typeof torrent>[], { slow = false } = {}) {
  vi.stubEnv("TORBOX_API_KEY", "fake-key");
  vi.stubGlobal("fetch", async (url: string | URL) => {
    const u = String(url);
    if (u.includes("/torrents/mylist")) return Response.json({ success: true, data: onTorbox });
    if (u.startsWith("https://aiostreams.test/"))
      return new Response(null, { status: 302, headers: { location: `https://stremthru.test/stremio/torz/x/_/strem/tt3835608/tb/${HASH}/-1/` } });
    if (u.startsWith("https://stremthru.test/")) {
      if (slow) throw new DOMException("The operation timed out", "TimeoutError");
      return new Response(null, { status: 302, headers: { location: "https://slate.test/slate.m3u8" } });
    }
    return new Response("", { status: 200 });
  });
}

describe("handToTorbox", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  test("finds a copy TorBox already had, by the hash in the link, instead of saying TorBox didn't take it", async () => {
    links([torrent(7, "Some other film"), torrent(9, HASH, HASH)]);
    expect(await handToTorbox(source, new Set([7, 9]))).toEqual({ torrentId: 9, hash: HASH, after: new Set([7, 9]) });
  });

  test("a service too slow to answer that added the copy anyway is found by its hash", async () => {
    links([torrent(9, HASH)], { slow: true });
    expect((await handToTorbox(source, new Set())).torrentId).toBe(9);
  });

  test("a copy whose hash isn't on TorBox afterwards wasn't taken, even with something else new on the account", async () => {
    links([torrent(11, "fedcba9876543210fedcba9876543210fedcba98")]);
    await expect(handToTorbox(source, new Set())).rejects.toThrow("TorBox didn’t take this copy.");
  });
});
