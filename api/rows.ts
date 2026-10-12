import { shownRows } from "../server/catalogs.js";
import { endpoint, json } from "../server/http.js";

// GET /api/rows: every catalog row Home can show (the profile's own rows come from Convex).
export default endpoint(async () => json({ rows: await shownRows() }, { cdn: 1800, stale: 86400 }));
