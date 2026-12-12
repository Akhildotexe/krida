# Krida on Samsung TV

Krida runs as a regular Tizen app. Samsung Home stays available. This build needs a TV with a recent web engine and a version of the site that serves `/tv`. Installing the widget before that page is live will leave it waiting for Krida.

## Check locally

Run `VITE_KRIDA_COMMIT=local npm run qa -- up --shared-viewers`, then `node scripts/e2e-tizen.ts --shared-viewers`, `node scripts/e2e-tizen-update.ts`, `node scripts/e2e-tizen-avplay.ts` and `npm run qa -- down`. The tests build the widget, substitute the local site and simulate Samsung's remote and decoder. Keep the widget styles in `widget.css`. The TV can ignore an inline style block and leave Krida in a small frame in the corner.

## Original picture and sound

Widget 1.1.0 needs the matching site and backend release. Install it once with the same signing certificate. A page refresh alone cannot add Samsung's [AVPlay player](https://developer.samsung.com/smarttv/develop/guides/multimedia/media-playback/using-avplay.html) to 1.0.1.

During playback, pause to see **Original file** or **Converted stream** and the dimensions the player reports. If the original fails, Krida tries the converted stream at the same position. For a silent file or incorrect colors, open **Picture → Use converted stream**. The next file tries the original again.

On the QN90C, choose HDR10 or HDR10+ and a Dolby Digital Plus Atmos soundtrack when available. A Dolby Vision-only file may show incorrect colors. Source labels describe what the file advertises. Verify HDR on the TV and Atmos on the connected sound system. The app cannot confirm either from the filename or resolution.

## Install on the TV

Download [Krida.wgt](https://krida-tv.vercel.app/Krida.wgt) on the phone or run `npm run build:tizen` to create `.artifacts/tizen/Krida.wgt`. The download contains only the unsigned widget. [Apps2Samsung](https://github.com/Apps2Samsung/Apps2Samsung/wiki) can sign and install a local widget. Keep the same author certificate for updates.

Use [Samsung's Developer Mode setup](https://developer.samsung.com/smarttv/develop/getting-started/using-sdk/tv-device.html) on a trusted network. Record the original Host PC IP. Set it to the installer's address as seen by the TV and restart the TV. Restore the previous address and restart after installation. TizenBrew may need `127.0.0.1`. Keep the debug port private.

On Android, connect to the TV's Wi-Fi. Choose the TV in Apps2Samsung and select the downloaded widget as a local file. If the TV rejects the public Tizen certificate with `118, -12`, choose Samsung signing and complete the account prompt yourself. Open Krida from Apps after installation. A hosted UI change only needs a reload. A widget update needs a newly signed install.

## Check on the TV

- Open Krida from Apps. Sign in with a personal profile and password once per device. Set a PIN under Settings for later visits. Changal and Guest open without a PIN on trusted devices. Guest has a shared watch history.
- Selecting a profile opens Krida Home. The large preview follows the highlighted card. Play/Pause starts it directly. OK resumes a title in Continue watching or opens details for other titles. Up from the first row reaches Resume or Play and More info.
- Left at the first card opens the top menu. Move across to Search or Library and press OK. Down returns to the page. In Search, use the letter grid or send a query from your phone. Right from the last letter in a row goes to results. Back from a title returns to the same result.
- Back returns to the start of the row, then the top of Home, then the profiles. You can also switch profiles in Settings.
- During playback, OK toggles pause. Left and Right jump ten seconds. Up opens the timeline. Hold an arrow to move further, then OK to seek or Back to cancel. Down opens controls. Right from Play selects Change source. In the source list, Right expands details, Left closes them and OK picks a file.
- The source sheet describes the original file. The player displays the dimensions of the stream the TV actually receives. Conversion can change picture and sound formats.
- From the same profile on a phone, tap the TV name on Home. Send a search and open a title. Test Play on TV, pause and seeking.
- Hosted updates apply automatically when the profile picker or Home has been idle for a minute and a new build is available. The TV checks at most every ten minutes while idle. A fresh launch also loads the current site. Signed widget changes still require installing the new package.
- To remove the widget, delete Krida in Samsung Apps.
