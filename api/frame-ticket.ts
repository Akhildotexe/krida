import { BadRequest, endpoint } from "../server/http.js";
import { signTicket } from "../server/frameTicket.js";
import { requireSessionHeaders } from "../server/session.js";

declare const process: { env: Record<string, string | undefined> };

// GET /api/frame-ticket?size=<bytes>: where the frames Worker is and a ticket to read that film's keyframes there for
// a day (server/frameTicket.ts). The Worker answers on Cloudflare, so the timeline's pictures cost Vercel nothing. Null
// where it isn't set up (previews, local dev without it): the player then reads keyframes through /api/frame.
export default endpoint(async (params, request) => {
  const size = Number(params.get("size"));
  if (!Number.isSafeInteger(size) || size <= 0) throw new BadRequest("Give the file's size in bytes");
  await requireSessionHeaders(request);
  const url = process.env.FRAMES_URL;
  const secret = process.env.FRAMES_SECRET;
  const body = url && secret ? { url, ...(await signTicket(secret, size)) } : null;
  return Response.json(body, { headers: { "Cache-Control": "no-store" } });
});
