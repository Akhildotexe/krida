import { endpoint, json, kind, titleId } from "../server/http.js";
import { moreLike } from "../server/moreLike.js";

// GET /api/more-like?id=…&type=…: "More like this" for a title page.
export default endpoint(async (params) => json(await moreLike(titleId(params), kind(params)), { cdn: 86400, stale: 7 * 86400, browser: 3600 }));
