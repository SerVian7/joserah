#!/usr/bin/env node
/**
 * PreToolUse(every tool) hook — silence guard. Silent outside a Joserah
 * workspace and inside a subagent (its payload carries `agent_id`). Counts
 * the main thread's tool calls since the owner's last message; on the 3rd and
 * every 3rd after, adds one line of context; with the crew on, the second lookup
 * tool (Read, Grep, Glob, Bash, WebFetch, WebSearch) per owner message adds the
 * reader line once (one file, one version, one value is Voice's own; multi-step
 * searching goes to a reader). Never blocks a tool, and exits 0
 * on any error: a nudge must not be able to break a tool call.
 *
 * The count lives in the OS temp dir, one small file per session, like the
 * other stamps these hooks keep; user-prompt-submit.js deletes it.
 */
'use strict';
const fs = require('fs');
const { findWorkspace, readConfig } = require('./lib/workspace');
const { toolCountFile } = require('./lib/tool-count');
const { crewOn } = require('./lib/brief-parts');

const EVERY = 3;
const LOOKUP = new Set(['Read', 'Grep', 'Glob', 'Bash', 'WebFetch', 'WebSearch']);

// Reading what is on record is Voice's own (owner, 2026-12-14): a markdown file, or a search inside the
// workspace's notes, never counts toward the reader nudge.
function readsRecord(input, ws) {
  const ti = input.tool_input || {};
  const p = String(ti.file_path || ti.path || '').replace(/\\/g, '/');
  if (!p) return false;
  if (input.tool_name === 'Read') return /\.md$/i.test(p);
  if (input.tool_name === 'Grep' || input.tool_name === 'Glob') {
    const notes = String(ws || '').replace(/\\/g, '/').replace(/\/$/, '') + '/.joserah';
    return p === notes || p.startsWith(notes + '/');
  }
  return false;
}

// Same idle-timer read as the other hooks: stdin is not always closed.
function readStdin(idleMs = 1000) {
  return new Promise((resolve) => {
    let raw = '';
    let timer = setTimeout(() => resolve(raw), idleMs);
    const arm = () => { clearTimeout(timer); timer = setTimeout(() => resolve(raw), idleMs); };
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (c) => { raw += c; arm(); });
    process.stdin.on('end', () => { clearTimeout(timer); resolve(raw); });
  });
}

(async () => {
  try {
    if (!findWorkspace(process.cwd())) return;
    const input = JSON.parse(await readStdin());
    if (input.agent_id) return;
    const file = toolCountFile(input.session_id);
    if (!file) return;
    let raw = '';
    try { raw = fs.readFileSync(file, 'utf8'); } catch { /* first call */ }
    let n = parseInt(raw, 10) || 0;
    n += 1;
    // A one-step lookup is Voice's own: the reader nudge starts at the second lookup, once per owner message, crew on only.
    // The file holds "<n> <lookups>"; the lookups count stops at 3 once nudged.
    let lookups = parseInt(raw.split(' ')[1], 10) || 0;
    let reader = false;
    const ws = findWorkspace(process.cwd());
    if (LOOKUP.has(input.tool_name) && !readsRecord(input, ws) && lookups < 3 && crewOn(readConfig(ws))) {
      lookups += 1;
      if (lookups === 2) { reader = true; lookups = 3; }
    }
    fs.writeFileSync(file, `${n} ${lookups}`, 'utf8');
    const lines = [];
    if (reader) lines.push('More than one lookup in a row: hand the rest of this search to a reader agent and relay its line.');
    if (!(n % EVERY)) lines.push(`${n} tool calls since the owner's last message — if the answer is already in hand, answer now; if not, tell the owner in one line what is happening.`);
    if (!lines.length) return;
    process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: lines.join(' ') } }));
  } catch { /* never break a tool call */ }
})().finally(() => process.exit(0));
