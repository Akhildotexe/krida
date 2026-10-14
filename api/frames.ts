import { BadRequest, endpoint } from "../server/http.js";
import { readIndex } from "../server/mkv.js";
import { requireSessionHeaders } from "../server/session.js";
import { fileReader } from "../server/torbox.js";

// GET /api/frames?size=<bytes>: where a film's keyframes are, from its own file's index, for the timeline's preview
// (/api/frame reads one). The file is the one in TorBox of exactly that size. The answer never changes, so the CDN
// keeps it; null when the file has no index to read (the player then uses TorBox's HLS).
export default endpoint(async (params, request) => {
  const size = Number(params.get("size"));
  if (!Number.isSafeInteger(size) || size <= 0) throw new BadRequest("Give the file's size in bytes");
  await requireSessionHeaders(request);
  const read = await fileReader(size);
  const index = read ? await readIndex(read) : null;
  return Response.json(index, {
    headers: index
      ? { "Cache-Control": "private, max-age=86400", "Vercel-CDN-Cache-Control": "max-age=31536000, immutable" }
      : { "Cache-Control": "no-store" },
  });
});
