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

## Follow-up: Death Note save failure

The production logs confirmed that `ratings:save` rolled back for Death Note (`kitsu:1376`): the UI item's `poster` field was spread into `syncOutbox.item`, whose validator deliberately excludes artwork. The earlier browser profile had no Simkl connection, so `enqueue` returned before writing that item. The previous tests used items without posters and missed this connected-account path.

`enqueue` now copies only the accepted tracker fields before inserting or replacing a queued item. Artwork remains in the local rating and viewing rows. No schema expansion is needed, and current clients remain compatible.

- PASS: 64 automated tests. Eight added checks cover poster-bearing movie/anime/season/episode/status saves, legacy clients, re-rating and zero-valued clears, plus Death Note's completion and exact score through the HTTP sender. The five initial poster-bearing save tests reproduced the production error before the fix.
- PASS: backend and test TypeScript checks, focused lint, and 12 party/source integration checks.
- PASS: the actual Death Note page saved 10/10 with Done in the T3 browser, then reopened with the same score and status after a full reload. It used a disposable dev profile with a fake connected Simkl account and an exhausted daily budget to prevent external HTTP. Outbox readback showed separate valid `rate` and `watched` items with no `poster` field. This proves saving and queueing; external provider acceptance for this title was tested with controlled HTTP.
- Deployed the compatible backend fix to `prod:marvelous-hare-564`. The failed production attempts had rolled back and need to be retried by the user.

## UI polish: rating picker and Settings

Applied the installed Critly skill and reference library directly: Visual Hierarchy, Tabular Numbers, Whitespace, Hit Areas, Responsive, Layout Shift, Interaction States, Focus Rings, Overlays, Empty States and Microcopy. The unpublished Critly CLI was unavailable earlier in this session; no CLI generation or component-library lookup is claimed. Existing Krida tokens and shared Sheet, Button, Art and EmptyState components supply the visual language.

The picker now identifies the title with its poster, exposes native radio choices for scope and watch status, and emphasizes the exact score. Save and Clear stay in a fixed footer while longer episode controls scroll. Settings opens searchable poster cards grouped by watch history, with visible saved scores and a rated count. The opening batch stays stable after saving or clearing.

- PASS: `npm run build`, test TypeScript and `git diff --check`; 64 automated tests. Focused lint has only existing Sheet/Settings warnings. The build retains its existing large-chunk warning.
- PASS: T3 collaborative browser at 1280x800, 390x844 and 320x740. No horizontal dialog overflow; narrow-screen score controls retain approximately 45x44 CSS-pixel targets. Long card titles reserve two lines, and real posters loaded.
- PASS: Death Note whole-show 10/10 persisted; episode 2 saved 7/10 with Watching and reopened after reload. Whole-title score remained 10/10. Keyboard arrows select status, visible focus is retained, and Escape restores the opener's focus.
- PASS: Settings Inception 5/10 and Clear updated badge/count while preserving card order. Search with no matches showed an empty state, and Clear search restored the cards.
- PASS: a controlled invalid season returned an inline validation error without discarding the selected 9/10 or disabling retry. Correcting the season saved episode 1 at 9/10, confirmed after reload.
- Proof boundary: browser checks used a disposable dev profile with a fake connected Simkl account and an exhausted HTTP budget. They prove UI persistence and queueing, not fresh external-provider acceptance. Loading and truly empty-library layouts were inspected in code; the search-empty state was exercised in the browser. The standalone browser script was updated for native radios and card markup but was not rerun while the T3 browser was available.

Current screenshots are under `.critly/local/ratings-check/`: `polished-rating-desktop.png`, `polished-rating-mobile.png`, `polished-settings-desktop.png` and `polished-settings-mobile.png`.
