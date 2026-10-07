---
name: critly
description: 'Critly: design with AI from your running code. Use when building, polishing, reviewing or auditing UI, or when the user runs /critly. Covers the small details that make interfaces feel right: typography, color, spacing, alignment, hierarchy, density, layout shift, responsive, interaction states, focus, forms, menus, modals, toasts, empty and loading states, destructive actions, microcopy, motion, easings, sound, charts. Also use when the user says "make it feel better", "polish this", "something feels off", "review my UI", "audit the design", "fix the design", or asks about taste, whitespace, hierarchy, design tokens, dark mode or product feel.'
argument-hint: "[init | design <screen> | comments [#batch] | review <target> | audit [url|path] | rules | studio | doctor | pin <command>]"
allowed-tools:
  - Bash(npx critly *)
  - Bash(bunx critly *)
metadata:
  author: kausthubh-coder
  source: https://github.com/kausthubh-coder/critly
---

# Critly

Critly helps you design apps from their real running code. It has three parts: a library of design-engineering
concepts (in `reference/concepts/`), this skill, and Studio, a local gallery of the app where the user compares
designs and leaves comments while you build them as real code. Studio and the MCP tools arrive in stages; the
Capabilities section below says how to tell what the installed version can do. Origin and licenses: `NOTICE.md`.

## Setup

1. Run `npx critly status --json` once per session from the user's project. If the command fails, say so in one line
   and continue with only what needs no CLI: review, audit, and design work in the code.
2. If `.critly/intent.md` exists, read it before any design work. If `.critly/rules.json` exists, follow every active
   rule whose scope matches the work.
3. Load the reference for the command you are running, and only that one.

## Capabilities

Use only what the installed version reports. Treat anything `planned`, `unavailable` or missing from the status
output as unavailable: say so plainly, offer what works instead, and never describe results of steps you could not
run. When a check could not run, report it as NOT RUN, not as passed.

| Needs | Available when `status --json` shows |
| --- | --- |
| Review, audit, design work in the code, product feel | always |
| Preview route, screens and states in Studio | an app with `support: "supported"` and `studio: "running"` |
| Comments and design candidates (MCP tools) | the `critly_*` MCP tools are listed in your tools |

## Which values win

When choosing a value, use this order: the user's request and active rules, then the project's existing design
system (its tokens and scales), then the defaults in the concepts. Replace part of a project's system only when it
causes a real usability or consistency problem you can point to, and say which.

## How to design

- **Start from the feel.** Decide in one line who uses this, how often, and how it should feel (compact or
  comfortable, instant or animated, quiet or expressive) before choosing any value. See Product Feel in the concepts.
- **Reuse the system.** Use the project's existing components and tokens. Add a new value (size, color, radius,
  spacing, duration) only when nothing fits, and say why in one line.
- **Read before you apply.** Find the concepts that match the work in `reference/concepts/index.md`, then read their
  full text. Never apply a concept from its one-line summary.
- **Real states, real data.** Check every state a screen can be in (empty, loading, error, long text, many items),
  not just the resting one.

## Commands

| Command | What it does | Reference |
| --- | --- | --- |
| `init` | Set up Critly in this project, or start an empty project: feel questions, stack, screens and states | [init](reference/init.md) |
| `design <screen> [n]` | Make 1 to 3 design candidates as real code, each with a one-line idea | [design](reference/design.md) |
| `comments [#batch]` | Fetch the user's Studio comments, fix them, mark them addressed ("Address crit comments #12") | [comments](reference/comments.md) |
| `review <target>` | Review a component or page: one table of Severity, Where, Before, After, Concept | [review](reference/review.md) |
| `audit [url or path]` | Audit a whole app top-down: intent, system, composition, details; scorecard and fix plan | [audit](reference/audit.md) |
| `rules` | Show, promote, edit or retire design rules and feedback | [rules](reference/rules.md) |
| `studio` | Start Studio and open it next to this thread | [studio](reference/studio.md) |
| `doctor` | Check setup: CLI, MCP connection, preview route, stale states, skill version | [doctor](reference/doctor.md) |
| `pin <command>` | Create a standalone shortcut such as `/audit` for a command used often | below |

## Routing

- **No argument:** read [routing](reference/routing.md) and show its short menu. Never run a command on your own.
- **A command, named or clearly implied** ("audit this app", "address crit comments #3"): load its reference and
  follow it. If two commands fit, ask once.
- **Ordinary UI work without a command:** follow "How to design" above with the concepts. When you are done, name the
  concepts you applied in one line.
- **Pin:** only for commands in the table above. Use the skills folder of the client you are running in
  (`.claude/skills/` for Claude Code, `.agents/skills/` for Codex and others). If `<command>/SKILL.md` already exists
  there and is not a Critly pin, stop and tell the user; never overwrite another skill. Write:

  ```
  ---
  name: <command>
  description: Shortcut for /critly <command>. <the command's one-line description from the table>
  critly-pin: true
  ---
  Run the critly skill's `<command>` command with these arguments: $ARGUMENTS
  ```

  Unpin removes the folder only if its SKILL.md still has `critly-pin: true` and is otherwise unchanged.

## Principles

- Details that nobody notices still compound. Correct defaults on radius, spacing, easing and contrast are what make
  an interface feel finished.
- Consistency beats novelty. Reuse the same few easings, one spacing scale, the same radius ratios and one shadow
  recipe.
- Space and tone before decoration. Group with whitespace before borders; quiet secondary content before making the
  primary thing louder.
- Motion has to earn its place. Frequent interactions are instant; rare or spatial ones can animate. Reduce motion,
  don't remove meaning.
- Every control has more than one face: hover, pressed, focus, disabled, loading, empty.
- The concept references use Tailwind v4 in code samples. Check the project's styling setup and translate as needed.
