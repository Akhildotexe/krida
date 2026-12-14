# Profile gate and sign-in

On a new device, choose a personal profile and use its password or scan its QR code from a phone. A wrong password
keeps you on the gate. A signed-in device shows this account's profiles. Each opens with a PIN, a password or one tap.

## Sub-features

- `gate-list` shows personal profiles as named buttons. Shared viewers appear on Samsung TV and on other devices after password or QR sign-in. See [Samsung TV](tizen.md) for the trust and switching checks.
- `gate-sign-in` signs in with the right password and opens Home.
- `gate-wrong` refuses a wrong password with "Wrong password. Check it and try again."
- `gate-switch` goes back to the list with `Switch profile`.
- `gate-pin` shows the number pad (group `PIN pad`, keys `1`…`9`, `Switch profile`, `0`, `Delete`) when the profile
  has a PIN and the browser has a device token; it signs in on the fourth digit, and "Wrong PIN. Try again." shakes
  the dots. `Use password` switches to the password form.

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
- **PIN.** `node scripts/e2e-pin.ts` checks keyboard sign-in, the phone keypad and recovery after revocation.

## Gotchas

- Five wrong passwords lock the profile for a while (`failedAttempts`, `lockedUntil`). Don't loop on wrong passwords.
- The session lives in `localStorage` under `krida.session`; a new browser context starts signed out.
- Switch profile keeps `krida.device`. Sign out revokes it and all linked sessions. The next visit requires a password or phone approval.
- On a fresh QA app run `node scripts/e2e-account.ts` to scan a desktop QR, approve on a phone, create a PIN profile,
  switch to one tap and revoke one device or all other devices from the phone. Check Settings → Account after reload.
- Five wrong PINs lock that profile's PIN for 15 minutes (`pinFailedAttempts`, `pinLockedUntil`); the password still
  works. Changing or resetting the password removes the PIN.
