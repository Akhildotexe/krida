# Samsung TV

Follow [the QA sequence](../SKILL.md#samsung-tv-and-the-phone-remote) with a fresh backend.
`scripts/e2e-tizen.ts --shared-viewers` opens the real widget in Chromium at 1280×720. It substitutes the local
site for the live site and simulates Samsung's installed apps, key registration and app launch. Playback uses a test video.

## What to check

- Open `/tv`. Right and Left move the focus ring. A new device needs a personal password before Changal or Guest can use Krida. Guest can still reach YouTube.
- Sign in, then press OK on Krida. Back from Home returns to the two tiles. Up and OK open the profile picker.
- Switch to Changal and Guest. Both open without a PIN. Check the previous viewer's Continue watching row and PIN notices disappear. Guest has a shared history. YouTube asks the viewer to choose Watch as guest.
- Return to the personal profile. After setting a PIN, the number pad should accept it on this device. Test a fresh browser separately. Run `npx vitest run tests/pins.test.ts` for unknown devices, duplicate names and profile protections.
- On a phone signed in to the same profile, choose Samsung TV, send a search, use Home and start a title with Play on TV. Verify the video advances, pauses, seeks and resumes. Switch viewers and check the previous phone loses control.

## Evidence

Inspect `.artifacts/tizen/` for `profiles.png`, `apps.png`, `changal.png`, the matching accessibility trees, `phone-home.png` and `phone.png`. The regression walk uses two personal profiles and checks `tv-profiles` and `tv-apps`. The separate shared-viewer test requires all four.

For hardware, follow [the install guide](../../../../tizen/README.md). Record which TV and Tizen version you tested, whether the app opened, what the remote did, and which YouTube app actually launched. Omit device IDs, certificates and sign-in details. A connected TV or accepted launch command alone cannot prove the screen rendered.
