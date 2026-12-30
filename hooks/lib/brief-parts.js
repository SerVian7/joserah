'use strict';
/**
 * The parts a session is briefed with, named one by one: the standing layers (who you are talking to, who you are,
 * the owner's overlay and rules) and the "now" brief (date, open tasks, today's journal, recent learnings).
 *
 * Shared by hooks/session-start.js and hooks/session-brief.js, which print them exactly as before. One file, so
 * the two hooks can never drift apart.
 *
 * Reads only inside the workspace and never writes: creating today's journal stub stays session-brief's job.
 */
const fs = require('fs');
const path = require('path');
const { readConfig, isStub } = require('./workspace');
const { roleBlock, directivesBlock, agentOverlayBody } = require('./standing-context');

// 0.18.0 (owner, 2026-10-05): the crew. See identityLines. On by default since 2026-11-23: an absent key is on.
function crewOn(cfg) {
  return cfg.crew === undefined || cfg.crew === true || (!!cfg.crew && typeof cfg.crew === 'object' && !Array.isArray(cfg.crew) && cfg.crew.enabled !== false);
}

// Layer 3, what is TRUE of this workspace: who it belongs to, who you are in it, what language, what you may touch.
// `worker` is a subagent (SubagentStart): it keeps the facts and loses what only the conversation with the owner needs.
function identityLines(cfg, WORKER) {
  const who = [];
  // 0.13.9: every identity fact is stated, present or absent. Left unsaid, an
  // empty `assistantName` sent three fresh sessions to grep config.json before
  // they greeted anyone.
  who.push(cfg.assistantName
    ? `**Your name in this workspace is ${cfg.assistantName}.** Introduce yourself as ${cfg.assistantName} — never as the model or tool you happen to be running on.`
    : 'You have no name here: you are simply the assistant. Do not look it up, do not invent one.');
  who.push(cfg.ownerName
    ? `The owner of this workspace is **${cfg.ownerName}**.`
    : 'No owner name is on record: do not look it up; ask them once if you need it.');
  who.push(cfg.dialogueLanguage
    ? `Speak **${cfg.dialogueLanguage}** to them.`
    : 'No dialogue language is on record: answer in the language they write in.');
  if (cfg.ownerName && !WORKER) {
    who.push(`Open by greeting them by name${cfg.assistantName ? ' and giving yours' : ''} — short and warm, the honorific the language calls for — then go straight to the work. Never open by describing yourself as software, the tool you run on, or the folder you are in.`);
  }
  // How much to say, never what the person is. 0.15.0 (owner, 2026-09-30):
  // no config key flips it — a developer who wants plain internals writes one
  // line in their own .joserah/directives.md, which reaches the session below.
  who.push('Match them: speak at the level they speak, and do not volunteer file paths, folder names, repository names, config keys, tool or model names, or version numbers they did not ask for. Few words, concrete data.');
  // 0.13.0: the signature is the assistant's — never the owner's, never the
  // host's. An unnamed assistant IS Joserah and signs once; "Joserah" twice
  // over is what the second branch avoids. Only the name is decided here.
  // Which template a mail or a report is built from is the correspondence
  // skill's business: naming a plugin file here would mean resolving a path
  // relative to the install at hook runtime, and this file may not do that
  // (see the header).
  // 0.13.1: the middle dot is gone. A named assistant writes its name, a
  // space, then Joserah, and the template carries the second word a shade
  // fainter — nothing else joins them. This briefing is plain text, so it
  // also hands over the comma form for anywhere the tone cannot travel.
  if (!WORKER) who.push(cfg.assistantName
    ? `Anything you send outside this workspace — a mail, a report, a document — you sign **${cfg.assistantName} Joserah**: your own name, never the owner's and never the host's, and then Joserah, a space later and a shade fainter. Nothing joins the two words but that space — never a middle dot. Where the tone cannot be carried, as in plain text, write it **${cfg.assistantName}, Joserah**.`
    : `Anything you send outside this workspace — a mail, a report, a document — you sign **Joserah**: you are Joserah and the sole author here, so the name is written once and once only, never the owner's and never the host's.`);
  // Owner decisions 2026-10-01 and 2026-10-13: the Daily Tracker is native, automatic, quiet and opt-out; since
  // 2026-10-13 one living page drawn from job files (desk/jobs). Main session only (a worker does not keep it);
  // on unless config.json says `"dailyTracker": false`. `trackerUrl` is the link the workspace serves it at.
  if (!WORKER && cfg.dailyTracker !== false) {
    who.push('Daily Tracker: on — one small JSON file per job in .joserah/desk/jobs/, written whole with no read first (the hooks write who is working, a static page draws it); never ask about it, never announce it. How: the orchestrate skill, "Trackers". Off when `"dailyTracker": false` in .joserah/config.json.');
  }
  // Owner decision 2026-10-01: a per-workspace opt-in. Off (absent or anything but
  // true) keeps the standing rule: a shared-memory push waits for the owner's yes.
  if (!WORKER && cfg.sharedMemoryAutoPush === true) {
    who.push("Shared-memory pushes: automatic — push a joined shared memory without waiting for a yes and report the push notice's file list in one line; ask first only when something is genuinely problematic (another member's content removed, personal data, a rules change you are unsure of). Off when `sharedMemoryAutoPush` is not true in .joserah/config.json.");
  }
  // 0.18.0 (owner, 2026-10-05): the crew. On by default since 2026-11-23 (owner, 2026-11-23: the crew should be on by default, switchable off); off only
  // with `"crew": false` or a block saying `"enabled": false`; a block with a typo still counts as on here —
  // the generator refuses it loudly and doctor reports it. Voice is the main
  // session: it only talks, and the work goes to Lead. Lines kept short: they share
  // the 8,000-character budget with the owner's layers. Read inline, not through
  // the plugin's crew-config module: this file reads nothing outside the workspace.
  const CREW_ON = crewOn(cfg);
  if (!WORKER && CREW_ON) {
    const tracker = cfg.dailyTracker !== false ? ' The Daily Tracker is yours: job files, with job:<slug> in each Agent description.' : '';
    who.push('Crew: on — you only talk. Three tiers: this workspace\'s own records (files, notes, shared memory) you read at once yourself — never ask "shall I read?", never hand them to a reader agent; a live remote system (server, mail, account) you read after the owner\'s yes; you may start a researcher yourself when no Lead holds that topic and relay its line; while a job is with Lead, corrections go to Lead only, you start no agent for it and stop no worker; never do web research, and blocking work goes to an agent; never invent, say what fits. A remark, comment or thought aloud is not a work order: talk it through and record it; work starts only on an explicit order, sized: a single Lead or Scout suffices, the Architect only for a real plan (Lead opened at the first job, resumed by message after). Replies short and casual, in the owner\'s register: a few lines, no lists or headings for a simple answer, no recap.' + tracker + ' A worker\'s completion notice goes to Lead verbatim; it is done when Lead says so. How: the orchestrate skill.');
  }
  // Developer mode decides only whether the owner SEES the crew (owner, 2026-10-05). Off — the default, crew on or off — no agent talk at all.
  // On with crew off, agents are named as before, so there is nothing to say.
  if (!WORKER && cfg.devMode !== true) {
    who.push('Developer mode: off — speak of the work in the first person and never name an agent, a role or a model to the owner.');
  } else if (!WORKER && CREW_ON) {
    who.push('Developer mode: on — the crew may be named to the owner.');
  }
  if (cfg.trust === 'guest') {
    who.push('Trust: **guest** — stay inside this workspace folder; do not read, write or act on anything else on this machine.');
  }
  // 0.13.0: in a hosted workspace either the owner or the host may have opened
  // the session and nothing announces which. Saying so is cheap and stops the
  // failure it names: a maintenance session that greeted the host as the owner
  // and wrote its own round into the owner's journal.
  if (cfg.kind === 'hosted') {
    const host = cfg.hosting && cfg.hosting.host ? `**${cfg.hosting.host}**` : 'a host';
    who.push(`This workspace is **hosted**: the machine and the accounts belong to ${host}, the workspace belongs to the owner. Either of them may be at the keyboard and nothing here tells you which — where the answer would differ, ask in one line rather than assume. A maintenance or service session is the host's: nothing from it goes on the owner's desk (journal, tasks, notes) unless the owner asked for it.`);
  }
  return who;
}

function readText(p) {
  try { return fs.readFileSync(p, 'utf8'); } catch { return ''; }
}
function pad(n) { return String(n).padStart(2, '0'); }
function isoDate(d) { return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
function weekday(d) {
  return ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'][d.getDay()];
}

// 0.13.4: today's journal was the one uncapped part of the brief — 5,394 of
// 10,062 characters in a mature workspace, enough to push the learnings past
// the budget. Its head (title and Top of mind) and its newest lines are what a
// session needs; the middle is announced, never dropped silently.
const JOURNAL_TAIL_CHARS = 1500;
function cappedJournal(text, tailChars = JOURNAL_TAIL_CHARS) {
  // The head ends where the section after "Top of mind" begins; a head that
  // is itself huge shrinks to the title line.
  const second = text.indexOf('\n## ', text.indexOf('## ') + 1);
  let headEnd = second === -1 ? 0 : second + 1;
  if (!headEnd || headEnd > tailChars) headEnd = text.indexOf('\n') + 1;
  if (text.length - headEnd <= tailChars) return text;
  // The tail starts on a line boundary, so no entry arrives cut mid-line.
  const from = text.length - tailChars;
  const tailStart = text.indexOf('\n', from - 1) + 1 || from;
  return `${text.slice(0, headEnd)}\n[shortened] ${tailStart - headEnd} character(s) of today's journal omitted here; ` +
    `open the file for them.\n\n${text.slice(tailStart)}`;
}

// A task is often a wrapped paragraph, not one line — the marker plus its
// indented continuation lines, ending at the next `- [ ]` or a blank line.
// Keeping only the marker line handed the briefing half a sentence; one
// session was told a task concerned "Ayşe Güneş, Kerem" and nothing
// further. The cap below is a character budget, not a task count: a line
// count has no relationship to how much of the briefing one long task
// consumes, and would either cut a task short again or, for short one-line
// tasks, stop well before the budget is actually used.
const STALE_DAYS = 14;
function firstNOpenTasks(p, maxChars, now) {
  const lines = readText(p).split(/\r?\n/);
  const all = [];
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].trim().startsWith('- [ ]')) continue;
    const block = [lines[i].trim()];
    let j = i + 1;
    while (j < lines.length && /^\s+\S/.test(lines[j])) {
      block.push(lines[j].trim());
      j++;
    }
    all.push(block.join(' '));
    i = j - 1;
  }
  // 2026-11-23: given a clock, newest `[YYYY-MM-DD ...]` stamp first; older than STALE_DAYS goes after the fresh ones
  // labelled, and unstamped ones keep file order at the end. Without a clock, file order, as before.
  let tasks = all;
  if (now) {
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const rank = all.map((task, i) => {
      const m = /^- \[ \]\s*\[(\d{4})-(\d{2})-(\d{2})/.exec(task);
      if (!m) return { task, i, group: 2 };
      const at = new Date(+m[1], +m[2] - 1, +m[3]);
      const age = Math.round((today - at) / 864e5);
      return age > STALE_DAYS ? { task: `${task} (unverified, ${age} days old)`, i, group: 1, at } : { task, i, group: 0, at };
    });
    tasks = rank.sort((a, b) => a.group - b.group || (b.at - a.at) || a.i - b.i).map((r) => r.task);
  }
  const out = [];
  let used = 0;
  for (const task of tasks) {
    // At least one task always goes through, even over budget — an empty
    // briefing is worse than one long task, and this is still whole, never
    // cut mid-sentence.
    if (out.length && used + task.length > maxChars) break;
    out.push(task);
    used += task.length;
  }
  return out;
}

function lastLearnedEntries(p, n, indexChars) {
  const newestFirst = learnedNewestFirst(p);
  return formatLearned(newestFirst, n, indexChars);
}

function learnedNewestFirst(p) {
  // An entry is a `## ` section, or a dated `### ` one: a file consolidated by
  // subject keeps `### YYYY-MM-DD — …` entries under `## <Subject>`, and read at
  // level 2 only it gave every session zero learnings. An undated `### ` line
  // stays inside its entry. Anything under `## Superseded` is history.
  const sections = [];
  let current = null;
  let superseded = false;
  const close = () => { if (current && !superseded) sections.push(current.join('\n').trimEnd()); };
  for (const line of readText(p).split(/\r?\n/)) {
    if (line.startsWith('## ') || /^###\s+(~~)?\d{4}-\d{2}-\d{2}/.test(line)) {
      close();
      if (line.startsWith('## ')) superseded = /^##\s+superseded\b/i.test(line);
      current = [line];
    } else if (current) current.push(line);
  }
  close();
  // `slice(0, n)` was "the newest" only while the file happened to be written
  // newest-first, and nothing enforces that: an entry appended at the bottom —
  // or a whole file kept oldest-first — silently never reaches a session, which
  // is the worst failure this hook has, because the owner sees their rule
  // written down and assumes it is in force. So pick by the date in the
  // heading, not by position. Sections whose heading carries no date (a
  // `## Relations` or `## Claims` block at the end of the file) are not
  // learnings and are never candidates.
  const dated = [];
  for (const s of sections) {
    const m = /^#{2,3}\s+(\d{4}-\d{2}-\d{2})/.exec(s);
    if (m && !s.split('\n')[0].includes('~~')) dated.push({ date: m[1], text: s });
  }
  // Stable within the same date: whichever came first in the file stays first,
  // so a day's entries keep the order their author wrote them in.
  const newestFirst = dated
    .map((d, i) => ({ ...d, i }))
    .sort((a, b) => (a.date === b.date ? a.i - b.i : (a.date < b.date ? 1 : -1)));
  return newestFirst;
}

function formatLearned(newestFirst, n, indexChars) {
  const full = newestFirst.slice(0, n).map((d) => d.text).join('\n\n');
  // `n` in full was itself a silent cap: a fourth rule the owner wrote down was
  // invisible to every session, and nothing said so. The rest are named — one
  // heading per line — so a session at least knows the rule exists and can open
  // the file. Only the index is bounded: with hundreds of rules it is the index
  // that gets cut, never a full entry, and the cut says how many were left out
  // so "no more rules" and "no more room" can never look the same.
  const rest = newestFirst.slice(n).map((d) => `- ${d.text.split('\n')[0].replace(/^#{2,3}\s+/, '')}`);
  if (!rest.length) return full;
  const budget = indexChars || 800;
  let used = 0;
  const shown = [];
  for (const line of rest) {
    if (used + line.length + 1 > budget) break;
    shown.push(line);
    used += line.length + 1;
  }
  const missing = rest.length - shown.length;
  if (missing) shown.push(`- …and ${missing} more, all in .joserah/learned.md`);
  return `${full}\n\nAlso on record, in full in .joserah/learned.md:\n${shown.join('\n')}`;
}

// 0.30.0: learning without a sweep. The newest learned.md entries' rule lines, short, so a rule written this session
// is in the next briefing even though no sweep has moved it into principles.md yet. An entry whose rule already
// stands in principles.md is skipped (it is in force there). Ahead of the journal in the brief, so a cut takes the
// journal first.
const CORRECTIONS_N = 5;
const CORRECTION_CHARS = 200;
function ruleLine(entry) {
  const lines = entry.split('\n');
  const heading = lines[0].replace(/^#{2,3}\s+/, '').trim();
  const body = lines.slice(1).map((l) => l.trim()).filter(Boolean);
  const rule = body.find((l) => /^\*\*Rule\*\*/i.test(l)) || ''; // an entry with no Rule line is named by its heading only
  const text = rule.replace(/^\*\*Rule\*\*:?\s*/i, '').replace(/\s+/g, ' ').trim();
  return { heading, text };
}
function correctionsBlock(root) {
  const principles = readText(path.join(root, '.joserah', 'principles.md')).replace(/\s+/g, ' ');
  const out = [];
  for (const e of learnedNewestFirst(path.join(root, '.joserah', 'learned.md'))) {
    if (out.length >= CORRECTIONS_N) break;
    const { heading, text } = ruleLine(e.text);
    const rule = text || heading;
    if (!rule) continue;
    const probe = rule.slice(0, 60);
    if (principles && (principles.includes(probe) || principles.includes(heading))) continue;
    const short = rule.length > CORRECTION_CHARS ? rule.slice(0, CORRECTION_CHARS - 1).trimEnd() + '…' : rule;
    out.push(`- ${e.date} ${heading.replace(/^\d{4}-\d{2}-\d{2}\s*[—-]?\s*/, '')}: ${short}`);
  }
  return out.length ? '\n### Recent corrections (.joserah/learned.md, newest first; not yet in principles.md)\n' + out.join('\n') : '';
}

// 2026-12-09: the loaded plugin's root and version, so the session answers "which Joserah?" with no lookup.
// Root: CLAUDE_PLUGIN_ROOT (the skills-dir link), else this file's own plugin dir; version: .claude-plugin/plugin.json.
function pluginLine() {
  try {
    const root = path.resolve(process.env.CLAUDE_PLUGIN_ROOT || process.env.PLUGIN_ROOT || path.join(__dirname, '..', '..'));
    const version = JSON.parse(readText(path.join(root, '.claude-plugin', 'plugin.json')).replace(/^﻿/, '')).version;
    const home = require('os').homedir();
    const how = root.startsWith(path.join(home, '.claude', 'skills') + path.sep) ? ' (skills-dir link)'
      : root.startsWith(path.join(home, '.claude', 'plugins') + path.sep) ? ' (plugin cache)' : '';
    return `Joserah plugin ${version} at ${root}${how}`;
  } catch { return null; }
}

function dateLines(root, cfg, now) {
  return [
    '## Right now (computed for this session)',
    'This block is computed for this session and is read last, after the standing layers.',
    `${isoDate(now)} ${pad(now.getHours())}:${pad(now.getMinutes())}, ${weekday(now)}.`,
    `Workspace: ${cfg.workspaceName || path.basename(root)} (${root})`,
    pluginLine(),
  ].filter(Boolean);
}

function tasksBlock(root, now = new Date()) {
  const tasks = firstNOpenTasks(path.join(root, '.joserah', 'desk', 'tasks', 'now.md'), 1500, now);
  return tasks.length ? '\n### Current focus (.joserah/desk/tasks/now.md)\n' + tasks.join('\n') : '';
}

function journalBlock(root, today, tailChars) {
  const dailyText = readText(path.join(root, '.joserah', 'desk', 'daily', today.slice(0, 4), `${today}.md`));
  if (!dailyText.trim() || isStub(dailyText, today)) return '';
  return `\n### Today's journal (.joserah/desk/daily/${today.slice(0, 4)}/${today}.md)\n${cappedJournal(dailyText, tailChars)}`;
}

// 2026-11-25 (owner): the distilled rules, kept in .joserah/principles.md. A standing layer like the directives: only
// when the file exists (a workspace without it is briefed exactly as before), under its own heading, at most 6,000
// characters, never cut silently.
const MAX_PRINCIPLES_CHARS = 6000;
function principlesBlock(root) {
  const body = readText(path.join(root, '.joserah', 'principles.md')).replace(/\r\n/g, '\n').trim();
  if (!body) return '';
  const cut = body.length - MAX_PRINCIPLES_CHARS;
  const text = cut <= 0 ? body : `${body.slice(0, MAX_PRINCIPLES_CHARS)}\n\n[cut] .joserah/principles.md is longer than ${MAX_PRINCIPLES_CHARS} characters: ${cut} character(s) of it were not injected. Open the file before relying on any rule from it.`;
  return `\n## Principles (.joserah/principles.md)\n${text}`;
}

const DIGEST_SKIP_LINE = /^(P\d+\s+failed again\b|Owner:\s|Covers\s*[=:]|~~|superseded:\s)/i;
function principlesDigestBlock(root) {
  const raw = readText(path.join(root, '.joserah', 'principles.md')).replace(/\r\n/g, '\n');
  if (!raw.trim()) return '';
  const body = raw.replace(/^---\n[\s\S]*?\n---\n+/, '');
  const kept = [];
  for (const line of body.split('\n')) {
    if (/^##\s+(Relations|Superseded)\b/i.test(line.trim())) break;
    if (DIGEST_SKIP_LINE.test(line.trim())) continue;
    kept.push(line);
  }
  const digest = kept.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  if (!digest) return '';
  return `\n## Principles digest (.joserah/principles.md — rules only; Lead reads full file on disk for Distill)\n${digest}`;
}

function learnedBlock(root) {
  const learned = lastLearnedEntries(path.join(root, '.joserah', 'learned.md'), 3);
  return learned ? '\n### Recent learnings (.joserah/learned.md)\n' + learned : '';
}

// The standing layers as named parts, in the order a model reads them. `assistantName`, when given, stands in for the
// workspace's own. A layer with nothing to say is left out.
function standingParts(root, { worker = false, assistantName = '' } = {}) {
  const cfg = { ...(readConfig(root) || {}), ...(assistantName ? { assistantName } : {}) };
  const overlay = agentOverlayBody(root);
  return [
    { name: 'agents', source: 'AGENTS.md', text: readText(path.join(root, 'AGENTS.md')).replace(/\r\n/g, '\n').trim() },
    { name: 'role', source: 'JOSERAH-ROLE.md', text: roleBlock(root).trim() },
    { name: 'identity', source: '.joserah/config.json', text: ['## This workspace', ...identityLines(cfg, worker)].join('\n') },
    { name: 'overlay', source: '.joserah/agent.md', text: overlay ? '## This assistant\n' + overlay : '' },
    { name: 'directives', source: '.joserah/directives.md', text: directivesBlock(root).trim() },
    { name: 'principles', source: '.joserah/principles.md', text: principlesBlock(root).trim() },
  ].filter((p) => p.text);
}

// What is true of this moment: the date, open tasks, today's journal, recent learnings. Absent files are absent parts.
function nowParts(root, now) {
  const cfg = readConfig(root) || {};
  const today = isoDate(now);
  return [
    { name: 'date', source: 'clock', text: dateLines(root, cfg, now).join('\n') },
    { name: 'tasks', source: '.joserah/desk/tasks/now.md', text: tasksBlock(root, now).trim() },
    { name: 'journal', source: `.joserah/desk/daily/${today.slice(0, 4)}/${today}.md`, text: journalBlock(root, today).trim() },
    { name: 'learnings', source: '.joserah/learned.md', text: learnedBlock(root).trim() },
  ].filter((p) => p.text);
}

module.exports = {
  crewOn, identityLines, readText, pad, isoDate, weekday, cappedJournal, firstNOpenTasks, lastLearnedEntries,
  dateLines, tasksBlock, journalBlock, correctionsBlock, principlesBlock, principlesDigestBlock, learnedBlock, standingParts, nowParts,
};
