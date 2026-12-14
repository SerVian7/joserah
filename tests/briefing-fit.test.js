'use strict';
require('./hide-windows.js');
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { tmpdir, runTool, PLUGIN_ROOT, HERMETIC_CONFIG_DIR, crewOn } = require('./helpers');
const { MAX_HOOK_CHARS } = require(path.join(PLUGIN_ROOT, 'hooks', 'lib', 'standing-context'));

function ws(t) {
  const dir = path.join(tmpdir(t), 'ws');
  runTool('scaffold.js', ['--target', dir, '--workspace', 'w', '--owner', 'O', '--language', 'en', '--role', 'r']);
  fs.rmSync(path.join(dir, 'CLAUDE.md'));
  return dir;
}
function ctxOf(name, cwd) {
  const r = spawnSync(process.execPath, [path.join(PLUGIN_ROOT, 'hooks', name)], {
    cwd, input: '', encoding: 'utf8', env: { ...process.env, CLAUDE_CONFIG_DIR: HERMETIC_CONFIG_DIR, CLAUDE_PLUGIN_ROOT: '' } });
  assert.strictEqual(r.status, 0, r.stderr);
  return JSON.parse(r.stdout).hookSpecificOutput.additionalContext;
}
const iso = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

test('0.30.0: over budget, the role shrinks and the directives and all principles arrive whole, uncut', (t) => {
  const dir = ws(t);
  const dirLines = Array.from({ length: 30 }, (_, i) => `- DIRECTIVE-${i}: a standing rule of this workspace, written out at some length so it matters.`);
  fs.writeFileSync(path.join(dir, '.joserah', 'directives.md'), '# Directives\n\n## Rules\n' + dirLines.join('\n') + '\n- DIRECTIVE-END');
  const pr = Array.from({ length: 14 }, (_, i) => `### Principle ${i}\n\nBODY-${i}: the distilled rule, with its reason, long enough to be a real principle of the workspace.`);
  fs.writeFileSync(path.join(dir, '.joserah', 'principles.md'), '# Principles\n\n' + pr.join('\n\n') + '\n\nPRINCIPLES-END');
  fs.writeFileSync(path.join(dir, 'JOSERAH-ROLE.md'), '# role\n\n' + 'a filler line in the role file, repeated.\n'.repeat(120));
  const out = ctxOf('session-start.js', dir);
  assert.ok(out.length <= MAX_HOOK_CHARS, `${out.length} > ${MAX_HOOK_CHARS}`);
  assert.match(out, /DIRECTIVE-END/);
  assert.match(out, /PRINCIPLES-END/);
  for (let i = 0; i < 14; i++) assert.match(out, new RegExp(`BODY-${i}:`));
  assert.doesNotMatch(out, /\[cut\]/, 'directives and principles must never carry a cut');
});

function learnedFile(dir, entries) {
  fs.writeFileSync(path.join(dir, '.joserah', 'learned.md'), '# learned\n\n' + entries.join('\n\n') + '\n');
}
test('0.30.0: a new learned.md entry reaches the next briefing as a recent correction, ahead of the journal', (t) => {
  const dir = ws(t);
  ctxOf('session-brief.js', dir); // creates today's stub
  const longEntry = (d, tag) => `## ${d} rule ${tag}\n\n**Rule** ${tag}-RULE short rule line.\n\n` + 'a long body, the way real rules are written.\n'.repeat(45);
  learnedFile(dir, ['2026-09-10', '2026-09-11', '2026-09-12', '2026-09-13'].map((d, i) => longEntry(d, `OLD${i}`)));
  const day = path.join(dir, '.joserah', 'desk', 'daily', iso().slice(0, 4), `${iso()}.md`);
  fs.writeFileSync(day, '# today\n\n## Top of mind\n- x\n\n## Done today\n' + '- done, at length.\n'.repeat(200));
  fs.writeFileSync(path.join(dir, '.joserah', 'desk', 'tasks', 'now.md'),
    '# now\n\n' + '- [ ] a task long enough to matter, written out at length.\n'.repeat(40));
  learnedFile(dir, [`## ${iso()} fresh\n\n**Rule** FRESH-CORRECTION never do the thing.\n\n**Reason** because.`,
    ...['2026-09-10', '2026-09-11', '2026-09-12', '2026-09-13'].map((d, i) => longEntry(d, `OLD${i}`))]);
  const out = ctxOf('session-brief.js', dir);
  assert.match(out, /### Recent corrections/);
  assert.match(out, /FRESH-CORRECTION never do the thing/);
  assert.ok(out.indexOf('### Recent corrections') < out.indexOf("### Today's journal"));
  assert.ok(out.length <= MAX_HOOK_CHARS, `${out.length}`);
});

test('0.30.0: an entry already in principles.md is not repeated as a recent correction', (t) => {
  const dir = ws(t);
  learnedFile(dir, ['## 2026-12-01 already distilled\n\n**Rule** ALREADY-DISTILLED-RULE.']);
  fs.writeFileSync(path.join(dir, '.joserah', 'principles.md'), '# P\n\n- already distilled: ALREADY-DISTILLED-RULE.');
  const out = ctxOf('session-brief.js', dir);
  assert.doesNotMatch(out, /### Recent corrections/);
});

test('0.30.0: the Voice line carries the three tiers, the not-a-work-order rule and the short-reply rule', (t) => {
  const dir = ws(t);
  crewOn(dir);
  const out = ctxOf('session-start.js', dir);
  assert.match(out, /own records[^.]*at once yourself[^.]*never ask "shall I read/i);
  assert.match(out, /never[^.]*reader agent/i);
  assert.match(out, /live remote system[^.]*after the owner's yes/i);
  assert.match(out, /you may start a researcher yourself[^.]*never do web research[^.]*blocking work goes to an agent/i);
  assert.match(out, /remark, comment or thought aloud is not a work order/i);
  assert.match(out, /explicit order/i);
  assert.match(out, /short and casual[^.]*no lists or headings[^.]*no recap/i);
});
