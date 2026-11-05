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
- **Relay otherwise.** The Mac downloads the file and uploads it once, to the owner's Drive (folder `vr-2`, shared by
  link), which is also his backup; TorBox fetches it from there. If TorBox can't, the same file on disk goes to GoFile
  instead, whose copy is deleted once TorBox has it. Without rclone's Drive (`rclone listremotes` lists `gdrive:`),
  GoFile is the only relay. A file that fits the disk (keeping 15 GB free) is downloaded first, two at a time,
  resumable; a bigger one streams from the site into GoFile without touching the disk.
- **Uploads are the bottleneck.** The line uploads ~68 Mbps, but GoFile takes one upload at ~29 Mbps (two reach ~36),
  so two run at once: a 3 GB file takes 10–15 minutes.
- **TorBox's copy is checked.** It can "finish" with a host's error page as the file (archive.org gave 170 bytes of
  HTML; Drive gives its "Quota exceeded" page). Only a video over 1 MB counts; anything else is deleted from TorBox
  and relayed instead.
- **Drive folders** aren't taken by TorBox, so the job opens a public folder (Drive's `embeddedfolderview`, no
  sign-in) and queues each video in it and its subfolders.
- **Drive's download limit.** A shared file downloaded often answers "Quota exceeded" for up to a day; TorBox's tries
  use it up. Then the job copies the file inside the owner's Drive (`rclone backend copyid`, done by Google in
  seconds, no home bandwidth), and TorBox fetches the copy, whose limit is fresh. Failing that, the relay downloads it
  signed in (the limit doesn't apply to a signed-in owner) and clicks through the "can't scan this for viruses" page
  big files get (its form carries a short-lived token).
- **Unattended.** A transfer under 20 kB/s for 5 minutes is cut off and retried; a step running 12 hours is stopped.
  Failures retry 5, 10 and 15 minutes apart, then hourly, for about a day. A site that answers its sign-in page
  waits (every 30 minutes) and `krida-files status` says NEEDS YOU until the window signs in again.
- **Drive access** is rclone's remote `gdrive:` (`~/.config/rclone/rclone.conf`), authorized once as
  kausthubh2007@gmail.com through the sign-in window.
- **Sites that need an account** (EPorner's legal age check): the job downloads as the sign-in window, a Chrome on the
  Mac mini with its own profile in `~/box/jobs/krida-files/browser` and its debugging port on 9333. Sign in there
  through the dashboard's Desktop page, then `krida-files session` saves its cookies (`cookies.txt`, mode 600) and
  user agent for the downloads. The same window's Google sign-in serves Drive.

## Playing

- `convex/myFiles.ts`: `list` (an action: TorBox's web downloads, finished videos only, newest first) and `ownerOf`.
  `profiles.owner` marks the owner; set it with `npx convex run myFiles:setOwner '{"name":"Kausthubh"}'`.
- `/hls/file.m3u8` in `convex/http.ts` serves TorBox's HLS playlist of one file to the owner's token, with no room or
  stored stream: a VOD playlist is fetched once per play, so each fetch starts TorBox's stream afresh. TorBox turns any
  codec (AV1 included) into H.264 there, up to 4K; above 4K its stream times out (tested with a 5.7K file, November
  2026), so VR files over 4K will need the file's own link (`webdl/requestdl`).
- `src/features/files/`: the page (`/files`, reached from Library → Yours alone), the player (`/files/:webdlId/:fileId`,
  the browser's own controls, resuming where this device stopped) and `names.ts`, which reads a download site's name
  (site, id, quality, VR).

## Testing

The QA app's TorBox stand-in has no web downloads, so drive it on a worktree's own backend with the real key:
`node scripts/dev.mjs convex env set TORBOX_API_KEY …`, `node scripts/dev.mjs convex run myFiles:setOwner
'{"name":"Worktree-QA-one"}'`, then sign in as that profile and open Library → My files. The other QA profile must see
no My files row and be sent from `/files` back to the Library.
