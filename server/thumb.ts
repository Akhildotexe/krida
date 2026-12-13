/*
 * One keyframe as a small JPEG, for the screens that can't decode a loose frame themselves: the Samsung TV app has one
 * video decoder and the film is using it. The frame is wrapped as a one-frame Matroska file and ffmpeg decodes it.
 * A frame never changes, so the CDN keeps the picture and ffmpeg runs once per frame, ever.
 */
import { spawn } from "node:child_process";
import ffmpeg from "ffmpeg-static";

export type FrameTrack = { codec: string; private: Uint8Array; width: number; height: number };

/** An EBML element: its id's bytes, an 8-byte size, then the data. */
function el(id: number, ...data: (Uint8Array | number[])[]): Uint8Array {
  const idBytes: number[] = [];
  for (let v = id; v > 0; v = Math.floor(v / 256)) idBytes.unshift(v % 256);
  const length = data.reduce((n, d) => n + d.length, 0);
  const out = new Uint8Array(idBytes.length + 8 + length);
  out.set(idBytes);
  out[idBytes.length] = 0x01;
  for (let i = 7, v = length; i > 0; i--, v = Math.floor(v / 256)) out[idBytes.length + i] = v % 256;
  let at = idBytes.length + 8;
  for (const d of data) {
    out.set(d, at);
    at += d.length;
  }
  return out;
}
const uint = (id: number, v: number) => el(id, [Math.floor(v / 2 ** 24) % 256, Math.floor(v / 65536) % 256, Math.floor(v / 256) % 256, v % 256]);
const text = (id: number, s: string) => el(id, new TextEncoder().encode(s));

/** The frame as a whole Matroska file: one video track, one cluster, one keyframe at time zero. */
export function oneFrameFile(frame: Uint8Array, track: FrameTrack): Uint8Array {
  const header = el(0x1a45dfa3, text(0x4282, "matroska"), uint(0x4287, 4), uint(0x4285, 2));
  const info = el(0x1549a966, uint(0x2ad7b1, 1_000_000), text(0x4d80, "Krida"), text(0x5741, "Krida"));
  const entry = el(
    0xae,
    uint(0xd7, 1),
    uint(0x73c5, 1),
    uint(0x83, 1),
    text(0x86, track.codec),
    ...(track.private.length ? [el(0x63a2, track.private)] : []),
    el(0xe0, uint(0xb0, track.width), uint(0xba, track.height)),
  );
  const cluster = el(0x1f43b675, uint(0xe7, 0), el(0xa3, [0x81, 0, 0, 0x80], frame));
  const segment = el(0x18538067, info, el(0x1654ae6b, entry), cluster);
  const file = new Uint8Array(header.length + segment.length);
  file.set(header);
  file.set(segment, header.length);
  return file;
}

/** A decode that takes this long is given up on: a 4K keyframe takes well under a second. */
const DECODE_MS = 12_000;

function run(args: string[], input: Uint8Array): Promise<{ picture: Uint8Array; log: string }> {
  return new Promise((resolve, reject) => {
    if (!ffmpeg) return reject(new Error("ffmpeg isn't installed"));
    const child = spawn(ffmpeg, ["-hide_banner", "-nostdin", "-i", "pipe:0", "-frames:v", "1", ...args, "-f", "mjpeg", "pipe:1"]);
    const out: Uint8Array[] = [];
    let log = "";
    const timer = setTimeout(() => child.kill("SIGKILL"), DECODE_MS);
    child.stdout.on("data", (chunk: Uint8Array) => out.push(chunk));
    child.stderr.on("data", (chunk: Uint8Array) => (log = (log + new TextDecoder().decode(chunk)).slice(-8000)));
    child.on("error", (error: Error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", () => {
      clearTimeout(timer);
      const picture = new Uint8Array(out.reduce((n, c) => n + c.length, 0));
      let at = 0;
      for (const c of out) {
        picture.set(c, at);
        at += c.length;
      }
      resolve({ picture, log });
    });
    // ffmpeg stops reading once it has its frame; the rest of the write then has nowhere to go, which is fine.
    child.stdin.on("error", () => {});
    child.stdin.end(input);
  });
}

const isJpeg = (bytes: Uint8Array) => bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8;

/**
 * The frame as a JPEG `width` pixels wide, or null when ffmpeg can't decode it. An HDR frame is mapped down to an
 * ordinary screen's range; without that it comes out grey and washed out.
 */
export async function thumbnail(frame: Uint8Array, track: FrameTrack, width: number): Promise<Uint8Array | null> {
  const file = oneFrameFile(frame, track);
  const scale = `scale=${width}:-2`;
  const plain = await run(["-vf", `${scale},format=yuvj420p`, "-q:v", "5"], file);
  if (!isJpeg(plain.picture)) return null;
  if (!/smpte2084|arib-std-b67/.test(plain.log)) return plain.picture;
  // Shrink first, so the tone mapping works on a thumbnail's worth of pixels. A build without zscale keeps the plain one.
  const mapped = await run(
    ["-vf", `${scale},zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,tonemap=tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=pc,format=yuvj420p`, "-q:v", "5"],
    file,
  );
  return isJpeg(mapped.picture) ? mapped.picture : plain.picture;
}
