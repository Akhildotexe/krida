// @vitest-environment node
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import ffmpeg from "ffmpeg-static";
import { afterAll, describe, expect, test } from "vitest";
import { readIndex, readKeyframe, type Read } from "../server/mkv";
import { thumbnail } from "../server/thumb";

const dir = mkdtempSync(join(tmpdir(), "krida-thumb-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** A two-second 640x360 film, encoded for real, so the frame inside is one a decoder accepts. */
function film(name: string, encoder: string[]) {
  const path = join(dir, name);
  execFileSync(ffmpeg!, ["-v", "error", "-f", "lavfi", "-i", "testsrc2=size=640x360:rate=24:duration=2", ...encoder, "-g", "24", path]);
  const bytes = new Uint8Array(readFileSync(path));
  const read: Read = async (from, to) => bytes.slice(from, Math.min(to, bytes.length));
  return read;
}

/** The size a JPEG says it is, from its frame header. */
function jpegSize(bytes: Uint8Array) {
  for (let at = 2; at + 9 < bytes.length; ) {
    const marker = bytes[at + 1];
    if (marker >= 0xc0 && marker <= 0xc2) return [bytes[at + 7] * 256 + bytes[at + 8], bytes[at + 5] * 256 + bytes[at + 6]];
    at += 2 + bytes[at + 2] * 256 + bytes[at + 3];
  }
  return null;
}

/** The film's second keyframe, the way /api/frame?jpeg reads it: the index, the frame, then the picture. */
async function secondKeyframe(read: Read, width: number) {
  const index = (await readIndex(read))!;
  const [ms, cluster, relative] = index.points[1];
  const frame = (await readKeyframe(read, cluster, relative, index.track))!;
  const track = { codec: index.codec, private: Uint8Array.from(atob(index.private), (c) => c.charCodeAt(0)), width: index.width, height: index.height };
  return { ms, codec: index.codec, picture: await thumbnail(frame, track, width) };
}

describe("thumbnail", () => {
  test("turns an H.264 keyframe into a JPEG of the width asked for", async () => {
    const { ms, codec, picture } = await secondKeyframe(film("avc.mkv", ["-c:v", "libx264", "-pix_fmt", "yuv420p"]), 384);
    expect([ms, codec]).toEqual([1000, "V_MPEG4/ISO/AVC"]);
    expect([picture![0], picture![1]]).toEqual([0xff, 0xd8]);
    expect(jpegSize(picture!)).toEqual([384, 216]);
  });

  test("turns a 10-bit HDR HEVC keyframe into a JPEG too", async () => {
    const hdr = ["-c:v", "libx265", "-pix_fmt", "yuv420p10le", "-x265-params", "log-level=error:colorprim=bt2020:transfer=smpte2084:colormatrix=bt2020nc"];
    const { codec, picture } = await secondKeyframe(film("hevc.mkv", hdr), 320);
    expect(codec).toBe("V_MPEGH/ISO/HEVC");
    expect([picture![0], picture![1]]).toEqual([0xff, 0xd8]);
    expect(jpegSize(picture!)).toEqual([320, 180]);
  });

  test("has no picture for bytes that aren't a frame", async () => {
    const track = { codec: "V_MPEG4/ISO/AVC", private: new Uint8Array(0), width: 640, height: 360 };
    expect(await thumbnail(new Uint8Array(500).fill(3), track, 384)).toBe(null);
  });
});
