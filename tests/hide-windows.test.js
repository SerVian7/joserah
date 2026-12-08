'use strict';
require('./hide-windows');
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const cp = require('child_process');

test('a child spawned by a test is hidden by default, with or without options and callback', async () => {
  // windowsHide is not observable from the child: this proves every call shape still runs after the rewrite.
  assert.strictEqual(cp.spawnSync(process.execPath, ['-v']).status, 0);
  assert.strictEqual(cp.spawnSync(process.execPath, ['-v'], { encoding: 'utf8' }).status, 0);
  assert.match(cp.execFileSync(process.execPath, ['-v'], { encoding: 'utf8' }), /^v\d/);
  assert.match(cp.execSync('echo hi', { encoding: 'utf8' }), /hi/);
  assert.strictEqual(cp.spawnSync(process.execPath, ['-v'], { windowsHide: false }).status, 0);
  const out = await new Promise((res) => cp.exec('echo cb', (e, o) => res(o)));
  assert.match(out, /cb/);
  const code = await new Promise((res) => cp.spawn(process.execPath, ['-v'], { stdio: 'ignore' }).on('close', res));
  assert.strictEqual(code, 0);
  const viaFile = await new Promise((res) => cp.execFile(process.execPath, ['-v'], (e, o) => res(o)));
  assert.match(viaFile, /^v\d/);
});

test('the wrapper adds windowsHide: true unless the caller chose', () => {
  const real = {}; // the shape rewrite is the module's own: exercise it through a stand-in
  const src = fs.readFileSync(path.join(__dirname, 'hide-windows.js'), 'utf8');
  const hidden = new Function('isOptsSrc', `${src.match(/const isOpts[^\n]*\n[\s\S]*?\n}\n/)[0]}\nreturn hidden;`)();
  assert.deepStrictEqual(hidden(['node', ['-v']]), ['node', ['-v'], { windowsHide: true }]);
  assert.deepStrictEqual(hidden(['node', ['-v'], { cwd: 'x' }]), ['node', ['-v'], { cwd: 'x', windowsHide: true }]);
  assert.deepStrictEqual(hidden(['node', { cwd: 'x' }]), ['node', { cwd: 'x', windowsHide: true }]);
  assert.deepStrictEqual(hidden(['echo']), ['echo', { windowsHide: true }]);
  assert.deepStrictEqual(hidden(['node', ['-v'], { windowsHide: false }]), ['node', ['-v'], { windowsHide: false }]);
  const cb = () => {};
  assert.deepStrictEqual(hidden(['node', ['-v'], cb]), ['node', ['-v'], { windowsHide: true }, cb]);
  assert.deepStrictEqual(hidden(['node', ['-v'], { cwd: 'x' }, cb]), ['node', ['-v'], { cwd: 'x', windowsHide: true }, cb]);
  assert.deepStrictEqual(hidden(['echo', cb]), ['echo', { windowsHide: true }, cb]);
});

// Every test file that can start a process takes the patch first (root and server suites).
test('every test file that uses child_process requires hide-windows first', () => {
  const roots = [[__dirname, /\.(js|cjs|mjs)$/], [path.join(__dirname, '..', 'server', 'test'), /\.(ts|mjs)$/]];
  const bad = [];
  const walk = (d, re) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) { if (e.name !== 'node_modules') walk(p, re); continue; }
      if (!re.test(e.name) || e.name === 'hide-windows.js' || e.name === 'hide-windows.test.js') continue;
      const text = fs.readFileSync(p, 'utf8');
      if (!/child_process/.test(text)) continue;
      const head = text.split('\n').slice(0, 12).join('\n');
      if (!/hide-windows/.test(head)) bad.push(path.relative(path.join(__dirname, '..'), p));
    }
  };
  for (const [d, re] of roots) walk(d, re);
  assert.deepStrictEqual(bad, [], 'these start processes without the hidden-window default');
});
