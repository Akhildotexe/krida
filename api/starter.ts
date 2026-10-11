import { starterTitles } from "../server/catalogs.js";
import { endpoint, json } from "../server/http.js";

// GET /api/starter: well-known titles from every genre, for a new profile to rate.
export default endpoint(async () => {
  const items = (await starterTitles()).map(({ id, type, name, poster, year }) => ({ id, type, name, poster, year }));
  return json({ items }, { cdn: 3600, stale: 86400, browser: 3600 });
});
