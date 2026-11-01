# How recommendations work

Seeds per profile come from four places:

- What the profile watched in Krida. Recent and finished titles count most (30-day half-life).
- What it saved to Plan to watch.
- Its own ratings. Love counts most; Not for me is excluded and pushes similar titles down.
- Its Simkl library. Ratings count most, old history ages slowly, dropped or rated 4 or lower is excluded.

Candidates are the cached catalog rows, TMDB's recommendations for the top 20 seeds, and well-voted titles in each
language the profile watches (`tmdb:lang:*` rows, never shown on Home). Each candidate is scored on:

- how strongly the seeds' fans liked it (TMDB). Lists that cross languages from a regional seed barely count.
- resemblance to the seeds (genres, cast, director, writer)
- quality (MDBList score)
- popularity

That score is weighed by fit: the profile's mix of worlds (anime, Indian cinema, other languages; `cultureOf` in
`server/score.ts`) and era (titles much older than what it watches drift down). Titles under IMDb 6 never make a row; Top
picks and For you two need 6.5. Top picks keep about the profile's mix of anime, films and shows, and skip
franchises it has already watched. Because rows stay in their seed's world.

Picks are then diversified (MMR) and limited to one title per franchise, so a row isn't ten versions of one thing
or three recap films of a show you've seen. Anime seeds (Kitsu ids) use their IMDb id from Simkl for TMDB. Rows: Top picks, Because you watched (×2),
For you and <friend>, and taste-based genre rows. Home also shows Still watching and the Simkl watchlist, TMDB
trending, and the AIOStreams catalogs.

A profile with nothing to go on sees "Make Krida yours" on Home: connect Simkl, or rate a few well-known titles (the
starter set is TMDB's most-voted per genre, `/api/starter`).

Picks are worked out in the browser's refresher (`src/features/home/recsRefresh.ts`): it builds the profile's taste from its
synced tables (`shared/taste.ts`), sends it with the others' tastes (`recs.others`) to `POST /api/recs`, and saves the
rows and the taste (`recs.save`, which rewrites nothing when they're unchanged). It recomputes when the taste's digest
changes (a minute after the last change, at least two minutes apart), when another profile's taste changes (for "For
you and…"), and when picks are 6 hours old (the catalogs move on), a few seconds after Krida opens. Nothing reads a
profile's history from the database for this.

## Claude's picks

On the two real profiles, Top picks and "For you and…" come from Claude. The job `scripts/picks/run.ts` runs on the Mac
mini on Mondays and Thursdays (`box.krida-picks`, commands in `docs/ops.md`). It exports both profiles to a private repo
(`kausthubh-coder/krida-taste`, cloned at `~/box/jobs/krida-picks/taste`), adds title facts, and asks Claude Code for
three lists. Claude runs with `--restricted`: it reads the repo and may run only `./lookup`, which finds titles by name
and returns their real ids. Its instructions are `scripts/picks/prompt.md`.

Claude only writes an answer. The job checks every pick (`scripts/picks/validate.ts`: TMDB knows the id and the name
matches, unseen, IMDb 6.5 or higher, one title per franchise) and publishes the first 24, 24 and 20 with
`aiPicks.publish`. The repo keeps each run's lists next to what the algorithm would have shown (`runs/<date>/`), what
became of each past pick (`people/<name>/past-picks.jsonl`) and taste notes Claude rewrites each run
(`people/<name>/notes.md`; add a line and it follows it).

The browser's refresher still works out the algorithm's rows. `recs.save` lays the stored lists over them
(`convex/lib/aiPicks.ts`), dropping what the person has seen since, and Because you watched rows skip those titles.
Under 6 titles left, or after `aiPicks.clear`, the algorithm's row shows again. Profiles the job doesn't name, QA
included, never have a list.

Private plays never reach the repo, though they still count as seen. To see a run: `node --import
./scripts/picks/resolve.mjs scripts/picks/compare.ts --lists <lists.json>` prints the numbers, and with `--head` and
`--out` it builds the side-by-side page.
