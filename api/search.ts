import { endpoint, json, param } from "../server/http.js";
import { search } from "../server/search.js";

// GET /api/search?q=…: titles, people, anime and tag browsing for a query.
export default endpoint(async (params) => json(await search(param(params, "q", 100)), { cdn: 3600, stale: 86400, browser: 300 }));
