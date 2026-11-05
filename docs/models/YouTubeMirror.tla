---- MODULE YouTubeMirror ----
\* YouTubeVideo (src/features/player/youtubeVideo.ts) mirrors YouTube's player through its iframe: Krida's commands
\* reach YouTube in order, YouTube's reports reach Krida in order. Started and playing; a few presses.
\* DESIGN 0: the code before November 2026. 1: YouTube loading stops the 4-second refusal clock. 2: Krida reads each
\* report against what it last asked for. 3: and its clock asks for a pause again while YouTube plays against it.
EXTENDS Sequences, Naturals, TLC
CONSTANTS MAXPRESSES, DESIGN

VARIABLES
  kPaused,  \* what Krida's player says (the element's `paused`)
  waiting,  \* a press of Play waits for YouTube (play()'s promise)
  want,     \* what Krida last asked YouTube for (design 2)
  heard,    \* YouTube's last report Krida heard: "playing", "paused", "loading"
  yt,       \* YouTube: "playing", "paused", "loading" (playing once data comes)
  cmds, evts,
  last,     \* what you pressed last
  presses,
  selfStop  \* YouTube stopped by itself once (a network error)
vars == <<kPaused, waiting, want, heard, yt, cmds, evts, last, presses, selfStop>>

Init == kPaused = FALSE /\ waiting = FALSE /\ want = "play" /\ heard = "playing" /\ yt = "playing"
  /\ cmds = <<>> /\ evts = <<>> /\ last = "play" /\ presses = 0 /\ selfStop = FALSE

\* Timing, from the e2e logs: YouTube acts on a command as it comes, before new data arrives. A pause while loading
\* is reported as paused, or (about half the time, after a skip) ignored: it plays on once loaded, not always saying so. Its reports can lag
\* about a second while it loads, so a press may find them on their way; 4 s don't pass with one still on its way.
Quiet == cmds = <<>> /\ evts = <<>>

PressPlay == \* togglePlay while Krida says paused: play()
  /\ presses < MAXPRESSES /\ kPaused
  /\ cmds' = Append(cmds, "play") /\ waiting' = TRUE /\ want' = "play" /\ last' = "play" /\ presses' = presses + 1
  /\ UNCHANGED <<kPaused, heard, yt, evts, selfStop>>
PressPause == \* togglePlay while Krida says playing: pause()
  /\ presses < MAXPRESSES /\ ~kPaused
  /\ kPaused' = TRUE /\ cmds' = Append(cmds, "pause") /\ want' = "pause" /\ last' = "pause" /\ presses' = presses + 1
  /\ UNCHANGED <<waiting, heard, yt, evts, selfStop>>
PressSkip ==
  /\ presses < MAXPRESSES
  /\ cmds' = Append(cmds, "seek") /\ presses' = presses + 1
  /\ UNCHANGED <<kPaused, waiting, want, heard, yt, evts, last, selfStop>>

\* 4 seconds with no picture: the play counts as refused (autoplay), as the element's play() rejects.
\* Design 2: also YouTube still paused 4 s after saying so while Krida wants it playing: Krida says paused.
PlayTimesOut ==
  /\ Quiet
  /\ CASE DESIGN = 0 -> waiting
       [] DESIGN = 1 -> waiting /\ heard # "loading"
       [] DESIGN >= 2 -> heard = "paused" /\ want = "play"
  /\ waiting' = FALSE
  /\ want' = IF DESIGN >= 2 THEN "pause" ELSE want
  /\ kPaused' = IF DESIGN >= 2 THEN TRUE ELSE kPaused
  /\ UNCHANGED <<heard, yt, cmds, evts, last, presses, selfStop>>

YouTubeTakes ==
  /\ cmds # <<>>
  /\ LET c == Head(cmds) IN
     \/ c = "play" /\ yt = "paused" /\ yt' = "loading" /\ evts' = Append(evts, "loading")
     \/ c = "play" /\ yt # "paused" /\ UNCHANGED <<yt, evts>>
     \/ c = "pause" /\ yt # "paused" /\ yt' = "paused" /\ evts' = Append(evts, "paused")
     \/ c = "pause" /\ yt = "loading" /\ UNCHANGED <<yt, evts>>   \* ignored while loading
     \/ c = "pause" /\ yt = "paused" /\ UNCHANGED <<yt, evts>>
     \/ c = "seek" /\ yt # "paused" /\ yt' = "loading" /\ evts' = Append(evts, "loading")
     \/ c = "seek" /\ yt = "paused" /\ UNCHANGED <<yt, evts>>
  /\ cmds' = Tail(cmds)
  /\ UNCHANGED <<kPaused, waiting, want, heard, last, presses, selfStop>>
\* Usually reported; after a skip, YouTube has gone on playing without saying so (e2e log: "loading", then its time
\* moving with no "playing").
DataComes ==
  /\ yt = "loading" /\ cmds = <<>> /\ yt' = "playing" /\ (evts' = Append(evts, "playing") \/ evts' = evts)
  /\ UNCHANGED <<kPaused, waiting, want, heard, cmds, last, presses, selfStop>>

\* Krida hears a report: changed()
Hears ==
  /\ evts # <<>>
  /\ LET e == Head(evts)
         unasked == IF DESIGN >= 2 THEN want = "pause" ELSE kPaused /\ ~waiting
     IN
     \/ e = "playing" /\ unasked
        /\ cmds' = Append(cmds, "pause") /\ UNCHANGED <<kPaused, waiting>>
     \/ e = "playing" /\ ~unasked
        /\ kPaused' = FALSE /\ waiting' = FALSE /\ UNCHANGED cmds
     \/ e = "paused" /\ (DESIGN < 2 \/ want = "pause")
        /\ kPaused' = TRUE /\ UNCHANGED <<waiting, cmds>>
     \/ e = "paused" /\ DESIGN >= 2 /\ want = "play"   \* late, or YouTube stopped: the clock decides
        /\ UNCHANGED <<kPaused, waiting, cmds>>
     \/ e = "loading" /\ UNCHANGED <<kPaused, waiting, cmds>>
  /\ heard' = Head(evts)
  /\ evts' = Tail(evts)
  /\ UNCHANGED <<want, yt, last, presses, selfStop>>

\* Design 3: every quarter second Krida reads YouTube's state; playing while Krida wants a pause, it asks again.
AsksAgain ==
  /\ DESIGN = 3 /\ want = "pause" /\ yt = "playing" /\ cmds = <<>>
  /\ cmds' = Append(cmds, "pause")
  /\ UNCHANGED <<kPaused, waiting, want, heard, yt, evts, last, presses, selfStop>>

StopsByItself ==
  /\ ~selfStop /\ yt = "playing" /\ yt' = "paused" /\ evts' = Append(evts, "paused") /\ selfStop' = TRUE
  /\ UNCHANGED <<kPaused, waiting, want, heard, cmds, last, presses>>

\* Nothing on its way: no command, no report, no loading, no play waiting, no 4-second check to come, and (design 3)
\* no quarter-second check about to ask for the pause again.
Settled == Quiet /\ yt # "loading" /\ ~waiting /\ ~(DESIGN >= 2 /\ heard = "paused" /\ want = "play")
  /\ ~(DESIGN = 3 /\ want = "pause" /\ yt = "playing")
Done == Settled /\ UNCHANGED vars
Next == PressPlay \/ PressPause \/ PressSkip \/ PlayTimesOut \/ YouTubeTakes \/ DataComes \/ Hears \/ AsksAgain \/ StopsByItself \/ Done

\* Rules
Agree == Settled => (kPaused <=> yt = "paused")
LastPressWins == Settled /\ ~selfStop => (last = "play" <=> yt = "playing")

Spec == Init /\ [][Next]_vars
====
