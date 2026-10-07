# Simkl rating audit, October 7, 2026

Like and Love now send a rating even when Simkl has no entry for the title. Simkl adds new movies as completed and new shows as watching. Rating a show does not create watched episodes. Not for me on an unseen title stays local. Write-back must be enabled.

## Findings fixed

- Clearing an imported rating immediately fell back to the old Simkl rating. Explicit null feedback now preserves the clear and its timestamp.
- Clearing or changing a rating could leave an opposite value queued. The latest choice now supersedes it, while an exact provider rating in the same band is preserved.
- An HTTP acknowledgment could delete a newer change made during the request. Claimed rows are immutable, and later edits get new row ids. Retried rows retain this protection because a lost response can follow a successful server write.
- Unsave during an in-flight save could cancel both operations. It now queues the inverse.
- The first import did not reconcile an existing local thumb. Newer dated provider ratings now reconcile it, while pending or newer local changes remain protected.
- Ratings-only imports could erase episode counts, watch dates and next-episode metadata. They now patch only rating fields and leave My list alone.
- Disabling write-back did not stop queued or later batch sends. It now cancels pending bookings and checks the setting before each media request, including after token refresh.
- Reconnection could carry writes or callbacks from the old account into the new connection. It now clears old queued writes and fences import, library and token callbacks by connection timestamp.
- Backoff and exhausted request budgets could leave an earlier booking active. Bookings now carry cancellable scheduler ids and move to the allowed time. Every media request, including a 401 retry, checks the daily budget.
- Rapid starter ratings scheduled repeated recommendation jobs. One pending refresh per profile now covers a batch. Null feedback is excluded from rating counts and cannot supply a positive rating signal.
- Missing watch metadata could make a newly rated show look abandoned. That inference now requires actual episode counts and a watch date.

## Validation

- PASS: `npm test`, 26 Convex regression tests using fake accounts and mocked HTTP. Includes actual action execution with blocked responses, edits during sends, token refresh, daily-budget exhaustion and reconnection.
- PASS: `npx tsc -p convex/tsconfig.json --noEmit`.
- PASS: `npx tsc -p tsconfig.test.json --noEmit`.
- PASS: `npm run build` after integrating current main.
- PASS with existing warnings: `npx oxlint src convex tests`. Warnings concern React behavior and fast refresh in existing code. The production build also reports large chunks.
- PASS: `node scripts/check-merge-integration.mjs`, 12 controlled party/source integration checks. These do not prove live playback.
- PASS: production Convex deployment after integrating main. The initially stale checkout briefly replaced the backend, then the current party/source/search code was restored with the rating changes. No frontend was pushed from the stale checkout.
- Dev deployment first failed on the newer party membership field `swept`. Integrating main restored its actual schema. The final dev push reported a competing deployment, so that final dev deployment is not claimed as verified.

The browser smoke check reached both profile buttons with HTTP 200 and no console errors. The isolated browser has no signed-in profile, so authenticated UI behavior is not claimed from that check. Provider status behavior is documented by [Simkl's rating API](https://github.com/SIMKL/API/blob/master/apiary.apib).

The live scheduled sender wrote 7/10 for the already-watched K.G.F. Chapter 1 and the provider returned that rating. Removal then returned its score to null and the outbox drained. The frontend deployment succeeded and its served asset contained the updated copy. The later exact-score picker supersedes the thumb UI; see [its report](ratings-picker.md).
