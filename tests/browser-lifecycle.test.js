'use strict';
require('./hide-windows.js');
// The test browser must never outlive its owner: 152 headless Edge instances (149 orphaned, ~26.5 GB) piled up from 17 to 23 Nov.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'); const os = require('os'); const path = require('path');
const { spawn, spawnSync } = require('child_process');
const B = require('./browser');

const skip = !B.EXE && 'no Edge/Chrome here';

// the rule that decides what may be stopped, on made-up processes: no browser needed
const ours = (dir, over = {}) => ({ pid: 500, ppid: 1, name: 'msedge.exe', t: 2000, cmd: `"msedge.exe" --headless --remote-debugging-port=0 --user-data-dir="C:/Temp/${dir}" about:blank`, ...over });
const table = (...ps) => new Map(ps.map((p) => [p.pid, p]));
test('only a browser of ours whose owner is gone is stale: marker + port + owner, never the name alone', () => {
  const owner = { pid: 77, ppid: 1, name: 'node.exe', t: 1000, cmd: 'node x' };
  const NOW = Date.now(), young = (NOW + 11644473600000) * 10000 - 60e3 * 1e4, old = (NOW + 11644473600000) * 10000 - 7200e3 * 1e4;
  assert.strictEqual(B.isStale(ours('joserah-browser-77-AbCdEf'), table(owner)), false, 'owner runs');
  assert.strictEqual(B.isStale(ours('joserah-browser-77-AbCdEf'), table()), true, 'owner gone');
  assert.strictEqual(B.isStale(ours('joserah-browser-77-AbCdEf'), table({ ...owner, t: 3000 })), true, 'owner pid taken by a younger process');
  assert.strictEqual(B.isStale(ours('joserah-browser-AbCdEf', { t: young }), table(), NOW), false, 'nameless form, young: could be a running older helper');
  assert.strictEqual(B.isStale(ours('joserah-browser-AbCdEf', { t: old }), table(), NOW), true, 'nameless form, run for hours');
  assert.strictEqual(B.isStale(ours('Profile 1'), table()), false, 'the person own profile folder');
  assert.strictEqual(B.isStale(ours('joserah-browser-77-AbCdEf', { name: 'node.exe' }), table()), false, 'not a browser by name');
  assert.strictEqual(B.isStale(ours('joserah-browser-77-AbCdEf', { cmd: '"msedge.exe" --user-data-dir="C:/Temp/joserah-browser-77-AbCdEf"' }), table()), false, 'no DevTools port');
  assert.strictEqual(B.isStale(ours('joserah-browser-77-AbCdEf', { cmd: ours('joserah-browser-77-AbCdEf').cmd + ' --type=renderer' }), table()), false, 'a child process');
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const alive = (pid) => B.processes().some((p) => p.pid === pid);
// A killed browser lingers in the process table for a moment, longer on a loaded machine: wait (at most ~15 s, counted) for it to go.
const goneSoon = async (pid) => { for (let i = 0; i < 30 && alive(pid); i++) await sleep(500); return !alive(pid); };
const mine = () => B.processes().filter((p) => B.isOurs(p) && (p.cmd || '').includes(`joserah-browser-${process.pid}-`));
const kill = (pid) => spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });

test('pages share one browser (the cap is one), and shutdown stops it and removes its profile', { skip }, async () => {
  const a = await B.open('about:blank', { wait: 0 });
  const b = await B.open('about:blank', { wait: 0 });
  const c = await B.open('about:blank', { wait: 0 });
  assert.strictEqual(mine().length, 1, 'three pages, one browser');
  const { pid, dir } = B.current();
  a.close(); b.close();
  assert.ok(alive(pid), 'closing a page leaves the shared browser for the next');
  assert.strictEqual(await c.eval('1+1'), 2, 'and the last page still works');
  c.close();
  B.shutdown();
  assert.ok(await goneSoon(pid), 'shutdown stops the browser');
  assert.ok(!fs.existsSync(dir), 'and its profile folder is gone, left: ' + (fs.existsSync(dir) ? fs.readdirSync(dir).join(',') : ''));
  assert.strictEqual(mine().length, 0);
});

test('a browser left by a process that was hard-killed (what `node --watch` does on Windows: no exit handler runs) is stopped by the next start, by exact pid; a live owner\'s browser and another profile\'s Edge are never touched', { skip }, async (t) => {
  // the owner: a node process that opens a page and prints its browser's pid and profile folder
  const code = `const B=require(${JSON.stringify(path.join(__dirname, 'browser.js'))});B.open('about:blank',{wait:0}).then(()=>{const c=B.current();console.log(JSON.stringify({owner:process.pid,pid:c.pid,dir:c.dir}));setInterval(()=>{},1e6)})`;
  const owner = spawn(process.execPath, ['-e', code], { stdio: ['ignore', 'pipe', 'ignore'] });
  const orphan = await new Promise((res, rej) => { let s = ''; owner.stdout.on('data', (d) => { s += d; if (s.includes('\n')) res(JSON.parse(s)); }); owner.on('exit', () => rej(new Error('owner died early'))); setTimeout(() => rej(new Error('owner did not report')), 20000); });
  t.after(() => { kill(orphan.pid); kill(owner.pid); });
  // another Edge, not ours: a different profile folder name, like the person's own
  const other = fs.mkdtempSync(path.join(os.tmpdir(), 'someone-else-'));
  const real = spawn(B.EXE, ['--headless', '--disable-gpu', '--remote-debugging-port=9999', `--user-data-dir=${other}`, 'about:blank'], { stdio: 'ignore' });
  // (the spawned pid is only a launcher that exits: the browser is the process carrying the profile folder)
  const realRoot = () => (B.processes().find((p) => (p.cmd || '').includes(path.basename(other)) && !/--type=/.test(p.cmd || '')) || {}).pid;
  t.after(async () => { kill(realRoot()); await sleep(1500); try { fs.rmSync(other, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 }); } catch { /* locked */ } });
  // a live owner: this process's own browser
  const live = await B.open('about:blank', { wait: 0 });
  t.after(() => { live.close(); B.shutdown(); });
  const livePid = B.current().pid;
  await sleep(1500);
  const realPid = realRoot();
  assert.ok(realPid, 'the other Edge runs');
  spawnSync('taskkill', ['/pid', String(owner.pid), '/F'], { stdio: 'ignore' });   // no /T: the browser is orphaned, as after the kill
  await sleep(800);
  assert.ok(alive(orphan.pid) && !alive(owner.pid), 'the browser outlived its owner');
  const gone = B.sweepStale();
  await sleep(500);
  assert.ok(gone.includes(orphan.pid), `swept ${gone}`);
  assert.ok(await goneSoon(orphan.pid), 'the orphan is stopped');
  assert.ok(!fs.existsSync(orphan.dir), 'and its profile folder removed');
  assert.ok(alive(livePid), 'the live owner\'s browser stays');
  assert.ok(alive(realPid), 'another profile Edge stays');
});
