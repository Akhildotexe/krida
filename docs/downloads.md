# Downloads: getting a title onto TorBox

Krida plays only what TorBox already has (a "cached" copy). Old and rare titles often have torrents but no cached copy,
so they showed "No sources found". Downloads fix that: Get it hands a torrent to TorBox, Krida follows it until it's
done, and Play works from then on. Overnight, the same thing runs for each profile's Plan to watch and top picks.

Code: `convex/downloads.ts` (Get it, the follow-up, the overnight job), `convex/lib/downloads.ts` (the rules, tested in
`tests/downloads.test.ts`), `handToTorbox` and `torboxTorrent` in `convex/lib/providers.ts`, the screens in
`src/features/downloads/` and `src/features/settings/downloadsSettings.tsx`.

## Where the copies come from

AIOStreams lists both kinds once its `excludeUncached` setting is off: `⚡` in a listing's name is on TorBox, `⏳` is a
torrent TorBox doesn't have (`parseSource().uncached`, `pending()`). Play never tries a `⏳` copy (`chosenCandidates` in
`engine.ts`); with only those listed it fails with `NotOnTorbox`, and the room's error offers Get it (`rooms.fetchable`).

AIOStreams' links are sealed, so Krida can't read a torrent's hash. Following a `⏳` link makes the addon behind it add
the torrent to TorBox and answer with a placeholder clip (`slate.elfhosted.com`). `handToTorbox` then takes the torrent
that wasn't on the account before. Until TorBox reads its metadata, its name is its hash and its size -1.

AIOStreams can start downloads by itself, two ways, and both must be off in the config Krida uses (set November 2026):

- Precache (`precacheSelector`, was `"count(cached(streams)) == 0 ? uncached(streams) : []"`) adds the top `⏳` copy
  whenever a lookup finds nothing cached. Now `"[]"`.
- Preload (`preloadStreams.enabled`) opens the top result of every lookup. Once `⏳` copies are listed, that adds a
  download each time: the first overnight run left four stray 0% torrents in slots the job was waiting for. Now off.

With either on, every title page with no cached copy starts a download, with no seeders check and no slot budget.
Krida's Get it and overnight job do that work instead, within the limits below.

## Which copy

`offerFor` ranks the `⏳` copies by Krida's usual score plus seeders (when the addon lists them; MediaFusion and
StremThru mostly don't, and the counts they list are often stale: in November 2026 a copy listed with 13 seeders sat
at 0% with no peers on TorBox). Never offered: 0 seeders, cams, copies that would buffer, films over 25 GB, copies
already tried for that title, files that name neither a word of the title nor its year (addons sometimes list
another film with a close name, like "Wildwitch 2018" for Wildwood), programs and archives posing as the film
(`Downloader.exe`), and films under 200 MB. A copy picked by hand in the source sheet is downloaded even when a good
one is ready, as long as it passes these. A title whose ready copy is good (720p or better, not a cam, the right episode and language) is
offered nothing. One with only a weak copy is offered a clearly better one, as a choice under Play.

Copies go to TorBox one at a time, best first. A copy TorBox has found no seeder for in 5 minutes is dropped and the
next one starts: a shared torrent shows seeds within a minute (33–56 s for three tested in November 2026), and one
nobody shares sits at 0% for good. A copy with seeders gets 20 minutes to start, and one that stops moving gets 45.
After 8 copies the title is marked as failed, with why ("Nobody is sharing any of them right now"). Get it on a failed
title tries the copies it hasn't tried; once none are left, it tries them all again. AIOStreams hides each copy's info
hash in an encrypted link, so Krida can't ask trackers for seeders before handing a copy over; TorBox's own count after
the hand-off is the check.

## TorBox's limits (Pro, checked November 2026)

- 10 downloads at once, the most any plan has. Finished (cached) files don't count. Krida counts the unfinished
  torrents TorBox marks `active`, plus any that changed in the last 2 days, and waits for a free slot instead of
  joining TorBox's own queue. TorBox doesn't always drop a dead one: in December 2026, 11 torrents sat at 0%
  "checking" for 2–4 weeks, none active, and counting them kept every Get it waiting.
- Adding uncached torrents: 60 an hour. Krida stops at 50 an hour, counting every copy handed over (dropped ones
  too), and a title past that waits a few minutes. The overnight job starts at most 40 titles a night.
- A download with no progress for 2 days is removed by TorBox. Files are kept 30 days after they were last used.
- `/torrents/mylist` for the whole account is about 7 MB. The follow-up asks for each copy by id instead (`?id=`), every
  30 s while something is downloading, and counts slots from the full list only every 5 minutes, for titles waiting.

## Overnight

`downloads.prepare` runs at 07:00 UTC, on production only (a local backend testing it sets `KRIDA_PREPARE=on`). It
walks each member profile's Plan to watch, newest first, then the top 5 of its picks. Profiles that turned the Settings
switch off (`profiles.prepare: false`) are skipped. Per title it looks the copies up (6 per run, 20 s apart, because
ElfHosted rate limits a burst of lookups), and:

- a good copy is ready: the row is marked `fine` and looked at again after 7 days;
- nothing to download: `failed`, looked at again after 14 days;
- otherwise it claims the title and starts one copy. It never holds more than 8 slots, so 2 stay free for a press of
  Get it (watching takes no slot); titles past that wait (`waiting`) and start as slots free.
- a failed title the job looks at again after 14 days starts over with every copy, since someone may share one now.

The rows are shared by both profiles, since TorBox is. Settings → Downloads lists what's downloading, ready and failed.
