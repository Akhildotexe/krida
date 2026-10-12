import { endpoint, json, param } from "../server/http.js";
import { search } from "../server/search.js";

// GET /api/search?q=…: titles, people, anime and tag browsing for a query.
export default endpoint(async (params) => {
  const { found, partial } = await search(param(params, "q", 100));
  // Missing a source: kept only a minute, so the next search has it again.
  return json(found, partial ? { cdn: 60, stale: 0 } : { cdn: 3600, stale: 86400, browser: 300 });
});
