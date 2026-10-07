# /critly rules

Rules are durable design decisions; feedback is what experiments taught.

- **Where they live:** rules in `.critly/rules.json` (committed), feedback in `.critly/local/feedback.json` (local).
  Both are `{ "schemaVersion": 1, "items": [...] }`. If a file has another `schemaVersion`, don't write to it; say so.
- **Show:** list active rules (scope, rule, reason) and recent feedback, newest first.
- **Record feedback:** when the user rejects something ("no purple handwriting for tutor text"), offer to save it with
  `npx critly feedback add "<text>" [--scope <scope>]`. The command goes through the running daemon when there is
  one and writes the file safely otherwise, so never edit `.critly/local/feedback.json` yourself.
- **Promote:** turning feedback into a rule needs Studio (Rules page) or the daemon API. Without it, write the
  proposed rule (wording, scope, reason) in chat and ask the user to promote it in Studio. Losing a comparison never
  becomes a rule on its own.
- **Edit or retire:** not supported by the installed version unless the status output says otherwise; say so.

Every design command reads active rules whose scope matches the work, and follows them.
