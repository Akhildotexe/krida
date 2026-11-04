# Krida for Android

A Kotlin app (`tv.krida.app`) that opens the live site in a WebView. Every deploy reaches it with no new APK. Only a
change under `android/` needs a new build.

The page is the whole UI, drawn edge to edge. The app tells it the status bar, navigation bar and cutout sizes
(`--android-inset-*`, which `src/styles.css` turns into `--inset-*`), because WebView's own `env(safe-area-inset-*)`
is 0 on some versions and real on others. The app adds what a page can't reach, through `window.KridaAndroid`
(`Bridge.kt`; the page's side is `src/ui/android.ts`, null in a browser): real screen brightness and media volume for the player's
swipes, volume keys that show Krida's own meter, haptics, the landscape lock, keep-screen-on, picture in picture,
back closing sheets, Krida links and the icon's Search and Library shortcuts opening in the app. A new bridge
method only works once the site that calls it is deployed, so ship the web side before handing out an APK that needs
it, and keep old methods (installed APKs keep calling them).

## Build

Needs JDK 17+ and the Android SDK (`ANDROID_HOME`; `local.properties` holds `sdk.dir`, ignored by git).

```sh
cd android
./gradlew assembleRelease   # app/build/outputs/apk/release/app-release.apk, opens https://krida-tv.vercel.app
./gradlew assembleDebug -PkridaUrl=http://localhost:5551   # a debug build on a dev server
```

Raise `versionCode` in `app/build.gradle.kts` for each APK you hand out, or Android refuses to update over it.

## Signing

Release builds are signed with `~/.krida/krida-release.jks`; its passwords are in `~/.krida/android-signing.properties`.
Both stay out of the repo. Back them up: an APK signed with any other key can't update an installed Krida, and the
key's fingerprint is in `public/.well-known/assetlinks.json`, which lets Android open Krida links in the app.

## Releases and updates

`npm run release -- "What changed"` (`scripts/release.ts`, on the Mac mini) releases the app when `android/` changed
since its last `android-v*` tag: it raises `versionCode` and `versionName`, builds the release APK signed with the key
above (so both must be in the Mac's `~/.krida`, with `storeFile` naming the Mac's path), publishes it as the
`android-v<name>` release of `kausthubh-coder/krida-releases` (never the repo's latest, which the desktop apps read),
and writes `android.json` on that repo's main branch.

From 1.2 the app updates itself (`Updates.kt`): as it comes to the front, at most every 6 hours, it reads
`android.json`, downloads a newer APK in the background and checks its checksum. The page then offers it (a toast,
and Settings, `src/ui/appUpdate.ts`); Install sends the phone once to "allow installs from Krida", then Android's own
installer asks. Android won't install over the app without asking, and only takes an APK signed with the same key.
After the update, the page shows the release's notes once. An APK from before 1.2 is pointed at the newest one by
hand, once. `scripts/e2e-android-update.ts` walks all of it on the emulator.

## Testing on the emulator

- `emulator -avd <name> -no-window -no-audio` runs it headless; `adb exec-out screencap -p > shot.png` shows it.
- Vite listens on IPv6 only and `adb reverse` reaches the host over IPv4: run a TCP forward from `127.0.0.1:5552` to
  `[::1]:5551`, then `adb reverse tcp:5551 tcp:5552`. The debug build loads `http://localhost:5551`.
- Debug builds allow Chrome DevTools: `adb forward tcp:9339 localabstract:webview_devtools_remote_$(adb shell pidof tv.krida.app)`,
  then `http://127.0.0.1:9339/json` lists the page to drive over CDP.
- Playback needs `npm run dev -- --shared` and a disposable QA profile on dev (AGENTS.md, Proving a change works).
- Release and debug builds are signed differently: `adb uninstall tv.krida.app` before switching.

### On the QA app, with the Mac mini's emulator

The Mac mini has a Pixel 9 Pro emulator, `krida-pixel-9-pro` (Android 15, Google APIs, arm64). Remake it with the
SDK's own avdmanager (Homebrew's looks at another SDK and finds no images):

```sh
export JAVA_HOME=/opt/homebrew/opt/openjdk@17 ANDROID_HOME=~/Library/Android/sdk
$ANDROID_HOME/cmdline-tools/latest/bin/avdmanager create avd -n krida-pixel-9-pro -d pixel_9_pro \
  -k "system-images;android-35;google_apis;arm64-v8a"
$ANDROID_HOME/emulator/emulator -avd krida-pixel-9-pro -no-window -no-audio -no-boot-anim -port 5584 &
```

Then, with `npm run qa -- up` running:

```sh
cd android && bash gradlew assembleDebug -PkridaUrl=http://localhost:<QA app port>   # bash: gradlew has no exec bit
adb -s emulator-5584 install -r app/build/outputs/apk/debug/app-debug.apk
cd .. && node scripts/e2e-android.ts emulator-5584
```

`e2e-android.ts` carries the QA app, its backend (3210, 3211) and the stand-in providers into the phone with
`adb reverse`, wipes the app's data, and drives the WebView through Playwright's `_android`. Plain
`connectOverCDP` to the WebView fails ("Browser context management is not supported"). Other agents' emulators may
be running on the same Mac (`adb devices`): pass the serial, and leave theirs alone.

## Krida on a TV

The same APK runs on Google TV. There (`MainActivity.isTv`, the TV's UI mode) it shows in the TV's app row
(`LEANBACK_LAUNCHER` and `drawable-xhdpi/tv_banner.png`) and turns on `.TvHome`, the manifest's home-screen alias, so
Home and switching on open Krida. The alias ships off, so a phone never offers Krida as its home screen.

The page hears it's on a TV from `KridaAndroid.isTv()` (`src/ui/tv.ts`): the places move to a rail at the left
(`TvRail`), the remote's arrows move focus to the nearest control, OK presses it (or plays and pauses in the player),
Left from a row's first card or Back on Home, Search or Library goes to the rail, and the remote's Home button goes
to Home from anywhere (the `home` event, `src/app/tvShell.ts`). The rail ends with YouTube (SmartTube first, then
YouTube's TV app) and the TV's settings (`tvApps`, `openTvApp`). In a browser, `?tv` on a dev server shows the same.

Google TV keeps its own home screen until it's disabled over adb. Check the names on the TV first, then disable, never
uninstall; `pm enable` brings each back:

```sh
adb shell pm list packages | grep -i -E "launcher|setupwraith"
adb shell pm disable-user --user 0 com.google.android.apps.tv.launcherx
adb shell pm disable-user --user 0 com.google.android.tungsten.setupwraith
```

The app also brings a screensaver, `Clock.kt`: the time and date on Krida's page colour, dimmed, drifting to a new
spot inside the safe area each minute. Google TV's settings only offer its own Ambient mode, so pick it over adb; the TV's own screensaver stays installed:

```sh
adb shell settings put secure screensaver_components tv.krida.app/tv.krida.app.Clock
adb shell settings put secure screensaver_enabled 1
```
