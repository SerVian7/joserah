# app-core: R&D summary

Branch `app-core` of the plugin repo, tip `cba02ed`, 2026-11-11 to 2026-12-09. Written before the branch is deleted.
Note: app-core is not Joserah Next. Next is a separate repository.

## What it held

The first local app and server for the plugin: a small TypeScript server (chat, topics, jobs, a page index, a link and
news shelf, a screen and PC-control tool, approvals, an own work engine) with a web UI, plus a small topic-routing
service. 490 commits not on `main` (428 plain, 62 merges); 434 files differ from `main`, +48,103 / -584 lines.

| Where | Files | Lines |
|---|---|---|
| `server/test/` | 188 | most of the weight (about 1,050 tests at the end) |
| `server/src/core/` | 69 | chat, decision, tools, accounting, work engine |
| `server/src/routes/` | 30 | HTTP API |
| `server/ui/` | 27 | web UI |
| `server/bin/`, other `server/` | 48 | scripts, docker, fixtures |
| `services/tau/` | 2 | local topic-routing model service |
| `docs/` (api, design, measurements, status) | 6 | records |
| plugin side (hooks, tools, templates, skills, tests) | 57 | the part that went to `main` |

Server alone: 362 files, +45,942 lines. Plugin side: 57 files, +1,143 / -481.

Commits by topic (plain commits, by subject prefix, approximate):

| Topic | Commits |
|---|---|
| Status and record updates (status, docs) | about 63 |
| UI (web app screens, styling) | about 30 |
| Chat and conversations (voice, exam, answers) | about 32 |
| Screen and PC control tools | 24 |
| Core (decision, accounting, limits, tools, work engine) | about 30 |
| Summaries, news, find, materials, links, feed | about 28 |
| Config, character, plan, app, misc | about 30 |
| Plugin-side improvements (hooks, crew, tracker, tests) | 23 |
| Merges | 62 |

## What moved to main in 0.26.0

By a file-level port (not a merge, not cherry-picks), 58 files plus one README hunk:

- Session brief: newest open tasks first, stale ones marked, learnings by date, principles file injected, brief code
  in its own module.
- Tracker link and Stop hook: no standing "end with the link"; the Stop hook that blocked long replies removed.
- Crew on by default (no `crew` key means on; `"crew": false` turns it off).
- One planning rule: Lead opens the Architect; the Architect plans and stops. Merged with main's
  "talking about a topic is not a work order".
- Tracker counts workers launched in the foreground, resumed by message or nested.
- Redaction no longer masks a lowercase file or job slug.
- Quiet test infrastructure: no console windows during a test run, one shared headless browser stopped by exact pid.
- Then, in the same release: cheaper default models (Builder on Sonnet, main session default Sonnet where the user
  chose none, Haiku only for short bounded jobs, Fable only by opt-in), agent-to-agent economy rules (English, few
  words, material by file path), Voice looks nothing up itself, running state survives compaction (principles file,
  handoff skill), and the jobs hook writes the job file when nobody did.

## What was dropped

- Everything under `server/` (the app), `services/tau/`, `docs/api.md`, `docs/design/`, and app status records.
- The work-event feed (one line per worker action), because only the app read it.
- The app's chat test set and its history.

## Main lessons

- Crew vs no crew, same three jobs on the same machine: the crew used 2.2x to 4.6x the tokens and 1.7x to 3.3x the
  wall time (measured once per cell, no variance). Hence cheaper default models and the token-economy rules.
- A chat release gate built on replayed real conversations judged by a model is noisy: the judge alone flips results
  between runs; yes/no questions with three votes were steadier than one verdict. Scores moved with run-to-run noise
  more than with the changes under test. Pinning the decision model removed little; the voice model is the noisy part.
- A proxy in front of the model API passed the cached-token field through as zero, so prompt caching could not be
  confirmed through it. A short prompt is also under any cache minimum.
- A small local routing model (4B, about 9 GB of GPU) chose a topic 18 of 18 on plainly worded test messages at a
  median of 313 ms; it was later replaced by a Haiku call, which needs no GPU. The test said nothing about vague or
  two-topic messages.
- Cheap model for decisions, mid model for short answers, big model only when work is handed on, worked and was cheap.
  A first line may only say what the server is really doing.
- A tool that asks for the owner's yes should keep one card per message, not one per step.
- Stale hand-written rules drifted from code; tests that read the texts and compare them to defaults fixed that.
- Never keep private chat text or addresses in tracked test fixtures of a public repository.

## Recover

The branch was deleted after this summary on the owner's word (2026-12-09); no backup was kept in this repository. Its R&D notes (measurements) were copied to the separate Joserah Next repository.
