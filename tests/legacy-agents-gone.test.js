'use strict';
// Owner, 2026-12-14: "oha çok eski onlar kaldır". The legacy agents planner, manager, learn, archivist and
// page-updater are gone from the plugin. The crew does their work: Architect plans, Lead runs waves and writes
// learned entries, Scout and Builder report status. CHANGELOG history entries are left as they were.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8').replace(/\s+/g, ' ');

test('the plugin ships no legacy agent file', () => {
  const dir = path.join(ROOT, 'agents');
  const left = fs.existsSync(dir) ? fs.readdirSync(dir) : [];
  assert.deepStrictEqual(left, []);
});

function walk(d) {
  return fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => {
    const f = path.join(d, e.name);
    if (e.isDirectory()) return e.name === 'node_modules' ? [] : walk(f);
    return /\.(md|js)$/.test(e.name) ? [f] : [];
  });
}

test('no shipped skill, template, hook, tool or doc of current behaviour names a legacy agent as current', () => {
  const files = ['templates', 'skills', 'hooks', 'tools'].flatMap((d) => walk(path.join(ROOT, d)))
    .concat(['README.md', 'CONTRIBUTING.md'].map((f) => path.join(ROOT, f)));
  const bad = [];
  const re = /\b(page-updater|archivist)\b|joserah:(manager|learn)\b|agents\/(manager|learn)\.md|`(manager|learn)` (agent|entry)|\b(the|a) (manager|learn) (agent|subagent)\b|\bplanner agent\b|A manager for a wave|\*\*Manager\*\*|one Manager/;
  for (const f of files) {
    const s = fs.readFileSync(f, 'utf8').replace(/\s+/g, ' ');
    const m = re.exec(s);
    if (m) bad.push(`${path.relative(ROOT, f)}: ${m[0]}`);
  }
  assert.deepStrictEqual(bad, []);
});

test('orchestrate: with the crew off the orchestrator briefs the workers itself, no manager layer', () => {
  const s = read('skills', 'orchestrate', 'SKILL.md');
  assert.doesNotMatch(s, /### A manager for a wave/);
  assert.match(s, /### A wide wave/);
  assert.doesNotMatch(s, /For a manager instead/);
  assert.doesNotMatch(s, /\| \*\*Manager\*\*/);
});

test('feedback: a workspace-specific preference is a learned entry, not a `learn` agent', () => {
  const s = read('skills', 'feedback', 'SKILL.md');
  assert.doesNotMatch(s, /a `learn` entry/);
  assert.match(s, /A workspace-specific preference is a `\.joserah\/learned\.md` entry/);
});
