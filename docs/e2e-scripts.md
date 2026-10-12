# End-to-end scripts

End-to-end checks (Chrome via playwright-core) take the base URL and profile passwords as arguments, or read `KRIDA_URL` (default `http://localhost:$PORT`, else 5173). Run them against dev, with a disposable QA profile, never production.

- `scripts/e2e-light.mjs`: Home from `/api/rows`, the synced copy in IndexedDB, search, a title page's ratings and More
  like this, a rating showing at once and surviving a reload, the Library and Settings, and that none of the old
  whole-library queries are asked for. A `QA` or `*-QA-*` dev profile and `KRIDA_QA_PASSWORD`; local URLs only.
- `scripts/shots-personal.mjs`: new profile, ratings, personal picks, genre and anime search, switching profiles.
- `scripts/e2e-ratings.mjs`: exact scores, reported title, independent parts, stable Settings cards, Watched and
  mobile persistence. Requires a disposable `Ratings-QA-*` dev profile and `KRIDA_QA_PASSWORD`; local URLs only.
- `scripts/shots-integrations.mjs`: search, title ratings, Simkl connect.
- `scripts/e2e-trailer.mjs`: the Trailer button, YouTube actually playing in the embed, closing and focus, phone
  layout. Takes a disposable dev profile's name and password.
- `scripts/e2e-home-trailers.mjs`: the banner's muted trailer, a poster widening in place into its trailer once the
  pointer rests on its artwork (spring, neighbours making room, the row scrolling for a poster at its end and back),
  brushing past, resting on or clicking its buttons (opens nothing), phones. Records a
  video. Takes a disposable dev profile's name and password.
- `scripts/e2e-home-rows.mjs`: Home's rows filling in without moving anything (desktop and phone), every card
  reachable (arrows, Tab), Back returning to the same spot, Play prepared only after resting on it, and a title
  page fetching its sources once. Takes a disposable dev profile with a long Plan to watch.
- `scripts/e2e-episodes.mjs`: Episodes in the player: the panel (current episode in view, focus in and back, E),
  Play now, Shift+N, and the controls fitting from 360px up with Episodes folded into More. Real TorBox plays on
  a disposable dev profile.
- `scripts/e2e-skip-chain.mjs`: Attack on Titan S1 E9 on a real stream: the recap and the intro it overlaps skip in
  one seek, Up next counts down 5 s over the credits, Watch credits holds it until the end, then it moves on to E10.
  Takes a disposable profile; on a PR, run the frontend locally against the PR's Convex preview (its URL is in the
  Vercel build log), not dev, which other branches share.
- `scripts/e2e-party*.mjs`: two browsers in a synced party.
- `scripts/shots-nav-party.mjs`: the nav (390 to 1920, over artwork and scrolled) and the Party panel against a
  seeded party with a long, event-heavy chat. Two disposable `Nav-QA-*` or `Party-QA-*` dev profiles.

Gotchas:

- From Git Bash, set `MSYS_NO_PATHCONV=1` when passing `/title/...` paths.
- `npx convex logs` never exits; give it a timeout.
