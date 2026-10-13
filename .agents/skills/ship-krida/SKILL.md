---
name: ship-krida
description: "Take verified Krida work to production and leave main, the main checkout and the worktree list clean. Use only when I say ship, deploy, release, or merge and deploy."
---

# Ship Krida

Krida is a personal project: work lands straight on `main`, with no PR. Pushing `main` deploys everything. Vercel builds it with `scripts/vercel-build.mjs`, which runs the tests, then `convex deploy` to production (`marvelous-hare-564`), then builds the frontend. So the backend always goes out before the frontend that needs it.

Push only `main`. Every other branch pushed to GitHub gets a Vercel preview, and each preview claims a Convex deployment out of the team's 40.

**Rules**
- Production needs my go in this conversation. "Ship it" is the go.
- Stop at the first failure and tell me. Never force-push, skip a check or raise the oxlint warning cap to get through.
- A rehearsal ("dry run") walks every step but prints the push, the deploy watch and the branch deletes instead of running them.

## 1. Ready

Run these in the worktree, in Git Bash:

```sh
git status --porcelain                    # must print nothing
git fetch origin && git rebase origin/main
npm run check                             # CI's steps; reinstalls deps, takes minutes
git log --oneline origin/main..HEAD       # what's going out
git diff --stat origin/main..HEAD -- convex
```

- Every changed feature was driven in the app and has evidence in this thread (screenshots, script output). Use `verify-krida` once it exists; until then follow "Proving a change works" in AGENTS.md.
- If `convex/` changed, the change must work with the live frontend (optional fields, old signatures kept; `docs/ops.md`). Real people may be watching during the deploy.
- Write the rollback down before going on:
  - `PREV=$(git rev-parse origin/main)`, the commit production runs now.
  - Rolling back means `git revert --no-edit $PREV..origin/main`, `npm run check`, then `git push origin HEAD:main`. That redeploys both Convex and the frontend.
  - For a frontend-only change, Vercel's Instant Rollback to the previous production deployment is faster. It leaves Convex as it is.
  - If the change added a required schema field, a revert can fail to deploy over the new data. Say so before shipping.

## 2. Land

```sh
git push origin HEAD:main
```

If it's rejected because `main` moved, fetch, rebase and go back to step 1.

## 3. Deploy

Deploying happens on the push. Watch Vercel's status on the commit, giving up after 15 minutes:

```sh
SHA=$(git rev-parse HEAD); end=$((SECONDS+900))
until s=$(gh api repos/kausthubh-coder/krida/commits/$SHA/status -q '[.statuses[]|select(.context=="Vercel")][0].state'); [ "$s" = success ] || [ "$s" = failure ] || [ "$s" = error ] || [ $SECONDS -ge $end ]; do sleep 15; done; echo "Vercel: $s"
gh api repos/kausthubh-coder/krida/commits/$SHA/status -q '.statuses[] | .context+" "+.state+" "+.target_url'
gh run list --commit $SHA                 # Checks on main runs too; report it
```

On failure, give me the `target_url`. If the build failed after `convex deploy`, production runs the new backend under the old frontend until it's fixed or rolled back.

## 4. Check production

These reads never write:

```sh
curl -s -o /dev/null -w "%{http_code}\n" https://krida-tv.vercel.app/
js=$(curl -s https://krida-tv.vercel.app/ | grep -o '/assets/index[^"]*\.js' | head -1); echo $js
curl -s "https://krida-tv.vercel.app$js" | grep -c '<a string the change added>'
npx convex function-spec --prod           # only if convex/ changed: the new function is listed
```

The bundle name must differ from the one before the push. Don't sign in on production; you don't have the password.

## 5. Update the main checkout

```sh
M=C:/Users/kaust/OneDrive/Documents/dev/krida
git -C $M status --porcelain; git -C $M branch --show-current
```

If it's clean and on `main`, run `git -C $M pull --ff-only`, then `npm run setup` in `$M`. If it's dirty or on another branch, leave it alone and tell me.

## 6. Clean up

- Stop this worktree's dev: `node scripts/dev.mjs stop`.
- If the branch was ever pushed: `git push origin --delete <branch>`.
- Remove the worktree only when no other live thread uses it (`t3_thread_list`). Run it last, from the main checkout: `git -C $M worktree remove <path>`, then `git -C $M branch -d <branch>`.
- List other worktrees whose branch is already in `origin/main` (`git -C $M worktree list`, `git -C $M branch --merged origin/main`) and name them in the report. Don't remove them.

## 7. Report

A few lines: the commits that shipped, the Vercel deployment URL, what the production check saw, the rollback command, and anything skipped or left over.
