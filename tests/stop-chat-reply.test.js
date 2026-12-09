'use strict';
require('./hide-windows.js');
// Stop hooks: a plain chat answer is never held, however long it is or whatever it quotes (owner, 2026-11-23: he
// cannot read Markdown files; the old length/fence rule demanded a Markdown file or a page for any long reply).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { tmpdir, runTool, PLUGIN_ROOT } = require('./helpers');

const STOP = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'hook-payloads', 'fg-Stop1.json'), 'utf8'));
const stopCommands = () => JSON.parse(fs.readFileSync(path.join(PLUGIN_ROOT, 'hooks', 'hooks.json'), 'utf8')).hooks.Stop
  .flatMap((g) => g.hooks.map((h) => h.command));

test('no registered Stop hook blocks a long chat reply or one with a fenced block', (t) => {
  const ws = path.join(tmpdir(t), 'ws');
  runTool('scaffold.js', ['--target', ws, '--workspace', 'w', '--owner', 'A B']);
  const state = path.join(tmpdir(t), 'state');
  fs.mkdirSync(state);
  const lines = Array.from({ length: 20 }, (_, i) => `madde ${i + 1}`).join('\n');
  const fenced = ['Taslak:', '```', 'a', 'b', 'c', 'd', '```'].join('\n');
  for (const cfg of [{}, { artifacts: false }]) {
    const file = path.join(ws, '.joserah', 'config.json');
    fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), ...cfg }));
    for (const reply of [lines, fenced]) {
      for (const command of stopCommands()) {
        const r = spawnSync('bash', ['-c', command.replace('${CLAUDE_PLUGIN_ROOT}', PLUGIN_ROOT.split(path.sep).join('/'))], {
          cwd: ws, input: JSON.stringify({ ...STOP, cwd: ws, last_assistant_message: reply }), encoding: 'utf8',
          env: { ...process.env, JOSERAH_STATE_DIR: state }, timeout: 8000,
        });
        assert.doesNotMatch(r.stdout, /"decision":\s*"block"/, `${command} blocked a chat reply: ${r.stdout}`);
      }
    }
  }
});
