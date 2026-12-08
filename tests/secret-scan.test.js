'use strict';
require('./hide-windows.js');
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { PLUGIN_ROOT, tmpdir, runTool } = require('./helpers');

test('secret-scan finds a pasted key in markdown and masks it in output', (t) => {
  const d = path.join(tmpdir(t), 'ws');
  fs.mkdirSync(d, { recursive: true });
  const secret = 'sk-' + 'a1b2c3d4'.repeat(3);
  fs.writeFileSync(path.join(d, 'note.md'), `api key: ${secret}\n`);
  const r = runTool('secret-scan.js', [d]);
  assert.strictEqual(r.status, 1);
  assert.match(r.stdout, /note\.md:1/);
  assert.ok(!r.stdout.includes(secret), 'secret never echoed whole');
});

test('secret-scan skips keys/ and exits 0 on a clean tree', (t) => {
  const d = path.join(tmpdir(t), 'ws');
  fs.mkdirSync(path.join(d, 'keys'), { recursive: true });
  fs.writeFileSync(path.join(d, 'keys', 'x.json'), '{"token":"sk-' + 'z'.repeat(24) + '"}');
  fs.writeFileSync(path.join(d, 'ok.md'), 'nothing here\n');
  assert.strictEqual(runTool('secret-scan.js', [d]).status, 0);
});

test('secret-scan reports every same-pattern secret on a shared line, not just the first', (t) => {
  const d = path.join(tmpdir(t), 'ws');
  fs.mkdirSync(d, { recursive: true });
  const s1 = 'sk-' + 'a1b2c3d4'.repeat(3);
  const s2 = 'sk-' + 'e5f6a7b8'.repeat(3);
  fs.writeFileSync(path.join(d, 'two.md'), `first ${s1} second ${s2}\n`);
  const r = runTool('secret-scan.js', [d]);
  assert.strictEqual(r.status, 1);
  assert.match(r.stdout, /2 credential-shaped strings found/);
  const hitLines = r.stdout.split('\n').filter((l) => l.startsWith('two.md:1'));
  assert.strictEqual(hitLines.length, 2, 'both secrets on the line are reported, not just the first');
  assert.ok(!r.stdout.includes(s1) && !r.stdout.includes(s2), 'neither secret is echoed whole');
});

test('secret-scan does not report clean on a fresh git init with an unstaged secret', (t) => {
  // Regression for the bug where `git ls-files` on a just-initialized repo
  // succeeds with empty stdout (nothing staged yet), and an empty-but-truthy
  // tracked-file list short-circuited the fallback filesystem walk — so the
  // scan examined zero files and still printed "clean". This is exactly the
  // state the backup skill's safety gate is in immediately after `git init`
  // and before `git add`.
  const d = path.join(tmpdir(t), 'ws');
  fs.mkdirSync(d, { recursive: true });
  spawnSync('git', ['init', '-q'], { cwd: d });
  const secret = 'sk-' + 'a1b2c3d4'.repeat(3);
  fs.writeFileSync(path.join(d, 'note.md'), `api key: ${secret}\n`);
  const r = runTool('secret-scan.js', [d]);
  assert.strictEqual(r.status, 1, 'an untracked planted secret must be found even when the git index is empty');
  assert.match(r.stdout, /note\.md:1/);
  assert.ok(!r.stdout.includes(secret), 'secret never echoed whole');
});

test('root raw/ is never scanned — vendor docs full of api_key=… are not the owner\'s notes', (t) => {
  const dir = tmpdir(t);
  fs.mkdirSync(path.join(dir, 'raw'), { recursive: true });
  fs.mkdirSync(path.join(dir, '.joserah'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.joserah', 'config.json'), '{}');
  fs.writeFileSync(path.join(dir, 'raw', 'vendor-manual.md'), 'password: s3cr3t-9real-value\n');
  const r = runTool('secret-scan.js', [dir]);
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
});

test('root imports/ is never scanned — vendor docs full of api_key=… are not the owner\'s notes', (t) => {
  const dir = tmpdir(t);
  fs.mkdirSync(path.join(dir, 'imports'), { recursive: true });
  fs.mkdirSync(path.join(dir, '.joserah'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.joserah', 'config.json'), '{}');
  fs.writeFileSync(path.join(dir, 'imports', 'vendor-manual.md'), 'password: s3cr3t-9real-value\n');
  const r = runTool('secret-scan.js', [dir]);
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
});

test('secret-scan does not report a clean tree when a listed file cannot be read', (t) => {
  // This used to delete ghost.md and leave it at that — but a file gone
  // from disk (ENOENT) is exactly the case 0.13.0 reclassified as `missing`,
  // not a scanning failure (see the "deleted from disk" test below). To
  // still exercise the genuinely-unreadable branch, a directory is put back
  // where git expects a file: EISDIR, not ENOENT — the file IS there and
  // cannot be read, which must still exit 2.
  const d = path.join(tmpdir(t), 'ws');
  fs.mkdirSync(d, { recursive: true });
  spawnSync('git', ['init', '-q'], { cwd: d });
  const ghost = path.join(d, 'ghost.md');
  fs.writeFileSync(ghost, 'nothing suspicious here\n');
  spawnSync('git', ['add', 'ghost.md'], { cwd: d });
  fs.unlinkSync(ghost); // still tracked in the git index
  fs.mkdirSync(ghost);  // ...but a directory sits where the file was listed
  const r = runTool('secret-scan.js', [d]);
  assert.strictEqual(r.status, 2, 'an unreadable tracked file must not report exit 0');
  assert.match(r.stderr, /ghost\.md/);
  assert.ok(!r.stdout.includes('No credential-shaped content found'), 'must not claim clean');
});

test('placeholder values are not findings', (t) => {
  const dir = tmpdir(t);
  fs.mkdirSync(path.join(dir, '.joserah'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.joserah', 'config.json'), '{}');
  fs.writeFileSync(path.join(dir, 'note.md'), [
    'api_key=bbbbbb',            // repeated single character
    'Password: <SIFRE>',         // angle-bracket placeholder
    'token = ${API_TOKEN}',      // env-var reference
    'secret: [api_key]',         // bracketed field name
    'password=YOUR_PASSWORD_HERE',
    'token: TBD',                // exact-word placeholder that stays on the list
    // NOTE: 'passwd: changeme' is deliberately NOT in this fixture — see the
    // "literal word password" test below. "changeme" is a real, working
    // credential when nobody rotates it, so it was dropped from
    // isPlaceholder()'s exact-word list and must trip the scan.
  ].join('\n') + '\n');
  const r = runTool('secret-scan.js', [dir]);
  assert.strictEqual(r.status, 0, r.stdout);
});

test('a real credential value still trips the scan', (t) => {
  const dir = tmpdir(t);
  fs.mkdirSync(path.join(dir, '.joserah'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.joserah', 'config.json'), '{}');
  fs.writeFileSync(path.join(dir, 'note.md'), 'password: k9$Tr0uv-real\n');
  const r = runTool('secret-scan.js', [dir]);
  assert.strictEqual(r.status, 1);
});

test('prose starting with the word Basic is not a basic-auth hit', () => {
  const { SPECIFIC } = require(path.join(PLUGIN_ROOT, 'hooks', 'lib', 'redactions'));
  const line = 'Basic Configuration overview for the router';
  const hit = SPECIFIC.some(([re]) => { re.lastIndex = 0; return re.test(line); });
  assert.strictEqual(hit, false);
});

test('a real bearer token is still redacted', () => {
  const { redact } = require(path.join(PLUGIN_ROOT, 'hooks', 'lib', 'redactions'));
  assert.match(redact('Bearer x8f3-KQ9zW2mP0aH1').text, /\[redacted\]/);
});

test('--staged scans only what is staged', (t) => {
  const dir = tmpdir(t);
  const g = (a) => require('child_process').spawnSync('git', ['-C', dir, ...a], { encoding: 'utf8' });
  if (g(['--version']).status !== 0) return t.skip('git unavailable');
  fs.mkdirSync(path.join(dir, '.joserah'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.joserah', 'config.json'), '{}');
  g(['init']);
  fs.writeFileSync(path.join(dir, 'staged.md'), 'password: k9$Tr0uv-real\n');
  fs.writeFileSync(path.join(dir, 'unstaged.md'), 'password: a7!Wq2xx-real\n');
  g(['add', 'staged.md']);
  const r = runTool('secret-scan.js', [dir, '--staged']);
  assert.strictEqual(r.status, 1);
  assert.match(r.stdout, /staged\.md/);
  assert.ok(!/unstaged\.md/.test(r.stdout), 'unstaged file not scanned');
});

test('--staged outside a git repository exits 2, never clean', (t) => {
  const dir = tmpdir(t);
  fs.mkdirSync(path.join(dir, '.joserah'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.joserah', 'config.json'), '{}');
  const r = runTool('secret-scan.js', [dir, '--staged'], { env: {} });
  assert.strictEqual(r.status, 2);
});

test('the literal word "password" as a value is a hit, not a placeholder', (t) => {
  const dir = tmpdir(t);
  fs.mkdirSync(path.join(dir, '.joserah'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.joserah', 'config.json'), '{}');
  fs.writeFileSync(path.join(dir, 'note.md'), 'password: password\n');
  const r = runTool('secret-scan.js', [dir]);
  assert.strictEqual(r.status, 1, 'a dictionary-word "password" value is a real, working credential, not a placeholder');
});

test('dictionary weak-password words are hits, not placeholders — regression for the dropped exact-word entries', (t) => {
  const dir = tmpdir(t);
  fs.mkdirSync(path.join(dir, '.joserah'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.joserah', 'config.json'), '{}');
  fs.writeFileSync(path.join(dir, 'note.md'), [
    'secret: secret',
    'passwd: changeme',
  ].join('\n') + '\n');
  const r = runTool('secret-scan.js', [dir]);
  assert.strictEqual(r.status, 1, r.stdout);
  assert.match(r.stdout, /2 credential-shaped strings found/);
});

test('--staged refuses on a workspace nested inside an ancestor repository, instead of scanning zero files and reporting clean', (t) => {
  // `git diff --cached --name-only` reports paths relative to the repo ROOT
  // (the outer repo here), not to the nested workspace directory — the
  // ancestor-repository defect this branch exists to prevent, reproduced
  // inside secret-scan.js itself.
  const outer = tmpdir(t);
  const go = (a) => require('child_process').spawnSync('git', ['-C', outer, ...a], { encoding: 'utf8' });
  if (go(['--version']).status !== 0) return t.skip('git unavailable');
  go(['init']);
  const nested = path.join(outer, 'workspace');
  fs.mkdirSync(path.join(nested, '.joserah'), { recursive: true });
  fs.writeFileSync(path.join(nested, '.joserah', 'config.json'), '{}');
  fs.writeFileSync(path.join(nested, 'note.md'), 'password: k9$Tr0uv-real\n');
  go(['add', 'workspace/note.md']);
  const r = runTool('secret-scan.js', [nested, '--staged']);
  assert.strictEqual(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /nested inside an ancestor repository|own toplevel/i);
  assert.ok(!r.stdout.includes('No credential-shaped content found'), 'must not claim clean');
});

test('--staged skips a file staged for deletion instead of calling it unreadable', (t) => {
  const dir = tmpdir(t);
  const g = (a) => require('child_process').spawnSync('git', ['-C', dir, ...a], { encoding: 'utf8' });
  if (g(['--version']).status !== 0) return t.skip('git unavailable');
  fs.mkdirSync(path.join(dir, '.joserah'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.joserah', 'config.json'), '{}');
  g(['init']);
  g(['config', 'user.email', 'test@example.com']);
  g(['config', 'user.name', 'Test']);
  fs.writeFileSync(path.join(dir, 'gone.md'), 'nothing suspicious here\n');
  g(['add', 'gone.md']);
  g(['commit', '-m', 'initial']);
  fs.unlinkSync(path.join(dir, 'gone.md'));
  g(['add', 'gone.md']); // stages the deletion
  const r = runTool('secret-scan.js', [dir, '--staged']);
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  assert.ok(!/could not read/.test(r.stderr), 'a staged deletion must not be treated as unreadable');
});

test('secret-scan skips hidden tool directories and out-of-scope root entries', (t) => {
  const d = path.join(tmpdir(t), 'ws');
  const secret = 'sk-' + 'a1b2c3d4'.repeat(3);
  fs.mkdirSync(path.join(d, '.joserah'), { recursive: true });
  fs.writeFileSync(path.join(d, '.joserah', 'config.json'), JSON.stringify({ scope: ['notes'] }));
  for (const rel of ['.codex/x.md', 'tmp/y.md', 'LOOSE.md']) {
    const p = path.join(d, rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, `api key: ${secret}\n`);
  }
  fs.mkdirSync(path.join(d, 'notes'), { recursive: true });
  fs.writeFileSync(path.join(d, 'notes', 'ok.md'), 'nothing here\n');
  assert.strictEqual(runTool('secret-scan.js', [d]).status, 0);
});

test('secret-scan still reads the selected tree and .joserah', (t) => {
  const d = path.join(tmpdir(t), 'ws');
  const secret = 'sk-' + 'a1b2c3d4'.repeat(3);
  fs.mkdirSync(path.join(d, '.joserah'), { recursive: true });
  fs.writeFileSync(path.join(d, '.joserah', 'config.json'), JSON.stringify({ scope: ['notes'] }));
  fs.mkdirSync(path.join(d, 'notes'), { recursive: true });
  fs.writeFileSync(path.join(d, 'notes', 'bad.md'), `api key: ${secret}\n`);
  assert.strictEqual(runTool('secret-scan.js', [d]).status, 1);
});

test('a hidden tool directory is skipped even with no scope key', (t) => {
  const d = path.join(tmpdir(t), 'ws');
  const secret = 'sk-' + 'a1b2c3d4'.repeat(3);
  fs.mkdirSync(path.join(d, '.codex'), { recursive: true });
  fs.writeFileSync(path.join(d, '.codex', 'x.md'), `api key: ${secret}\n`);
  fs.writeFileSync(path.join(d, 'ok.md'), 'nothing here\n');
  assert.strictEqual(runTool('secret-scan.js', [d]).status, 0);
});

// A file deleted from the working tree but not yet staged is still in
// `git ls-files`. Until 0.13.0 that made the scan exit 2 — "treating the
// workspace as unscanned" — which is the gate in front of every repository
// backup. Deleting a note mid-sweep is not corruption.
test('a tracked file deleted from disk does not make the scan report the workspace unscanned', (t) => {
  const dir = path.join(tmpdir(t), 'ws');
  runTool('scaffold.js', ['--target', dir, '--workspace', 'w', '--owner', 'O', '--language', 'en', '--role', 'r']);
  const git = (...args) => spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8' });
  git('init', '-q');
  git('config', 'user.email', 't@example.invalid');
  git('config', 'user.name', 'T');
  fs.writeFileSync(path.join(dir, 'note.md'), '# note\n\nnothing secret here.\n');
  git('add', '-A');
  git('commit', '-qm', 'first');
  fs.unlinkSync(path.join(dir, 'note.md'));   // deleted, deliberately NOT staged

  const r = runTool('secret-scan.js', [dir]);
  assert.strictEqual(r.status, 0, `exit ${r.status}: ${r.stdout}${r.stderr}`);
  assert.match(r.stdout, /No credential-shaped content found/);
  assert.match(r.stderr, /note\.md/, 'it still says which file it skipped');
  assert.match(r.stderr, /no longer on disk/, 'and why, so a real corruption is still distinguishable');
});

// ---- 0.15.0: --extract moves a stray secret into the vault ----------------
function extractWs(t, files) {
  const dir = path.join(tmpdir(t), 'ws');
  fs.mkdirSync(path.join(dir, '.joserah'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.joserah', 'config.json'), '{}');
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text);
  }
  return dir;
}
const read = (dir, rel) => fs.readFileSync(path.join(dir, rel), 'utf8');
const ref = (name) => `$(node .joserah/tools/secret.js ${name})`;
const vaultNames = (dir) => runTool('secret.js', ['--list'], { cwd: dir }).stdout.trim().split(/\r?\n/).filter(Boolean);

test('--extract without --yes proposes names, changes nothing, never shows the value', (t) => {
  const note = '.joserah/desk/tasks/now.md';
  const dir = extractWs(t, { [note]: 'password: k9Tr0uv-fake\n' });
  const r = runTool('secret-scan.js', [dir, '--extract']);
  assert.strictEqual(r.status, 1);
  assert.match(r.stdout, /now\.md:1 — pass…\[masked\] → proposed name tasks\.now\.password/);
  assert.doesNotMatch(r.stdout + r.stderr, /k9Tr0uv/);
  assert.strictEqual(read(dir, note), 'password: k9Tr0uv-fake\n');
  assert.ok(!fs.existsSync(path.join(dir, 'keys', 'secrets.json')));
});

test('--extract --yes replaces both occurrences of one token, vault holds it once, rescan is clean', (t) => {
  const note = '.joserah/knowledge/wiki/router.md';
  const secret = 'sk-' + 'f4k3f4k3'.repeat(3);
  const dir = extractWs(t, { [note]: `# Router\n\nkey ${secret}\nagain: ${secret}.\n` });
  const r = runTool('secret-scan.js', [dir, '--extract', '--yes']);
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  assert.doesNotMatch(r.stdout + r.stderr, /f4k3/);
  assert.strictEqual(read(dir, note), `# Router\n\nkey ${ref('wiki.router.api-token')}\nagain: ${ref('wiki.router.api-token')}.\n`);
  assert.deepStrictEqual(vaultNames(dir), ['wiki.router.api-token']);
  assert.strictEqual(runTool('secret.js', ['wiki.router.api-token'], { cwd: dir }).stdout, secret);
  assert.match(read(dir, '.joserah/vault-index.md'), /- wiki\.router\.api-token/);
  assert.strictEqual(runTool('secret-scan.js', [dir]).status, 0, 'the reference left behind is not a finding');
});

test('--extract replaces whole matches only — a longer token containing the value is left intact', (t) => {
  const note = '.joserah/desk/tasks/now.md';
  const dir = extractWs(t, { [note]: 'password: k9Tr0uv-fake\nprose xk9Tr0uv-fakeZ here\n' });
  assert.strictEqual(runTool('secret-scan.js', [dir, '--extract', '--yes']).status, 0);
  assert.strictEqual(read(dir, note), `password: ${ref('tasks.now.password')}\nprose xk9Tr0uv-fakeZ here\n`);
});

test('--extract keeps CRLF, gives two secrets in one note two names, and never touches keys/', (t) => {
  const keysFile = 'keys/other.json';
  const dir = extractWs(t, {
    'note.md': 'password: fake-Pw-1\r\nline two\r\npassword: fake-Pw-2\r\n',
    [keysFile]: '{"password": "fake-Pw-1"}',
  });
  assert.strictEqual(runTool('secret-scan.js', [dir, '--extract', '--yes']).status, 0);
  assert.strictEqual(read(dir, 'note.md'),
    `password: ${ref('notes.note.password')}\r\nline two\r\npassword: ${ref('notes.note.password-2')}\r\n`);
  assert.strictEqual(read(dir, keysFile), '{"password": "fake-Pw-1"}');
  assert.strictEqual(runTool('secret.js', ['notes.note.password-2'], { cwd: dir }).stdout, 'fake-Pw-2');
});

test('--extract never overwrites: a name holding a different value is a conflict, the note keeps its text', (t) => {
  const note = '.joserah/knowledge/wiki/router.md';
  const dir = extractWs(t, { [note]: 'password: fake-new-9\n' });
  runTool('secret.js', ['--set', 'wiki.router.password'], { cwd: dir, input: 'fake-old-9' });
  const r = runTool('secret-scan.js', [dir, '--extract', '--yes']);
  assert.strictEqual(r.status, 1);
  assert.match(r.stdout, /conflict wiki\.router\.password/);
  assert.doesNotMatch(r.stdout + r.stderr, /fake-/);
  assert.strictEqual(read(dir, note), 'password: fake-new-9\n');
  assert.strictEqual(runTool('secret.js', ['wiki.router.password'], { cwd: dir }).stdout, 'fake-old-9');
});
