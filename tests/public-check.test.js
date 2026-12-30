'use strict';
require('./hide-windows.js');
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { PLUGIN_ROOT, tmpdir } = require('./helpers');

const TOOL = path.join(PLUGIN_ROOT, 'tools', 'public-check.js');
const HOOKS = path.join(PLUGIN_ROOT, '.githooks');

// Every name here is invented. Anything the checker would stop is put together at run time, so that
// this file itself passes the check.
const NAME = 'Zelda Quimby';
const q = (s) => '"' + s + '"';
const quoteLine = () => 'Rule kept (owner, ' + '2026-01-02): ' + q('always do it this way');
const mail = () => 'zq' + '@' + 'quimby-works.io';
const key = () => 'sk-' + 'a1b2c3d4'.repeat(3);

function write(dir, rel, text) {
  const p = path.join(dir, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, text, 'utf8');
}

// A workspace (optionally with the private list and people notes) holding a product repository,
// plus a bare repository to push to. git sees no global or system config.
function setup(t, { list = NAME + '\n', people = [], workspace = true } = {}) {
  const top = tmpdir(t);
  const ws = path.join(top, 'ws');
  if (workspace) write(ws, '.joserah/config.json', '{}');
  if (workspace && list !== null) write(ws, '.joserah/private-names.txt', list);
  for (const p of people) write(ws, `.joserah/knowledge/people/${p}.md`, '# note\n');
  const repo = path.join(ws, 'repo');
  const bare = path.join(top, 'remote.git');
  fs.mkdirSync(repo, { recursive: true });
  write(top, 'gitconfig', '[user]\n\tname = Test\n\temail = test@example.com\n[init]\n\tdefaultBranch = main\n');
  const env = { ...process.env, GIT_CONFIG_GLOBAL: path.join(top, 'gitconfig'), GIT_CONFIG_NOSYSTEM: '1' };
  const raw = (args, cwd = repo) => spawnSync('git', args, { cwd, env, encoding: 'utf8' });
  const git = (...args) => {
    const r = raw(args);
    assert.strictEqual(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
    return r.stdout.trim();
  };
  git('init', '-q');
  assert.strictEqual(raw(['init', '-q', '--bare', bare], top).status, 0);
  git('remote', 'add', 'origin', bare);
  const check = (args, input) => spawnSync(process.execPath, [TOOL, ...args], { cwd: repo, env, input, encoding: 'utf8' });
  const commit = (rel, text, message = 'change') => {
    write(repo, rel, text);
    git('add', rel);
    git('commit', '-q', '--no-verify', '-m', message);
  };
  const hook = () => git('config', 'core.hooksPath', HOOKS);
  return { top, ws, repo, bare, git, raw, check, commit, hook };
}

const stage = (s, rel, text) => { write(s.repo, rel, text); s.git('add', rel); };

test('staged: a private name stops it, with file, line, kind and term', (t) => {
  const s = setup(t);
  stage(s, 'docs/a.md', 'fine\nasked by zelda quimby today\n');
  const r = s.check(['staged']);
  assert.strictEqual(r.status, 1, r.stderr);
  assert.match(r.stderr, /docs\/a\.md:2: private name "zelda quimby"/);
});

test('staged: whole words only, and Turkish letters fold both ways', (t) => {
  const s = setup(t, { list: '# comment line\n\nŞirin\nIsilgan\nada\n' });
  stage(s, 'a.md', 'adapter and Sirinler are fine\n# comment line\n');
  assert.strictEqual(s.check(['staged']).status, 0);
  stage(s, 'a.md', "SIRIN wrote\nışılgan came\nAda's note\n");
  const r = s.check(['staged']);
  assert.strictEqual(r.status, 1);
  assert.match(r.stderr, /a\.md:1: private name "SIRIN"/);
  assert.match(r.stderr, /a\.md:2: private name "ışılgan"/);
  assert.match(r.stderr, /a\.md:3: private name "Ada"/);
});

test('staged: full names come from the people notes; one-word file names do not', (t) => {
  const s = setup(t, { people: ['orhan-nobody', 'index'] });
  stage(s, 'a.md', 'the index of orhan\n');
  assert.strictEqual(s.check(['staged']).status, 0);
  stage(s, 'a.md', 'Orhan Nobody\nsee people/orhan-nobody.md\n');
  const r = s.check(['staged']);
  assert.strictEqual(r.status, 1);
  assert.match(r.stderr, /a\.md:1: private name/);
  assert.match(r.stderr, /a\.md:2: private name/);
});

test('staged: only added lines are judged', (t) => {
  const s = setup(t);
  s.commit('old.md', `${NAME}\nkeep\n${quoteLine()}\n`);
  stage(s, 'old.md', `${NAME}\nkeep\n${quoteLine()}\nnew clean line\n`);
  assert.strictEqual(s.check(['staged']).status, 0);
  stage(s, 'old.md', 'keep\n');
  assert.strictEqual(s.check(['staged']).status, 0);
  s.git('reset', '-q', '--hard');
  s.git('mv', 'old.md', 'moved.md');
  assert.strictEqual(s.check(['staged']).status, 0, 'a rename adds no line');
});

test('staged: licence, plugin manifests and package.json author keep their names, nothing else does', (t) => {
  const s = setup(t);
  stage(s, 'LICENSE', `Copyright ${NAME}\n`);
  stage(s, '.claude-plugin/plugin.json', `{ "author": { "name": "${NAME}" } }\n`);
  stage(s, '.antigravity-plugin/plugin.json', `{ "author": "${NAME}" }\n`);
  stage(s, 'package.json', `{\n  "author": {\n    "name": "${NAME}"\n  },\n  "name": "x"\n}\n`);
  stage(s, 'sub/package.json', `{\n  "author": "${NAME}"\n}\n`);
  assert.strictEqual(s.check(['staged']).status, 0, s.check(['staged']).stderr);
  stage(s, 'package.json', `{\n  "author": "${NAME}",\n  "description": "for ${NAME}"\n}\n`);
  const r = s.check(['staged']);
  assert.strictEqual(r.status, 1);
  assert.match(r.stderr, /package\.json:3: private name/);
  assert.doesNotMatch(r.stderr, /package\.json:2/);
});

test('without the private list the other checks still run and it says names were not checked', (t) => {
  const s = setup(t, { workspace: false });
  stage(s, 'a.md', `${NAME}\n`);
  let r = s.check(['staged']);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(r.stderr.trim().split('\n').length, 1);
  assert.match(r.stderr, /names were not checked/);
  stage(s, 'a.md', `${quoteLine()}\nwrite to ${mail()}\napi key: ${key()}\n`);
  r = s.check(['staged']);
  assert.strictEqual(r.status, 1);
  assert.match(r.stderr, /a\.md:1: quoted words/);
  assert.match(r.stderr, /a\.md:2: mail address/);
  assert.match(r.stderr, /a\.md:3: secret/);
  assert.ok(!r.stderr.includes(key()), 'a secret is never printed whole');
});

test('quotations beside a decision mark, in their usual shapes', (t) => {
  const s = setup(t);
  const said = q('never ship on a friday');
  const day = '2026-01-02';
  stage(s, 'a.md', [
    'owner, ' + day + ': ' + said,
    'the rule (owner: ' + said + ')',
    said + ' (owner, ' + day + ')',
    'Owner: ' + said + ' (' + day + ')',
    '(owner, ' + day + ') “never ship on a friday”',
  ].join('\n') + '\n');
  const r = s.check(['staged']);
  for (let n = 1; n <= 5; n++) assert.match(r.stderr, new RegExp(`a\\.md:${n}: quoted words`), `line ${n}`);
});

test('ordinary text passes: example and noreply mail, a plain owner mark, code that handles tokens', (t) => {
  const s = setup(t);
  stage(s, 'a.md', [
    'a@example.com b@mail.example.org c@users.noreply.github.com noreply' + '@' + 'anthropic.com',
    'git' + '@' + 'github.com:someone/thing.git and logo' + '@' + '2x.png',
    'decided (owner, 2026-01-02); the button says "release now"',
    'owner: ' + q('A B'),
    'the stub is one line' + '\\n' + '@' + 'AGENTS.md',
  ].join('\n') + '\n');
  stage(s, 'a.js', [
    'const token = readToken();',
    "const FIELDS = { password: 'password' };",
    "die(1, 'secret: give a name');",
    'scaffold(owner, "A B");',
  ].join('\n') + '\n');
  const r = s.check(['staged']);
  assert.strictEqual(r.status, 0, r.stderr);
});

test('long lines are judged quickly', (t) => {
  const s = setup(t);
  stage(s, 'a.md', 'some words here '.repeat(1500) + '\n');
  const start = Date.now();
  assert.strictEqual(s.check(['staged']).status, 0);
  assert.ok(Date.now() - start < 10000, `took ${Date.now() - start} ms`);
});

test('a secret written as a literal in code stops it', (t) => {
  const s = setup(t);
  stage(s, 'a.js', 'const password = ' + q('s3cr3t-9real') + ';\nconst k = ' + q(key()) + ';\n');
  const r = s.check(['staged']);
  assert.strictEqual(r.status, 1);
  assert.match(r.stderr, /a\.js:1: secret/);
  assert.match(r.stderr, /a\.js:2: secret/);
});

test('message: a hit stops it; git comment lines and the verbose diff are not judged', (t) => {
  const s = setup(t);
  const file = path.join(s.top, 'MSG');
  fs.writeFileSync(file, `fix: a thing\n\n# Author: ${NAME}\n# ------------------------ >8 ------------------------\n+${NAME}\n`);
  assert.strictEqual(s.check(['message', file]).status, 0);
  fs.writeFileSync(file, `fix: a thing\n\nas ${NAME} wished\n`);
  const r = s.check(['message', file]);
  assert.strictEqual(r.status, 1);
  assert.match(r.stderr, /message:3: private name/);
  assert.strictEqual(s.check(['message', path.join(s.top, 'absent')]).status, 1);
});

test('the hooks are in git as executable files', () => {
  const r = spawnSync('git', ['-C', PLUGIN_ROOT, 'ls-files', '-s', '.githooks'], { encoding: 'utf8' });
  const lines = r.stdout.trim().split('\n');
  assert.deepStrictEqual(lines.map((l) => l.split('\t')[1]).sort(),
    ['.githooks/commit-msg', '.githooks/pre-commit', '.githooks/pre-push']);
  for (const l of lines) assert.match(l, /^100755 /);
});

test('a real commit is stopped by the pre-commit and commit-msg hooks', (t) => {
  const s = setup(t);
  s.hook();
  stage(s, 'a.md', `${NAME}\n`);
  let r = s.raw(['commit', '-q', '-m', 'add']);
  assert.notStrictEqual(r.status, 0);
  assert.match(r.stderr, /a\.md:1: private name/);
  stage(s, 'a.md', 'clean\n');
  r = s.raw(['commit', '-q', '-m', `add for ${NAME}`]);
  assert.notStrictEqual(r.status, 0);
  assert.match(r.stderr, /message:1: private name/);
  r = s.raw(['commit', '-q', '-m', 'add']);
  assert.strictEqual(r.status, 0, r.stderr);
});

test('a real push: clean passes; a name, a quote and a message hit are stopped', (t) => {
  const s = setup(t);
  s.hook();
  s.commit('a.md', 'clean\n');
  let r = s.raw(['push', 'origin', 'main']);
  assert.strictEqual(r.status, 0, r.stderr);

  const base = s.git('rev-parse', 'HEAD');
  const cases = [
    [() => s.commit('b.md', `one\n${NAME}\n`), /commit [0-9a-f]{7,} b\.md:2: private name/],
    [() => s.commit('b.md', `${quoteLine()}\n`), /commit [0-9a-f]{7,} b\.md:1: quoted words/],
    [() => s.commit('b.md', 'clean\n', `subject\n\nfor ${NAME}`), /commit [0-9a-f]{7,} message:3: private name/],
    // added and taken out again: the history still carries it
    [() => { s.commit('b.md', `${NAME}\n`); s.commit('b.md', 'gone\n'); }, /b\.md:1: private name/],
  ];
  for (const [make, expected] of cases) {
    make();
    r = s.raw(['push', 'origin', 'main']);
    assert.notStrictEqual(r.status, 0, 'push must be stopped');
    assert.match(r.stderr, expected);
    assert.strictEqual(s.git('ls-remote', 'origin', 'refs/heads/main').split('\t')[0], base);
    s.git('reset', '-q', '--hard', base);
  }
});

test('push: only what the remote lacks is judged, for a new branch too; deleting a ref passes', (t) => {
  const s = setup(t);
  s.commit('old.md', `${NAME}\n`, `accepted long ago for ${NAME}`);
  s.git('push', '-q', 'origin', 'main'); // before the hooks were switched on
  s.hook();
  s.git('checkout', '-q', '-b', 'topic');
  s.commit('new.md', 'clean\n');
  let r = s.raw(['push', 'origin', 'topic']);
  assert.strictEqual(r.status, 0, r.stderr);
  s.git('checkout', '-q', '-b', 'other');
  s.commit('n2.md', `${NAME}\n`);
  r = s.raw(['push', 'origin', 'other']);
  assert.notStrictEqual(r.status, 0);
  r = s.raw(['push', 'origin', '--delete', 'topic']);
  assert.strictEqual(r.status, 0, r.stderr);
});

test('push: an annotated tag message is judged', (t) => {
  const s = setup(t);
  s.commit('a.md', 'clean\n');
  s.git('push', '-q', 'origin', 'main');
  s.hook();
  s.git('tag', '-a', 'v1', '-m', `release for ${NAME}`);
  const r = s.raw(['push', 'origin', 'v1']);
  assert.notStrictEqual(r.status, 0);
  assert.match(r.stderr, /tag [0-9a-f]{7,} message:1: private name/);
});

test('a merge is judged for what it adds itself, not for what a parent already had', (t) => {
  const s = setup(t);
  s.commit('a.md', 'base\n');
  s.git('checkout', '-q', '-b', 'side');
  s.commit('old.md', `${NAME}\n`);
  s.commit('a.md', 'side\n');
  s.git('push', '-q', 'origin', 'side');
  s.git('checkout', '-q', 'main');
  s.commit('a.md', 'main\n');
  s.git('push', '-q', 'origin', 'main');
  s.hook();
  assert.notStrictEqual(s.raw(['merge', 'side']).status, 0, 'a conflict is expected');
  stage(s, 'a.md', 'main\nside\n');
  let r = s.raw(['commit', '-q', '--no-edit']);
  assert.strictEqual(r.status, 0, r.stderr);
  r = s.raw(['push', 'origin', 'main']);
  assert.strictEqual(r.status, 0, r.stderr);

  s.git('reset', '-q', '--hard', 'HEAD^');
  s.commit('a.md', 'again\n');
  s.raw(['merge', 'side']);
  stage(s, 'a.md', `both\n${NAME}\n`);
  r = s.raw(['commit', '-q', '--no-edit']);
  assert.notStrictEqual(r.status, 0);
  assert.match(r.stderr, /a\.md:2: private name/);
  s.git('commit', '-q', '--no-verify', '--no-edit');
  r = s.raw(['push', '-f', 'origin', 'main']);
  assert.notStrictEqual(r.status, 0);
  assert.match(r.stderr, /a\.md:2: private name/);
});

test('pre-push stops, with the reason, on input it cannot use', (t) => {
  const s = setup(t);
  s.commit('a.md', 'clean\n');
  const head = s.git('rev-parse', 'HEAD');
  const zero = '0'.repeat(40);
  let r = s.check(['push', 'origin'], 'nonsense\n');
  assert.strictEqual(r.status, 1);
  assert.match(r.stderr, /cannot read the push line/);
  r = s.check(['push', 'origin'], `refs/heads/main ${head} refs/heads/main ${'1'.repeat(40)}\n`);
  assert.strictEqual(r.status, 1, 'a remote commit that is not here');
  assert.match(r.stderr, /git rev-list/);
  assert.strictEqual(s.check(['push', 'origin'], `(delete) ${zero} refs/heads/main ${head}\n`).status, 0);
  assert.strictEqual(s.check(['push', 'origin'], '').status, 0);
  assert.strictEqual(s.check(['bogus']).status, 1);
});
