# Phone remote

A TV running Krida (Google TV or the Samsung widget) registers as a screen of the profile signed in on it
(`convex/screens.ts`, `src/features/remote/tvScreen.ts`). A phone signed in to the same profile drives it: presses go
through Convex, so the phone can be on any network. Only TVs heard from in the last two minutes count as on.

## Sub-features

- `remote-entry`: Home shows a `Control TV` link and Settings shows `TV remote` while a TV is on. With several TVs, choose one before sending commands.
- `remote-search`: Type a title in `Search on TV` on the phone and press `Send search to TV`. The TV opens Search with that title.
- `remote-pad`: on `/remote`, the group `Move around the TV` (Up, Down, Left, Right, OK) moves the TV's focus exactly
  as its own remote does (`pressRemote` in `src/ui/tv.ts`); `Back` and `Home` too.
- `remote-player`: while the TV plays, the header says `Watching <title>`, a bar shows the position, and `Pause`/`Play`,
  `Back 10 seconds` and `Forward 10 seconds` reach the TV's video (the player's K, J and L keys).
- `play-on-tv`: a title page on the phone shows `Play on TV` next to Play while a TV is on; the TV opens the title and
  presses its own (visible) Play.

## How to get to it (user POV)

- Phone: Settings → TV remote, or `/remote`. A title page's `Play on TV`.
- The TV needs no action: it registers once signed in.

## Proving it

- `node scripts/e2e-remote.ts` drives a stand-in TV (960×540, with the app's bridge stubbed) and a phone (390×844) on
  the QA app, and checks each sub-feature above. Its screenshots go in `.artifacts/remote/`.
- Run `node scripts/e2e-tizen.ts` for Samsung. It loads the actual widget in Chromium with simulated Tizen APIs and the local QA site. It checks Guest, sign-in, the PIN, Back, app selection and phone search. Screenshots and accessibility trees go in `.artifacts/tizen/`.
- On a Samsung TV, verify the remote, video and TizenTube in person. The browser test cannot check those native features. See `tizen/README.md`.
