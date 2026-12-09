'use strict';
// Workers that take everything from the brief start without CLAUDE.md
// (`omitClaudeMd`); the SubagentStart hook gives them back the directives and a short digest of AGENTS.md's hard rules.
require('./hide-windows.js');
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { tmpdir, runTool, crewOn, PLUGIN_ROOT, HERMETIC_CONFIG_DIR } = require('./helpers');

const agentFile = (dir, role) => fs.readFileSync(path.join(dir, '.claude', 'agents', `${role}.md`), 'utf8');

function ws(t) {
  const dir = path.join(tmpdir(t), 'ws');
  runTool('scaffold.js', ['--target', dir, '--workspace', 'w', '--owner', 'O', '--language', 'en', '--role', 'r']);
  crewOn(dir);
  fs.appendFileSync(path.join(dir, '.joserah', 'directives.md'), '\nDIRECTIVE-MARKER-7 keep this rule\n');
  return dir; // the CLAUDE.md stub stays: the main session gets the directives through it
}

function subagent(dir, agentType) {
  const r = spawnSync(process.execPath, [path.join(PLUGIN_ROOT, 'hooks', 'session-start.js'), 'subagent'],
    { cwd: dir, input: JSON.stringify({ agent_type: agentType }), encoding: 'utf8',
      env: { ...process.env, CLAUDE_CONFIG_DIR: HERMETIC_CONFIG_DIR, CLAUDE_PLUGIN_ROOT: '' } });
  assert.strictEqual(r.status, 0, r.stderr);
  return JSON.parse(r.stdout).hookSpecificOutput.additionalContext;
}

test('builder, scout and sentry are generated with omitClaudeMd; lead and architect are not', (t) => {
  const dir = ws(t);
  for (const r of ['builder', 'scout', 'sentry']) assert.match(agentFile(dir, r), /^omitClaudeMd: true$/m, r);
  for (const r of ['lead', 'architect']) assert.doesNotMatch(agentFile(dir, r), /omitClaudeMd/, r);
});

test('an omitting worker gets the directives and the digest of the hard rules', (t) => {
  const dir = ws(t);
  for (const type of ['builder', 'joserah:scout']) {
    const ctx = subagent(dir, type);
    assert.ok(ctx.includes('DIRECTIVE-MARKER-7'), `${type}: directives injected`);
    for (const re of [/guest/, /vault/, /never print/i, /never invent/i, /destroy|delete/i, /live system/i, /personal data/i, /Joserah <role>|— Joserah/, /English/])
      assert.match(ctx, re, `${type}: digest ${re}`);
  }
});

test('a non-omitting agent is unchanged: no digest, directives still left to CLAUDE.md', (t) => {
  const dir = ws(t);
  for (const type of ['architect', 'Explore', undefined]) {
    const ctx = subagent(dir, type);
    assert.ok(!ctx.includes('DIRECTIVE-MARKER-7'), `${type}: directives not repeated`);
    assert.doesNotMatch(ctx, /hard rules/i, `${type}: no digest`);
  }
});
