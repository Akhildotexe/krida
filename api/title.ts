import { BadRequest, endpoint, json, kind, titleId } from "../server/http.js";
import { requireSessionHeaders } from "../server/session.js";
import { infoFor } from "../server/titles.js";

// GET /api/title?id=tt…&type=movie: a title page's ratings, certification and trailer link.
export default endpoint(async (params, request) => {
  const id = titleId(params);
  if (!id.startsWith("tt")) throw new BadRequest("Ratings are by IMDb id");
  await requireSessionHeaders(request);
  return json(await infoFor(id, kind(params)), { cdn: 86400, stale: 7 * 86400, browser: 3600 });
});
