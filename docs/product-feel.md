# Krida — product feel

**Who:** two friends (Kausthubh and one friend). Each has a profile with a password. They know the app well after a week.

**How often:** a few evenings a week, one long session at a time (an episode or a film, 30–180 min). Most time is spent in
the player; browsing is short and goal-directed ("put on Dune", "next episode").

**State of mind:** relaxed, social, a little impatient between "I want to watch X" and the picture starting.

**Three words:** cinematic, calm, together.

## Dials

- **Density: comfortable.** Big artwork, generous gaps, 44px touch targets. Lists of sources are the one dense place
  (people scan them), so rows there are compact but still 48px tall.
- **Pace: instant for frequent, animated for rare.** Hover, tabs, player controls: instant or ≤150ms. Opening a title,
  the source sheet, joining a party: 200–300ms with `--ease-snappy`. Exits are half as long.
- **Tone: quiet, artwork leads.** Neutrals tinted warm (hue 60, chroma ≤0.012). No hue for the brand: the accent is
  light, a white pill for the primary action (Play) and a white glow for the current selection, so the only color in
  the frame is the artwork's. Status colors only for status.

## Novelty budget

Spent on three rare moments: an invite arriving (soft two-note chime + toast that stays until answered), both
people landing in the same room (a short "you're watching together" moment), and opening Wrapped (a scrollable
retrospective with oversized type, artwork and a downloadable card). Wrapped follows the reader's scroll without
autoplay or forced pacing. Everyday Library tabs and charts stay quiet.

## Rules

- Dark only. It is a cinema app; the page is `oklch(0.145 …)`, never #000, and surfaces get lighter as they rise.
- Artwork has fixed aspect ratios (posters 2:3, backdrops 16:9) and a 10% inset outline; missing art has a designed
  fallback, never a grey hole.
- Every wait over 1s says what it is doing ("Finding sources…", "Adding to TorBox…", "Starting stream…").
- Secrets (TorBox key, AIOStreams credentials, playback URLs) never reach the browser.
- Liquid glass only floats: the nav dock and phone tab bar, buttons on artwork, menus, sheets, toasts and player
  chrome (`glass`, or `glass-thick` for panels you read). Rows, cards and Play stay solid. Never glass inside glass.
  Panels float with a margin and rounded corners (sheets, the Party panel), with artwork running on beneath them.
  Over video the glass is clearer and the controls are two small capsules, never a bar across the picture.
- Glass is bubble glass (Settings → Bubble glass, Beta, on by default; off brings back Krida from before any bubble work: frosted glass and plain controls). Controls are ReactDrops' soap film (`src/ui/glass/film.ts`): the picture shows clear through the middle under only a tint that keeps icons readable, with colour on the rim. A control with an always-on bubble is `refract`, `glass`, `lens` or `fill-primary` (the one white action); `fill-raised` and `fill-quiet` are quieter; `fill-hover` and `fill-scrim` show theirs only under the pointer, or as soon as a card's buttons show. Use those classes for new surfaces rather than a raw fill. Something as wide as a list gets `film-none` and a plain shade.
- ReactDrops' controls are pills, so ours are: a role class gives a full radius whatever the width. A score is a circle, and the one you pick is the white bubble. Nothing slides between choices that sit on separate rows.
- Panels depend on where they come from. A menu or side panel grows out of a bubble (`glass-thick` with `popover` or `data-grow`), so it's a frosted bubble with a thin rim, and what's inside it is a shade, never a bubble in a bubble, apart from the one that has to read as a button at rest (`film-always`: a close, the episode you're on). A sheet that covers the page is solid, with bubbles on the buttons inside. Posters and cards have no rainbow edge, only their plain outline. Krida's pick is its own big bubble of the title's art, with its facts floating on it, each bending the art under it (`data-film-within`, `data-film-scene`).
- Bubble glass reacts to the content: while a title's artwork leads the page, the page, its surfaces and the glass take a trace of its hue (`useArtTint`). Text and controls stay black and white; the colour is the artwork's, and the film's rim. Search's field floats at the top as results pass under it. A group of secondary actions is one glass toolbar of plain buttons (the title page), not a row of glass pills. Floating bars get a scroll edge: what passes under them dims. Settings → Solid surfaces turns all glass into the plain overlay surface.
- Controls move on real springs that keep their speed through a change of mind (`src/ui/glass/motion.ts`), not CSS curves. A slider's or switch's thumb is ReactDrops': a clear bubble that magnifies a track drawn in the same canvas, swells when held and stretches as it's dragged (`knob.ts`, `controls.tsx`). A press bounces bigger, leans toward the pointer and glows from under it (`press.ts`), and the film under it wobbles. A bar's bubble swells over the labels while pressed (`lens.tsx`). A menu grows out of the button that opened it as a shape that widens, never a picture that stretches: it goes a little past its size and settles, jiggling gently, and what's in it comes into focus (`grow.ts`). Under the pointer it gives a little. Any bubble that changes size jiggles in proportion to the change, like the dock's search as it's typed in. New controls should use these, not new CSS animation.
- A film only draws when something happens to it. At rest it's a picture, only the control under the pointer moves, and only one hover shows at a time.
- Glass is paid for on the GPU each frame something behind or inside it changes. Nothing repeated gets it (cards use
  a scrim), hidden glass isn't drawn (`hidden`/`invisible`, never just `opacity-0`), fades go on the glass itself
  (an opacity ancestor stops its blur), things that move inside glass move on transforms on their own layer (the
  lens), and the page's glass stops blurring under an open sheet. Over playing video: at most three panes.
- The selected item in bars and segmented controls is a lens that slides on a spring (`useLiquidLens`). Things that
  change shape use `--ease-spring`; hover and tab text stay instant.
- A phone held sideways (`short:` in styles.css) gets the tab bar as a rail at the left, never the desktop dock:
  the height is the scarce side there, and Play stays on the first screen. On touch, the picture behaves like
  every streaming app: a tap shows or hides the controls, with play and the 10-second skips in the middle of the
  picture where a thumb reaches them; a double tap on a side skips 10 seconds; holding and dragging the left side
  sets brightness and the right side volume; holding still plays at 2× until the finger lifts (alone, never in a
  party, which shares one clock); sliding sideways scrubs with the picture at that time; pinching fills the screen
  or fits it again; swiping up the middle goes full screen and turns the phone sideways, and it stays sideways from
  one episode to the next. Speed and picture in picture live in Playback, beside the automatic switches.
- Watching on a phone is always sideways. Play goes full screen and turns the phone where the browser allows it
  (Android); where it doesn't (iPhones, or rotation locked), the player turns itself a quarter turn on the upright
  screen and you turn the phone, as a sideways app looks. Everything in the room works in that turned frame: its
  gestures, timeline, panels and sheets (`ui/sideways.ts`; inside the room use `stage:`, not `md:`, and the
  `--safe-*` insets, not `env()`). The brightness and volume drags change the picture and the player's own volume:
  a web page can't reach the phone's backlight or system volume, so the phone's own controls still do that.
- Phones feel like an app: a bottom sheet can be dragged down to close, pressing the tab you're on goes back to the
  top, a gesture that took gives a short tick on Android, and installed on an iPhone (which has no browser back
  there) a swipe in from the left edge goes back.
- On a phone held upright, a row shows three posters and a sliver of the fourth, as Netflix does, and a search shows
  three across. A long press on a poster opens its peek (Play, Details, Plan to watch, Rate): the actions a mouse
  finds by hovering, which touch otherwise had only on the title page. A tap still opens the title.
- Installed from the home screen, Krida behaves like an app: an iPhone opens on a dark launch screen, it says when
  you're offline instead of spinning, and it offers a reload when a newer build is live (never in the player).
  Settings → Display has Install where the browser allows it, and the Share steps on an iPhone.
- Earn its place. Show each fact once per screen (no year on the card and again beside it) and give each surface one
  main action. A source icon on every episode, or a pill for every filter, is noise.
- Reuse before you style. The same element looks the same everywhere: one source icon, one row style, one title font
  in the player, chat and party alike. Find the existing component before drawing a new one.
- A redesign is visibly different. When asked to redesign, show two directions as mockups or screenshots, not a
  restyle of what's there. Nuvio and Hayase are the bar.
