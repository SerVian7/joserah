#!/usr/bin/env node
/**
 * SessionStart hook, first command: the standing layers. Silent unless the
 * working directory is inside a Joserah workspace. Injects the role file, who
 * this workspace belongs to and who the assistant is in it, the owner's
 * character overlay, and the owner's own standing rules.
 *
 * The same script also runs at SubagentStart, so an agent spawned by the Agent
 * tool stands in the same workspace the main session does. Only the envelope
 * differs: the contract wants the literal of the FIRING event, so the event
 * comes from argv, not from stdin — a hook that reads its piped JSON can wait
 * on an `end` that never arrives on Windows and hang every spawn. Exit code 2
 * blocks the spawn, so every path here exits 0.
 *
 * What is true only of this moment — date, open tasks, today's journal,
 * learnings, backup staleness, update lines — is the second command,
 * hooks/session-brief.js. Two commands, two budgets: see MAX_HOOK_CHARS.
 *
 * This file reads nothing outside the workspace. A path resolved against the
 * plugin's own install directory is forbidden here, and tests/hooks.test.js
 * guards it by grepping this file for the module-directory global — which is
 * why that global is not spelled out anywhere in this comment. A
 * plugin-relative read is what once let a missing templates/ tree silently
 * inject boilerplate as if it were the owner's rules.
 */
'use strict';
const fs = require('fs');
const path = require('path');
// Closed set on purpose: argv is not an event name, it only selects one.
const EVENT = process.argv[2] === 'subagent' ? 'SubagentStart' : 'SessionStart';
const { findWorkspace, readConfig } = require('./lib/workspace');
const { roleBlock, directivesBlock, agentOverlayBody, withinBudget, fitItems, layersViaClaudeMd, MAX_HOOK_CHARS } = require('./lib/standing-context');
const { identityLines, crewOn, principlesBlock } = require('./lib/brief-parts');

const ROOT = findWorkspace(process.cwd());
if (!ROOT) process.exit(0);

const cfg = readConfig(ROOT) || {};
// 0.13.4: a subagent is a worker, not a second main session. It keeps the
// facts it works in — name, owner, language, trust, the owner's layers — and
// loses what only the conversation with the owner needs: the greeting and the
// signature. Never told it was a worker, it read a workspace rule such as
// "Default: delegate" as its own and delegated again.
const WORKER = EVENT === 'SubagentStart';

// Context arrives in layers, and the order is deliberate — it is how the
// model weighs what it reads. Each one is more specific than the one above it,
// and the last is true only of this moment:
//   1. AGENTS.md   the system prompt: the same in every workspace, never varies.
//   2. role block   JOSERAH-ROLE.md — who you are talking to, from the
//                   workspace's `kind`. Supplements AGENTS.md, so it is read
//                   directly after it.
//   3. this block   what is TRUE of this workspace: who it belongs to, who you
//                   are in it, what language, what you may touch.
//   4. agent block  the owner's overlay on the assistant's default character
//                   — empty unless the owner wrote to it.
//   5. directives   .joserah/directives.md — the owner's own standing rules,
//                   which win over AGENTS.md and over everything above them,
//                   so they are the last standing layer and are read last.
//   6. next block   what happens to be true RIGHT NOW: the date, open tasks,
//                   today's journal — computed per session, true of no other.
// Identity belongs in layer 3 and is injected, never left to AGENTS.md to be
// read: a file the model may or may not open cannot override the name it
// already believes it has. On 2026-08-30 an assistant with
// `assistantName: "Yarkın"` on record still introduced itself as Claude.
// Layers 2 and 5 are injected for the same reason and were not always: until
// 0.7.0 AGENTS.md only *pointed* at those two files, and measuring real
// session transcripts showed that a pointed-at file is usually never opened —
// which meant a workspace's own rules were in force only in the sessions that
// happened to go and read them. Both files are the workspace's own, never the
// plugin's: one is written at scaffold time from the role template that
// matches `kind`, the other is the owner's and nothing here ever writes it.
// 2026-12-09 (owner approved, option a): a worker whose definition sets omitClaudeMd starts without
// CLAUDE.md, so nothing is imported for it: this hook gives it the role file and the directives itself,
// plus a short digest of AGENTS.md's hard rules. The agent type is in the payload on stdin; same
// idle-timer read as hooks/crew.js, because stdin is not always closed (a hang here would block every spawn).
function readStdin(idleMs = 1000) {
  return new Promise((resolve) => {
    let raw = '';
    let timer = setTimeout(() => resolve(raw), idleMs);
    const arm = () => { clearTimeout(timer); timer = setTimeout(() => resolve(raw), idleMs); };
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (c) => { raw += c; arm(); });
    process.stdin.on('end', () => { clearTimeout(timer); resolve(raw); });
    process.stdin.on('error', () => { clearTimeout(timer); resolve(''); });
  });
}
function omitsClaudeMd(type) {
  const role = typeof type === 'string' ? type.split(':').pop() : '';
  if (!/^[A-Za-z0-9_-]+$/.test(role)) return false;
  try {
    const def = fs.readFileSync(path.join(ROOT, '.claude', 'agents', role + '.md'), 'utf8').replace(/\r\n/g, '\n');
    return /^omitClaudeMd:\s*true\s*$/m.test((/^---\n([\s\S]*?)\n---/.exec(def) || [])[1] || '');
  } catch { return false; }
}
const WORKER_DIGEST = 'Hard rules (this worker starts without AGENTS.md): trust "guest" means stay inside this workspace folder, install nothing globally, stop or kill nothing; '
  + 'a secret goes into the vault (node .joserah/tools/secret.js --set <name>) and is used only embedded, never printed, never in a log, note or commit; '
  + 'never invent a fact, path, flag or number: "not found" beats a guess; '
  + 'nothing is deleted or overwritten, and no live system, router, server or service is changed, without the owner\'s yes; '
  + 'no personal data goes to an outside service, and mail goes only to recipients the owner named; '
  + 'commit messages are English and end with the signature line "<model> <effort> — Joserah <role>"; names and structure on disk are English; no output, no claim.\n\n';

(async () => {
let agentType;
if (WORKER) { try { agentType = JSON.parse(await readStdin()).agent_type; } catch { /* no payload: not an omitting worker */ } }
const omit = WORKER && omitsClaudeMd(agentType);

const who = identityLines(cfg, WORKER);
const CREW_ON = crewOn(cfg);
// In the order above. What is true of this workspace outranks what is true
// only of this moment, so it is read first and never buried under a date.
// Every block that reads a file is skipped whole when that file is missing,
// empty, or still the skeleton it shipped as — an empty heading would spend
// context saying nothing, and doctor is what reports a file that should exist
// and does not.
const parts = [];

// 0.13.3: a layer the workspace-root CLAUDE.md imports reaches the session
// through CLAUDE.md, whole and without this command's 10,000-character cliff,
// so it is not sent a second time here. Everything else stays: the identity
// block and the agent overlay are always this hook's, and a workspace with no
// stub, an owner-written CLAUDE.md that imports nothing, or a session started
// in a subfolder (where the imports do not expand) gets every layer from here
// exactly as before. See CLAUDE_MD in lib/standing-context.js.
const viaClaudeMd = omit ? new Set() : layersViaClaudeMd(ROOT, process.cwd());

const role = viaClaudeMd.has('JOSERAH-ROLE.md') ? '' : roleBlock(ROOT);
const shrinkable = []; // 0.30.0: indexes in `parts` that may be shortened to fit
if (role) { shrinkable.push({ idx: parts.length, source: 'JOSERAH-ROLE.md', min: 700 }); parts.push(role.trim()); }

parts.push(
  '## This workspace',
  who.join('\n'),
);

// Layer 4 (see the list above) — the owner's overlay on the assistant's
// default character. Shipped
// empty; injected only when it has real content, so an untouched workspace
// spends no context on it. Detection is a wording-independent marker, never
// a comparison against the plugin's own template file: an earlier version of
// this hook diffed the workspace copy against a template it read from disk
// at `../templates/.joserah/agent.md` — a missing or unreadable templates/
// tree made that read return '', every workspace file trivially "started
// with" the empty string, and the entire untouched essay got injected as if
// it were the owner's own rules. A future reword of the shipped prose had
// the same failure mode from the other direction: an old, already-scaffolded
// workspace would no longer match the new wording and would leak its own
// stale essay into context. Neither is possible once nothing is compared
// against anything — only text after the last marker occurrence is ever
// read, whatever the prose above it says, and there is no runtime read of
// the plugin tree at all. No marker at all (a hand-made or hand-edited
// file) means there is no reliable boundary between explanation and rule,
// so nothing is injected — silence is the safe default for an owner who
// never asked for any of this, not a guess at which lines are "prose".
// (The marker and this read live in lib/standing-context.js, beside the other
// two per-workspace layers and the doctor check that measures all of them —
// still a workspace-relative read, with no path into the plugin tree.)
const agentBody = agentOverlayBody(ROOT);
if (agentBody) { shrinkable.push({ idx: parts.length, source: '.joserah/agent.md', min: 600 }); parts.push('\n## This assistant\n' + agentBody); }

// Layer 5 — the owner's own standing rules. Last of the standing layers
// because they win over every one of them, AGENTS.md included.
const directives = viaClaudeMd.has('.joserah/directives.md') ? '' : directivesBlock(ROOT);
if (directives) parts.push(directives);
// 2026-11-25 (owner): .joserah/principles.md, after the directives; absent file, nothing added.
// 2026-12-14: imported by the generated CLAUDE.md, it arrives whole there; sent again here it would be capped and cut.
const principles = viaClaudeMd.has('.joserah/principles.md') ? '' : principlesBlock(ROOT);
if (principles) parts.push(principles);
// First, ahead of the budget cut, so a cut can never take it; the budget
// shrinks by its length.
// 0.17.0 (owner, 2026-10-01): delegation may nest — a Manager opens workers
// and they may open their own — so the line names the rules, never "do not delegate".
// 0.18.0, crew on: the result lives in a log, not in the reply — a completion
// notice may land in another conversation than the launcher's (spec "Message
// protocol"), so the file is written first and the reply is its path + one line.
const BETWEEN = 'Between agents: English, complete, the fewest words. Material goes into a file and the message carries its path, never the content. The owner\'s own words are quoted as he said them.';
const NESTING = 'You may open sub-agents of your own under the same rules: a brief each, never two on one folder or file, a checkpoint file for long work.';
const workerLine = !WORKER ? ''
  : CREW_ON
    ? `You are a sub-agent dispatched by another session: do the task you were given. Write the result to your log before you reply — the log your brief names, else .joserah/desk/crew/<YYYY-MM-DD>/<your role>/<HHMM>-<short-slug>.md — then reply with that path and one line; a read-only agent replies in text. ${BETWEEN} ${NESTING}\n\n`
    : `You are a sub-agent dispatched by another session: do the task you were given and report back as text. ${BETWEEN} ${NESTING}\n\n`;

const lead = workerLine + (omit ? WORKER_DIGEST : '');
// 0.30.0: identity, directives and principles are never cut by the budget; the role text and the overlay are
// shortened first (overlay before role), and only then does the end-cut below apply.
{
  const items = parts.map((text, idx) => { const s = shrinkable.find((x) => x.idx === idx); return { text, source: s && s.source, min: s && s.min }; });
  const order = shrinkable.map((x) => x.idx).reverse();
  const texts = fitItems(items, order, MAX_HOOK_CHARS - lead.length);
  parts.splice(0, parts.length, ...texts);
}
process.stdout.write(JSON.stringify({
  hookSpecificOutput: {
    hookEventName: EVENT,
    additionalContext: lead +
      withinBudget(parts.join('\n'), principles ? '.joserah/principles.md, the last standing layer' : '.joserah/directives.md, the last standing layer', MAX_HOOK_CHARS - lead.length),
  },
}));
process.stdin.destroy();
})();
