'use strict';
require('./hide-windows.js');
// The main session's default model (owner, 2026-12-09): the plugin writes ANTHROPIC_DEFAULT_MODEL into the
// workspace's .claude/settings.json only where nobody chose, tells its own line from the user's by a stamp
// in config.json, and never reads the user's home folder.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { PLUGIN_ROOT, tmpdir, runTool } = require('./helpers');
const { applyVoiceDefault } = require('../tools/lib/voice-model');

const sPath = (d) => path.join(d, '.claude', 'settings.json');
const cPath = (d) => path.join(d, '.joserah', 'config.json');
const readJ = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
// A scaffolded workspace with neither the line nor the stamp: the state of an older workspace before its update.
const ws = (t, { settings = (s) => s, config = (c) => c } = {}) => {
  const dir = path.join(tmpdir(t), 'ws');
  runTool('scaffold.js', ['--target', dir, '--workspace', 'w', '--owner', 'A B']);
  const s = readJ(sPath(dir)); delete s.env;
  fs.writeFileSync(sPath(dir), JSON.stringify(settings(s), null, 2) + '\n');
  const c = readJ(cPath(dir)); delete c.voiceModelStamp;
  fs.writeFileSync(cPath(dir), JSON.stringify(config(c), null, 2) + '\n');
  return dir;
};
const bytes = (d) => [fs.readFileSync(sPath(d), 'utf8'), fs.readFileSync(cPath(d), 'utf8')];

test('a fresh scaffold carries the line and the stamp, and the deny rules are untouched', (t) => {
  const dir = path.join(tmpdir(t), 'ws');
  runTool('scaffold.js', ['--target', dir, '--workspace', 'w', '--owner', 'A B']);
  assert.strictEqual(readJ(sPath(dir)).env.ANTHROPIC_DEFAULT_MODEL, 'sonnet');
  assert.strictEqual(readJ(cPath(dir)).voiceModelStamp, 'sonnet');
});

test('wrote: no line and no stamp -> the line and the stamp; every other key keeps its value', (t) => {
  const dir = ws(t, { settings: (s) => ({ ...s, enabledPlugins: { x: true }, env: { OTHER: '1' } }) });
  const before = readJ(sPath(dir));
  assert.strictEqual(applyVoiceDefault(dir).action, 'wrote');
  const after = readJ(sPath(dir));
  assert.deepStrictEqual(after.permissions, before.permissions, 'the deny rules are deep-equal');
  assert.deepStrictEqual(after.enabledPlugins, before.enabledPlugins);
  assert.deepStrictEqual(after.env, { OTHER: '1', ANTHROPIC_DEFAULT_MODEL: 'sonnet' });
  assert.strictEqual(readJ(cPath(dir)).voiceModelStamp, 'sonnet');
  assert.strictEqual(applyVoiceDefault(dir).action, 'ok', 'a second run changes nothing');
});

test('kept-owner: a top-level model key in the file is never touched and no line is written', (t) => {
  const dir = ws(t, { settings: (s) => ({ ...s, model: 'opus' }) });
  const before = bytes(dir);
  assert.strictEqual(applyVoiceDefault(dir).action, 'kept-owner');
  assert.deepStrictEqual(bytes(dir), before);
});

test('kept-owner: a line that differs from the stamp is the user\'s and stays', (t) => {
  const dir = ws(t, { settings: (s) => ({ ...s, env: { ANTHROPIC_DEFAULT_MODEL: 'opus' } }), config: (c) => ({ ...c, voiceModelStamp: 'sonnet' }) });
  const before = bytes(dir);
  assert.strictEqual(applyVoiceDefault(dir).action, 'kept-owner');
  assert.deepStrictEqual(bytes(dir), before);
});

test('kept-owner: a line the user deleted after the first write is not written back', (t) => {
  const dir = ws(t, { config: (c) => ({ ...c, voiceModelStamp: 'sonnet' }) });
  const before = bytes(dir);
  assert.strictEqual(applyVoiceDefault(dir).action, 'kept-owner');
  assert.deepStrictEqual(bytes(dir), before);
});

test('a line the user wrote before any stamp existed is theirs', (t) => {
  const dir = ws(t, { settings: (s) => ({ ...s, env: { ANTHROPIC_DEFAULT_MODEL: 'sonnet' } }) });
  const before = bytes(dir);
  assert.strictEqual(applyVoiceDefault(dir).action, 'kept-owner');
  assert.deepStrictEqual(bytes(dir), before);
});

test('removed: the crew off takes the plugin\'s own line and stamp out, and only those', (t) => {
  const dir = ws(t, { settings: (s) => ({ ...s, env: { ANTHROPIC_DEFAULT_MODEL: 'sonnet', OTHER: '1' } }), config: (c) => ({ ...c, voiceModelStamp: 'sonnet', crew: false }) });
  assert.strictEqual(applyVoiceDefault(dir, { enabled: false }).action, 'removed');
  assert.deepStrictEqual(readJ(sPath(dir)).env, { OTHER: '1' });
  assert.ok(!('voiceModelStamp' in readJ(cPath(dir))));
  assert.strictEqual(readJ(cPath(dir)).crew, false);
});

test('the crew off leaves a line the user wrote alone', (t) => {
  const dir = ws(t, { settings: (s) => ({ ...s, env: { ANTHROPIC_DEFAULT_MODEL: 'opus' } }), config: (c) => ({ ...c, voiceModelStamp: 'sonnet' }) });
  const before = bytes(dir);
  assert.notStrictEqual(applyVoiceDefault(dir, { enabled: false }).action, 'removed');
  assert.deepStrictEqual(bytes(dir), before);
});

test('drift and no write under check; a crew switched off is not drift', (t) => {
  const dir = ws(t);
  const before = bytes(dir);
  assert.strictEqual(applyVoiceDefault(dir, { check: true }).action, 'drift');
  assert.deepStrictEqual(bytes(dir), before);
  const own = ws(t, { settings: (s) => ({ ...s, env: { ANTHROPIC_DEFAULT_MODEL: 'sonnet' } }), config: (c) => ({ ...c, voiceModelStamp: 'sonnet' }) });
  const own0 = bytes(own);
  assert.strictEqual(applyVoiceDefault(own, { check: true, enabled: false }).action, 'skipped');
  assert.deepStrictEqual(bytes(own), own0);
});

test('skipped on settings that are not valid JSON, or absent; the bytes stay', (t) => {
  const dir = ws(t);
  fs.writeFileSync(sPath(dir), '{ not json');
  const before = bytes(dir);
  assert.strictEqual(applyVoiceDefault(dir).action, 'skipped');
  assert.deepStrictEqual(bytes(dir), before);
  fs.rmSync(sPath(dir));
  assert.strictEqual(applyVoiceDefault(dir).action, 'skipped');
});

test('crew.js (what /joserah:update runs) writes the line, and a crew switched off takes it away again', (t) => {
  const dir = ws(t);
  const r = runTool('crew.js', [dir]);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stdout, /^wrote voice$/m);
  assert.strictEqual(readJ(sPath(dir)).env.ANTHROPIC_DEFAULT_MODEL, 'sonnet');
  const c = readJ(cPath(dir)); c.crew = false; fs.writeFileSync(cPath(dir), JSON.stringify(c, null, 2));
  assert.match(runTool('crew.js', [dir]).stdout, /^removed voice$/m);
  assert.ok(!readJ(sPath(dir)).env);
});

test('the module never reads the user\'s home folder', () => {
  const src = fs.readFileSync(path.join(PLUGIN_ROOT, 'tools', 'lib', 'voice-model.js'), 'utf8');
  assert.doesNotMatch(src, /homedir|CLAUDE_CONFIG_DIR|os\.homedir|HOME|USERPROFILE/);
});
