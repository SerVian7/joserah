#!/usr/bin/env node
/**
 * public-check.js — stops a commit or a push of a public repository that carries personal content.
 *
 *   public-check.js staged            the staged changes (pre-commit)
 *   public-check.js message <file>    a commit message (commit-msg)
 *   public-check.js push <remote>     the refs on stdin (pre-push): every commit the remote lacks
 *
 * The thin callers are in .githooks/; switch them on per clone with
 * `git config core.hooksPath .githooks`. Only ADDED lines and messages are judged.
 *
 * Stops: private names, quoted words of a person beside a decision mark, mail addresses outside
 * example.* and noreply domains, and what secret-scan.js recognises as a secret.
 *
 * The names never live in the repository. They are read from the workspace around it:
 *   <workspace>/.joserah/private-names.txt   one term a line, `#` starts a comment line,
 *                                            whole words, any case, Turkish letters fold both ways
 *   <workspace>/.joserah/knowledge/people/   firstname-lastname.md adds "firstname lastname"
 * Without the list the other checks still run, and one line says so.
 *
 * Exit 0 clean, 1 hits, or the check could not be made. The matched term is printed here only.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { findWorkspace } = require('../hooks/lib/workspace');
const { redact } = require('../hooks/lib/redactions');
const { secretsIn } = require('./lib/secret-match');

function git(...args) {
  const r = spawnSync('git', ['-c', 'core.quotepath=false', ...args],
    { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`git ${args[0]} failed: ${(r.stderr || String(r.error)).trim()}`);
  return r.stdout;
}

// ---- private names

// Lower case with every Turkish (and other) diacritic dropped, so both spellings meet.
const fold = (s) => s.normalize('NFD').replace(/\p{M}/gu, '').replace(/ı/g, 'i').toLowerCase();

function readIfThere(read) {
  try { return read(); } catch (err) { if (err.code === 'ENOENT') return null; throw err; }
}

function privateNames() {
  const ws = findWorkspace(git('rev-parse', '--show-toplevel').trim());
  if (!ws) {
    console.error('public-check: no workspace around this repository — private names were not checked.');
    return [];
  }
  const list = readIfThere(() => fs.readFileSync(path.join(ws, '.joserah', 'private-names.txt'), 'utf8'));
  const people = (readIfThere(() => fs.readdirSync(path.join(ws, '.joserah', 'knowledge', 'people'))) || [])
    .filter((f) => f.endsWith('.md'))
    .map((f) => f.slice(0, -3).split(/[-_\s]+/).filter(Boolean))
    .filter((words) => words.length > 1)
    .map((words) => words.join(' '));
  if (list === null) {
    console.error('public-check: .joserah/private-names.txt not found — private names were not checked' +
      (people.length ? ` beyond the ${people.length} in knowledge/people.` : '.'));
  }
  const terms = (list || '').replace(/^\uFEFF/, '').split(/\r?\n/)
    .map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  return [...new Set([...terms, ...people].map(fold))].map((term) => {
    const words = term.split(/\s+/).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    return new RegExp(`(?<![\\p{L}\\p{N}])${words.join('[\\s_-]+')}(?![\\p{L}\\p{N}])`, 'gu');
  });
}

// The term as the line spells it: folding keeps the length of a composed line, so positions agree.
function nameHits(line, names) {
  const composed = line.normalize('NFC');
  const folded = fold(composed);
  const found = [];
  for (const re of names) {
    for (const m of folded.matchAll(re)) {
      found.push(folded.length === composed.length ? composed.slice(m.index, m.index + m[0].length) : m[0]);
    }
  }
  return found;
}

// Files where the author is named on purpose.
const NAMED = /^(LICENSE|\.claude-plugin\/[^/]+\.json|\.antigravity-plugin\/[^/]+\.json)$/;

// Line numbers of the "author" field(s) of a package.json.
function authorLines(text) {
  const lines = new Set();
  let depth = 0;
  text.split('\n').forEach((line, i) => {
    let rest = line;
    if (depth === 0) {
      const at = line.indexOf('"author"');
      if (at < 0) return;
      rest = line.slice(at);
    }
    lines.add(i + 1);
    const bare = rest.replace(/"(\\.|[^"\\])*"/g, '""');
    depth += (bare.match(/[[{]/g) || []).length - (bare.match(/[\]}]/g) || []).length;
    if (depth < 0) depth = 0;
  });
  return lines;
}

// ---- general patterns

const OPEN = '["“«]';
const INNER = '[^"“”«»]';
const DAY = '\\d{4}-\\d{2}-\\d{2}';
const WORDS = `${OPEN}${INNER}*\\s`; // an opening quote with more than one word after it
const QUOTES = [
  // the mark with its date, then the quotation
  new RegExp(`\\bowner\\b,?\\s*${DAY}\\)?\\s*:?\\s*${OPEN}`, 'i'),
  // a quotation inside the parentheses of the mark; `f(owner, …)` in code is not one
  new RegExp(`(?<![\\w$])\\(\\s*owner\\b[^()"“«]{0,80}?${WORDS}`, 'i'),
  // the quotation first, then the mark
  new RegExp(`${WORDS}${INNER}*["”»][\\s.]*\\(\\s*owner\\b`, 'i'),
];

// `Owner: "…"` counts when the line also carries a date. Two steps: as one pattern it is quadratic.
const LABEL = new RegExp(`\\bowner\\b\\s*:\\s*${WORDS}`, 'i');
const DATED = new RegExp(DAY);

const MAIL = /[\p{L}\p{N}._%+-]+@(?:[\p{L}\p{N}-]+\.)+\p{L}{2,}/gu;
function privateMail(line) {
  return [...line.matchAll(MAIL)].filter((m) => {
    const [local, domain] = m[0].toLowerCase().split('@');
    if (/(^|\.)example(\.[a-z]+)?$/.test(domain)) return false;
    if (/^no-?reply$/.test(local) || /(^|\.)no-?reply\./.test(domain)) return false;
    if (/\.(png|jpe?g|gif|svg|webp|md|json|js)$/.test(domain)) return false; // a file: logo@2x.png, an @AGENTS.md import
    return !/^:[^\s:]/.test(line.slice(m.index + m[0].length)); // user@host:path is an address of a repository
  }).map((m) => m[0]);
}

// In program source `token = readToken()` is everyday code, so there a key=value pair counts only
// when the value is written out: a quoted literal without spaces that holds a digit.
const SOURCE = /\.(js|mjs|cjs|ts|tsx|jsx|py)$/i;
function secretHits(line, file) {
  return [...secretsIn(line)]
    .filter(({ m }) => m[3] === undefined || !SOURCE.test(file) || /^(["'])(?=\D*\d)[^"'\s]{6,}\1/.test(m[3]))
    .map(({ m }) => m[0].slice(0, 4) + '…[masked]');
}

// ---- judging

let hits = 0;
function judge(names, where, line, { file = '', named = false } = {}) {
  const report = (kind, term) => { hits++; console.error(`public-check: ${where}: ${kind} "${term}"`); };
  if (!named) for (const term of nameHits(line, names)) report('private name', term);
  const quote = QUOTES.map((re) => re.exec(line)).find(Boolean) || (DATED.test(line) && LABEL.exec(line));
  if (quote) report('quoted words', redact(line.slice(quote.index).trim().slice(0, 80)).text);
  for (const term of privateMail(line)) report('mail address', term);
  for (const term of secretHits(line, file)) report('secret', term);
}

function judgeMessage(names, label, text) {
  text.split(/\r?\n/).forEach((line, i) => judge(names, `${label}message:${i + 1}`, line));
}

// Added lines of a patch. A merge's combined patch has one sign column per parent: a line is added
// by the merge itself only when every column says so.
function addedLines(patch) {
  const out = [];
  let file = null, parents = 0, n = 0;
  for (const line of patch.split('\n')) {
    if (line.startsWith('diff ')) { file = null; parents = 0; continue; }
    const hunk = /^(@@+) .*?\+(\d+)(?:,\d+)? @@/.exec(line);
    if (hunk) { parents = hunk[1].length - 1; n = Number(hunk[2]); continue; }
    if (!parents) {
      if (line.startsWith('+++ ')) file = line.slice(4).replace(/\t$/, '').replace(/^"(.*)"$/, '$1').replace(/^b\//, '');
      continue;
    }
    const signs = line.slice(0, parents);
    if (line.startsWith('\\') || signs.includes('-')) continue;
    if (signs === '+'.repeat(parents)) out.push({ file, n, text: line.slice(parents) });
    n++;
  }
  return out;
}

function judgeAdded(names, label, added, show) {
  const authors = new Map();
  for (const { file, n, text } of added) {
    let named = NAMED.test(file);
    if (path.posix.basename(file) === 'package.json') {
      if (!authors.has(file)) authors.set(file, authorLines(show(file)));
      named = authors.get(file).has(n);
    }
    judge(names, `${label}${file}:${n}`, text, { file, named });
  }
}

const PATCH = ['-M', '--unified=0', '--no-color', '--no-ext-diff', '--no-textconv', '--src-prefix=a/', '--dst-prefix=b/'];

function checkStaged() {
  const names = privateNames();
  let added = addedLines(git('diff', '--cached', ...PATCH));
  // Concluding a merge: what the other side brought is not new, only what neither side had.
  const merge = spawnSync('git', ['rev-parse', '-q', '--verify', 'MERGE_HEAD'], { encoding: 'utf8' });
  if (merge.status === 0) {
    const key = (a) => `${a.file}\n${a.n}`;
    const theirs = new Set(addedLines(git('diff', '--cached', ...PATCH, 'MERGE_HEAD')).map(key));
    added = added.filter((a) => theirs.has(key(a)));
  }
  judgeAdded(names, '', added, (file) => git('show', `:${file}`));
}

// The message as the editor leaves it: without git's comment lines and the diff of `commit -v`.
function checkMessage(file) {
  if (!file) throw new Error('message needs the message file');
  const text = fs.readFileSync(file, 'utf8').split(/^# -+ >8 -+$/m)[0];
  judgeMessage(privateNames(), '', text.split('\n').map((l) => (l.startsWith('#') ? '' : l)).join('\n'));
}

const SHA = /^([0-9a-f]{40}|[0-9a-f]{64})$/;
const NONE = /^0+$/;

function checkPush(remote) {
  const refs = fs.readFileSync(0, 'utf8').split('\n').filter((l) => l.trim()).map((l) => {
    const [, local, , there] = l.split(' ');
    if (l.split(' ').length !== 4 || !SHA.test(local) || !SHA.test(there)) throw new Error(`cannot read the push line: ${l}`);
    return { local, there };
  }).filter((r) => !NONE.test(r.local));
  if (!refs.length) return;

  const names = privateNames();
  const seen = new Set();
  for (const { local, there } of refs) {
    // An annotated tag carries a message of its own.
    let tip = local;
    while (git('cat-file', '-t', tip).trim() === 'tag') {
      const tag = git('cat-file', 'tag', tip);
      judgeMessage(names, `tag ${tip.slice(0, 9)} `, tag.slice(tag.indexOf('\n\n') + 2).trimEnd());
      tip = /^object (\S+)/.exec(tag)[1];
    }
    if (git('cat-file', '-t', tip).trim() !== 'commit') throw new Error(`${tip} is not a commit; it cannot be checked`);

    // A known ref: what it lacks, less anything else this remote is known to hold. A new one:
    // everything that is on no remote-tracking ref.
    const known = NONE.test(there) ? ['--remotes'] : [there, ...(remote ? [`--remotes=${remote}`] : [])];
    for (const sha of git('rev-list', '--reverse', tip, '--not', ...known, '--').split('\n').filter(Boolean)) {
      if (seen.has(sha)) continue;
      seen.add(sha);
      const label = `commit ${sha.slice(0, 9)} `;
      judgeMessage(names, label, git('log', '-1', '--no-show-signature', '--format=%B', sha, '--').trimEnd());
      const patch = git('diff-tree', '-r', '-p', '--cc', '--root', '--no-commit-id', ...PATCH, sha);
      judgeAdded(names, label, addedLines(patch), (file) => git('show', `${sha}:${file}`));
    }
  }
}

try {
  const [mode, arg] = process.argv.slice(2);
  if (mode === 'staged') checkStaged();
  else if (mode === 'message') checkMessage(arg);
  else if (mode === 'push') checkPush(arg);
  else throw new Error('usage: public-check.js staged | message <file> | push <remote>');
  if (hits) {
    console.error(`public-check: stopped — ${hits} hit(s) of personal content.`);
    process.exitCode = 1;
  }
} catch (err) {
  console.error(`public-check: stopped, the check could not be made: ${err.message}`);
  process.exitCode = 1;
}
