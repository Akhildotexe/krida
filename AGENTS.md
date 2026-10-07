# Krida: notes for agents

## What it is

Krida is a private streaming site for two friends: Kausthubh and Sahir. Each has a password-protected profile. They
search any movie, show or anime, press Play, and it streams in the browser from the owner's TorBox account. Or they
watch together in a watch party with synced playback, a shared queue, chat and reactions.

It is a Netflix-style app on top of Stremio-style sources:

- **Sources:** an AIOStreams config (cached TorBox results) → TorBox `createstream` → HLS in the browser.
- **Metadata:** Cinemeta (IMDb ids) and the Kitsu addon (anime, `kitsu:` ids).
- **Discovery:** TMDB (search, people, trending, "fans also liked", genre browsing), MDBList (ratings from IMDb,
  Rotten Tomatoes, Metacritic and Letterboxd), and Simkl (each profile's own watch history).
- **Live:** https://krida-tv.vercel.app. Repo `kausthubh-coder/krida`; pushing to `main` deploys the frontend on Vercel.
  Convex prod is `marvelous-hare-564`, dev is `bold-stingray-467`.

Product feel (who uses it, how it should feel, rules) lives in `.critly/intent.md`. Read it before any UI work.

## Stack

Vite 8 + React 19 + TypeScript + Tailwind v4 (tokens in `src/styles.css`, oklch), react-router 8, motion,
sonner, Phosphor icons (`*Icon` names), hls.js. Backend is Convex (queries, mutations, actions, HTTP actions, crons).
Playwright scripts in `scripts/` drive real Chrome for end-to-end checks and screenshots.

## Where things are

| Area | Files |
| --- | --- |
| Profiles, sessions, passwords | `convex/profiles.ts`, `convex/lib/auth.ts`, `src/routes/ProfileGate.tsx`, `src/lib/session.tsx` |
| Stream pipeline | `convex/engine.ts`, `convex/sources.ts`, `convex/lib/providers.ts`, `convex/lib/parse.ts`, `convex/http.ts` (HLS playlist proxy) |
| Rooms and watch parties | `convex/rooms.ts`, `convex/invites.ts`, `convex/messages.ts`, `src/routes/Watch.tsx`, `src/party/*`, `src/player/sync.ts` |
| Home rows and catalogs | `convex/catalogs.ts` (refresh every 6 h in `convex/crons.ts`), `src/routes/Home.tsx`, `src/lib/homeRows.ts` |
| Recommendations | `convex/recs.ts` (seeds, scoring, rows), `convex/titles.ts` (TMDB similar, MDBList ratings) |
| Search and genre browsing | `convex/titles.ts` (`search`, `browse`), `src/routes/Search.tsx` |
| Ratings ("Not for me / I like this / Love this") | `convex/feedback.ts`, `src/components/taste.tsx` |
| Simkl | `convex/simkl.ts`, `convex/lib/simkl.ts`, `src/routes/ConnectSimkl.tsx`, Settings → Connections |
| Library (My list incl. the Simkl watchlist, Watching, Watched) | `convex/library.ts` (`overview`, `fromSimkl`), `src/routes/Library.tsx` |
| Title page | `src/routes/Title.tsx` |
| Shared UI | `src/components/ui.tsx` (Button, IconButton, Segmented, EmptyState…), `artwork.tsx`, `rail.tsx`, `sheet.tsx` |

## How recommendations work

Seeds per profile come from four places:

- What the profile watched in Krida. Recent and finished titles count most (30-day half-life).
- What it saved to My list.
- Its own ratings. Love counts most; Not for me is excluded and pushes similar titles down.
- Its Simkl library. Ratings count most, old history ages slowly, dropped or rated 4 or lower is excluded.

Candidates are the cached catalog rows plus TMDB's recommendations for the top seeds. Each candidate is scored on:

- resemblance to the seeds (genres, cast, director, writer)
- how strongly the seeds' fans liked it (TMDB)
- quality (MDBList score)
- popularity

Picks are then diversified (MMR) and limited to one title per franchise, so a row isn't ten versions of one thing
or three recap films of a show you've seen. Anime seeds (Kitsu ids) use their IMDb id from Simkl for TMDB. Rows: Top picks, Because you watched (×2),
For you and <friend>, and taste-based genre rows. Home also shows Still watching and the Simkl watchlist, TMDB
trending, and the AIOStreams catalogs.

A profile with nothing to go on sees "Make Krida yours" on Home: connect Simkl, or rate a few well-known titles (the
starter set is TMDB's most-voted per genre, cached as `tmdb:starter`).

Recompute (`recs.computeAll`) runs after:

- a catalog refresh
- starting or finishing something
- saving to My list
- rating something
- a Simkl sync that changed anything

## Simkl sync (both ways)

All of it lives in `convex/simkl.ts`.

- **Simkl → Krida.** The first import is the full library, one type at a time, with watched episodes
  (`extended=full&include_all_episodes=yes`). If Simkl says `max_items`, it splits by status.
  After that, Krida reads `/sync/activities` and fetches only the buckets that moved (`date_from` deltas,
  ratings delta, ids-only diff for removals).
  - It runs while someone uses Krida: on open and when the tab comes back to the front, at most every 10 minutes
    (`touch`), or on Sync now.
  - Plan-to-watch titles are mirrored into My list (`library.source = "simkl"`).
- **Krida → Simkl.** These changes go into the `syncOutbox` table:
  - finishing a movie or episode
  - adding to My list
  - removing from My list, only if the title is just planned on Simkl, so no history is lost

  How the outbox behaves:
  - Changes wait 45 s and are sent as one request per kind (`/sync/history`, `/sync/add-to-list`,
    `/sync/history/remove`), at least 1.2 s apart (Simkl allows one write a second).
  - Opposite list changes before sending cancel out.
  - Failures retry with exponential backoff; a change is dropped after 8 attempts or if Simkl rejects it (4xx).
- **Ratings.** A thumb and a Simkl rating are one rating, and the newest wins.
  - Simkl → thumb: 9–10 is Love, 6–8 Like, 1–4 Not for me; 5 shows no thumb.
  - Thumb → Simkl: Love = 9, Like = 7, Not for me = 3 (op `rate`, sent with `/sync/ratings`). Love/Like can
    introduce a new title: Simkl marks new movies watched and adds new shows as watching, without inventing episodes.
    Not for me on an unseen title stays local. All sends require write-back to be enabled.
  - A Simkl rating already in the same band is kept, so your 10 stays a 10. Clearing a thumb clears the rating.
    A local clear keeps a null feedback row and timestamp until a newer Simkl change supersedes it.
  - Ratings-only deltas patch ratings and dates without replacing episode counts or watch progress.
  - The starter sheet leads with watched-but-unrated Simkl titles.
- **Scheduling.** All send runs are booked through `book()` (one booking at a time). Queries that need the time
  take it as an argument, because Convex caches query results and a query that reads `Date.now()` can answer stale.
  - The sender claims an immutable batch before HTTP. Editing a claimed row creates a new row, so an old
    acknowledgment cannot delete the newer change. Retried rows keep this protection because a failed response
    does not prove Simkl did not apply the request.
  - Bookings carry a scheduler id and are canceled/replaced when needed. Backoff and exhausted budgets move the
    booking to the allowed time. Turning write-back off pauses pending sends; turning it on resumes them.
  - Disconnect/reconnect drops old-account pending changes. Sync callbacks carry the connection timestamp so an
    old run cannot overwrite a new connection's tokens, imported history, or My list.
  - A batch of thumbs books one pending recommendation refresh per profile.
- **Order and conflicts.** Each sync pushes first, then pulls. A pull never overrides a list change that is still
  waiting in the outbox.
- **Budget.** Simkl's allowance is per user (500 a day on free) and shared with their other apps. Krida counts its
  requests (`connections.usage`) and stops at 250 a day. A 429 sets `backoffUntil` from Retry-After.
  A normal day is a handful of requests; the full import is about 4.

## Rules

- **Secrets stay on the server.** TorBox key, AIOStreams credentials, playback URLs, API keys and Simkl tokens live
  in Convex env or tables and never reach the browser or the repo. Env: `TORBOX_API_KEY`, `AIOSTREAMS_URL`,
  `AIOSTREAMS_UUID`, `AIOSTREAMS_PASSWORD`, `TMDB_API_KEY`, `MDBLIST_API_KEY`, `SIMKL_CLIENT_ID`,
  `SIMKL_CLIENT_SECRET` (set on both dev and prod).
- **People may be watching while you deploy.** Keep backend changes compatible with the frontend that's live (add
  optional fields, keep old function signatures) and deploy Convex before pushing the frontend.
- **Respect API limits.**
  - Simkl: see "Simkl sync" below. Never poll on a timer, or the client id gets suspended.
  - MDBList: free plan is 1000 requests a day; batch up to 200 ids per POST, and ratings are cached for 7 days.
  - TMDB: no daily cap, but cache id mappings (`titleInfo`).
- **Simkl redirect URLs** registered on the Simkl app are exactly `https://krida-tv.vercel.app/connect/simkl` and
  `http://localhost/connect/simkl`. Local dev on :5173 can start the flow but can't finish it.
- **Design:** use the Critly skill (`.claude/skills/critly`, also in `.agents/skills/critly`) for any UI work. Read
  `.critly/intent.md` first, reuse the tokens and components, and check empty, loading, error and long-content states.
  Copy is sentence case; buttons say what they do.
- Match the surrounding code: short comments that explain why, no dead code, Convex validators for every argument.

## Commands

```sh
npm install
npx convex dev                       # backend against dev (writes .env.local)
npm run dev                          # http://localhost:5173
npx tsc -b && npx oxlint src convex  # typecheck and lint
npm test                            # Convex regression checks with fake accounts and HTTP
npx tsc -p tsconfig.test.json --noEmit
npx convex dev --once --typecheck enable   # push backend to dev once
npx convex deploy -y                 # backend to prod
git push origin main                 # frontend to prod (Vercel)
npx convex run --prod catalogs:refresh     # rebuild catalog rows now (also recomputes picks)
npx convex run --prod profiles:add '{"name":"…","hue":145,"password":"…"}'
npx convex run --prod profiles:resetPassword '{"name":"…","password":"…"}'
npx convex run --prod simkl:resetImport '{"profileId":"…"}'   # next Simkl sync re-imports everything
npx convex run --prod simkl:queue '{"profileId":"…","op":"plan","item":{…}}'   # queue a change as if made in Krida
npx convex run --prod simkl:inspect '{"profileId":"…","path":"/sync/activities"}'   # raw Simkl rows, no tokens
```

End-to-end checks (Chrome via playwright-core) take the base URL and profile passwords as arguments:

- `scripts/shots-personal.mjs`: new profile, ratings, personal picks, genre and anime search, switching profiles.
- `scripts/shots-integrations.mjs`: search, title ratings, Simkl connect.
- `scripts/e2e-party*.mjs`: two browsers in a synced party.

Gotchas:

- From Git Bash, set `MSYS_NO_PATHCONV=1` when passing `/title/...` paths.
- `npx convex logs` never exits; give it a timeout.
