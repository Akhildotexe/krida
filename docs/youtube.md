# Watch on YouTube

Old Telugu and Tamil films often have no copy anyone is sharing (the torrents died years ago), while their label has
put the whole film up on its own YouTube channel (Mango, Sri Balaji, iDream, TeluguOne…). In November 2026, 15 of 19
films stuck on Krida's lists had a full upload. So a film with nothing on TorBox offers that upload, and the player
plays it.

This is the private Krida's only. The public one (`~/dev/krida-open`) doesn't have it.

## Where it shows

The title page (`src/features/downloads/titleDownload.tsx`) asks `youtube.find` once the film has nothing ready on
TorBox, is downloading, or failed to download:

- nothing on TorBox and nothing to download: **Watch on YouTube** takes Play's place, and the line under it names the
  channel;
- a copy to download, or one downloading: Watch on YouTube sits beside Get it, or beside Stop;
- in a party picking with someone there: Suggest leads, and Watch on YouTube takes Play now's place. A suggestion
  everyone agrees to still starts a TorBox job, so a film only on YouTube is started with the button, not suggested.

Films only: shows are rarely up whole.

## Finding the upload (`convex/youtube.ts`, `convex/lib/youtube.ts`)

1. TMDB gives the film's title, year, length and original language.
2. YouTube's own web search (`youtubei/v1/search`, no key, no daily quota) for "title year full movie". The Data
   API's free quota is about 100 searches a day, which a night's list would use up. If YouTube changes this endpoint,
   the search finds nothing and no button shows; nothing else breaks.
3. `fullUploads` keeps uploads whose title has every word of the film's name, that run within 10% of its length, aren't
   a clip (songs, scenes, trailer, part 1…) and don't name another language (a dub). Uploads naming the film's own
   language come first, then the closest in length.
4. The first one YouTube lets play outside YouTube (its oEmbed answers 401 when the uploader turned that off).

The answer is kept in `youtubeUploads`: a found upload for 7 days, none for a day.

## Playing it (`src/features/player/youtubeVideo.ts`)

`rooms.playYouTube` puts the film in your party, or a room of your own, ready at once with `room.youtube` set and no
stream; no TorBox job runs. Playing a file in that room later (a source, Up next) clears it.

In the player, YouTube's iframe player sits under Krida's controls and takes no clicks. `YouTubeVideo` wraps it as
the `<video>` element the player drives, the way `MpvVideo` wraps mpv in the Windows app, so party sync, seeking,
pausing, Continue watching and the end of the film work unchanged. In the app, mpv stays out of it: the iframe plays in
the page. What needs a file is off: skip intro and credits, the timeline's frames, audio tracks. Subtitles from
OpenSubtitles still show, but an upload's cut may not match their timing.

YouTube's own player may show ads, and a few uploads refuse to play outside YouTube; the player then says so.

## Checking it

`node scripts/e2e-youtube.ts` with the QA app up and `TMDB_API_KEY` set: the stand-in AIOStreams answers with no
copies (`.qa/aio-fault` = `no-sources`), the title page offers Godavari's upload, and every control is checked against
YouTube's own `<video>` inside its iframe, not Krida's clock, alone and in a party of two. It reaches TMDB and YouTube.

A YouTube film has no file, so the timeline's preview has nothing to show. In November 2026 it asked again for a
picture on every turn of the page's microtask queue the moment the pointer touched the timeline, which froze the whole
page: no control answered (`FramePreview.start`, `tests/framePreview.test.ts`).

YouTube's time, read through its iframe API, comes from the iframe's messages, so for a moment after a seek (most of
all a paused one) it still says where it was. `YouTubeVideo` holds the place a seek went until YouTube reports a time
near it, or for 3 seconds. Before that, pressing Play right after a seek in a party sent the old time, and everyone
went back to it (`tests/youtubeVideo.test.ts`). The e2e catches that only when Play lands in the window, so the unit
test is the guard.
