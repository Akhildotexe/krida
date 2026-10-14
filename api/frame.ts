import { BadRequest, endpoint } from "../server/http.js";
import { readKeyframe } from "../server/mkv.js";
import { requireSessionHeaders } from "../server/session.js";
import { fileReader } from "../server/torbox.js";

const whole = (s: string | null, min = 0) => (s !== null && /^-?\d+$/.test(s) && Number.isSafeInteger(Number(s)) && Number(s) >= min ? Number(s) : null);

// GET /api/frame?size=<bytes>&cluster=<offset>&relative=<offset or -1>&track=<n>: one keyframe of a film, as the
// compressed frame the browser decodes (a few hundred KB of a file that can be 30 GB). The places come from
// /api/frames. A frame never changes, so the CDN keeps it and a second viewer costs TorBox nothing.
export default endpoint(async (params, request) => {
  const size = whole(params.get("size"), 1);
  const cluster = whole(params.get("cluster"));
  const relative = whole(params.get("relative"), -1);
  const track = whole(params.get("track"), 1);
  if (size === null || cluster === null || relative === null || track === null || cluster >= size) throw new BadRequest("Malformed keyframe");
  await requireSessionHeaders(request);
  const read = await fileReader(size);
  const frame = read ? await readKeyframe(read, cluster, relative, track) : null;
  if (!frame) return Response.json({ error: "No keyframe there" }, { status: 404, headers: { "Cache-Control": "no-store" } });
  return new Response(frame.buffer as ArrayBuffer, {
    headers: {
      "Content-Type": "application/octet-stream",
      "Cache-Control": "private, max-age=86400",
      "Vercel-CDN-Cache-Control": "max-age=31536000, immutable",
    },
  });
});
