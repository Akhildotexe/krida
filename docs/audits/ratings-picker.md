# Exact ratings and viewing status, October 7, 2026

The old picker mixed rating, clearing and watch status. Its small popover could be clipped by the title hero. Settings re-filtered the live starter batch immediately after a rating, moving other cards under the pointer. The shared poster query also rejected null clear markers in its return validator.

The new picker opens in the dialog top layer and saves an exact integer score from 1 to 10. Clear is an explicit action and keeps watch history. Save reports failures inline, prevents duplicate submissions and restores focus to the trigger. Settings keeps its opening batch until dismissal. Selected numbers retain their accent on hover, and the save controls remain reachable on a small screen.

Movies become Watched immediately, including without a connected tracker. Shows have independent whole-show, season and episode scores, with real season/episode labels from Cinemeta and a manual-number fallback when metadata is unavailable. Watching retains episode history. Explicit Done marks the whole show watched. Rewatching retains canonical first-watch history.

Whole-title scores, watched movies, watched seasons/episodes, and Watching/Done changes use the Simkl outbox. Season/episode scores and the Rewatching label stay in Krida, and the picker explains that boundary. Simkl's rating contract is title-level; separate rewatch sessions require PRO/VIP, explicit opt-in and persistent session ids. [Ratings reference](https://api.simkl.org/api-reference/simkl/add-ratings), [watch granularity](https://api.simkl.org/api-reference/simkl/add-to-history), [rewatch contract](https://api.simkl.org/guides/rewatches).

Simkl can reject individual titles in a successful HTTP response. The sender now checks `not_found`, settles accepted entries separately, and keeps a warning on rejected titles. Scores remain saved locally.

## Evidence

- PASS: `npm test`, 56 controlled checks across backend and optimistic cache tests. Covers legacy compatibility, exact numbers including 5, independent scopes, explicit show completion, local rewatch preservation, clear markers, authentication, immutable batches, retry races, budget/backoff and partial API rejection.
- PASS: backend and test TypeScript checks; `npm run build`.
- PASS with existing warnings: `npx oxlint src convex tests`. Existing React warnings and the build's large-chunk warning remain outside this rating change.
- PASS: `node scripts/check-merge-integration.mjs`, 12 controlled party/source checks.
- PASS: `scripts/e2e-ratings.mjs`, six browser checks on a disposable dev profile. The actual #90's - A Middle Class Biopic page saves and reopens 8/10, lists all six real episodes, and preserves separate season/episode scores. Settings card order remains stable after save and clear. An untracked movie immediately appears in Watched. Mobile controls fit 390x844 and persist across reload. No uncaught browser errors.
- The T3 browser first verified the reported title, then its host went offline. Remaining checks ran in local headless Chrome using the installed Playwright package. Screenshots are under `.critly/local/ratings-check/`.
- Earlier live provider check: the scheduled outbox sent 7/10 for the already-watched K.G.F. Chapter 1; provider readback confirmed it. Removal was sent, the provider returned a null rating, and the outbox drained. Its original unrated state was restored. Numeric/part/status cases above use controlled HTTP; they are not claimed as fresh writes to the user's live account.

The final release deploys the compatible backend before the frontend. The app's two production profiles are not used as browser test fixtures.
