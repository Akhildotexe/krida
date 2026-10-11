import { endpoint, json, param } from "../server/http.js";
import { parseCursor, searchPage } from "../server/search.js";

// GET /api/search-page?q=…&cursor=movie,tv,multi: the next batch of a search ("-" marks a kind with no more pages).
export default endpoint(async (params) =>
  json(await searchPage(param(params, "q", 100), parseCursor(params.get("cursor"))), { cdn: 3600, stale: 86400, browser: 300 }));
