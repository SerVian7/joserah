'use strict';
require('./hide-windows.js');
// Fable can bill a user's paid credits without asking, so no shipped default starts it (owner, 2026-12-09):
// it is switched on only by the user's own `crew` line in .joserah/config.json.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { PLUGIN_ROOT, tmpdir, runTool } = require('./helpers');
const { DEFAULTS } = require('../tools/lib/crew-config');

const files = (dir, re) => {
  const out = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p); else if (re.test(e.name)) out.push(p);
    }
  };
  walk(path.join(PLUGIN_ROOT, dir));
  return out;
};

test('no default model is Fable', () => {
  for (const [role, v] of Object.entries(DEFAULTS)) assert.doesNotMatch(v.model, /fable/i, role);
});

test('no model: frontmatter line in a shipped agent, template or skill names Fable', () => {
  const all = [...files('agents', /\.md$/), ...files('templates/crew', /\.md$/), ...files('skills', /^SKILL\.md$/)];
  assert.ok(all.length > 5);
  for (const f of all) {
    const fm = fs.readFileSync(f, 'utf8').replace(/\r\n/g, '\n').match(/^---\n([\s\S]*?)\n---/);
    if (fm) assert.doesNotMatch(fm[1], /^model:.*fable/im, f);
  }
});

test('the word does not occur in hooks, tools or the plugin manifests', () => {
  const all = [...files('hooks', /\.js(on)?$/), ...files('tools', /\.js(on)?$/), ...files('.claude-plugin', /\.json$/)];
  for (const f of all) assert.doesNotMatch(fs.readFileSync(f, 'utf8'), /fable/i, f);
});

test('definitions generated from an empty config contain no fable', (t) => {
  const dir = path.join(tmpdir(t), 'ws');
  runTool('scaffold.js', ['--target', dir, '--workspace', 'w', '--owner', 'A B']);
  assert.strictEqual(runTool('crew.js', [dir]).status, 0);
  const agents = path.join(dir, '.claude', 'agents');
  const names = fs.readdirSync(agents);
  assert.ok(names.length >= 5);
  for (const n of names) assert.doesNotMatch(fs.readFileSync(path.join(agents, n), 'utf8'), /^model:.*fable/im, n);
});
