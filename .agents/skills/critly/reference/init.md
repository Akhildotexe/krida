# /critly init

Set Critly up in this project, or start a new one. Check Capabilities in SKILL.md first and only promise what the
installed version can do.

## 1. Product feel (always available)

Ask these in one message, then write the answers to `.critly/intent.md`:

1. Who uses this, and what are they trying to get done?
2. How often, and for how long at a time (ten checks a day, one long session a week...)?
3. What state of mind are they in (focused, rushed, anxious, playful)?
4. Three words for how it should feel.

From the answers, record the three dials in the same file: density (compact or comfortable), pace (instant or
animated), tone (quiet or expressive). See Product Feel and Density in the concepts.

## 2. Existing project

1. Run `npx critly init --detect --json` to identify the app(s) and their stack.
2. If no app reports `support: "supported"`: stop here. Tell the user which stacks the installed version supports
   and that intent is saved, so review, audit and design work already use it. Do not create preview files.
3. Otherwise set up the preview yourself, and show the user each change:
   - add `critly` as a dev dependency of the app (`bun add -d critly`, or the app's package manager);
   - Vite apps: add `critly()` from `critly/vite` to the `plugins` in `vite.config.*`;
   - write `.critly/project.json` at the repository root per the protocol: the app's id, path, adapter and dev
     command as an argument array with a fixed port (for example `["bun", "run", "dev", "--port", "5173",
     "--strictPort"]`);
   - optional `src/critly.preview.tsx` for global CSS and providers.
   Production builds exclude all of it.
4. Find the screens: routes, top-level screen components, existing stories or preview registries. Group them by area.
5. For each screen, read what it actually does and propose its real states: loading, error, empty, long content,
   permissions, overdue, signed out... only states the code can produce. Write them as `<screen>.critly.tsx` next to
   the component, using the app's own data factories or fixtures. Never invent product behavior to fill a state.
6. Run `/critly studio` so the user can confirm the states. Ask about anything you could not infer, and point out
   states that look identical so the user can decide whether both are needed.

## 3. Empty project

1. Ask what they are building (one paragraph) and which stack. Recommend a supported one if they have no preference.
2. Scaffold the app with the stack's standard starter.
3. Create the design system first: tokens for color roles, type scale, spacing scale, radii and one shadow recipe,
   chosen from the feel; then base components (button, input, list row, card, sheet, toast, empty state).
4. Build the first screen as real code with its states, then continue with section 2.
