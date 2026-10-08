import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();

// Catalog rows change through the day (Top 10, trending); refreshing them also recomputes picks.
// Previews skip it: it spends production's TMDB and MDBList allowance.
crons.interval("refresh catalogs", { hours: 6 }, internal.catalogs.refresh, { scheduled: true });

// Party housekeeping: expire invites, drop people who left without leaving, end idle parties.
crons.interval("sweep parties", { minutes: 1 }, internal.rooms.sweep, {});

// Library stats and Wrapped, overnight (US Central) so they're fresh in the morning.
crons.daily("compute stats", { hourUTC: 9, minuteUTC: 0 }, internal.wrapped.computeAll, {});

export default crons;
