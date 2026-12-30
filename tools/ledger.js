#!/usr/bin/env node
/**
 * ledger.js — Lead's Ledger, appended one line at a time (lib/ledger.js).
 *
 *   node ledger.js add <ledger> <kind> <job> <text> [path]
 *   node ledger.js open <ledger>
 *   node ledger.js stamp <ledger> <compact|session-end> <detail> <transcript_path>
 *
 * `add` appends one line, never rewriting the file; the time is now, or
 * JOSERAH_NOW=<ISO timestamp>. The Ledger must already exist (the
 * SubagentStart hook creates it), so a mistyped path makes no stray file.
 * `open` prints Lead's agent id, then each open job (last line `start` or
 * `owner`) and the last decisions, one Ledger line each. `stamp` is the
 * hooks' entry: a `compact` or `session-end` line with no job.
 *
 * Exit 0 on success; 1 on bad arguments, an unknown kind or a missing Ledger,
 * with the reason on stderr and the file untouched.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const L = require('./lib/ledger');

const now = () => (process.env.JOSERAH_NOW ? new Date(process.env.JOSERAH_NOW) : new Date());
const pad = (n) => String(n).padStart(2, '0');
const isoDay = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const hm = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const ID_RE = /^[^\s·]+$/;
const STAMPS = ['compact', 'session-end'];
const USAGE = 'usage: ledger.js add <ledger> <kind> <job> <text> [path] | open <ledger> | stamp <ledger> <compact|session-end> <detail> <transcript_path> | init <workspace-root> [--session <sessionId>] [--agent <agentId>]';

function append(file, entry) {
  if (!fs.existsSync(file)) throw new Error(`ledger.js: no Ledger at ${file}`);
  const line = L.formatLine({ time: hm(now()), ...entry });
  const text = fs.readFileSync(file, 'utf8');
  const lead = text.length && !text.endsWith('\n') ? '\n' : '';
  fs.appendFileSync(file, lead + line + '\n', 'utf8');
}

function open(file) {
  const o = L.openItems(fs.readFileSync(file, 'utf8'));
  const out = [`lead · agent ${o.agentId || '-'} · session ${o.sessionId || '-'}`];
  if (!o.jobs.length) out.push('no open jobs');
  for (const j of o.jobs) out.push(L.formatLine(j));
  for (const d of o.decisions) out.push(L.formatLine(d));
  return out.join('\n') + '\n';
}

function initLedger(root, { sessionId = 'antigravity', agentId = 'lead' } = {}) {
  const ws = path.resolve(root);
  if (!fs.existsSync(path.join(ws, '.joserah', 'config.json'))) {
    throw new Error(`ledger.js: no Joserah workspace (.joserah/config.json) at ${ws}`);
  }
  const sid = String(sessionId);
  const aid = String(agentId);
  if (!ID_RE.test(sid)) throw new Error(`ledger.js: bad session id "${sid}"`);
  if (!ID_RE.test(aid)) throw new Error(`ledger.js: bad agent id "${aid}"`);
  const t = now();
  const day = isoDay(t);
  const existing = L.findLedger(ws, day, sid);
  if (existing) {
    try {
      const info = L.openItems(fs.readFileSync(existing, 'utf8'));
      if (info.agentId === aid) return path.relative(ws, existing).split(path.sep).join('/');
    } catch { /* unreadable existing file — create a new one */ }
  }
  const dir = path.join(ws, '.joserah', 'desk', 'crew', day, 'lead');
  fs.mkdirSync(dir, { recursive: true });
  const base = `ledger-${pad(t.getHours())}${pad(t.getMinutes())}`;
  const line = L.formatLine({ time: hm(t), kind: 'open', job: 'lead', text: `session ${sid} agent ${aid}`, path: '-' }) + '\n';
  for (const suffix of ['', ...'bcdefghijklmnopqrstuvwxyz']) {
    const file = path.join(dir, `${base}${suffix}.md`);
    try {
      fs.writeFileSync(file, line, { encoding: 'utf8', flag: 'wx' });
      return path.relative(ws, file).split(path.sep).join('/');
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
    }
  }
  throw new Error(`ledger.js: too many Ledgers for ${base} in ${dir}`);
}

function parseInitFlags(args) {
  let sessionId = 'antigravity';
  let agentId = 'lead';
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--session' && i + 1 < args.length) {
      sessionId = args[++i];
    } else if (args[i] === '--agent' && i + 1 < args.length) {
      agentId = args[++i];
    } else {
      throw new Error(USAGE);
    }
  }
  return { sessionId, agentId };
}

function main([cmd, file, ...rest]) {
  if (!file) throw new Error(USAGE);
  if (cmd === 'add') {
    const [kind, job, text, p] = rest;
    if (rest.length < 3) throw new Error(USAGE);
    append(file, { kind, job, text, path: p });
  } else if (cmd === 'stamp') {
    const [kind, detail, transcript] = rest;
    if (!STAMPS.includes(kind)) throw new Error(`ledger.js: stamp takes compact or session-end, not "${kind}"`);
    append(file, { kind, job: '-', text: detail, path: transcript });
  } else if (cmd === 'open') {
    if (!fs.existsSync(file)) throw new Error(`ledger.js: no Ledger at ${file}`);
    process.stdout.write(open(file));
  } else if (cmd === 'init') {
    process.stdout.write(initLedger(file, parseInitFlags(rest)) + '\n');
  } else {
    throw new Error(USAGE);
  }
}

if (require.main === module) {
  try {
    main(process.argv.slice(2));
  } catch (e) {
    process.stderr.write(e.message + '\n');
    process.exitCode = 1;
  }
}

module.exports = { open, append, initLedger };
