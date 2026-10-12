# Profile gate and sign-in

Krida opens on a screen of profiles. Choosing one asks for its password; signing in opens Home. A wrong password says
so and keeps you on the gate.

## Sub-features

- `gate-list` shows every profile as a button with its name.
- `gate-sign-in` signs in with the right password and opens Home.
- `gate-wrong` refuses a wrong password with "Wrong password. Check it and try again."
- `gate-switch` goes back to the list with `Switch profile`.

## How to get to it (user POV)

- Open the site while signed out.
- Sign out from the profile menu in the dock.

## Driving it with Playwright

Preconditions: QA app up; signed out (a fresh browser context is signed out).

- **List.** Open the URL. `page.getByRole("button", { name: "Regress-QA-one", exact: true })` is visible.
- **Wrong password.** Click it, fill `getByRole("textbox", { name: "Password" })` with `nope`, click
  `getByRole("button", { name: "Sign in", exact: true })`. The text "Wrong password. Check it and try again." shows.
- **Sign in.** Fill the real password and sign in. `getByRole("link", { name: "Krida home" })` shows.
- **Proof.** Screenshot and aria snapshot of the gate with the password filled and of Home after.

## Gotchas

- Five wrong passwords lock the profile for a while (`failedAttempts`, `lockedUntil`). Don't loop on wrong passwords.
- The session lives in `localStorage` under `krida.session`; a new browser context starts signed out.
