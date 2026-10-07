# /critly doctor

Run `npx critly doctor --json` and report its checks as a short list, failures first, each with its fix. Each check
is `pass`, `fail` or `unavailable` (not in the installed version; not a failure). Report only what the command
returned. Anything you were asked about that it did not check, report as NOT RUN, for example:

- MCP connection: if `critly_*` tools are not in your tool list, say "MCP: not connected or not available in this
  version". Only print a setup snippet if the doctor output includes one.
- Skill version vs CLI version: NOT RUN unless the output includes both.

Report drift; don't repair it as a side effect. Offer each fix and apply only what the user accepts.
