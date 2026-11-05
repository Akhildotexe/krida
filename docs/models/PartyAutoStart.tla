---- MODULE PartyAutoStart ----
\* Who presses Play when a party starts a film that's ready at once (a YouTube upload).
\* A picked it. Each page decides from its own copy of who's watching (useAutoStart in useVideo.ts).
EXTENDS TLC
CONSTANTS RECHECK    \* FALSE: the page decides once, as its player opens. TRUE: again whenever who's watching changes.

People == {"A", "B"}
Picker == "A"
\* The page sorts watchers by id; either may come first.
VARIABLES first, watching, seen, page, leftBeat, playing
vars == <<first, watching, seen, page, leftBeat, playing>>

\* Whether c presses Play, going by its copy `w` of who's watching.
Starter(c, w) ==
  LET watchers == {p \in People : w[p]} IN
  IF w[Picker] THEN c = Picker
  ELSE IF watchers = {} THEN TRUE
  ELSE IF first \in watchers THEN c = first ELSE c # first

Init ==
  /\ first \in People
  \* While picking, everyone's heartbeat says watching.
  /\ watching = [p \in People |-> TRUE]
  /\ seen = [c \in People |-> [p \in People |-> TRUE]]
  \* closed: not in the player yet. open: player open, decided. ready: YouTube can play.
  /\ page = [c \in People |-> [at |-> "closed", starter |-> FALSE]]
  /\ leftBeat = [c \in People |-> FALSE]
  /\ playing = FALSE

\* The film is on, no longer picking: the page outside the player says "not watching" (party.tsx), once.
NotWatchingBeat(c) ==
  /\ page[c].at = "closed" /\ ~leftBeat[c]
  /\ watching' = [watching EXCEPT ![c] = FALSE]
  /\ leftBeat' = [leftBeat EXCEPT ![c] = TRUE]
  /\ UNCHANGED <<first, seen, page, playing>>

OpenPlayer(c) ==
  /\ page[c].at = "closed"
  /\ page' = [page EXCEPT ![c] = [at |-> "open", starter |-> Starter(c, seen[c])]]
  /\ UNCHANGED <<first, watching, seen, leftBeat, playing>>

\* The player's heartbeat says watching (usePresence).
PlayerBeat(c) ==
  /\ page[c].at # "closed" /\ ~watching[c]
  /\ watching' = [watching EXCEPT ![c] = TRUE]
  /\ UNCHANGED <<first, seen, page, leftBeat, playing>>

\* The room's members reach a page.
SeePresence(c) ==
  /\ seen[c] # watching
  /\ seen' = [seen EXCEPT ![c] = watching]
  /\ page' = IF RECHECK /\ page[c].at # "closed"
             THEN [page EXCEPT ![c].starter = Starter(c, watching)]
             ELSE page
  /\ UNCHANGED <<first, watching, leftBeat, playing>>

YouTubeReady(c) ==
  /\ page[c].at = "open"
  /\ page' = [page EXCEPT ![c].at = "ready"]
  /\ UNCHANGED <<first, watching, seen, leftBeat, playing>>

PressPlay(c) ==
  /\ page[c].at = "ready" /\ page[c].starter /\ ~playing
  /\ playing' = TRUE
  /\ UNCHANGED <<first, watching, seen, page, leftBeat>>

Done == playing /\ UNCHANGED vars

Next == \E c \in People :
  NotWatchingBeat(c) \/ OpenPlayer(c) \/ PlayerBeat(c) \/ SeePresence(c) \/ YouTubeReady(c) \/ PressPlay(c) \/ Done

Spec == Init /\ [][Next]_vars
====
