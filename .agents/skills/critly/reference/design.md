# /critly design

Create design candidates for a screen or component as real code.

## Before building

1. Read `.critly/intent.md` and the active rules whose scope matches. If there is no intent file, ask the four feel
   questions from `init` in one message, or proceed with a one-line stated assumption for a small change.
2. Decide how many candidates. A direction question ("calmer?", "list or cards?") gets 2. A small fix gets 0: edit
   the code directly and stop. Never more than 3.
3. Write each candidate's idea as one line ("A: quieter rows, one accent, progress moves into the title"). Each idea
   must change something meaningful and differ from the others.
4. Read the concepts the ideas touch (`concepts/index.md`, then the sections).

## Building

- **With candidate support** (the `critly_candidate_create` MCP tool is available): call it once per candidate with
  the screen and the idea. Edit code only inside the worktree path it returns. Each candidate is isolated, so editing
  B can never change Original or A, and it appears in Studio live.
- **Without candidate support:** never build alternatives one after another in the same working tree; they would
  overwrite each other and there would be no clean Original to compare with. Instead either:
  1. describe the 2 ideas in text (with the concepts each applies) and build only the one the user picks, or
  2. if the user wants to see both, create one git branch per idea from the current commit, build each on its own
     branch, and tell the user how to switch between them. Leave their current branch untouched.

In all cases: reuse existing components and tokens; any new value needs a one-line reason. Keep behavior, data and
copy meaning unchanged unless the idea is about them.

## After building

- Check for new font sizes, colors, radii or spacing values the change introduced (run `scripts/inventory.js` in the
  browser if you can, otherwise grep the styles) and report them.
- Summarize each candidate in one line with its idea and the concepts it applied. Let the user choose; don't merge
  anything until they pick one.
