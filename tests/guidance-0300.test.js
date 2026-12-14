'use strict';
require('./hide-windows.js');
// 0.30.0: light guidance lines from the owner's feedback issues #3-#14 and faults 4, 5, and the report-fresh switch.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { tmpdir, runTool, PLUGIN_ROOT } = require('./helpers');
const { staleReport } = require('../hooks/report-fresh');

const read = (...p) => fs.readFileSync(path.join(PLUGIN_ROOT, ...p), 'utf8');
const agents = () => read('templates', 'AGENTS.md');
const orch = () => read('skills', 'orchestrate', 'SKILL.md');

const lines = [
  ['#3 outgoing message shown first', agents, /shown to the owner in full and sent after their yes/],
  ['#5 contradicted sentence struck', agents, /contradicts is struck in the same edit/],
  ['#7 own sources first', () => read('templates', 'crew', 'builder.md'), /source we control/],
  ['#10 hook never outranks owner preference', agents, /never outranks a recorded owner preference/],
  ['#12 diff previous and current', () => read('templates', 'crew', 'builder.md'), /diff the previous and current/],
  ['F4 Lead is learned.md writer', agents, /Lead is its one writer/],
  ['F5 owner words as said', agents, /echoed dictation slip/],
  ['#4 prompt goes to a helper', orch, /approval or password prompt/],
  ['#11 start-at-login helper', orch, /start-at-login/],
  ['#14 read time on state sentences', orch, /carries its read time/],
  ['#14 approvals once', orch, /standing approval is not asked twice/],
  ['#6 upgrade code', () => read('templates', 'crew', 'builder.md'), /upgrade code/],
  ['#13 guard warns and checks', () => read('templates', 'crew', 'builder.md'), /warns and checks after/],
  ['#13 never change a script mid-machine', () => read('templates', 'crew', 'lead.md'), /mid-machine/],
  ['#8 list every record', () => read('skills', 'onepw-secrets', 'SKILL.md'), /list every record/],
];
for (const [name, get, re] of lines) test(`0.30.0 guidance: ${name}`, () => assert.match(get(), re));

test('0.30.0: staleReport "sources" counts a changed file only when the report mentions it', (t) => {
  const dir = tmpdir(t);
  const report = path.join(dir, 'r.html');
  fs.writeFileSync(report, '<html><title>Gün Sonu</title>this page covers mentioned.md only</html>');
  const T0 = Date.parse('2026-10-01T09:00:00Z');
  const calls = [{ at: T0, name: 'Artifact', input: { file_path: report } }];
  const changed = [[path.join(dir, 'unrelated.md'), T0 + 60000]];
  const title = () => 'Gün Sonu';
  assert.ok(staleReport(calls, title, changed), 'default counts every changed file');
  assert.strictEqual(staleReport(calls, title, changed, 'sources'), null, 'an unrelated change is not counted');
  assert.ok(staleReport(calls, title, [[path.join(dir, 'mentioned.md'), T0 + 60000]], 'sources'), 'a mentioned file is');
});

test('0.30.0: config reportFresh "off" silences the hook, like artifacts:false', (t) => {
  const dir = path.join(tmpdir(t), 'ws');
  runTool('scaffold.js', ['--target', dir, '--workspace', 'w', '--owner', 'O', '--language', 'Turkish', '--role', 'r']);
  const report = path.join(dir, 'report.html');
  fs.writeFileSync(report, '<html><head><title>Gün Sonu 01.10</title></head></html>');
  const tool = (ts, name, input) => JSON.stringify({ timestamp: ts, message: { content: [{ type: 'tool_use', name, input }] } });
  const transcript = path.join(dir, 't.jsonl');
  fs.writeFileSync(transcript, [
    tool('2026-10-01T09:00:00Z', 'Artifact', { file_path: report }),
    tool('2026-10-01T09:05:00Z', 'Edit', { file_path: path.join(dir, 'a.md') }),
  ].join('\n'));
  const run = (id) => spawnSync(process.execPath, [path.join(PLUGIN_ROOT, 'hooks', 'report-fresh.js')],
    { cwd: dir, encoding: 'utf8', input: JSON.stringify({ transcript_path: transcript, session_id: id }) });
  assert.strictEqual(JSON.parse(run(`g-on-${process.pid}-${Date.now()}`).stdout).decision, 'block', 'default blocks');
  const cfg = path.join(dir, '.joserah', 'config.json');
  fs.writeFileSync(cfg, JSON.stringify({ ...JSON.parse(fs.readFileSync(cfg, 'utf8')), reportFresh: 'off' }));
  const off = run(`g-off-${process.pid}-${Date.now()}`);
  assert.strictEqual(off.status, 0, off.stderr);
  assert.strictEqual(off.stdout, '');
});
