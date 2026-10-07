# /critly comments

Address comments the user left in Studio. Triggered by `/critly comments` or by the user pasting
"Address crit comments #12".

1. Call the MCP tool `critly_inbox_list` (no argument) to see waiting batches, or go straight to the batch number the
   user gave.
2. Call `critly_comments_get` with the batch. You receive one screenshot with numbered boxes, the numbered notes, and
   for each number the element outline: component, `file:line`, and the elements inside the box. The screenshot is
   what the user saw; trust it over your assumptions about the current code.
3. If the batch is marked stale (the code changed after the comments were made), say so and check each note still
   applies before editing.
4. Fix each note in the candidate or working tree the batch belongs to. Use the concepts for anything about spacing,
   hierarchy, motion or copy.
5. Call `critly_comments_update` with each note's disposition (addressed, or declined with a one-line reason). Never
   mark a note addressed without changing something for it.
6. Reply with a numbered list matching the notes: what you changed for each.

If the MCP tools are not available, say so and run `/critly doctor` to show the user how to connect them.
