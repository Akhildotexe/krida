# Samsung TV

Follow [the QA sequence](../SKILL.md#samsung-tv-and-the-phone-remote) with a fresh backend.
`scripts/e2e-tizen.ts --shared-viewers` builds and opens the packaged widget in Chromium. It substitutes the local
site for the live site, blocks inline styles and simulates Samsung key registration. Playback uses a test video.

## What to check

- Open the packaged app. All four profiles must fit at 1280×720 and 1920×1080. Right and Left move the focus ring. A new device needs a personal password before Changal or Guest can use Krida.
- Sign in and check that the focused card fits at both sizes. Move Right, Down, Right, Up, Down. The picture and logo behind the row must match the highlighted title and each row must remember its position. The selected row stays in one place: rows slide up and down under it, four whole cards show with a fifth peeking at the right, and the next row's name peeks at the bottom. Cards are a picture with the name under it; Up from the first row brings out Resume and More info. Test a long title, a show with several seasons and a profile with no history.
- Pause on a title with a preview. Verify the trailer is silent and stops as soon as you move. Rapid presses should not start any trailers. The local test supplies a clip from the QA video.
- Back goes to the start of the current row, then the top of Home, then the picker. Profiles in the top menu also returns to the picker.
- Open the top menu with Left from the first card. Check Left and Right move between labeled destinations and Down returns to the selected card. Search for Dune using the letter grid, open the first movie and press Back to return to the same poster. A query sent from the phone should focus its first result when it arrives.
- During playback, use Up and the arrows to preview a seek. Check that the time and frame clear the controls. Back must cancel and OK must commit. From the picture, Down then Right reaches Change source. Test Right for details, Left to close them, a source change, the episode panel, Skip intro and Play now.
- Switch to Changal and Guest. Both open without a PIN. Check the previous viewer's Continue watching row and PIN notices disappear. Guest has a shared history.
- Run `node scripts/e2e-tizen-update.ts` with the QA build identifier set. A simulated deployment should reload the idle picker once. Typing a password or using the remote must delay it. On hardware, check that playback continues across a site release.
- Return to the personal profile. After setting a PIN, the number pad should accept it on this device. Test a fresh browser separately. Run `npx vitest run tests/pins.test.ts` for unknown devices, duplicate names and profile protections.
- On a phone signed in to the same profile, choose Samsung TV, send a search, use Home and start a title with Play on TV. Verify the video advances, pauses, seeks and resumes. Switch viewers and check the previous phone loses control.

## Evidence

Inspect `.artifacts/tizen/` for `profiles.png`, `profiles-uhd.png`, `home.png`, `changal.png`, the matching accessibility trees, `phone-home.png` and `phone.png`. The regression walk uses two personal profiles. Its `tv-apps` capture now shows Krida Home. The separate shared-viewer test requires all four.

For hardware, follow [the install guide](../../../../tizen/README.md). Record which TV and Tizen version you tested, whether the app filled the screen and what the remote did. Omit device IDs, certificates and sign-in details. A connected TV or accepted launch command alone cannot prove the screen rendered.
