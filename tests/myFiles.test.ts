/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, describe, expect, test, vi } from "vitest";
import { api } from "../convex/_generated/api";
import { sha256 } from "../convex/lib/auth";
import { isVideo } from "../convex/myFiles";
import schema from "../convex/schema";
import { fileFacts } from "../src/features/files/names";

describe("My files names", () => {
  test("a download site's name loses the site and its id, and keeps the quality", () => {
    expect(fileFacts("EPORNER.COM - [PlzrLLnwW6D] Some Title (2160).mp4")).toEqual({ title: "Some Title", quality: "4K", vr: false });
  });

  test("TorBox's copy of the same name, with brackets and parentheses dropped, reads the same", () => {
    expect(fileFacts("EPORNER.COM - CgvM2A3oOf9 Mia Piper X Hazel Grace VR 2160.mp4")).toEqual({ title: "Mia Piper X Hazel Grace VR", quality: "4K", vr: true });
    expect(fileFacts("EPORNER.COM - bONYlbiSCxA Fifty Shades Of Victoria VR 1080.mp4")).toEqual({ title: "Fifty Shades Of Victoria VR", quality: "1080p", vr: true });
  });

  test("a capitalised first word isn't taken for the site's id", () => {
    expect(fileFacts("EPORNER.COM - Masterpiece Theatre 1440.mp4")).toEqual({ title: "Masterpiece Theatre", quality: "1440p", vr: false });
  });

  test("underscores and pluses are spaces, and studio codes mark VR", () => {
    expect(fileFacts("SpankBang.com_kiwvr+460+3_1080p.mp4")).toEqual({ title: "kiwvr 460 3", quality: "1080p", vr: true });
    expect(fileFacts("kiwvr-454-1.mp4")).toEqual({ title: "kiwvr-454-1", quality: undefined, vr: true });
  });

  test("a plain name stays as it is", () => {
    expect(fileFacts("day-with-your-agent_2026-10-14_23-40-54.mp4")).toEqual({ title: "day-with-your-agent 2026-10-14 23-40-54", quality: undefined, vr: false });
  });
});

describe("what counts as a video in My files", () => {
  test("a short clip TorBox calls a video counts, though it's under a megabyte", () => {
    expect(isVideo({ size: 1_048_000, mimetype: "video/mp4", short_name: "ssstik.io_@apexagain_1788932768174.mp4" })).toBe(true);
  });

  test("a host's error page saved as the file doesn't, whatever it's named", () => {
    expect(isVideo({ size: 170, mimetype: "text/html", short_name: "big_buck_bunny_720p_surround.mp4" })).toBe(false);
    expect(isVideo({ size: 2_040, mimetype: "text/html", short_name: "SpankBang.com_hotbdsmvr_4k.mp4" })).toBe(false);
  });

  test("a file named like a video with no video type counts only from a megabyte", () => {
    expect(isVideo({ size: 3_000_000_000, mimetype: "application/octet-stream", short_name: "film.mkv" })).toBe(true);
    expect(isVideo({ size: 500_000, mimetype: "application/octet-stream", short_name: "film.mkv" })).toBe(false);
  });
});

describe("removing a file from My files", () => {
  const API = "https://torbox.invalid/v1/api";
  const video = (id: number, short_name: string) => ({ id, short_name, size: 2e9, mimetype: "video/mp4" });
  // The owner's TorBox: 1 is one file, 2 a folder of two videos and a text file, 3 an upload made twice.
  const downloads = [
    { id: 1, name: "Home movie", created_at: "2026-11-01T12:00:00Z", download_finished: true, files: [video(0, "Home movie.mp4")] },
    { id: 2, name: "Folder", created_at: "2026-11-02T12:00:00Z", download_finished: true,
      files: [video(0, "First.mp4"), video(1, "Second.mp4"), { id: 2, short_name: "readme.txt", size: 300, mimetype: "text/plain" }] },
    { id: 3, name: "Again", created_at: "2026-11-03T12:00:00Z", download_finished: true, files: [video(0, "Home movie.mp4")] },
  ];

  async function setUp() {
    vi.stubEnv("TORBOX_API_KEY", "key");
    vi.stubEnv("TORBOX_API_URL", API);
    let left = [...downloads];
    const deleted: number[] = [];
    vi.stubGlobal("fetch", async (input: string | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/webdl/controlwebdownload")) {
        const { webdl_id } = JSON.parse(String(init?.body));
        deleted.push(webdl_id);
        left = left.filter((d) => d.id !== webdl_id);
        return Response.json({ success: true, data: null });
      }
      const one = url.searchParams.get("id");
      return Response.json({ success: true, data: one ? left.find((d) => d.id === Number(one)) : left });
    });
    const t = convexTest(schema, import.meta.glob(["../convex/**/*.ts", "../convex/**/*.js", "!../convex/**/*.d.ts"]));
    await t.run(async (ctx) => {
      for (const [name, owner] of [["Owner", true], ["Friend", false]] as const) {
        const id = await ctx.db.insert("profiles", {
          name, owner, hue: 145, passwordHash: "unused", salt: "unused", order: 0, failedAttempts: 0, prefs: { audioLang: "eng", sounds: false },
        });
        await ctx.db.insert("sessions", { profileId: id, tokenHash: await sha256(name), createdAt: 0 });
      }
    });
    const names = async () => (await t.action(api.myFiles.list, { token: "Owner" })).files.map((f) => `${f.webdlId}.${f.fileId} ${f.name}`);
    return { t, deleted, names };
  }

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  test("a file uploaded twice shows once, the first copy", async () => {
    const { names } = await setUp();
    expect(await names()).toEqual(["2.0 First.mp4", "2.1 Second.mp4", "1.0 Home movie.mp4"]);
  });

  test("removing a download's only file deletes it from TorBox, and the copy shows in its place", async () => {
    const { t, deleted, names } = await setUp();
    expect(await t.action(api.myFiles.remove, { token: "Owner", webdlId: 1, fileId: 0 })).toBe("deleted");
    expect(deleted).toEqual([1]);
    expect(await names()).toEqual(["3.0 Home movie.mp4", "2.0 First.mp4", "2.1 Second.mp4"]);
  });

  test("removing one of a folder's files hides it, and the last one deletes the folder", async () => {
    const { t, deleted, names } = await setUp();
    expect(await t.action(api.myFiles.remove, { token: "Owner", webdlId: 2, fileId: 0 })).toBe("hidden");
    expect(deleted).toEqual([]);
    expect(await names()).toEqual(["2.1 Second.mp4", "1.0 Home movie.mp4"]);
    expect(await t.action(api.myFiles.remove, { token: "Owner", webdlId: 2, fileId: 1 })).toBe("deleted");
    expect(deleted).toEqual([2]);
    expect(await names()).toEqual(["1.0 Home movie.mp4"]);
  });

  test("the other profile can't remove anything", async () => {
    const { t, deleted } = await setUp();
    await expect(t.action(api.myFiles.remove, { token: "Friend", webdlId: 1, fileId: 0 })).rejects.toThrow(/owner/i);
    expect(deleted).toEqual([]);
  });
});
