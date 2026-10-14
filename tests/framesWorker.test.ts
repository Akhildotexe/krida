import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { signTicket } from "../server/frameTicket";
import { readIndex } from "../server/mkv";
import worker from "../workers/frames/index";
import { file, keyA } from "./mkvFile";

const API = "https://torbox.test/v1/api";
const bytes = file();
const size = bytes.length;
const env = { FRAMES_SECRET: "secret" };
let torbox: ReturnType<typeof vi.fn>;

// TorBox with one file, the test MKV, served by Range like TorBox's own links.
beforeEach(() => {
  vi.stubEnv("TORBOX_API_KEY", "key");
  vi.stubEnv("TORBOX_API_URL", API);
  torbox = vi.fn(async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.startsWith(`${API}/torrents/mylist`)) return Response.json({ success: true, data: [{ id: 1, files: [{ id: 1, size }] }] });
    if (url.startsWith(`${API}/torrents/requestdl`)) return Response.json({ success: true, data: "https://cdn.test/file" });
    const [, from, to] = /^bytes=(\d+)-(\d+)$/.exec((init?.headers as Record<string, string>).range)!;
    return new Response(bytes.slice(Number(from), Number(to) + 1), { status: 206 });
  });
  vi.stubGlobal("fetch", torbox);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const place = async () => (await readIndex(async (from, to) => bytes.slice(from, to)))!.points[0];
const ask = (params: Record<string, string | number>, method = "GET", path = "/frame") =>
  worker.fetch(new Request(`https://frames.test${path}?${new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)]))}`, { method }), env);

describe("the frames Worker", () => {
  test("with a ticket for the file, answers its keyframe to any page", async () => {
    const [, cluster, relative] = await place();
    const res = await ask({ size, cluster, relative, track: 1, ...(await signTicket("secret", size)) });
    expect(res.status).toBe(200);
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    expect([...new Uint8Array(await res.arrayBuffer())]).toEqual(keyA);
  });

  test("refuses a ticket for another file, or none, without asking TorBox", async () => {
    const [, cluster, relative] = await place();
    expect((await ask({ size, cluster, relative, track: 1, ...(await signTicket("secret", size + 1)) })).status).toBe(401);
    expect((await ask({ size, cluster, relative, track: 1 })).status).toBe(401);
    expect(torbox).toHaveBeenCalledTimes(0);
  });

  test("a malformed place is a bad request, and only GET /frame is answered", async () => {
    const ticket = await signTicket("secret", size);
    expect((await ask({ size, cluster: -5, relative: -1, track: 1, ...ticket })).status).toBe(400);
    expect((await ask({ size, cluster: 0, relative: -1, track: 1, ...ticket }, "POST")).status).toBe(405);
    expect((await ask({ size, cluster: 0, relative: -1, track: 1, ...ticket }, "GET", "/other")).status).toBe(404);
  });
});
