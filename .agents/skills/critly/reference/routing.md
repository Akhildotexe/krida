# /critly with no argument

Run `npx critly status --json`, then show a menu of at most four lines, picked from the project's state and the
installed version's capabilities (see Capabilities in SKILL.md). Never run anything until the user chooses, and never
suggest a command the installed version can't do.

| State | Suggest first |
| --- | --- |
| `project: "absent"` | `/critly init` to save how the product should feel (and set up previews where supported) |
| Studio available but not running | `/critly studio` to open the gallery |
| Comments waiting (`critly_inbox_list` available and non-empty) | `/critly comments` with the count waiting |
| Otherwise | `/critly review <file>`, `/critly audit`, `/critly design <screen>` |

Always end with: "Or just describe what you want to change."
