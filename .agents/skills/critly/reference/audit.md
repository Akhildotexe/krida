# /critly audit

Audit an existing interface from the top down: first the intent, then the
system, then the composition of each screen, then the details. Fixing in that
order matters. One token change fixes forty components; polishing a button
before the type scale is settled is wasted work.

The concepts are in `reference/concepts/` (index: `reference/concepts/index.md`). Read the section for every concept
you cite. Do not cite a concept from its title alone.

## 1. Scope

- **URL given** (e.g. `http://localhost:3000`): use your browser tool. Visit
  the screens, interact with them, and read the code too if the repo is open.
- **Code only**: read the routes, layout and shared components. Say in the
  report that nothing was checked in a browser.
- Pick at most 8 screens for a full audit: the home or landing screen, the
  main working screen, a list or table, a detail view, a form, a settings
  page, an empty or first-run state, and one overlay (menu, modal, drawer).
  Name them before you start.

## 2. Intent

Before judging anything, write down what the product should feel like. Read
**Product Feel** in the concepts, then answer in one or two lines each:

- Who uses it, how often, and for how long at a time?
- What state of mind are they in (focused, browsing, anxious, playful)?
- Density: compact or comfortable? Pace: instant or animated? Tone: quiet or
  expressive?

Infer this from the product, its copy and its code. State it as an
assumption in the report, and only ask the user if it is genuinely unclear.
Every finding is judged against this intent. A playful bounce is a bug in a
trading terminal and fine in a kids' app.

## 3. System pass

Measure what the app actually uses before reading any component.

- With a browser: run `scripts/inventory.js` on each screen in light and
  dark (paste it into the console or your browser tool's evaluate). It
  returns every distinct font size, weight, text color, background, radius,
  shadow, spacing value and easing, with counts.
- Code only: grep the styles. Collect Tailwind classes (`text-*`, `p-*`,
  `gap-*`, `rounded-*`, `shadow-*`, arbitrary `[...]` values), CSS custom
  properties and the theme config.

Then compare against the concepts:

| Look for | Concept |
| --- | --- |
| More than about 6 font sizes, near-duplicates (13 and 14, 15 and 16) | Type Scale |
| Off-scale spacing (5, 7, 10, 13, 18, 22px), every gap the same | Spacing Scale, Whitespace |
| Many greys, untinted neutrals, accent used for decoration | Color Roles, OKLCH |
| Raw values in components instead of named roles | Design Tokens |
| Several radii with no pattern, inner radius equal to outer | Nested Border Radius |
| Borders everywhere, shadows that differ per component | Shadows, Not Borders |
| Inverted dark mode, pure #000, glowing accents | Dark Mode, HTML Background |
| Several easings and durations with no reason | Easings |

## 4. Composition pass

For each screen, at 1280px and 390px, in light and dark:

- **Alignment**: count the distinct left edges. Is text aligned to text?
- **Whitespace and hierarchy**: do groups read without the borders? Is there
  one clear focal point, or is everything bold?
- **Density**: does it match the intent from step 2?
- **Line length** of any running text.
- **Responsive**: does the layout change at narrow widths, or just shrink?
  Any horizontal overflow?
- **Layout shift**: trigger the late content (errors, images, async data,
  conditional buttons). Does anything below move?

## 5. Details pass

Interact with every control you can reach. Hover, press, Tab through with
the keyboard, submit forms empty and wrong, open and close every overlay,
empty a list, and switch on reduced motion. Check against the matching
concepts:

- **Controls**: Interaction States, Button Press, Hover Restraint, Hit Areas,
  Focus Rings.
- **Forms**: Input Details, Microcopy, Layout Shift.
- **Overlays and menus**: Overlays, Scale Entrances, Exit Animations,
  Command Menu.
- **Feedback**: Toasts, Destructive Actions, Empty States, Performance Is
  Design.
- **Motion**: Easings, Interruptibility, Shared Layout, Stagger, Reduced
  Motion.
- **Content**: Microcopy, Real Content, Tabular Numbers, Text Wrapping.
- **Images and icons**: Image Outlines, Icons, Optical Alignment.

Also note where a screen looks like an unmodified template instead of this
product: a leftover default accent color, everything boxed in identical
cards, decoration that has nothing to do with the intent. Only report it when
it works against the intent.

## 6. Report

Write the report in this order and keep it scannable.

1. **Summary**: the assumed intent in one line, an overall verdict in one
   sentence, and the three changes that would help most.
2. **Scorecard**:

   | Area | Grade | Why |
   | --- | --- | --- |
   | System | Needs work | 11 font sizes, 23 spacing values, 3 radii on cards |

   Use the areas System, Composition, Interaction, Motion and Content, with
   the grades Good, Needs work or Poor.
3. **Findings**, most severe first, at most 25 rows:

   | # | Severity | Screen | Where | Before | After | Concept |
   | --- | --- | --- | --- | --- | --- | --- |

   - **Severity**: High means people notice it or it blocks access (focus,
     hit areas, contrast, layout shift, broken mobile). Medium reads as
     unpolished. Low is a refinement.
   - **Where** is `file:line` when you have the code, otherwise a selector or
     a description of the element.
   - **Before and After** are concrete values or code, not adjectives.
   - A systemic issue is one row with "everywhere" and a count, not twenty
     rows.
   - Put anything that matters but has no matching concept under
     **Outside Craft** after the table, one line each.
4. **Fix plan** in three batches, in this order: System (tokens and scales
   first, since every later fix builds on them), then Composition, then
   Details. One line of scope per batch and the files it touches.

## 7. Fixing

If the user asked you to fix the design ("fix the design", "make it
better"), apply the plan after the report without asking again. Otherwise
ask whether to apply all batches, only the first, or none.

When applying:

- Go batch by batch, in plan order. Introduce or clean up tokens first, then
  move components onto them.
- Keep behaviour, data and copy meaning unchanged unless a finding is about
  them. Don't redesign the brand or invent a new visual style. Make the
  existing intent consistent and finished.
- Values follow "Which values win" in SKILL.md: the user's request and
  rules, then the project's existing system, then the concept defaults.
  Replace part of the existing system only for a problem you can point to.
- After each batch, re-check the affected screens in the browser if you have
  one, at both widths and in both themes, and run the project's typecheck or
  build.
- Finish with a short before and after table: what changed, where, and the
  concept. If you ran the inventory before, run it again and show the change
  in distinct values (for example, font sizes 11 to 6).

The code samples in the references use Tailwind v4. Check the project's
Tailwind version or styling approach and translate as needed.
