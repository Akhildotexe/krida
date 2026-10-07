# /critly studio

1. Run `npx critly studio --json`. It starts the local daemon if needed and prints the Studio URL.
2. Open the URL next to this thread: in T3 Code or Codex, open it in the in-app browser; otherwise tell the user the
   URL and that it opens in their default browser. `npx critly studio --window` opens a dedicated window for
   pixel-exact comment screenshots.
3. Tell the user the three shortcuts that matter: arrow keys switch designs and states, Z shows everything side by
   side, C leaves comments.

If the CLI reports Studio is not available in the installed version, say so in one line and continue the task
without it.
