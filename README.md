<img src="assets/logo.png" alt="Joserah" width="120">

**A memory for your AI assistant, made of files you own.**

*Pronounced "Yosera."*

Your assistant forgets you between sessions. Joserah is the folder that remembers: a daily journal,
your open work, the people around it, the rules you have taught the assistant, and a vault for your
passwords. It is plain markdown on your disk, in your language. No database, no account, no lock-in.

Joserah is a plugin that works with any AI assistant.

- **In any assistant that reads `AGENTS.md`:** a workspace of plain files and a root `AGENTS.md`
  (with `JOSERAH-ROLE.md` and `.joserah/directives.md`) that gives the assistant the same standing
  instructions everywhere. The Node tools in `tools/` run from a terminal, and every skill is a
  markdown file in `skills/` that you can point the assistant at by name.
- **In Claude Code, on top of that:** hooks that run by themselves (session briefing, capture, vault
  guard), the `/joserah:*` skills as slash commands, the crew, the Daily Tracker and Joserah Connect.

## Install

Open your assistant in the folder where you want your memory, and paste one of these:

```
Install Joserah from https://github.com/SerVian7/joserah and set it up for me.
Joserah'ı şuradan kur: https://github.com/SerVian7/joserah
```

Setup clones the repository (to `~/joserah`, on Windows `%USERPROFILE%\joserah`), works out which
assistant it is running in (`node tools/detect-harness.js` prints what it found), and sets Joserah up
for it. Then it asks up to four short questions: where the memory goes, your name, a name for the
assistant if you want one, and your language. It creates the workspace with `tools/scaffold.js` and
checks it with `tools/doctor.js`. You need Node.js 18 or newer.

**Claude Code.** Setup links the clone as `~/.claude/skills/joserah`, which Claude Code loads in every
session. Restart Claude Code once afterwards. To make the link by hand, with `<clone>` as the absolute path:

```
Windows (cmd):         mklink /J "%USERPROFILE%\.claude\skills\joserah" "<clone>"
Windows (PowerShell):  New-Item -ItemType Junction -Path "$env:USERPROFILE\.claude\skills\joserah" -Target "<clone>"
macOS / Linux:         mkdir -p ~/.claude/skills && ln -s "<clone>" ~/.claude/skills/joserah
```

On Windows you also need [Git for Windows](https://git-scm.com/download/win): the hooks run in its
`bash`, and without it they never fire.

**Antigravity and other assistants.** Nothing is linked. Most read a root `AGENTS.md`, so your files
and the standing instructions work as they are. For Antigravity, setup also writes an always-on rule
(`.agents/rules/joserah.md`) that brings in the role and the directives. What does not run there: the
session briefing, the capture hook, the vault guard and the `/joserah:*` commands. The assistant opens
your tasks and today's journal itself, writes captures by hand, and runs any step you ask for by name
from the clone's `skills/` folder.

## What you get

**Plain files.** Journal, tasks, people, projects and learnings under `.joserah/`. Say "remind me" or
"add to my todos" and the note is captured with a timestamp, then moved to your tasks, a project or a
person. Something you did or decided today goes into the journal. A correction ("from now on…")
becomes a one-line rule in `.joserah/learned.md` that every later session reads.

**A vault.** Passwords and tokens live in `keys/secrets.json`, read only through
`.joserah/tools/secret.js`. Notes carry a secret's name (`acme.router.password`), never its value, and
the assistant uses a value only inside a command, `$(node .joserah/tools/secret.js <name>)`. To save
one, `secret.js --set <name>` opens a small window on your screen where you type it, so the assistant
never sees it; over SSH it asks in your terminal and shows nothing as you type. `--index` writes the
list of names, `--import` brings in an old vault or `.env` file, `--remove <name>` deletes a name, and
`secret-scan.js --extract` moves a password found in a note into the vault.

**Numbers that keep their source.** A fact that decisions rest on is a claim line,
`- [measurement|calculation|decision|estimate] <subject> -> <value>`, with its conditions, date and
source underneath. A number without a source carries no weight; a refuted claim is struck through,
never deleted.

### Claude Code only

**A briefing that is never cut.** Each session opens knowing the date, your open tasks, today's journal
and your newest learnings. The briefing is split over two hook commands, each under 8,000 characters,
and the standing files arrive through `CLAUDE.md` imports. A `[cut]` line says what was left out.
Reminders to back up, sweep or update come at most once a day.

**A Daily Tracker.** A small page of your day, drawn from job files in `.joserah/desk/jobs/`: what is
running, what waits on you, what is done, what is planned. The hooks write who is working. The
assistant gives you its link when you ask. `"dailyTracker": false` in `.joserah/config.json` turns it off.

**Joserah Connect.** An MCP server that lets your assistant message and send files to an assistant on
another machine, peer to peer and encrypted, with no central server. The receiving owner approves
every pairing, and receiving a message never starts a session.

**Config keys** in `.joserah/config.json`: `"crew": false` (below), `"dailyTracker": false`,
`"sharedMemoryAutoPush": true` (shared-memory pushes without asking, default off),
`research.trustedSources` (the shops price research may use) and `"pilot": {"decisionModel": true}`
(beta: lets the pilot hand fast visual screen loops to a decision model; off when absent, the pilot
then drives every screen itself).

## The crew

Claude Code only, on by default. The main session only talks to you. The work goes to **Lead**, who
briefs **Architect** (plans), **Builder** (code), **Scout** (research and reports) and **Sentry**
(watching, short jobs, screen and KVM driving) and keeps the Ledger. Switch it off with
`"crew": false`; nothing else changes.

| Role | Model | Notes |
|---|---|---|
| Main session | `sonnet` | `ANTHROPIC_DEFAULT_MODEL` in the workspace's `.claude/settings.json`, written only where you chose no model yourself |
| Lead, Architect | `opus` | Both preload the `orchestrate` skill |
| Builder, Scout | `sonnet` | |
| Sentry | `haiku` | Short, bounded jobs only; compacted at a 100k-token window |

Builder, Scout and Sentry start without `CLAUDE.md`; the session-start hook gives them your
directives and a digest of the hard rules. Override a role with
`"crew": { "<role>": { "model": "...", "effort": "..." } }`; your block is kept on update. **Fable is
never on by default**, because it bills paid usage credits. To run the Architect on it, set
`"crew": { "architect": { "model": "fable" } }` and run `/joserah:update`.

## Shared memory

A *Joserah Memory* is a team's shared memory in its own git repository: plain records, a few tools and
an `AGENTS.md` that any assistant can follow, with or without Joserah. Create one by saying "set up a
shared memory for <company>" (`scaffold.js --kind memory`). Join one by saying "this repo is our shared
memory: <url>", which clones it into `.joserah/shared/<name>/`. Each member writes only in
`members/<name>/`, `inbox/` and `questions/`; a question for a colleague is a file addressed to them.
`sync.js --push` shows what leaves your machine, then pushes; it waits for you only on a deletion or a
file outside your own folder, `inbox/` and `questions/`. One person, the sweeper, merges the inbox into
`knowledge/`, so commits never collide. Nothing personal and no password goes in. The briefing shows,
for each memory, whether it is up to date, whether a sweep is due, and your open items there. Anyone
with git and Node can use the memory without Joserah.

## Skills

Slash commands in Claude Code; elsewhere, ask for the skill by name.

| | |
|---|---|
| `/joserah:setup` | Create a workspace, or join or create a shared memory |
| `/joserah:import` | Bring in existing notes, exports and piles of documents, copied verbatim into `imports/` |
| `/joserah:project` | Start a larger piece of work: a plan first, then a project folder |
| `/joserah:doctor` | Check that a workspace is healthy and repair it |
| `/joserah:update` | Bring Joserah and the workspace up to date |
| `/joserah:backup` | Save the workspace as a ZIP, or mirror it to a private git repository (it asks before your notes leave the machine) |
| `/joserah:sweep` | Tidy the notes and turn their numbers into sourced claim lines |
| `/joserah:correspondence` | Mail in and out: who it may go to, what a counterparty's message is worth, and the template it is sent in |
| `/joserah:orchestrate` | Hand work to background agents, brief them, check what comes back |
| `/joserah:handoff` | End a session with a note the next one can continue from without re-deciding anything |
| `/joserah:feedback` | Send the developer an anonymised note when Joserah itself misbehaves |
| `/joserah:pilot` | Screen work on an interface no API reaches: the supervising agent drives the screen itself; a fast decision model is an opt-in beta, off by default (`pilot.decisionModel`) |
| `/joserah:joserah-connect` | Pair with an assistant on another machine, send and read messages and files |
| `/joserah:onepw-install`, `onepw-add-key`, `onepw-research`, `onepw-secrets` | Team SSH keys and secrets in a shared 1Password vault, never printed |

## Layout

```
<workspace>/
├── AGENTS.md · CLAUDE.md · JOSERAH-ROLE.md   standing instructions (plugin-owned)
├── projects/     your own work, each with its own git history
├── imports/      source material, verbatim, left out of repository backups
├── keys/         the vault
└── .joserah/     config.json · directives.md (your own rules) · learned.md · vault-index.md
                  desk/ (journal, tasks, inbox) · knowledge/ (people, wiki) · personal/ · tools/
```

Any folder with a `.joserah/config.json` is a workspace. The hooks stay quiet everywhere else, so one
install serves as many workspaces as you like. Rules that apply only to one workspace go in its
`.joserah/directives.md`, which no update touches.

## Upgrading

Run `/joserah:update`. Release notes: [CHANGELOG.md](CHANGELOG.md).

It pulls the clone and brings the workspace's standing instructions and structure up to date. Then
run `/reload-plugins`; no restart is needed. The briefing tells you when there are new commits upstream.

## Developing Joserah

Run the suite with `node --test tests/*.test.js`. Every release bumps the plugin version in
`.claude-plugin/plugin.json` and in both places in `marketplace.json`, and adds a section to
`CHANGELOG.md`. Any change to `templates/AGENTS.md` also bumps its `prompt-version` line. The rest,
including the rule against personal data, is in [CONTRIBUTING.md](CONTRIBUTING.md).

## Licence

MIT for the code. The Joserah name and logo are not part of that grant.
