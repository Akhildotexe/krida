# Krida for Tizen .NET

This is a separate Samsung TV app with a native NUI interface and Tizen Multimedia playback. It targets the 2023 TV platform (Tizen 7.0, .NET API level 10). Installing it leaves the web widget in place.

## Build and test

From the repository root, with .NET 8, Node, ffmpeg and ffprobe on PATH, run

```sh
dotnet build -c Release tizen-native/Krida.csproj
npm run qa -- up --shared-viewers
dotnet run -c Release --project tizen-native/qa
node tizen-native/qa/render.mjs
npm run qa -- down
```

Use a fresh QA session. The test writes progress, a PIN and a Plan to watch entry in the disposable local database. It refuses non-local database and playback URLs. It reads public catalogs and episode metadata over the network. It drives the same C# remote and layout code as the TV, decodes local video frames with ffmpeg, and uses simulated audio and subtitle track lists. The layout images in `.artifacts/native` use the host's fonts and renderer.

The SDK produces `bin/Release/tizen10.0/KridaNtv01-0.1.0.tpk` under this directory. The default SDK certificate is for development. Use a Samsung TV signing profile containing the TV's device ID for a real install. Keep the author certificate for subsequent updates. This binary needs a new signed install to update.

## TV checks

- Confirm the profile picker fills the panel and Back never exposes the previous profile. Sign in once with a personal password before using shared profiles or the PIN.
- Move across a shelf, then down and up. The same card should be selected. The two media seek keys page through a shelf. Play opens the file directly. OK resumes Continue watching or opens the title.
- During playback, press Left or Right to preview. Hold to accelerate, reverse for a short step, press OK to commit or Back to return. Check both while paused. Down leads to sources, audio, subtitles and the next episode.
- Check a known HDR file and its audio track on the actual TV. The resolution comes from the decoder. “Original file” indicates the transport path only. Confirm HDR and surround output on the display and receiver.
- Verify that leaving the player saves the position and that changing the source resumes there.

The native app covers solo playback. Parties, phone pairing and the hosted widget updater remain in the existing app.
