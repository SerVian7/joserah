'use strict';
require('./hide-windows.js');
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { PLUGIN_ROOT, tmpdir } = require('./helpers');
const workspace = require(path.join(PLUGIN_ROOT, 'hooks', 'lib', 'workspace'));

// A session opened in a git worktree of a workspace (e.g. <ws>/.claude/worktrees/<name>) finds the worktree's own,
// checked-out .joserah/; Connect there must still be the main workspace, or it signs with a second identity.
function mainWithWorktree(t) {
  const main = fs.realpathSync(tmpdir(t));
  const g = (cwd, ...a) => spawnSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8' });
  if (g(main, '--version').status !== 0) return null;
  fs.mkdirSync(path.join(main, '.joserah'), { recursive: true });
  fs.writeFileSync(path.join(main, '.joserah', 'config.json'), JSON.stringify({ ownerName: 'Test Owner' }));
  g(main, 'init', '-q'); g(main, 'add', '.'); g(main, 'commit', '-q', '-m', 'init');
  const wt = path.join(main, '.claude', 'worktrees', 'side');
  assert.strictEqual(g(main, 'worktree', 'add', '-q', '-b', 'side', wt).status, 0);
  // the main workspace's Connect state is not in git, so the worktree does not have it
  fs.mkdirSync(path.join(main, '.joserah', 'connect'), { recursive: true });
  fs.writeFileSync(path.join(main, '.joserah', 'connect', 'config.json'), JSON.stringify({ name: 'main-pc', port: 4792 }));
  return { main, wt };
}

test('connectRoot resolves a git worktree to the main workspace, anything else to itself', (t) => {
  const s = mainWithWorktree(t);
  if (!s) return t.skip('git unavailable');
  assert.strictEqual(workspace.findWorkspace(s.wt), s.wt, 'findWorkspace itself is unchanged');
  assert.strictEqual(workspace.connectRoot(s.wt), s.main);
  assert.strictEqual(workspace.connectRoot(path.join(s.wt, '.joserah')), s.main);
  assert.strictEqual(workspace.connectRoot(s.main), s.main);
  assert.strictEqual(workspace.connectRoot(fs.realpathSync(tmpdir(t))), null);
});

test('connect.js status run from a worktree shows the main workspace\'s Connect', (t) => {
  const s = mainWithWorktree(t);
  if (!s) return t.skip('git unavailable');
  const r = spawnSync(process.execPath, [path.join(PLUGIN_ROOT, 'tools', 'connect.js'), 'status'], {
    cwd: s.wt, encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: s.wt, JOSERAH_CONNECT_HOME: tmpdir(t) },
  });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stdout, /^name: main-pc$/m);
  assert.match(r.stdout, /^port: 4792$/m);
});
