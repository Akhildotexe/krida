# Phone remote

A TV running Krida (the Android app on Google TV) registers as a screen of the profile signed in on it
(`convex/screens.ts`, `src/features/remote/tvScreen.ts`). A phone signed in to the same profile drives it: presses go
through Convex, so the phone can be on any network. Only TVs heard from in the last two minutes count as on.

## Sub-features

- `remote-entry`: Settings on a phone shows a `TV remote` row while a TV is on.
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
- Not covered there: a real TV. On the owner's TV, drive it from his phone and watch the TV over adb from the laptop.
