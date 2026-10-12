import { endpoint, json, kind, titleId } from "../server/http.js";
import { moreLike } from "../server/moreLike.js";
import { requireSessionHeaders } from "../server/session.js";

// GET /api/more-like?id=…&type=…: "More like this" for a title page.
export default endpoint(async (params, request) => {
  const id = titleId(params);
  const type = kind(params);
  await requireSessionHeaders(request);
  return json(await moreLike(id, type), { cdn: 86400, stale: 7 * 86400, browser: 3600 });
});
