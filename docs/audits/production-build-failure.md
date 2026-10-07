# Production build failure, October 7, 2026

The production build for `09bdbe65b20c8e61027766fcf8539bf948e47c57` failed in Vercel.
The live domain continued serving the previous successful deployment. The correction is local;
no Git push or production release was performed during this audit.

## Cause and correction

[`dpl_FdKurMgm5Hk9JE8wpWA1JNeiDVAz`](https://vercel.com/kausthubh-coders-projects/krida/FdKurMgm5Hk9JE8wpWA1JNeiDVAz)
failed during `npm run build` with TS2719 in `convex/feedback.ts` and TS7006 in `src/lib/mine.ts`.
`feedback.mine` returned local clears as `null`, but its paginated return validator allowed only
`down`, `up` and `love`. The incorrect contract also broke inference for the optimistic updater.

The validator now accepts `null`. The shared ratings map retains it, and an optimistic clear inserts
a local null override on the first page. This keeps a cleared thumb from reverting to an imported
Simkl rating. The deployed production function specification already permits `null`; the repo now
matches it. Query arguments and database schema are unchanged.

Seven regression cases cover local clears, imported-rating pagination, profile isolation, all rating
choices, repeated optimistic updates and unloaded query state. The test compiler now supports JSX
because the cache tests import the real frontend hook. GitHub Actions runs the production build,
backend and test typechecks, lint, tests and the existing controlled party/source checks on PRs and
pushes to main. Branch protection and Vercel deployment gating have not been configured by this change.

## Validation

All commands ran in this checkout with Node 24.19.0 and dependencies installed by `npm ci`.

| Check | Result | Evidence and limit |
| --- | --- | --- |
| `npm run build` | PASS | Production bundle built. Existing warnings for two chunks above 500 kB remain. |
| `npx --no-install tsc -p convex/tsconfig.json --noEmit` | PASS | Backend types. |
| `npx --no-install tsc -p tsconfig.test.json --noEmit` | PASS | Tests and their imported code. |
| `npm test` | PASS | 33 tests across two files, fake accounts and HTTP. |
| `node scripts/check-merge-integration.mjs` | PASS | 12 controlled party, queue, source and ranking checks. This does not prove real playback. |
| `npx --no-install oxlint src convex` | PASS | Zero errors; 33 existing warnings, none in either changed implementation file. |
| `npm ci` and `npm audit --omit=dev` | PASS | Zero reported vulnerabilities. |
| `git diff --check` | PASS | No whitespace errors. |
| `CONVEX_DEPLOYMENT=prod:marvelous-hare-564 npx --no-install convex deploy --dry-run --typecheck enable --codegen disable` | PASS | Production schema validation and bundling completed; no deleted indexes. This was a dry run. |
| Live profile picker | PASS | `https://krida-tv.vercel.app` displayed both profiles, with successful asset responses and no browser console errors. |
| Production backend logs | PASS within sampled window | 201 events from 21:46:32 to 21:52:50 UTC. No application failures or warning events. One failed admin diagnostic query from this audit was corrected and rerun successfully. |
| Signed-in browsing, rating and playback | NOT RUN | No authenticated browser session was available. |
| New frontend deployment and GitHub CI execution | NOT RUN | Changes remain local pending push approval. |

Vercel inspection confirmed the live alias points to the READY deployment
`dpl_CrM6bpV3mJEDwSHKduuiMMZtrJtu`. GitHub reported the latest main commit's Vercel status as failure
and had no Actions runs or check runs. No open issues or PRs were returned during the audit.

## Release

Confirm the production backend contract still accepts null clears before releasing the frontend.
Deploy the backend first if its code needs updating, then publish the frontend. After the release,
check the new Vercel deployment and exercise a signed-in rating clear and playback session.
The local checks establish that the reported build failure is fixed; they do not establish that
every production integration works.
