# /critly review

Review one component, file or page against the concepts. For a whole app, use `audit`.

1. Read the code (and look at the running UI if you can take screenshots) with `concepts/index.md` open. Check
   every state, not just the resting one: hover, pressed, focus, disabled, loading, empty, error, light and dark,
   narrow and wide. Read only the concept sections the code actually touches.
2. Confirm each problem against the concept text before reporting it.
3. Report one table, most important first:

   | Severity | Where | Before | After | Concept |
   | --- | --- | --- | --- | --- |
   | High | `button.tsx:14` | `transition: all 300ms` on hover | Instant hover, `transition: transform 100ms ease-out` for press only | Hover Restraint |

   - **Severity**: High means people will notice it or it breaks access (focus, hit areas, contrast, layout shift).
     Medium reads as unpolished. Low is a refinement.
   - **Where** is `file:line` or the component name.
   - **Before / After** are concrete values or code, not adjectives.
   - **Concept** names one concept, or two when they fix the same row together, linked to its demo URL from the
     index.
   - One component or file: at most 5 rows. A page or flow: at most 15. Merge repeats; drop Low rows first.
4. Anything that matters but no concept covers goes under **Outside the library** after the table, one line each.
5. End with one line offering to apply the fixes. Don't apply them unless asked.
