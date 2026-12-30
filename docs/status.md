---
title: Joserah — status
type: status
---

# Joserah — status

Last change: 0da974e · 2026-12-30 15:59 TR · antigravity: close terminal recursive search gaps across cwd, cd, subshells, and wrappers; not released yet

- Released: 0.30.8 on main, 1149 tests (`node --test tests/*.test.js`): 1142 pass, 0 fail, 7 skipped (one unrelated flaky test seen once in three runs: connect-wiring "registerSession from several processes at once loses no session"); the pilot skill is generic and the pilot drives every screen itself, the decision model is an opt-in beta behind `pilot.decisionModel` in `.joserah/config.json`, prompt version 41 unchanged. Before: 0.30.7 on main, 1149 tests (`node --test tests/*.test.js`): 1142 pass, 0 fail, 7 skipped; state-from-reading and promise-recorded lines, prompt version 41 (templates/AGENTS.md 16968 bytes). Before: 0.30.6 on main, 1147 tests (`node --test tests/*.test.js`): 1140 pass, 0 fail, 7 skipped; the wording 0.30.0-0.30.5 cut only to fit the test byte cap is back (templates/AGENTS.md 16700 bytes, test cap 17500), prompt version 40. Before: 0.30.5 on main, 1109 tests (`node --test tests/*.test.js`): 1102 pass, 0 fail, 7 skipped; skills/pilot is on main and Sentry only points to it, prompt version 39 (templates/AGENTS.md 15597 of 15600 bytes). Before: 0.30.4 on main, 1105 tests (`node --test tests/*.test.js`): 1098 pass, 0 fail, 7 skipped; thirteen repeated-failure lines placed (AGENTS.md, Sentry screen rules, onepw-secrets), prompt version 38; skills/pilot is not on main yet, so the pilot lines live in templates/crew/sentry.md. Before: 0.30.3 on main, 1098 tests (`node --test tests/*.test.js`): 1091 pass, 0 fail, 7 skipped; routine steps are the exception to unasked actions, replies are short and everyday, a single "." when nothing needs the owner, prompt version 37. Before: 0.30.2 on main, 1093 tests (`node --test tests/*.test.js`): 1086 pass, 0 fail, 7 skipped (3 Windows-only, 4 need Edge/Chrome at their Windows paths); unasked actions are proposed first, prompt version 36. Before: 0.30.1 on main, 1090 tests: 1083 pass, 0 fail, 7 skipped; the crew is sized to the job, prompt version 35. Before: 0.30.0 on main, 1085 tests: 1078 pass, 0 fail, 7 skipped (3 Windows-only, 4 need Edge/Chrome at their Windows paths). The briefing is fitted, not cut (budget 9,400), recent corrections reach the next session, the Voice role reads records itself, feedback issues #2-#14 answered. Before: 0.29.1 on main, 1063 tests (`node --test tests/*.test.js`): 1056 pass, 0 fail, 7 skipped (3 Windows-only, 4 need Edge/Chrome at their Windows paths). 0.29.0 shipped with 7 failing on Linux; fixed in 0.29.1. Earlier: 0.29.0, 1063 tests.
- Ready, not merged: 0.25.0 on branch `feat/swe-records` (from main 0.24.0), 1020 tests: 1017 pass, the same 3 doctor tests fail (also on 75815c3, main). The sweep reads a content ledger (`tools/sweep-scope.js`) and makes records ([CHANGELOG.md](../CHANGELOG.md)).
- Installed: this machine via the skills-dir junction; other machines are updated by the owner (pull, `/joserah:update`, `/reload-plugins`).
- What changed, per release: [CHANGELOG.md](../CHANGELOG.md).
- Open: getSecret's terminal-prompt branch is untested (no TTY in the suite); memory `claims.js` lacks the workspace tool's calculation-vs-measurement and conflict checks.

## Changes since 0.17.0

- 0.17.1 (prompt v20): whatever is left for the owner is an owner-waiting row on the Daily Tracker at once.
- 0.17.2 (prompt v21): optional `sharedMemoryAutoPush` config key; off by default.
- 0.17.3 (prompt v22): one job per Tracker row; `tools/tracker.js` refuses duplicate titles.
- 0.17.4 (prompt v23): Daily Tracker as handoff; explicit row states; a new day opens a new one.
- 0.17.5 (prompt v24): decision pages stand on their own; no recommendation for its own sake; agent-working row added in the same turn.
- 0.17.4 (prompt v24): Daily Tracker as handoff; explicit row states; a new day opens a new one.
- 0.17.5 (prompt v24): decision pages stand on their own; no recommendation for its own sake; agent-working row added in the same turn.

## Crew comparison (2026-10-05)

Six runs, same model and prompts, crew off vs on; details and caveats: [measurements/2026-10-05-crew-compare.md](measurements/2026-10-05-crew-compare.md). The owner decides from these whether crew stays the default.

- [measurement] crew off, job 1 (research + report page) -> 73.5 s wall · 1 session · input 16 · output 7119 · cache read 345227 · cache write 43135 · total 395497 tokens
  condition: Claude Code 2.1.289 · main claude-opus-5-5 effort high · crew off (`"crew": {"enabled": false}`, no crew definitions) · Windows 11 Pro 10.0.26200 headless print mode · scratch synthetic workspace · Daily Tracker off · no MCP, no web, no Artifact tools
  date: 2026-10-05 09:55:55Z–09:57:08Z · by: Builder · source: the j1-off folder run
- [measurement] crew off, job 2 (multi-file code change with tests) -> 65.4 s wall · 1 session · input 18 · output 4814 · cache read 318624 · cache write 30156 · total 353612 tokens
  condition: Claude Code 2.1.289 · main claude-opus-5-5 effort high · crew off (`"crew": {"enabled": false}`, no crew definitions) · Windows 11 Pro 10.0.26200 headless print mode · scratch synthetic workspace · Daily Tracker off · no MCP, no web, no Artifact tools
  date: 2026-10-05 09:57:09Z–09:58:15Z · by: Builder · source: the j2-off folder run
- [measurement] crew off, job 3 (status sweep, four projects) -> 31.1 s wall · 1 session · input 8 · output 1538 · cache read 115361 · cache write 24078 · total 140985 tokens
  condition: Claude Code 2.1.289 · main claude-opus-5-5 effort high · crew off (`"crew": {"enabled": false}`, no crew definitions) · Windows 11 Pro 10.0.26200 headless print mode · scratch synthetic workspace · Daily Tracker off · no MCP, no web, no Artifact tools
  date: 2026-10-05 09:58:16Z–09:58:47Z · by: Builder · source: the j3-off folder run
- [measurement] crew on, job 1 (research + report page) -> 121.5 s wall · 3 sessions (main, lead, scout) · input 54 · output 16482 · cache read 735455 · cache write 115232 · total 867223 tokens
  condition: Claude Code 2.1.289 · main claude-opus-5-5 effort high · crew on, default definitions (lead opus/medium, scout sonnet/medium used) · Windows 11 Pro 10.0.26200 headless print mode · scratch synthetic workspace · Daily Tracker off · no MCP, no web, no Artifact tools
  date: 2026-10-05 09:58:54Z–10:00:56Z · by: Builder · source: the j1-on folder run
- [measurement] crew on, job 2 (multi-file code change with tests) -> 147.3 s wall · 3 sessions (main, lead, builder) · input 48 · output 14220 · cache read 759761 · cache write 105633 · total 879662 tokens
  condition: Claude Code 2.1.289 · main claude-opus-5-5 effort high · crew on, default definitions (lead opus/medium, builder opus/high used) · Windows 11 Pro 10.0.26200 headless print mode · scratch synthetic workspace · Daily Tracker off · no MCP, no web, no Artifact tools
  date: 2026-10-05 10:00:57Z–10:03:24Z · by: Builder · source: the j2-on folder run
- [measurement] crew on, job 3 (status sweep, four projects) -> 102.2 s wall · 3 sessions (main, lead, scout) · input 36 · output 9452 · cache read 536527 · cache write 98847 · total 644862 tokens
  condition: Claude Code 2.1.289 · main claude-opus-5-5 effort high · crew on, default definitions (lead opus/medium, scout sonnet/medium used) · Windows 11 Pro 10.0.26200 headless print mode · scratch synthetic workspace · Daily Tracker off · no MCP, no web, no Artifact tools
  date: 2026-10-05 10:03:27Z–10:05:09Z · by: Builder · source: the j3-on folder run

## Decisions

- [decision] crew default models -> Voice `sonnet` (main session, only where the user chose none), Lead `opus`, Architect `opus`, Builder `sonnet`, Scout `sonnet`, Sentry `haiku`; one default, no levels
  date: 2026-12-09
  by: owner
  source: owner, 2026-12-09; CHANGELOG.md Unreleased
- ~~[decision] Haiku -> only short, bounded jobs (Sentry, including screen and KVM driving); a Haiku role carries `autoCompactWindow: 100000`~~ (screen and KVM driving superseded 2026-12-14 by the line below)
  date: 2026-12-09
  by: owner
  source: owner, 2026-12-09; CHANGELOG.md Unreleased
- [decision] Haiku -> only short, bounded jobs (Sentry: watch duty, and the light driver only in pilot's no-API fallback); a Haiku role carries `autoCompactWindow: 100000`. Screen and KVM work goes through the pilot skill
  date: 2026-12-14
  by: owner
- [decision] Fable -> out of the product: no default, no offer, no instruction names it; the best model is Opus 5.6
  date: 2026-12-27
  by: owner
  source: owner, 2026-12-27.
- [decision] Antigravity native dual-harness wiring -> `.antigravity-plugin/plugin.json` + root `hooks.json` + `hooks/antigravity.js` protojson adapter beside untouched Claude Code manifests, workspace `.agents/{plugins,skills}.json`, and `antigravityCrew` Gemini model map (`lead`: `Gemini Neon (High)`, `architect`: `Gemini Carbon (High)`, `builder`: `Gemini Helium (High)`, `scout`: `Gemini Helium (Medium)`, `sentry`: `Gemini Helium (Medium)`; Claude/Haiku models blocked in Antigravity; `EnableMCPTools: false` on Lead and all workers except `pilot`)
  date: 2026-12-30
  by: owner
  source: owner, 2026-12-30.
- [decision] order of stages -> questions, research, plan, design, code plan, code, trial, release; Lead's approval is a step of its own after each from research to trial
  date: 2026-12-27
  by: owner
  source: owner, 2026-12-27; skills/orchestrate/SKILL.md, "The order of stages"
- ~~[decision] Fable -> never in the shipped default and never picked by detection; only a user's own `crew` config line starts it~~ superseded: out of the product (2026-12-27)
  date: 2026-12-09
  by: owner
  source: owner, 2026-12-09; CHANGELOG.md Unreleased
- [decision] agents hand work over by file path and talk to each other in English, complete, in the fewest words
  date: 2026-12-09
  by: owner
  source: owner, 2026-12-09; CHANGELOG.md Unreleased
- ~~[decision] work events (`_work/<job>.jsonl`) stay on app-core, off main -> only the app reads them~~
  superseded: work events are not part of the plugin; the app branch that read them is retired (owner, 2026-12-09)
  date: 2026-12-09
  by: owner
  source: owner, 2026-12-09
- [decision] the Tracker link is not requested at the end of every reply; the long-reply Stop hook and the `replyLink` key are removed; the crew is on unless `"crew": false`
  date: 2026-12-09
  by: owner
  source: owner, 2026-12-09; CHANGELOG.md Unreleased

- [decision] The sweep's scope is a list by content, not a date: `tools/sweep-scope.js` against `.joserah/desk/sweep-ledger.json`; the first run is seeded from the last sweep's own commit -> in force from 0.25.0
  date: 2026-11-26
  by: owner
  source: CHANGELOG.md 0.25.0
- [decision] The sweep makes and keeps records (aliases, about, optional free kind), no fixed categories, splits a record when a named part has grown -> in force from 0.25.0
  date: 2026-11-26
  by: owner
  source: CHANGELOG.md 0.25.0

- ~~[decision] Joserah local server -> thin Hono/TypeScript server inside the plugin, beside the terminal plugin, driving the user's own Claude Code; Docker self-contained (no host folders) or native; access local/tailnet/internet by setting; OpenRouter later~~
  date: 2026-10-05
  by: owner
  source: owner, 2026-10-05
  superseded: the server, its app and its Docker image left the plugin (owner, 2026-12-09); main is a client-agnostic plugin

- [decision] Everything left for the owner is a Daily Tracker row at once, never only in chat -> in force since 0.17.1
  date: 2026-10-01
  by: owner
  source: CHANGELOG.md 0.17.1
- [decision] A shared-memory push waits for the owner's yes unless `sharedMemoryAutoPush` is true in config -> in force since 0.17.2
  date: 2026-10-01
  by: owner
  source: CHANGELOG.md 0.17.2
- [decision] A Tracker row is one job: no summary row that repeats other rows, no separate jobs merged into one row, an update changes the existing row -> in force since 0.17.3; the updater refuses two rows with the same title (case and outer spaces ignored)
  date: 2026-10-01
  by: owner
  source: CHANGELOG.md 0.17.3

## R&D: the old Tracker generator (tools/tracker.js, retired 2026-10-13)
- Tried: one 1,065-line tool rendering HTML (CSS and a 135-line template inside it) from rows.json, with the layout rules held in a 1,500-word prompt section; cost: every row change was a long CLI call, and rules contradicted as they piled up (stale running rows, id-titled lines, loose rows, doubled dates).
- Learned: pair hook entries to jobs by the launch's own id, never by text or order; keep the model's data (job files) apart from the hooks' (agent state); layout belongs in a static page and a checker, not a prompt.
- Kept in git history: the generator, its 1,900-line test file and the crew-strip hook code (before commit "jobs hook").
