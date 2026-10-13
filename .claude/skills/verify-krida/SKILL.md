---
name: verify-krida
description: "Drive Krida (the streaming web app in this repo) in a real browser to prove a change works: start it on a throwaway local backend with seeded QA profiles, use the changed screen like a person would, capture an accessibility snapshot and a screenshot, and run the regression gate that proves nothing else changed. Use before saying any change to Krida is done, after a refactor or move, and when a screen looks wrong."
---

This skill lives in `.agents/skills/verify-krida/` so every agent finds the same copy. Read
`.agents/skills/verify-krida/SKILL.md` and follow it; its feature map is in `.agents/skills/verify-krida/features/`.
