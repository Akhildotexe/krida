import { BadRequest, endpoint, keyframePlace } from "../server/http.js";
import { readKeyframe } from "../server/mkv.js";
import { requireSessionHeaders } from "../server/session.js";
import { thumbnail } from "../server/thumb.js";
import { fileReader } from "../server/torbox.js";

// GET /api/frame?size=<bytes>&cluster=<offset>&relative=<offset or -1>&track=<n>: one keyframe of a film, as the
// compressed frame the browser decodes (a few hundred KB of a file that can be 30 GB). The places come from
// /api/frames. A frame never changes, so the CDN keeps it and a second viewer costs TorBox nothing. The frames Worker
// (workers/frames) answers the same on Cloudflare; this is where the player falls back to without it.
//
// With &jpeg=<width>&codec&private&width&height (the track, as /api/frames gave it) the answer is that frame as a
// small JPEG instead, decoded here (server/thumb.ts). The Samsung TV app asks this way: its one decoder is playing
// the film. It's this endpoint and not its own because Vercel's free plan allows 12 functions.
export default endpoint(async (params, request) => {
  const { size, cluster, relative, track } = keyframePlace(params);
  const jpeg = params.has("jpeg") ? picture(params) : null;
  await requireSessionHeaders(request);
  const read = await fileReader(size);
  const frame = read ? await readKeyframe(read, cluster, relative, track) : null;
  if (!frame) return Response.json({ error: "No keyframe there" }, { status: 404, headers: { "Cache-Control": "no-store" } });
  const body = jpeg ? await thumbnail(frame, jpeg.track, jpeg.width) : frame;
  if (!body) return Response.json({ error: "That frame can't be decoded here" }, { status: 422, headers: { "Cache-Control": "no-store" } });
  return new Response(body.buffer as ArrayBuffer, {
    headers: {
      "Content-Type": jpeg ? "image/jpeg" : "application/octet-stream",
      "Cache-Control": "private, max-age=86400",
      "Vercel-CDN-Cache-Control": "max-age=31536000, immutable",
    },
  });
});

/** What a JPEG needs beyond the frame: how wide, and the track's codec and decoder configuration. */
function picture(params: URLSearchParams) {
  const number = (name: string, min: number, max: number) => {
    const v = Number(params.get(name));
    if (!Number.isInteger(v) || v < min || v > max) throw new BadRequest(`Malformed ${name}`);
    return v;
  };
  const codec = params.get("codec") ?? "";
  // Matroska codec ids: V_MPEGH/ISO/HEVC, V_MPEG4/ISO/AVC, V_AV1…
  if (!/^V_[A-Z0-9/_.]{2,40}$/.test(codec)) throw new BadRequest("Malformed codec");
  const text = params.get("private") ?? "";
  if (text.length > 8000 || !/^[A-Za-z0-9+/]*={0,2}$/.test(text)) throw new BadRequest("Malformed private");
  return {
    // Even, so the JPEG's colour planes divide evenly.
    width: number("jpeg", 96, 640) & ~1,
    track: { codec, private: Uint8Array.from(atob(text), (c) => c.charCodeAt(0)), width: number("width", 16, 16384), height: number("height", 16, 16384) },
  };
}
