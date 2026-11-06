# My files

The owner's own videos (downloads, recordings, VR videos), streamed from TorBox like a title but his alone: no other
profile can list or play them, and they never join a party. They live on TorBox as web downloads; Krida's catalog
uses only torrents, so every web download on the account is one of these.

## Getting a file onto TorBox

The Mac mini's job does it: `krida-files add <link>...` (code `scripts/files/files.mjs`, LaunchAgent
`box.krida-files`, state in `~/box/jobs/krida-files`, log `~/box/logs/krida-files.log`). `krida-files status` shows
every file; `retry <id>` and `forget <id>` fix one.

- **TorBox first.** Each link goes to TorBox's `webdl/createwebdownload`. It fetches ~150 hosts itself (Google Drive,
  Mega, GoFile, PixelDrain, Dropbox; the list is `webdl/hosters`) and answers `UNSUPPORTED_SITE` for the rest.
- **Relay otherwise.** The Mac downloads the file, uploads it to GoFile (a host TorBox fetches), hands GoFile's link to
  TorBox, and deletes GoFile's copy once TorBox has it. A file that fits the disk is downloaded first, two at a time,
  resumable; a bigger one streams from the site into GoFile without touching the disk.
- **Kept in the owner's Drive.** Once TorBox has a relayed file, the Mac uploads it to the owner's 5 TB Drive (rclone
  remote `gdrive:`) in `vr/<site>` (`vr/eporner`…) before deleting it, in an upload slot TorBox's uploads leave free.
  TorBox doesn't fetch from Drive itself: in November 2026 it failed on every Drive link, a fresh copy included
  ("Expecting value"). The owner's shared folder is `vr/` in that Drive, so files from it aren't kept again.
- **Uploads are the bottleneck.** The line uploads ~68 Mbps, but GoFile takes one upload at ~29 Mbps (two reach ~36),
  so two run at once: a 3 GB file takes 10–15 minutes.
- **TorBox's copy is checked.** It can "finish" with a host's error page as the file; one that isn't a video (below)
  is deleted from TorBox and relayed instead.
- **Drive folders** aren't taken by TorBox, so the job opens a public folder (Drive's `embeddedfolderview`, no
  sign-in) and queues each video in it and its subfolders.
- **Drive's download limit.** A shared file downloaded often answers "Quota exceeded" for up to a day, and TorBox
  then refuses its link. With the owner's Drive connected the job copies the file inside Google to `vr/drive-folder`
  (seconds, none of the home connection); the copy has a limit of its own, and the Mac relays that. Without it, the
  job relays the original at once (another try would spend one of TorBox's 60 adds an hour),
  downloading signed in and clicking through the "can't scan this for viruses" page big files get (its form carries a
  short-lived token). The limit can hold signed in too: then the job waits, trying every 2 hours without spending
  tries, until it lifts. A page that arrives in place of a download is deleted, never kept as the start of the file
  (a resumed download would come out the right size but broken). Fetching in 64 MB pieces got 192 MB before the limit closed those as well (November 2026).
  Drive answers a HEAD with an empty page, so the job's probe asks for the first byte instead.
- **What counts as a video.** TorBox can save a host's error page as the file (archive.org's was 170 bytes of HTML),
  so a file counts if TorBox calls it a video and it's over 10 kB, or it's named like one and over 1 MB
  (`myFiles.isVideo`, and the same rule in the job).
- **TorBox's limits.** 60 new web downloads an hour: the job counts its own adds (kept in the ledger), stays under 55,
  and an answer of the limit pauses every add for 10 minutes without counting as a failed try. A site TorBox refused
  once (`UNSUPPORTED_SITE`) is relayed straight away from then on.
- **Disk.** It keeps 15 GB free, and stops downloading ahead once 12 GB waits to be uploaded: uploads are the
  bottleneck, so more on disk gains nothing.
- **Unattended.** A transfer under 20 kB/s for 5 minutes is cut off and retried; a step running 12 hours is stopped.
  Failures retry 5, 10 and 15 minutes apart, then hourly, for about a day. A site that answers its sign-in page
  waits (every 30 minutes) and `krida-files status` says NEEDS YOU until the window signs in again.
- **Sites that need an account** (EPorner's legal age check): the job downloads as the sign-in window, a Chrome on the
  Mac mini with its own profile in `~/box/jobs/krida-files/browser` and its debugging port on 9333. Sign in there
  through the dashboard's Desktop page, then `krida-files session` saves its cookies (`cookies.txt`, mode 600) and
  user agent for the downloads. The same window's Google sign-in serves Drive.

## Adding files from a computer

My files' Add files (`src/features/files/uploads.ts`) uploads each chosen video to GoFile from the browser, one at a
time (the home upload is the limit), and hands GoFile's link to TorBox (`myFiles.add`). `myFiles.cleanUp` looks every
10 minutes and deletes GoFile's copy once TorBox has the file, or after two days. A retry only asks TorBox again; hiding
an upload TorBox refused deletes its GoFile copy from the page. The queue lives outside the page, so an upload carries
on while you look around Krida, and closing the tab asks first. TorBox's limit of 60 new web downloads an hour applies
here too, and the page says so.

## Playing

- `convex/myFiles.ts`: `list` (an action: TorBox's web downloads, the finished videos newest first and what it's still
  fetching with its progress), `remove`, `link` (a file's own link, which carries the account key: owner only, as Krida for
  Windows does), `add`, and `ownerOf`. `profiles.owner` marks the owner; set it with
  `npx convex run myFiles:setOwner '{"name":"Kausthubh"}'`.
- Two ways to play a file. Its own link plays at full quality when the browser reads the format (MP4, WebM), and an
  MP4 starts that way. `/hls/file.m3u8` in `convex/http.ts` serves TorBox's HLS of it to the owner's token with no room
  or stored stream (a VOD playlist is fetched once per play, so each fetch starts TorBox's stream afresh); TorBox turns
  any codec (AV1 included) into H.264 there, but only up to 4K: a 5.7K file timed out (November 2026). If one way
  fails, or has nothing to show after 45 s (the stream) or 60 s (the file), the other takes over, with a note: over
  4K, TorBox's stream never fails outright, it answers each segment with a timeout and hls.js keeps asking. A way that
  played before is still tried again; Original and Stream switch by hand.
- **Pictures** (`thumbs.ts`): the owner's browser grabs each file's picture from its own link, three files at a time,
  looks at 12%, 30% and 50% in and keeps the busiest frame (a fade or a dark scene made blank cards), 640×360, and keeps
  it in Convex storage (`myFiles.thumbUploadUrl`, `saveThumb`, `myFileThumbs` with a `version`; older versions are
  made again, the old picture showing meanwhile). Each shows as soon as it's grabbed. A VR file's picture is the middle
  of its left eye.
- **One copy each, and Remove.** A file uploaded twice (same name and size, as when a whole folder goes up again)
  shows once, the first copy. Remove on a row or card (it asks once) deletes the file's download from TorBox. A
  folder's download can't lose one file on TorBox, so one of its files is hidden instead (`myFileHidden`) until the
  last one goes and takes the download with it. Deleting a copy that was shown brings the other copy up in its place.
- `src/features/files/`: the page (`/files`, from Library → Yours alone, a list or a grid kept per device), the player (`/files/:webdlId/:fileId`, the
  browser's own controls, resuming where this device stopped) and `names.ts`, which reads a download site's name.

## VR

Watch in VR (`VrView.tsx`, `vrScene.ts`, three.js loaded only then) draws the playing `<video>` around you. In a
headset's browser it enters WebXR's immersive-vr straight away; elsewhere the picture is dragged to look around.

- **Layout** (`vrLayout.ts`): a flat screen, or a 180° or 360° sphere, mono, side by side or top and bottom (the left
  eye on top). Read the way Skybox, DeoVR and HereSphere read it: the name first (`_180`, `_360`, `_LR`/`_SBS`/`_3dh`,
  `_TB`/`_OU`, `_MONO`, fisheye names, VR studio codes like KIWVR), then the frame's shape (2:1 is 180° side by side,
  1:1 is 360° top and bottom). When those say flat, the frame itself is checked (`frameLayout.ts`): a stereo pair
  squeezed into 16:9 (SLR's fisheye releases) is two near copies of one view. The Picture menu changes it; the choice
  is kept per file on the device.
- **One texture for both eyes.** Each eye's mesh takes its half of the frame through its own UVs, on three.js layer 1
  (left) or 2 (right), which WebXR's eye cameras see; an 8K frame uploads once. three.js takes a frame only as one
  plays, so the scene draws the current frame itself when it opens and after a seek (a paused video was black).
- **Controllers** (`vrControls.ts`, plain logic, tested in `tests/vr.test.ts`), one hand enough and either hand
  alike, the owner's pick (November 2026): the stick's ←→ seeks 10 s (held, it repeats, 30 s at a time after 1.5 s)
  and ↑↓ zooms (a flat screen grows, a sphere's middle comes closer); with the grip held the stick moves the picture
  (←→ turns, ↑↓ tilts); the trigger (or a pinch) shows and hides the control panel, a canvas texture (seek bar,
  −10/+10, play, layout, zoom, recentre, leave) whose buttons it presses along its ray; A or X plays and pauses;
  clicking the stick recentres; B or Y leaves.
- **Above 4K** the file's own link plays (TorBox's stream stops at 4K). The Quest 3 and 3S decode 8K AV1 and HEVC; a
  Quest 2 has no AV1.

## Testing

`node scripts/e2e-my-files.ts` on the QA app covers the page, both ways of playing, the fallback, the VR view on a
desktop, a Quest 3 emulated by Meta's IWER (each eye's half, every control) and Add files; its stand-in TorBox
(`scripts/regress/providers.ts`) holds six files built for it, and a folder with copies of two of them that the e2e
removes (so run it on a fresh `npm run qa -- up`). `npm run regress` walks My files, a file paused at 0:05
and its VR view. Real files need a worktree's own backend with the real key:
`node scripts/dev.mjs convex env set TORBOX_API_KEY …`, `node scripts/dev.mjs convex run myFiles:setOwner
'{"name":"Worktree-QA-one"}'`, then sign in as that profile and open Library → My files. The other QA profile must see
no My files row and be sent from `/files` back to the Library.
