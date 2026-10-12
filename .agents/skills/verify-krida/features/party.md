# Watch party

Watch together: start a party, invite the others, suggest titles and vote, a countdown sends everyone to the player,
with synced playback, a shared queue, chat and reactions in the Party panel.

## Sub-features

- `party-start` starts an empty party from the dock and invites chosen profiles.
- `party-join` accepts an invite from the notification.
- `party-suggest` suggests a title from its page or a poster; `I'm in` votes; all in starts a countdown.
- `party-chat` sends messages and reactions.
- `party-leave` leaves, or goes back to picking, from `More party options`.

## How to get to it (user POV)

- The Party icon in the dock or tab bar; the party button on a title page.

## Driving it with Playwright

Preconditions: QA app up. Two browser contexts: A signed in as `Regress-QA-one`, B as `Regress-QA-two`.

- **Start.** In A, click `getByRole("button", { name: /^Watch (together|with)/ })`. In the `Start a watch party`
  dialog, tick B and click `Start and invite Regress-QA-two`.
- **Join.** In B, `getByText("invited you to a party")` shows; click `Join` in `getByRole("region", { name:
  /Notifications/ })`. A shows "You and Regress-QA-two are here".
- **Chat.** In A, fill `getByRole("textbox", { name: "Message" })`, click `Send`. B sees the message.
- **Leave.** `More party options`, then `Leave party`.
- **Proof.** Screenshots of both browsers after joining and after the message arrives.

## Gotchas

- The countdown starts the player, which needs stream keys: on the local backend it ends in an error. Verify playback
  on the dev backend (`scripts/e2e-party-flow.mjs`, `e2e-party-panel.mjs` with `*-QA-*` profiles).
- `scripts/e2e-party*.mjs` launch two browsers; close both contexts at the end or the party stays open until the sweep.
