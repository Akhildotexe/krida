# Krida on Samsung TV

Krida runs as a regular Tizen app. Samsung Home stays available. This build needs a TV with a recent web engine and a version of the site that serves `/tv`. Installing the widget before that page is live will leave it waiting for Krida.

## Check locally

Run `npm run qa -- up --shared-viewers`, then `node scripts/e2e-tizen.ts --shared-viewers` and `npm run qa -- down`. The test substitutes the local site and simulates Samsung's app list, launch calls and key registration. Open the QA URL with `/tv` to try the screens without a TV. A standalone browser follows a link to YouTube's TV website.

## Install on the TV

Download [Krida.wgt](https://krida-tv.vercel.app/Krida.wgt) on the phone or run `npm run build:tizen` to create `.artifacts/tizen/Krida.wgt`. The download contains only the unsigned widget. [Apps2Samsung](https://github.com/Apps2Samsung/Apps2Samsung/wiki) can sign and install a local widget. Keep the same author certificate for updates.

Use [Samsung's Developer Mode setup](https://developer.samsung.com/smarttv/develop/getting-started/using-sdk/tv-device.html) on a trusted network. Record the original Host PC IP. Set it to the installer's address as seen by the TV and restart the TV. Restore the previous address and restart after installation. TizenBrew may need `127.0.0.1`. Keep the debug port private.

On Android, connect to the TV's Wi-Fi. Choose the TV in Apps2Samsung and select the downloaded widget as a local file. If the TV rejects the public Tizen certificate with `118, -12`, choose Samsung signing and complete the account prompt yourself. Open Krida from Apps after installation. A hosted UI change only needs a reload. A widget update needs a newly signed install.

## Check on the TV

- Open Krida from Apps. Sign in with a personal profile and password once per device. Set a PIN under Settings for later visits. Use Up on the two app tiles to switch profiles. Changal and Guest open without a PIN on trusted devices. Guest has a shared watch history.
- Press Back from Krida Home to return to the tiles. Test Play/Pause, rewind, fast forward and Caption during a video where the remote has those buttons.
- From the same profile on a phone, tap the TV name on Home. Send a search and open a title. Test Play on TV, pause and seeking.
- YouTube opens TizenTube first, then TizenBrew if installed, otherwise YouTube. Set TizenBrew to open TizenTube automatically if you use it. YouTube manages its own accounts. Krida asks Guest viewers to choose Watch as guest inside YouTube. It cannot prevent access to an unlocked YouTube account.
- To remove the widget, delete Krida in Samsung Apps.
