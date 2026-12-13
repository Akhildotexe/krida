# Samsung TV

Follow [the QA sequence](../SKILL.md#samsung-tv-and-the-phone-remote) with a fresh backend.
`scripts/e2e-tizen.ts --shared-viewers` builds and opens the packaged widget in Chromium. It substitutes the local
site for the live site, blocks inline styles and simulates Samsung key registration. Playback uses a test video.

## What to check

- Open the packaged app. All four profiles must fit at 1280×720 and 1920×1080. Right and Left move the focus ring. A new device needs a personal password before Changal or Guest can use Krida.
- Sign in and check that the focused card fits at both sizes. Move Right, Down, Right, Up, Down. Home opens on a boxed hero with Resume (or Play) under the remote and More info beside it; the first row peeks below. Down goes into the rows: the selected title is a wide card at the left with its logo, its facts under it and, after a rest, its muted trailer inside it; the rest of the row is posters. The selection never moves on the screen: rows slide under it, each row remembers its title, and Up from the first row returns to the hero. Test a long title, a show with several seasons and a profile with no history.
- Pause on a title with a preview. Verify the trailer is silent and stops as soon as you move. Rapid presses should not start any trailers. The local test supplies a clip from the QA video.
- Back goes to the start of the current row, then the hero, then the picker. The top menu has one button for you, which opens Settings.
- Open the top menu with Left from the first card or Up from the hero. Check Left and Right move between the places and Down returns to where you were. Search for Dune using the letter grid, open the first movie and press Back to return to the same poster. A query sent from the phone should focus its first result when it arrives.
- After the phone remote check, run `node scripts/e2e-tizen-navigation.ts` to check Library focus memory, typing and source navigation. It counts synchronous element measurements during a key press. Use a physical TV to judge responsiveness.
- During playback, press Right from the picture to preview a seek. Also test Up followed by the arrows. Check that the time and frame clear the controls. Back must cancel and OK must commit. From the picture, Down then Right reaches Change source. Test Right for details, Left to close them, a source change, the episode panel, Skip intro and Play now.
- Switch to Changal and Guest. Both open without a PIN. Check the previous viewer's Continue watching row and PIN notices disappear. Guest has a shared history.
- Run `node scripts/e2e-tizen-update.ts` with the QA build identifier set. A simulated deployment should reload the idle picker once. Typing a password or using the remote must delay it. On hardware, check that playback continues across a site release.
- Run `node scripts/e2e-tizen-avplay.ts` before stopping QA. It uses the second profile and a simulated Samsung decoder. Check the original file request, transparent overlay, late track details, accelerated skips, recovery after decoder failure and retry at the same paused position. Keep the existing widget test for TVs without AVPlay.
- On a signed install, play a known HDR10 or HDR10+ clip with Dolby Digital Plus Atmos. Check the TV and sound system indicators independently. Pause and check **Original file**, then try **Picture → Use converted stream** and confirm the position is preserved. Avoid capturing playback URLs.
- Return to the personal profile. After setting a PIN, the number pad should accept it on this device. Test a fresh browser separately. Run `npx vitest run tests/pins.test.ts` for unknown devices, duplicate names and profile protections.
- On a phone signed in to the same profile, choose Samsung TV, send a search, use Home and start a title with Play on TV. Verify the video advances, pauses, seeks and resumes. Switch viewers and check the previous phone loses control.

## The native app (`tizen-native/`)

It has its own test, which presses remote keys through the app's real code on this machine. Run the commands in
[its README](../../../../tizen-native/README.md) on a fresh QA session: the main run, `--slow` and `--pair`, then
`render.mjs`.

- Read `.artifacts/native/journeys.md`: presses and time per task, against budgets. A change that adds a press or a
  wait fails the run; decide whether the budget or the change is wrong.
- Read `.artifacts/native/slow.md` and look at the `slow-*.png` screens: what a person sees while a weak connection
  answers. Nothing should be blank or blocked by a message.
- Look at every PNG the renderer made, not only the ones you changed. They show layout and focus with this
  machine's fonts; motion, Samsung's type, the decoder and real Wi-Fi need the TV (the README lists what to check).
- After an install on the TV, `node scripts/logs.mjs --prod` shows what it reported: `native-error`, `native-frames`
  and `native-perf` rows with platform `tizen-native`.

## Evidence

Inspect `.artifacts/tizen/` for `profiles.png`, `profiles-uhd.png`, `home.png`, `changal.png`, the matching accessibility trees, `phone-home.png` and `phone.png`. The regression walk uses two personal profiles. Its `tv-apps` capture now shows Krida Home. The separate shared-viewer test requires all four.

For hardware, follow [the install guide](../../../../tizen/README.md). Record which TV and Tizen version you tested, whether the app filled the screen and what the remote did. Omit device IDs, certificates and sign-in details. A connected TV or accepted launch command alone cannot prove the screen rendered.
