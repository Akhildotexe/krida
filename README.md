# Krida

Agents: read [AGENTS.md](AGENTS.md) first.

A private streaming site for two profiles. Search any movie or show, play it in the browser through TorBox, and watch
together with play, pause and seeking in sync.

- **Frontend:** Vite + React + Tailwind v4, deployed on Vercel.
- **Backend:** Convex (profiles and sessions, library, progress, rooms, invites, chat, and the stream pipeline).
- **Catalog:** Cinemeta and Kitsu (metadata), TMDB (search, people, trending, "fans also liked"), MDBList (ratings).
  Subtitles: the OpenSubtitles Stremio addon.
- **Tracking:** each profile can connect its own Simkl account (Settings → Connections). Krida imports the library
  (watched, watching, dropped, ratings, plan to watch) into recommendations and marks what you finish as watched.
- **Sources:** your AIOStreams config (cached TorBox results).
- **Playback:** TorBox web streaming (HLS). Convex serves only the playlist, so the TorBox key never reaches the
  browser; video segments load straight from TorBox's CDN.

## How a stream starts

1. `rooms.create` makes a room and schedules `engine.prepare`.
2. `prepare` asks AIOStreams for sources, follows the chosen source's redirects until it reaches TorBox (torrent id and
   file id), then calls TorBox `createstream`.
3. Clients load `GET <convex-site>/hls/playlist.m3u8?s=<stream>&a=<audio>&t=<session>`. The HTTP action fetches the
   playlist with the TorBox key, rewrites segment paths to absolute CDN URLs, and refreshes expired stream sessions.
4. Each room stores one playback anchor (position, playing, server time). Clients measure their clock offset, seek
   when more than 1 s off, and nudge the playback rate for small drift.

## Secrets (Convex environment, never in the repo)

`TORBOX_API_KEY`, `AIOSTREAMS_URL`, `AIOSTREAMS_UUID`, `AIOSTREAMS_PASSWORD`, `TMDB_API_KEY`, `MDBLIST_API_KEY`,
`SIMKL_CLIENT_ID`, `SIMKL_CLIENT_SECRET`. Simkl tokens live in the `connections` table and never reach the browser.
The Simkl app's redirect URLs must be exactly `https://krida-tv.vercel.app/connect/simkl` and
`http://localhost/connect/simkl`.

```sh
npx convex env set --prod TORBOX_API_KEY …
```

## Recommendations

Seeds are what a profile watched in Krida (recent and finished count most), saved, rated (Not for me / I like this /
Love this) and its Simkl library (ratings count most; old history ages slowly). Candidates come from the catalog rows plus TMDB's recommendations for the top
seeds. Each is scored on resemblance (genres, cast, director, writer), how strongly the seeds' fans liked it (TMDB),
quality (MDBList score) and popularity, then diversified. Watched, dropped and low-rated titles are left out.
Simkl syncs when the app opens (at most hourly) using `/sync/activities`, never on a timer.

## Profiles

Created from the CLI; names, colors and passwords can be changed in Settings.

```sh
npx convex run --prod profiles:seed '{"profiles":[{"name":"A","hue":28,"password":"…"},{"name":"B","hue":205,"password":"…"}]}'
npx convex run --prod profiles:resetPassword '{"name":"A","password":"…"}'
```

## Develop

```sh
npm install
npx convex dev        # backend, writes .env.local
npm run dev           # http://localhost:5173
```

## Deploy

Vercel runs `node scripts/vercel-build.mjs` for both production and previews. Tests run first. Convex then builds the
frontend with the selected backend URL and deploys the functions before Vercel publishes the frontend. Merging a PR
into `main` updates both production deployments. A failed test, build, or backend push fails the Vercel deployment.

`CONVEX_DEPLOY_KEY` is scoped separately in Vercel: the production key targets `marvelous-hare-564`, while the preview
key creates an isolated Convex deployment for each branch. Preview builds cannot use a production key. The HLS
proxy URL is derived from the selected backend so playback also stays on that deployment.

Convex preview defaults contain the provider settings, `KRIDA_PREVIEW=true`, and `KRIDA_PREVIEW_PASSWORD`.
`preview:seed` creates **Preview one** and **Preview two** on a fresh preview. Their shared password is in the ignored
local `.env.preview.local`. Previews have separate accounts and data; they do not import either friend's history or
Simkl tokens. Simkl connection requires a registered redirect URL, so its production-only callback does not work
on arbitrary preview domains. Subsequent builds of a branch preserve its preview data until Convex expires it.
Setup also runs after a retried preview build, so a failed first build cannot leave the preview without profiles.
Previews share production's TMDB and MDBList keys, so they skip the 6-hourly catalog refresh; Home fills its rows
once, the first time a preview is opened.

For a manual backend release, run `npx convex deploy -y`. Keep backend changes compatible with the frontend that's
already live.

## Worktrees

The Krida T3 project has a **Copy local environment** script that runs when it creates a worktree. It copies the
main checkout's ignored `.env.local` if the new worktree has none. Existing worktree settings are preserved.
Provider secrets remain in Convex; production deploy keys are not copied into local development configuration.

Convex's [Vercel guide](https://docs.convex.dev/production/hosting/vercel) describes the deployment flow and
[preview deployments](https://docs.convex.dev/production/multiple-deployments) describe their data isolation and expiry.

## Checks

`scripts/e2e-backend.mjs`, `scripts/e2e-party.mjs` (two browsers, two profiles) and `scripts/e2e-series.mjs` drive the
real app with Playwright. Passwords are passed as arguments, never stored.

### Repairing legacy rating-only watch statuses

Older versions wrote a watch-status override alongside each rating. After deploying the audit fixes,
review candidates with `npx convex run --prod library:dropRatingOnlyViewing '{"dryRun":true}'`.
The mutation scans in pages and logs matching rows. It skips accepted writes, pending status changes,
rewatches, and completed movies. Equal rating/status timestamps identify candidates, not proof of intent,
so check the dry-run results before running with `{"dryRun":false}`. No repair runs automatically.

The audit changes keep party redesign work separate. The source-key and language arguments in
`rooms.ts` and the preference/keyboard changes in `Player.tsx` need preserving when merging that work.
