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

```sh
npx convex deploy     # backend
vercel --prod         # frontend (VITE_CONVEX_URL and VITE_CONVEX_SITE_URL point at the prod deployment)
```

## Checks

`scripts/e2e-backend.mjs`, `scripts/e2e-party.mjs` (two browsers, two profiles) and `scripts/e2e-series.mjs` drive the
real app with Playwright. Passwords are passed as arguments, never stored.
