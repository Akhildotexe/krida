> Written 2026-10-24 on the Windows laptop. The remaining test steps (update builds, install test, e2e-desktop, 4K deband measurement) need Windows, so run them on `kaust-pc`. Code review, typecheck, `npm test`, the site side and the ship plan can be done from the Mac. The Windows-only test harness from `%TEMP%\krida-update-test` is copied to `.agents/handoff/update-test/` (`build.ps1` has laptop paths; copy the folder back to `%TEMP%` before using it). Delete this `.agents/handoff/` folder before merging to main.

# Handoff: Krida for Windows auto-updates, deband, spline36, picture settings

Worktree: `C:\Users\kaust\.t3\worktrees\krida\t3-d220bf28`, branch `t3/review-nuvio-stremio-cropping`, committed and pushed on top of `07bbea4` (one WIP commit).

## What the user asked (turn 3, current)
1. Auto updates for Krida for Windows. Hosting chosen: a **public releases repo `kausthubh-coder/krida-releases`** (doesn't exist yet; create at ship time).
2. Subtitles shown outside the cropped picture: not a code bug. The user's installed app is 0.1.1 (pre-trim); the fix is to install the new version. (An earlier report wrongly said the subs were burned in; that's been corrected with the user.)
3. Implement deband and spline36, good settings UX, improve the in-player crop/Picture menu, keyboard shortcuts (V cycles fit, B toggles bar trim).

## Done (in the diff; read `git diff` and these files)
- Rust updater: `desktop/src-tauri/src/update.rs` (new; header comment explains when it installs), wiring in `main.rs`, `build.rs`, `capabilities/default.json`, `tauri.conf.json` (pubkey, endpoint, passive install, `createUpdaterArtifacts`). Version bumped to **0.1.3** everywhere (package.json, package-lock, Cargo.toml/lock, tauri.conf).
- mpv: `--scale/--cscale=spline36 --deband=yes` at start, `deband` in `SETTABLE`, `mpv::started()` (`desktop/src-tauri/src/mpv.rs`).
- Release script: `desktop/scripts/release.mjs` (builds signed, writes latest.json, `gh release create` into krida-releases).
- Site: `src/data/desktop.ts` (`useDesktopUpdate`, `"manual"` state for apps < 0.1.3), `src/ui/appStatus.ts` (`useAppUpdateNotice` toast), `src/main.tsx`, `src/features/settings/desktopSettings.tsx` (new "Krida for Windows" Settings section), player changes in `src/features/player/{bars,desktop,touch,keys,Player,PlayerControls,index}.ts(x)`: bar verdict now has `"unsure"`, deband switch, remembered fit (`krida.fit`), V/B keys.
- Tests: `tests/bars.test.ts`, `tests/desktop.test.ts` (57 pass across bars/desktop/playerGestures). The `"unsure"` expectation changes are intended behaviour changes.
- e2e: `scripts/e2e-desktop.ts` new checks (V, B, spline36/deband readback, Settings section screenshot). Docs: `docs/desktop.md`, `docs/e2e-scripts.md`.
- Reports for the user (untracked, HTML): `.agents/reports/2026-10-23-nuvio-kai-picture.html`, `.agents/reports/2026-10-23-picture-menu-audit.html`.

## State right now
- **Test update builds did not finish.** `%TEMP%\krida-update-test\build.ps1` builds "Krida Update Test" (identifier `app.krida.updatetest`) at 0.1.3 and 0.1.4, signed. `build-0.1.3.log` ends at "Decrypting updater private key, expect a prompt for password" (the T3 server restart killed it, or it hung on a password prompt; check). No `done.txt`, no `0.1.3\`/`0.1.4\` folders. Rerun `build.ps1` in the background at low priority. If it hangs at the password prompt, the key may need `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` unset vs empty; investigate. Note `release.mjs` uses the same env, so the same fix applies there.
  - Also in that folder: `conf-0.1.3.json`, `conf-0.1.4.json` (with `dangerousInsecureTransportProtocol` for http), `serve.mjs <version> [port=9450]` (serves latest.json + installer).
  - Caution: the build overwrites `desktop/src-tauri/target/release/bundle/nsis/` with "Krida Update Test" artifacts; don't release from there without rebuilding.
- **QA app is up** at `http://127.0.0.1:62334` (`.qa/session.json`, PIDs backend 47412, vite 56448, providers 33508). Stop with `npm run qa -- down` when finished.
- **e2e-desktop last run:** all new checks passed, then FAIL at "the app plays its pick, the film with bars built in" (`mpvProps(["path"])` returned `{}`) and a timeout on the "Picture (V)" button. Theory: CPU load from the concurrent release builds. Unconfirmed. Rerun `node scripts/e2e-desktop.ts` with nothing else running; if it fails again, debug (`askMpv` picks the newest pipe `krida-mpv-<pid>-N`, around lines 70–100). An earlier run hit "Execution context was destroyed" at `recordFullscreen`, possibly a flake.

## Remaining steps, in order
1. Rerun e2e-desktop quietly; confirm or fix the "film with bars" failure.
2. Finish the test builds, then updater tests:
   - Ready path: debug app with `KRIDA_UPDATE_URL=http://127.0.0.1:9450/latest.json` + `KRIDA_DATA_DIR` set, `node serve.mjs 0.1.4`. Expect state ready, the toast "Krida for Windows 0.1.4 is ready" and Settings "Restart to update" (Restart refuses in a test run by design).
   - Full install: install "Krida Update Test" 0.1.3, launch it **without** `KRIDA_DATA_DIR`, with `KRIDA_UPDATE_URL`, off-screen. Expect it to update to 0.1.4 and reopen; check exe version; uninstall the test app.
3. Measure 4K frame drops with deband on (Radeon 780M): `scripts/e2e-desktop-quality.ts`, dev backend, disposable QA profile. Use `benchmark-checklist`.
4. Screenshots of the Settings section and Picture menu for the user.
5. `npm run check` and `npm run regress`; check the regress report shows only intended changes (Settings section only appears inside the app, so web screens should be unchanged).
6. Work is committed as WIP on this branch; tidy the history before merging if needed. Merge/deploy/release **only on the user's "ship"**.
7. Ship order (when told): create public repo `kausthubh-coder/krida-releases`, run `node scripts/release.mjs "notes"` from `desktop/` to release desktop-v0.1.3, then merge to main so the site's "Download" link for old apps works. The user installs 0.1.3 once by hand; it auto-updates after that. Update memory `krida-desktop-app.md` (it says "no auto-update").
8. Mention to the user as a later idea: mpv-drawn subtitles overlap the timeline when the controls are up.

## Rules that bite here
- Don't touch the user's installed Krida (it was running as PID 15564; re-check). Test runs use `KRIDA_DATA_DIR` or the renamed test app.
- Tests are silent and off-screen, below normal priority (`KRIDA_SILENT=1`, muted, unfocused windows).
- Stop only processes you started, by PID.
- The signing key `~/.krida/krida-updater.key` must never be printed, logged or committed. The `.pub` is fine (it's in tauri.conf.json).
- No prod writes; shipping needs explicit go. Tests assert exact values; don't bend tests.
- Long jobs in the background; check the process/log within a minute instead of polling.

## Suggested skills
- `verify-krida` (repo `.agents/skills/verify-krida/`): driving the QA app and gathering evidence before saying done.
- `diagnosing-bugs`: the e2e "film with bars" failure and any build/signing hang.
- `benchmark-checklist`: the 4K deband frame-drop measurement.
- `unslop`: commit message and any doc edits.
- `html-artifacts`: the final report to the user (screenshots, results), not Markdown.
- `ship-krida` (repo `.agents/skills/ship-krida/`): only when the user says ship; include the krida-releases step above.
- `worktree-krida` / `npm run doctor`: if env, ports or backend look wrong.
