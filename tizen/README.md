# Krida on Samsung TV

Krida runs as a regular Tizen app. Samsung Home stays available. This build needs a TV with a recent web engine and a version of the site that serves `/tv`. Installing the widget before that page is live will leave it waiting for Krida.

## Check locally

Run `npm run qa -- up`, then `node scripts/e2e-tizen.ts` and `npm run qa -- down`. The test substitutes the local site and simulates Samsung's app list, launch calls and key registration. Open the QA URL with `/tv` to try the screens without a TV. A standalone browser cannot launch YouTube.

## Install on the TV

Run `npm run build:tizen` on the Mac to create `.artifacts/tizen/Krida.wgt`. Sign the widget for the TV with the owner's Samsung certificate. Keep the same author certificate for updates. [Apps2Samsung](https://github.com/Apps2Samsung/Apps2Samsung/wiki) can sign and install a local widget.

Use [Samsung's Developer Mode setup](https://developer.samsung.com/smarttv/develop/getting-started/using-sdk/tv-device.html) on a trusted network. Record the original Host PC IP. Set it to the installer's address as seen by the TV and restart the TV. Restore the previous address and restart after installation. TizenBrew may need `127.0.0.1`. Keep the debug port private.

## Check on the TV

- Open Krida from Apps. Pick a profile and enter the password. Set a PIN under Settings for later visits. Use Up on the two app tiles to switch profiles.
- Press Back from Krida Home to return to the tiles. Test Play/Pause, rewind, fast forward and Caption during a video where the remote has those buttons.
- From the same profile on a phone, tap the TV name on Home. Send a search and open a title. Test Play on TV, pause and seeking.
- YouTube opens TizenTube first, then TizenBrew if installed, otherwise YouTube. Set TizenBrew to open TizenTube automatically if you use it. YouTube manages its own accounts. Guest keeps Krida signed out and asks viewers to choose Watch as guest inside YouTube. It cannot prevent access to an unlocked YouTube account.
- To remove the widget, delete Krida in Samsung Apps.
