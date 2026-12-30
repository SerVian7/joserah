---
title: Joserah — status
type: status
---

# Joserah — status

Last change: 9546be6 · 2026-12-30 16:45 TR · a check stops personal content before a commit or a push; not released yet

- Released: 0.30.11. What changed, per release: [CHANGELOG.md](../CHANGELOG.md).
- On main, not released: the Antigravity guard's search and directory rules, the public-content check, the rule for repositories others can read (prompt version 45).
- Open: getSecret's terminal-prompt branch is untested (no TTY in the suite); memory `claims.js` lacks the workspace tool's calculation-vs-measurement and conflict checks.
- Crew on against crew off, six runs: [measurements/2026-10-05-crew-compare.md](measurements/2026-10-05-crew-compare.md).

## Decisions in force

- [decision] this repository -> readable by everyone: only the project's current decisions, each with its date and "owner"; no quoted words, no names, no private facts, no pointer to a chat or a private record; `tools/public-check.js` stops a commit or push that carries them
  date: 2026-12-30 · by: owner
- [decision] Antigravity -> native wiring beside the untouched Claude Code manifests: `.antigravity-plugin/plugin.json`, root `hooks.json`, `hooks/antigravity.js`, workspace `.agents/{plugins,skills}.json`, and the `antigravityCrew` Gemini model map; Claude models are blocked there; `EnableMCPTools: false` on every role except `pilot`
  date: 2026-12-30 · by: owner
- [decision] order of stages -> questions, research, plan, design, code plan, code, trial, release; Lead's approval is a step of its own after each from research to trial (`skills/orchestrate/SKILL.md`, "The order of stages")
  date: 2026-12-27 · by: owner
- [decision] Fable -> out of the product: no default, no offer, no instruction names it; the best model is Opus 5.6
  date: 2026-12-27 · by: owner
- [decision] Haiku -> only short, bounded jobs (Sentry: watch duty, and the light driver only in pilot's no-API fallback); a Haiku role carries `autoCompactWindow: 100000`; screen and KVM work goes through the pilot skill
  date: 2026-12-14 · by: owner
- [decision] crew default models -> Voice `sonnet` (main session, only where the user chose none), Lead `opus`, Architect `opus`, Builder `sonnet`, Scout `sonnet`, Sentry `haiku`; one default, no levels
  date: 2026-12-09 · by: owner
- [decision] agents hand work over by file path and talk to each other in English, complete, in the fewest words
  date: 2026-12-09 · by: owner
- [decision] the Tracker link is not requested at the end of every reply; the crew is on unless `"crew": false`
  date: 2026-12-09 · by: owner
- [decision] main -> a client-agnostic plugin; the server, its app and its Docker image are not part of it
  date: 2026-12-09 · by: owner
- [decision] the sweep's scope -> a list by content, not a date: `tools/sweep-scope.js` against `.joserah/desk/sweep-ledger.json`; the first run is seeded from the last sweep's own commit
  date: 2026-11-26 · by: owner
- [decision] the sweep makes and keeps records (aliases, about, optional free kind), no fixed categories, and splits a record when a named part has grown
  date: 2026-11-26 · by: owner
- [decision] everything left for the owner is a Daily Tracker job at once, never only in chat; one job is one file
  date: 2026-10-01 · by: owner
- [decision] a shared-memory push waits for the owner's yes unless `sharedMemoryAutoPush` is true in config
  date: 2026-10-01 · by: owner

## R&D: the old Tracker generator (tools/tracker.js, retired 2026-10-13)
- Tried: one 1,065-line tool rendering HTML (CSS and a 135-line template inside it) from rows.json, with the layout rules held in a 1,500-word prompt section; cost: every row change was a long CLI call, and rules contradicted as they piled up (stale running rows, id-titled lines, loose rows, doubled dates).
- Learned: pair hook entries to jobs by the launch's own id, never by text or order; keep the model's data (job files) apart from the hooks' (agent state); layout belongs in a static page and a checker, not a prompt.
- Kept in git history: the generator, its 1,900-line test file and the crew-strip hook code (before commit "jobs hook").
