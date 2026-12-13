# Krida for Tizen .NET

This is a separate Samsung TV app with a native NUI interface and Tizen Multimedia playback. It targets the 2023 TV platform (Tizen 7.0, .NET API level 10). Installing it leaves the web widget in place.

## Build and test

From the repository root, with .NET 8, Node, ffmpeg and ffprobe on PATH, run

```sh
dotnet build -c Release tizen-native/Krida.csproj
npm run qa -- up --shared-viewers
dotnet run -c Release --project tizen-native/qa -- --pair
dotnet run -c Release --project tizen-native/qa
node tizen-native/qa/render.mjs
npm run qa -- down
```

Use a fresh QA session. The pairing check uses uv and ZXing to scan the rendered TV code, then opens the link in a mobile browser and checks that only the matching profile can approve it. The test writes progress, a PIN and a Plan to watch entry in the disposable local database. It refuses non-local database and playback URLs. It reads public catalogs and episode metadata over the network. It drives the same C# remote and layout code as the TV, checks a real trailer URL, reads five frames through the local frame endpoints, and uses simulated audio and subtitle track lists. FFmpeg decodes the same single-frame Matroska files that the TV passes to Tizen MetadataExtractor. The test never plays a remote movie. The layout images in `.artifacts/native` use the host's fonts and renderer.

The SDK produces `bin/Release/tizen10.0/KridaNtv01-0.2.1.tpk` under this directory. The default SDK certificate is for development. Use a Samsung TV signing profile containing the TV's device ID for a real install. Keep the author certificate for subsequent updates. This binary needs a new signed install to update.

## TV checks

- Confirm the profile picker fills the panel and Back never exposes the previous profile. Choose a personal profile, scan the TV code with your phone camera and check that the six characters match before approving. The code expires after three minutes. A password also enables shared profiles and PIN sign-in.
- Move down the profile list. The picker rotates public catalog titles until that profile has signed in on the TV and has recommendations. After that it rotates the profile’s recommended titles. It stores only public title IDs, names and media types for that preview. A locked profile with a PIN submits the fourth digit automatically.
- Home opens on a featured title. Down expands a title in the first row. Pause on a selection for a muted trailer when available. Move across a shelf, then down and up. The same card should be selected. The two media seek keys page through a shelf. Play opens the file directly. OK resumes Continue watching or opens the title.
- Type a title in Search, then move right from the keyboard into the results. The grid scrolls independently. On a series, select Episodes and press Left for the seasons, then Right to return.
- During playback, press Left or Right to preview. Hold to accelerate and reverse for a short step. OK plays the selected frame, even from pause. Back restores the original position and pause state. Indexed files can show up to five thumbnails. Other files use the paused movie for the preview. Up opens the back, restart and next controls. Down leads to sources, audio, subtitles and the next episode.
- Check a known HDR file and its audio track on the actual TV. The resolution comes from the decoder. “Original file” indicates the transport path only. Confirm HDR and surround output on the display and receiver.
- Verify that leaving the player saves the position and that changing the source resumes there.

The native app covers solo playback. Parties, phone remote controls and the hosted widget updater remain in the existing app.
