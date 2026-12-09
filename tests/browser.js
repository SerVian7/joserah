'use strict';
require('./hide-windows.js');
// A real browser (Edge or Chrome, headless) driven over the DevTools protocol; Edge prints nothing to a pipe, so no --dump-dom.
//
// One browser per process, shared by every page (the cap is one); it is stopped when the process exits or is signalled, and a browser left by a
// process that was killed outright (`node --watch` does that on Windows: no exit handler runs) is found and stopped by the next start. A browser is
// ours only by its own marker: a user-data-dir named `joserah-browser-<owner pid>-<random>` and a DevTools port, never by process name alone, and it
// is stopped only when its owner no longer runs, by exact pid. The person's own Edge has neither marker and is never touched.
// Why the owner is in the folder name: Edge's first process hands over to the real one and exits, so the real browser's parent is always dead and
// says nothing; and taskkill on the spawned pid (what this helper used to do) hit nothing, so no close() ever stopped a browser.
// (23 Nov: 152 instances had piled up since 17 Nov, 149 orphaned, about 26.5 GB.)
const fs = require('fs'); const os = require('os'); const path = require('path');
const { spawn, spawnSync } = require('child_process');

const EXE = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe'].find((p) => fs.existsSync(p));
const PREFIX = 'joserah-browser-';
const LEGACY_MS = 3600e3;   // a browser from before the owner was in the name: stale when it has run this long (a test file takes minutes)
const STALE_DIR_MS = 120000;   // an unreferenced profile folder younger than this may belong to a browser still starting
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Every running process: { pid, ppid, name, t (start, file time), cmd }. Windows only (PowerShell); elsewhere none. */
function processes() {
  if (process.platform !== 'win32') return [];
  const ps = '$ErrorActionPreference="SilentlyContinue";@(Get-CimInstance Win32_Process | ForEach-Object { [pscustomobject]@{ pid=[int]$_.ProcessId; ppid=[int]$_.ParentProcessId; name=$_.Name; t=$(if($_.CreationDate){[int64]$_.CreationDate.ToFileTimeUtc()}else{[int64]0}); cmd=$_.CommandLine } }) | ConvertTo-Json -Compress';
  const r = spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', ps], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  try { const j = JSON.parse(r.stdout); return Array.isArray(j) ? j : [j]; } catch { return []; }
}
const userDir = (cmd) => { const m = /--user-data-dir=(?:"([^"]+)"|(\S+))/.exec(cmd || ''); return m ? (m[1] || m[2]) : null; };
/** A browser's main process that this helper started: a browser by name, a DevTools port, and our profile-folder marker; not a child (`--type=`). */
function isOurs(p) {
  const cmd = p.cmd || '', d = userDir(cmd);
  return /^(msedge|chrome)\.exe$/i.test(p.name || '') && !/--type=/.test(cmd) && /--remote-debugging-port=/.test(cmd) && !!d && path.basename(d).startsWith(PREFIX);
}
const kill = (pid) => { try { spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' }); } catch { /* gone */ } };
// A killed browser's files stay locked for a moment (up to a few seconds, longer on a loaded machine: 20 s at most): retry; what is left is removed by the next start's sweep.
const rm = (dir) => {
  for (let i = 0; i < 100; i++) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* locked */ }
    if (!fs.existsSync(dir)) return;
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 200);
  }
};
/** The owner pid in a profile folder's name (`joserah-browser-<pid>-<random>`), or null for the older nameless form. */
const ownerOf = (dir) => { const m = /^joserah-browser-(\d+)-[A-Za-z0-9_-]+$/.exec(path.basename(dir || '')); return m ? Number(m[1]) : null; };
const fileTime = (ms) => (ms + 11644473600000) * 10000;   // Windows file time: 100 ns since 1601
/**
 * Whether a process is a browser of ours whose owner is gone: its owner pid is not running (or was taken by a younger process: its start is
 * after the browser's), or, with no owner in the name, it has run longer than LEGACY_MS. `byPid`: Map of every running process.
 */
function isStale(p, byPid, nowMs = Date.now()) {
  if (!isOurs(p)) return false;
  const owner = ownerOf(userDir(p.cmd));
  if (owner === null) return fileTime(nowMs) - p.t > fileTime(LEGACY_MS) - fileTime(0);
  const o = byPid.get(owner);
  return !(o && o.t <= p.t);
}
const same = (a, b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();

/**
 * Stops the browsers of ours whose starting process no longer runs (its pid is gone, or taken by a younger process), by exact pid and with their
 * children, and removes their profile folders and any older `joserah-browser-*` folder no live browser uses. Returns the pids stopped.
 */
function sweepStale() {
  const all = processes(), byPid = new Map(all.map((p) => [p.pid, p]));
  const killed = [], live = [];
  for (const p of all.filter(isOurs)) {
    const dir = userDir(p.cmd);
    if (!isStale(p, byPid)) { live.push(dir); continue; }   // its owner still runs
    kill(p.pid); killed.push(p.pid); rm(dir);
  }
  const tmp = os.tmpdir();
  for (const n of fs.readdirSync(tmp)) {
    if (!n.startsWith(PREFIX)) continue;
    const dir = path.join(tmp, n);
    try { if (live.some((l) => same(l, dir)) || Date.now() - fs.statSync(dir).mtimeMs < STALE_DIR_MS) continue; } catch { continue; }
    rm(dir);
  }
  return killed;
}

let shared = null, starting = null, hooked = false;
/** The shared browser now: { pid, dir, port }, or null. */
const current = () => (shared ? { pid: shared.root, dir: shared.dir, port: shared.port } : null);
/** Stops the shared browser and removes its profile folder. Safe to call twice; runs on exit and on SIGINT/SIGTERM/SIGHUP. */
function shutdown() {
  const s = shared; shared = null;
  if (!s) return;
  kill(s.root ?? (processes().find((p) => isOurs(p) && userDir(p.cmd) === s.dir) || {}).pid); rm(s.dir);
}
function hook() {
  if (hooked) return; hooked = true;
  process.on('exit', shutdown);
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => { shutdown(); process.exit(1); });
}
async function browser() {
  if (shared) return shared;
  if (!starting) starting = (async () => {
    if (!EXE) throw new Error('no Edge or Chrome here');
    sweepStale();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), `${PREFIX}${process.pid}-`));
    const proc = spawn(EXE, ['--headless', '--disable-gpu', '--remote-debugging-port=0', `--user-data-dir=${dir}`, 'about:blank'], { stdio: 'ignore' });
    proc.unref();   // the process may end while it runs: the exit hook stops it
    hook();
    let port = 0;
    for (let i = 0; i < 100 && !port; i++) {
      await sleep(200);
      try { port = Number(fs.readFileSync(path.join(dir, 'DevToolsActivePort'), 'utf8').split(/\r?\n/)[0]) || 0; } catch { /* not up yet */ }
    }
    // The spawned pid is only a launcher that exits: the browser is the process that carries our profile folder.
    const root = (processes().find((p) => isOurs(p) && userDir(p.cmd) === dir) || {}).pid;
    if (!port || !root) { if (root) kill(root); rm(dir); throw new Error('browser did not start'); }
    shared = { proc, dir, port, root };
    return shared;
  })().finally(() => { starting = null; });
  return starting;
}

/** page(url, {width, height, wait}) -> {eval(expr), shot(file), close()}: a tab of the shared browser. */
async function open(url, { width = 1280, height = 900, wait = 2500 } = {}) {
  const b = await browser();
  const target = await (await fetch(`http://127.0.0.1:${b.port}/json/new?about:blank`, { method: 'PUT' })).json();
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let n = 0; const waiting = new Map();
  ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && waiting.has(d.id)) { waiting.get(d.id)(d); waiting.delete(d.id); } };
  const send = (method, params = {}) => new Promise((res, rej) => { const id = ++n; waiting.set(id, (d) => (d.error ? rej(new Error(d.error.message)) : res(d.result))); ws.send(JSON.stringify({ id, method, params })); });
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url });
  await sleep(wait);
  return {
    eval: async (expr) => { const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails)); return r.result.value; },
    shot: async (file, full = true) => { const r = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: full }); fs.writeFileSync(file, Buffer.from(r.data, 'base64')); },
    close: () => { try { ws.close(); } catch { /* closed */ } fetch(`http://127.0.0.1:${b.port}/json/close/${target.id}`).catch(() => {}); },
  };
}
module.exports = { EXE, open, shutdown, sweepStale, current, processes, isOurs, isStale };
