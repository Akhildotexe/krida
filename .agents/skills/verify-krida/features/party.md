# Watch party

Watch together: start a party, invite the others, suggest titles and vote, a countdown sends everyone to the player,
with synced playback, a shared queue, chat and reactions in the Party panel.

## Sub-features

- `party-start` starts an empty party from the dock and invites chosen profiles.
- `party-join` accepts an invite from the notification. "Watch with" sends that invite only after a 4-second Undo.
- `party-knock` asks to join a friend watching alone (the party button says "Ask to join"); they answer Let in or Not now.
- `party-suggest` suggests a title from its page or a poster; `I'm in` votes; all in starts a countdown.
- `party-chat` sends messages and reactions.
- `party-leave` leaves, or goes back to picking, from `More party options`.

## How to get to it (user POV)

- The Party icon in the dock or tab bar; the party button on a title page.

## Driving it with Playwright

Preconditions: QA app up. Two browser contexts: A signed in as `Regress-QA-one`, B as `Regress-QA-two`.

- **Start.** In A, click `getByRole("button", { name: /^Watch (together|with)/ })`. With one other profile (the QA
  app) that starts the party at once and shows `Inviting Regress-QA-two` with `Undo`; with more, the
  `Start a watch party` dialog asks who.
- **Join.** In B, `getByText("invited you to a party")` shows about 4 s later, once A's Undo has passed; click `Join`
  in `getByRole("region", { name: /Notifications/ })`. A shows "You and Regress-QA-two are here".
- **Chat.** In A, fill `getByRole("textbox", { name: "Message" })`, click `Send`. B sees the message.
- **Ask to join.** With B playing a film alone, A's party button is named `<B> is watching <title>. Ask to join`. B's
  notification has `Let in` and `Not now`; after Let in, A lands on `/watch/`. `scripts/e2e-party-join.mjs` drives it.
- **Leave.** `More party options`, then `Leave party`. `Back to picking` asks `Stop for everyone?` while someone else
  watches.
- **Proof.** Screenshots of both browsers after joining and after the message arrives.

## Gotchas

- The countdown starts the player with the stand-ins' test video. Synced playback between two real files is checked
  on the dev backend (`scripts/e2e-party-flow.mjs`, `e2e-party-panel.mjs` with `*-QA-*` profiles).
- `scripts/e2e-party*.mjs` launch two browsers; close both contexts at the end or the party stays open until the sweep.
