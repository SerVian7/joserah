'use strict';
require('./hide-windows.js');
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { PLUGIN_ROOT, tmpdir, runTool: runToolRaw, fakeMarketplace, crewOn } = require('./helpers');
const nf = require(path.join(PLUGIN_ROOT, 'tools', 'lib', 'note-format'));

// The 'plugin-location' check reads the real ~/.claude/skills and warns in any
// checkout not linked from there (a worktree, CI), which would make the exact
// warning counts below depend on the machine. Every doctor run gets a temporary
// home whose skills/joserah links to this checkout, as on a correctly set-up machine.
const FAKE_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'joserah-home-'));
fs.mkdirSync(path.join(FAKE_HOME, '.claude', 'skills'), { recursive: true });
fs.symlinkSync(PLUGIN_ROOT, path.join(FAKE_HOME, '.claude', 'skills', 'joserah'), 'junction');
process.on('exit', () => fs.rmSync(FAKE_HOME, { recursive: true, force: true }));
function runTool(tool, args, opts = {}) {
  if (tool !== 'doctor.js') return runToolRaw(tool, args, opts);
  return runToolRaw(tool, args, { ...opts, env: { HOME: FAKE_HOME, USERPROFILE: FAKE_HOME, ...(opts.env || {}) } });
}

function freshWs(t) {
  const dir = path.join(tmpdir(t), 'ws');
  runTool('scaffold.js', ['--target', dir, '--workspace', 'w', '--owner', 'O', '--language', 'en', '--role', 'r']);
  return dir;
}

test('doctor passes a fresh scaffold', (t) => {
  const r = runTool('doctor.js', [freshWs(t)]);
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  // A passing check must not read like an active problem report: the legacy-
  // keys line on a healthy workspace carries no detail text at all.
  assert.match(r.stdout, /^ok\s+no legacy \.joserah\/keys directory\s*$/m);
});

test('placeholder scan ignores {{...}} inside fenced/inline code but still catches a bare one', (t) => {
  const dir = freshWs(t);
  const p = path.join(dir, '.joserah', 'desk', 'discusses-templating.md');
  fs.writeFileSync(p, [
    'This doc legitimately discusses the templating mechanism:',
    '```js',
    "'{{OWNER_NAME}}': owner,",
    '```',
    'and inline `{{OWNER_ROLE_LINE}}` in prose.',
    '',
  ].join('\n'));
  const safe = runTool('doctor.js', [dir]);
  assert.strictEqual(safe.status, 0, safe.stdout + safe.stderr);

  fs.appendFileSync(p, '\nA bare {{UNFILLED}} outside any code block.\n');
  const bare = runTool('doctor.js', [dir]);
  assert.strictEqual(bare.status, 1);
  assert.match(bare.stdout, /no unfilled \{\{placeholders\}\}.*1 file/i);
});

test('I14: doctor fails when a legacy .joserah/keys directory exists', (t) => {
  const dir = freshWs(t);
  fs.mkdirSync(path.join(dir, '.joserah', 'keys'), { recursive: true });
  const r = runTool('doctor.js', [dir]);
  assert.strictEqual(r.status, 1);
  assert.match(r.stdout, /legacy/i);
});

test('G1: doctor fails when the local verify-links copy has drifted', (t) => {
  const dir = freshWs(t);
  fs.appendFileSync(path.join(dir, '.joserah', 'tools', 'verify-links.js'), '\n// drifted\n');
  const r = runTool('doctor.js', [dir]);
  assert.strictEqual(r.status, 1);
  assert.match(r.stdout, /verify-links\.js/);
});

// R18: a workspace without its own .gitattributes checks out under whatever
// the owner's global core.autocrlf says — on Windows with autocrlf=true (the
// plugin's own target platform) git rewrites the checked-out copy to CRLF
// while the plugin's copy on disk stays LF, so a freshly re-copied file
// still differs byte-for-byte. That is a checkout artifact, not evidence of
// a stale copy, so it must not fail this check.
test('R18: doctor does not fail when the local verify-links copy differs only by CRLF line endings', (t) => {
  const dir = freshWs(t);
  const localPath = path.join(dir, '.joserah', 'tools', 'verify-links.js');
  const crlf = fs.readFileSync(localPath, 'utf8').replace(/\n/g, '\r\n');
  fs.writeFileSync(localPath, crlf, 'utf8');
  const r = runTool('doctor.js', [dir]);
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /ok\s+local verify-links\.js current/);
});

// A CRLF-normalised file that ALSO carries genuinely different content must
// still fail — normalising line endings must not blind the check to real
// drift, only to the checkout convention.
test('R18: doctor still fails on genuine drift even when the drifted copy is CRLF', (t) => {
  const dir = freshWs(t);
  const localPath = path.join(dir, '.joserah', 'tools', 'verify-links.js');
  const crlfDrifted = fs.readFileSync(localPath, 'utf8').replace(/\n/g, '\r\n') + '\r\n// drifted\r\n';
  fs.writeFileSync(localPath, crlfDrifted, 'utf8');
  const r = runTool('doctor.js', [dir]);
  assert.strictEqual(r.status, 1);
  assert.match(r.stdout, /verify-links\.js/);
});

// R20: the same autocrlf cause R18 diagnosed for verify-links.js applies
// here too — a workspace with no .gitattributes checks out JOSERAH-ROLE.md
// as CRLF on Windows with autocrlf=true while the plugin's role template on
// disk stays LF, so this byte-for-byte comparison must be normalised the
// same way, or every such workspace fails a check whose content is actually
// identical.
test('R20: doctor does not fail when JOSERAH-ROLE.md differs from its role template only by CRLF line endings', (t) => {
  const dir = freshWs(t);
  const rolePath = path.join(dir, 'JOSERAH-ROLE.md');
  const crlf = fs.readFileSync(rolePath, 'utf8').replace(/\n/g, '\r\n');
  fs.writeFileSync(rolePath, crlf, 'utf8');
  const r = runTool('doctor.js', [dir]);
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /ok\s+exists: JOSERAH-ROLE\.md/);
});

// The check exists to catch exactly this: a workspace scaffolded under one
// role whose `kind` was changed afterwards without re-scaffolding. That must
// still fail even once the comparison is CRLF-tolerant — normalising line
// endings must not blind the check to a genuinely different role file.
test('R20: doctor still fails when JOSERAH-ROLE.md genuinely does not match its role template', (t) => {
  const dir = freshWs(t);
  const rolePath = path.join(dir, 'JOSERAH-ROLE.md');
  fs.appendFileSync(rolePath, '\nHand-edited after scaffolding.\n');
  const r = runTool('doctor.js', [dir]);
  assert.strictEqual(r.status, 1);
  assert.match(r.stdout, /does not match the "client" role template/);
});

test('I3: doctor fails when the deny set is a subset', (t) => {
  const dir = freshWs(t);
  const sPath = path.join(dir, '.claude', 'settings.json');
  const s = JSON.parse(fs.readFileSync(sPath, 'utf8'));
  s.permissions.deny = s.permissions.deny.slice(0, 3);
  fs.writeFileSync(sPath, JSON.stringify(s, null, 2));
  const r = runTool('doctor.js', [dir]);
  assert.strictEqual(r.status, 1);
  assert.match(r.stdout, /missing \d+ rule.*deny set/i);
});

test('I-K3: a 0.3.0-created workspace with .claude/ removed fails doctor', (t) => {
  const dir = freshWs(t);
  fs.rmSync(path.join(dir, '.claude'), { recursive: true });
  const r = runTool('doctor.js', [dir]);
  assert.strictEqual(r.status, 1);
  assert.match(r.stdout, /FAIL\s+\.claude\/settings\.json \(absent\).*0\.3\.0/);
});

test('I-K3: a workspace recorded as created by an older plugin version still passes with .claude/ removed', (t) => {
  const dir = freshWs(t);
  const cfgPath = path.join(dir, '.joserah', 'config.json');
  const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
  cfg.createdByPluginVersion = '0.2.0';
  fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2) + '\n');
  fs.rmSync(path.join(dir, '.claude'), { recursive: true });
  // 0.18.0: an updated workspace has the crew definitions again (update runs
  // crew.js); this test is about settings.json alone.
  runTool('crew.js', [dir]);
  const r = runTool('doctor.js', [dir]);
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /ok\s+\.claude\/settings\.json \(absent\)/);
});

test('M3: a missing local checker is named, not reported as broken links', (t) => {
  const dir = freshWs(t);
  fs.rmSync(path.join(dir, '.joserah', 'tools', 'verify-links.js'));
  const r = runTool('doctor.js', [dir]);
  assert.strictEqual(r.status, 1);
  assert.match(r.stdout, /local verify-links\.js current.*missing/i);
  assert.match(r.stdout, /ok\s+internal links resolve/);
});

test('doctor fails when a guest workspace carries only the owner deny set', (t) => {
  const path2 = require('path');
  const fs2 = require('fs');
  const dir = path2.join(tmpdir(t), 'ws');
  runTool('scaffold.js', ['--target', dir, '--workspace', 'w']);
  const cfgPath = path2.join(dir, '.joserah', 'config.json');
  const cfg = JSON.parse(fs2.readFileSync(cfgPath, 'utf8'));
  cfg.trust = 'guest';
  fs2.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2) + '\n');
  const r = runTool('doctor.js', [dir]);
  assert.notStrictEqual(r.status, 0);
  assert.match(r.stdout, /deny set/i);
});

// R11: the session-start hook injects only text below the overlay marker in
// .joserah/agent.md — a hand-edit that loses the marker is a silent no-op
// forever, and no other check would ever notice since the file is still
// present. Non-fatal: an owner's hand-edit is their call, not a doctor
// failure, so this must never turn `doctor` exit 1.
test('R11: doctor flags a missing overlay marker in agent.md without failing', (t) => {
  const dir = freshWs(t);
  const p = path.join(dir, '.joserah', 'agent.md');
  fs.writeFileSync(p, fs.readFileSync(p, 'utf8').replace('<!-- joserah:agent-overlay-below -->', ''));
  const r = runTool('doctor.js', [dir]);
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /ok\s+agent\.md overlay marker present.*missing/i);
});

// A passing check must not read like an active problem report (same
// discipline as the legacy-keys check above): a healthy workspace's line
// carries no detail text at all.
test('R11: a healthy agent.md overlay marker line carries no problem-sounding text', (t) => {
  const r = runTool('doctor.js', [freshWs(t)]);
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /^ok\s+agent\.md overlay marker present\s*$/m);
});

// Step 4 of task 19: an informational line, never a failure, so an owner
// sees at a glance whether anything is waiting on feedback.js --report.
test('doctor prints nothing about feedback when the workspace has no feedback notes', (t) => {
  const r = runTool('doctor.js', [freshWs(t)]);
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  assert.doesNotMatch(r.stdout, /feedback/i);
});

test('doctor counts unreported feedback notes per area, without failing', (t) => {
  const dir = freshWs(t);
  const GOOD = {
    area: 'prompt', created: '2026-08-30',
    symptom: 'The assistant restated a rule it had already been given, twice in one session.',
    cause: 'The rule is injected in two layers and neither knows the other ran.',
    suggestion: 'Inject the layer once and let the later layer reference it.',
  };
  const promptDir = path.join(dir, '.joserah', 'feedback', 'prompt');
  fs.mkdirSync(promptDir, { recursive: true });
  fs.writeFileSync(path.join(promptDir, 'a.md'), nf.renderFeedbackNote(GOOD, []));
  const r = runTool('doctor.js', [dir]);
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /prompt.*1/i);
});

test('doctor reports a workspace still on an older format version', (t) => {
  const path2 = require('path');
  const fs2 = require('fs');
  const dir = path2.join(tmpdir(t), 'ws');
  runTool('scaffold.js', ['--target', dir, '--workspace', 'w']);
  const cfgPath = path2.join(dir, '.joserah', 'config.json');
  const cfg = JSON.parse(fs2.readFileSync(cfgPath, 'utf8'));
  delete cfg.formatVersion;
  fs2.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2) + '\n');
  const r = runTool('doctor.js', [dir]);
  assert.match(r.stdout, /format version/i);
  assert.match(r.stdout, /migrate/i);
});

// --- IMPORTANT 6 -----------------------------------------------------------
// doctor's remedy for a missing JOSERAH-ROLE.md was a scaffold.js command
// that cannot run as printed on an existing workspace — and forcing it past
// that refusal makes copyTree overwrite .joserah/directives.md and
// .joserah/learned.md wholesale, the owner's own standing rules. Migration is
// the installer for this file; every remedy must say so.

function detailLine(stdout, name) {
  const line = stdout.split('\n').find((l) => l.includes(name));
  assert.ok(line, 'no check line named ' + name);
  return line;
}

test('IMPORTANT 6: a missing JOSERAH-ROLE.md sends an agent to migrate.js, never scaffold.js', (t) => {
  const dir = freshWs(t);
  fs.rmSync(path.join(dir, 'JOSERAH-ROLE.md'));
  const r = runTool('doctor.js', [dir]);
  assert.strictEqual(r.status, 1, r.stdout);
  const line = detailLine(r.stdout, 'exists: JOSERAH-ROLE.md');
  assert.match(line, /migrate\.js/);
  assert.doesNotMatch(line, /scaffold\.js/, 'never a command that overwrites directives.md');
});

test('IMPORTANT 6: a drifted JOSERAH-ROLE.md names a remedy too', (t) => {
  const dir = freshWs(t);
  fs.appendFileSync(path.join(dir, 'JOSERAH-ROLE.md'), '\nhand-edited\n');
  const r = runTool('doctor.js', [dir]);
  assert.strictEqual(r.status, 1, r.stdout);
  const line = detailLine(r.stdout, 'exists: JOSERAH-ROLE.md');
  assert.match(line, /migrate\.js/);
  assert.doesNotMatch(line, /scaffold\.js/);
});

test('IMPORTANT 6: a missing .joserah/agent.md carries a remedy at all', (t) => {
  const dir = freshWs(t);
  fs.rmSync(path.join(dir, '.joserah', 'agent.md'));
  const r = runTool('doctor.js', [dir]);
  assert.strictEqual(r.status, 1, r.stdout);
  assert.match(detailLine(r.stdout, 'exists: .joserah/agent.md'), /migrate\.js/);
});

// A corrupted trust value made denyFor throw inside the settings block's JSON
// try, so a trust misconfiguration was reported as "present but not valid
// JSON" — pointing the owner at the wrong file entirely.
test('a corrupted trust value is reported as a trust problem, not as invalid JSON', (t) => {
  const dir = freshWs(t);
  const cfgPath = path.join(dir, '.joserah', 'config.json');
  const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
  cfg.trust = 'sandboxed';
  fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2) + '\n');
  const r = runTool('doctor.js', [dir]);
  assert.strictEqual(r.status, 1, r.stdout);
  assert.match(r.stdout, /FAIL\s+trust level.*sandboxed/);
  assert.doesNotMatch(r.stdout, /not valid JSON/,
    'the settings file parses fine; the trust level is what is broken');
});

// The trust check read `cfg ? cfg.trust : undefined`, so an unparsable
// config.json — which yields a null cfg, `kind` included — printed
// `not recorded — a "home" workspace is its owner's own`. The overall exit was
// still 1, so nothing was certified green, but the line made a claim the file
// cannot support.
test('an unparsable config.json is not reported as a home workspace with no trust key', (t) => {
  const dir = freshWs(t);
  fs.writeFileSync(path.join(dir, '.joserah', 'config.json'), '{ not json at all');
  const r = runTool('doctor.js', [dir]);
  assert.strictEqual(r.status, 1, r.stdout);
  assert.match(detailLine(r.stdout, 'trust level'), /could not be read or parsed/);
  assert.ok(!r.stdout.includes('a "home" workspace is its owner'),
    'never claims a kind it could not read');
});

test('doctor summary reports a warning count so a "warn" line is never silently skipped by a reader told to skim past passing checks', (t) => {
  const dir = path.join(tmpdir(t), 'ws');
  runTool('scaffold.js', ['--target', dir, '--workspace', 'w']);
  fs.mkdirSync(path.join(dir, '.joserah', 'knowledge', 'raw'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.joserah', 'knowledge', 'raw', 'old.pdf'), 'x');
  fs.mkdirSync(path.join(dir, 'projects', 'Own', 'orphan'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'projects', 'Own', 'orphan', 'work.md'), 'unsaved work\n');
  const r = runTool('doctor.js', [dir]);
  assert.strictEqual(r.status, 0, r.stdout);
  assert.match(r.stdout, /All checks passed\.\s*2 warning\(s\)\.\s*$/);
});

test('doctor summary carries no warning count when nothing warned', (t) => {
  const r = runTool('doctor.js', [freshWs(t)]);
  assert.strictEqual(r.status, 0, r.stdout);
  assert.match(r.stdout, /All checks passed\.\s*$/);
  // Scoped to the summary line, not the whole output: the `typed claims
  // consistent` check reports check-claims' own summary as its detail, and
  // that detail legitimately reads "0 error(s), 0 warning(s) in N claim(s)"
  // on a workspace where nothing warned. What this test guards is doctor's
  // own closing line never growing a warning count out of nothing.
  const summary = r.stdout.trim().split('\n').pop();
  assert.ok(!/warning\(s\)/.test(summary), summary);
});

test('doctor warns about the legacy knowledge/raw location, exit stays 0', (t) => {
  const dir = path.join(tmpdir(t), 'ws');
  runTool('scaffold.js', ['--target', dir, '--workspace', 'w']);
  fs.mkdirSync(path.join(dir, '.joserah', 'knowledge', 'raw'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.joserah', 'knowledge', 'raw', 'old.pdf'), 'x');
  const r = runTool('doctor.js', [dir]);
  assert.strictEqual(r.status, 0, r.stdout);
  assert.match(r.stdout, /^warn {2}.*legacy .*knowledge\/raw/m);
  assert.match(r.stdout, /relocate\.js/, 'points at the one migration command');
});

test('doctor warns about a root raw/ (pre-2026-09-12 layout), exit stays 0', (t) => {
  const dir = freshWs(t);
  fs.mkdirSync(path.join(dir, 'raw'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'raw', 'old.pdf'), 'x');
  const r = runTool('doctor.js', [dir]);
  assert.strictEqual(r.status, 0, r.stdout);
  assert.match(r.stdout, /^warn {2}.*legacy raw\/ at the workspace root/m);
  assert.match(r.stdout, /relocate\.js/, 'points at the one migration command');
});

test('doctor warns when a project directory has no repository of its own', (t) => {
  const dir = path.join(tmpdir(t), 'ws');
  runTool('scaffold.js', ['--target', dir, '--workspace', 'w']);
  fs.mkdirSync(path.join(dir, 'projects', 'Own', 'orphan'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'projects', 'Own', 'orphan', 'work.md'), 'unsaved work\n');
  const r = runTool('doctor.js', [dir]);
  assert.strictEqual(r.status, 0, r.stdout);
  assert.match(r.stdout, /^warn {2}.*projects\/Own\/orphan.*no repository/m);
});

test('doctor does not claim a remote for a non-repo subdir inside a repo workspace', (t) => {
  const dir = path.join(tmpdir(t), 'ws');
  runTool('scaffold.js', ['--target', dir, '--workspace', 'w']);
  const g = (a) => require('child_process').spawnSync('git', ['-C', dir, ...a], { encoding: 'utf8' });
  if (g(['--version']).status !== 0) return t.skip('git unavailable');
  g(['init']); g(['remote', 'add', 'origin', 'https://example.invalid/parent.git']);
  fs.mkdirSync(path.join(dir, 'projects', 'Own', 'sub'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'projects', 'Own', 'sub', 'w.md'), 'x\n');
  const r = runTool('doctor.js', [dir]);
  // the parent's remote must NOT be reported as the subproject's:
  assert.ok(!/sub.*parent\.git/.test(r.stdout), 'parent remote never attributed to the subdir');
  assert.match(r.stdout, /^warn {2}.*projects\/Own\/sub.*no repository/m);
});

// A repo can sit directly at projects/<Name> with no Owner/Project split.
// Its own .git-containing working tree must be audited as itself, never by
// walking into its subdirectories (`.git`, `docs/`, ...) as if they were
// separate unbacked projects — that would both miss the real project's
// warning and print false "no repository of its own" claims about content
// that is in fact versioned one directory up (Important 1 from review).
test('a project that is itself a repo directly under projects/ is audited as itself, not via its internals', (t) => {
  const dir = path.join(tmpdir(t), 'ws');
  runTool('scaffold.js', ['--target', dir, '--workspace', 'w']);
  const g = (cwd, a) => require('child_process').spawnSync('git', ['-C', cwd, ...a], { encoding: 'utf8' });
  if (g(dir, ['--version']).status !== 0) return t.skip('git unavailable');
  const projDir = path.join(dir, 'projects', 'Vektura-SDWAN');
  fs.mkdirSync(path.join(projDir, 'docs'), { recursive: true });
  fs.writeFileSync(path.join(projDir, 'docs', 'notes.md'), 'x\n');
  g(projDir, ['init']);
  g(projDir, ['config', 'user.email', 'a@b.c']);
  g(projDir, ['config', 'user.name', 'a']);
  g(projDir, ['add', '.']);
  g(projDir, ['commit', '-m', 'init']);
  const r = runTool('doctor.js', [dir]);
  assert.strictEqual(r.status, 0, r.stdout);
  assert.match(r.stdout, /^warn {2}.*projects\/Vektura-SDWAN\s+—.*no remote/m,
    'the project itself is audited and reported for having no remote');
  assert.ok(!/projects\/Vektura-SDWAN\/\.git/.test(r.stdout), 'never audits the repo\'s own .git directory');
  assert.ok(!/projects\/Vektura-SDWAN\/docs/.test(r.stdout), 'never audits the repo\'s own subfolders as separate projects');
});

test('doctor warns when a project repo has no remote at all', (t) => {
  const dir = path.join(tmpdir(t), 'ws');
  runTool('scaffold.js', ['--target', dir, '--workspace', 'w']);
  const g = (cwd, a) => require('child_process').spawnSync('git', ['-C', cwd, ...a], { encoding: 'utf8' });
  if (g(dir, ['--version']).status !== 0) return t.skip('git unavailable');
  const projDir = path.join(dir, 'projects', 'Own', 'noremote');
  fs.mkdirSync(projDir, { recursive: true });
  fs.writeFileSync(path.join(projDir, 'w.md'), 'x\n');
  g(projDir, ['init']);
  g(projDir, ['config', 'user.email', 'a@b.c']);
  g(projDir, ['config', 'user.name', 'a']);
  g(projDir, ['add', '.']);
  g(projDir, ['commit', '-m', 'init']);
  const r = runTool('doctor.js', [dir]);
  assert.strictEqual(r.status, 0, r.stdout);
  assert.match(r.stdout, /^warn {2}.*projects\/Own\/noremote\s+—.*no remote.*only on this machine/m);
});

test('doctor warns about unpushed commits when a project repo has a remote', (t) => {
  const dir = path.join(tmpdir(t), 'ws');
  runTool('scaffold.js', ['--target', dir, '--workspace', 'w']);
  const g = (cwd, a) => require('child_process').spawnSync('git', ['-C', cwd, ...a], { encoding: 'utf8' });
  if (g(dir, ['--version']).status !== 0) return t.skip('git unavailable');
  const projDir = path.join(dir, 'projects', 'Own', 'ahead');
  fs.mkdirSync(projDir, { recursive: true });
  fs.writeFileSync(path.join(projDir, 'w.md'), 'x\n');
  g(projDir, ['init']);
  g(projDir, ['config', 'user.email', 'a@b.c']);
  g(projDir, ['config', 'user.name', 'a']);
  g(projDir, ['add', '.']);
  g(projDir, ['commit', '-m', 'init']);
  g(projDir, ['remote', 'add', 'origin', 'https://example.invalid/ahead.git']);
  const r = runTool('doctor.js', [dir]);
  assert.strictEqual(r.status, 0, r.stdout);
  assert.match(r.stdout,
    /^warn {2}.*projects\/Own\/ahead\s+—.*1 commit\(s\) not pushed to https:\/\/example\.invalid\/ahead\.git/m);
});

// git normalises the drive letter it prints on Windows regardless of how it
// was invoked, but path.resolve() preserves whatever case it was given — and
// the workspace root here comes from an uncanonicalised argv/cwd. A genuine
// repo with a remote must not be reported as "no repository of its own" just
// because the path doctor was invoked with happens to carry a lowercase
// drive letter (Important 2 from review; this environment's own cwd is
// lowercase, so this is not a hypothetical).
test('a lowercase drive letter in the workspace path does not misreport a genuine repo as unbacked', (t) => {
  if (process.platform !== 'win32') return t.skip('drive-letter casing only applies on Windows');
  const dir = path.join(tmpdir(t), 'ws');
  runTool('scaffold.js', ['--target', dir, '--workspace', 'w']);
  const g = (cwd, a) => require('child_process').spawnSync('git', ['-C', cwd, ...a], { encoding: 'utf8' });
  if (g(dir, ['--version']).status !== 0) return t.skip('git unavailable');
  const projDir = path.join(dir, 'projects', 'Own', 'proj');
  fs.mkdirSync(projDir, { recursive: true });
  fs.writeFileSync(path.join(projDir, 'w.md'), 'x\n');
  g(projDir, ['init']);
  g(projDir, ['config', 'user.email', 'a@b.c']);
  g(projDir, ['config', 'user.name', 'a']);
  g(projDir, ['add', '.']);
  g(projDir, ['commit', '-m', 'init']);
  g(projDir, ['remote', 'add', 'origin', 'https://example.invalid/proj.git']);
  const lowerDir = dir.charAt(0).toLowerCase() + dir.slice(1);
  const r = runTool('doctor.js', [lowerDir]);
  assert.strictEqual(r.status, 0, r.stdout);
  assert.ok(!/no repository of its own/.test(r.stdout),
    'a genuine repo with a remote must not be reported as unbacked due to drive-letter case alone');
});

test('doctor fails when .joserah/directives.md is missing and points at migrate', (t) => {
  const dir = freshWs(t);
  fs.unlinkSync(path.join(dir, '.joserah', 'directives.md'));
  const r = runTool('doctor.js', [dir]);
  assert.strictEqual(r.status, 1);
  assert.match(r.stdout, /FAIL\s+exists: \.joserah\/directives\.md\s+— missing — run: node tools\/migrate\.js/);
});

test('doctor reports a current prompt with its version and source', (t) => {
  const r = runTool('doctor.js', [freshWs(t)]);
  assert.strictEqual(r.status, 0, r.stdout);
  assert.match(r.stdout, /^ok\s+prompt \(AGENTS\.md\) current\s+— v\d+ \(plugin\)/m);
});

test('doctor fails a hand-edited AGENTS.md and does not call it behind', (t) => {
  const dir = freshWs(t);
  fs.appendFileSync(path.join(dir, 'AGENTS.md'), '\nmy own rule\n');
  const r = runTool('doctor.js', [dir]);
  assert.strictEqual(r.status, 1);
  assert.match(r.stdout, /FAIL\s+prompt \(AGENTS\.md\) current\s+— hand-edited/);
  assert.match(r.stdout, /directives\.md/);
  assert.match(r.stdout, /refresh-prompt\.js .*--force/);
});

test('doctor fails a pristine AGENTS.md when the marketplace clone carries a newer prompt', (t) => {
  const dir = freshWs(t);
  const r = runTool('doctor.js', [dir], { env: { CLAUDE_CONFIG_DIR: fakeMarketplace(t, 44) } });
  assert.strictEqual(r.status, 1);
  assert.match(r.stdout, /FAIL\s+prompt \(AGENTS\.md\) current\s+— v\d+, marketplace clone has v44 — run: node tools\/refresh-prompt\.js/);
  assert.doesNotMatch(r.stdout, /--force/);
});

test('doctor fails an unrecorded AGENTS.md that differs, and only warns about one that matches', (t) => {
  const dir = freshWs(t);
  const cfgPath = path.join(dir, '.joserah', 'config.json');
  const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
  delete cfg.promptVersion; delete cfg.promptSha256;
  fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2) + '\n');
  const matching = runTool('doctor.js', [dir]);
  assert.strictEqual(matching.status, 0, matching.stdout);
  assert.match(matching.stdout, /^warn\s+prompt \(AGENTS\.md\) current\s+— matches v\d+ but nothing recorded it/m);

  fs.writeFileSync(path.join(dir, 'AGENTS.md'), '# AGENTS.md — Core AI Folder\n\nold generation\n');
  const differs = runTool('doctor.js', [dir]);
  assert.strictEqual(differs.status, 1);
  assert.match(differs.stdout, /FAIL\s+prompt \(AGENTS\.md\) current\s+— no install record and differs/);
});

test('doctor warns when the source differs at the same prompt version (version not bumped)', (t) => {
  const dir = freshWs(t);
  const cfg = JSON.parse(fs.readFileSync(path.join(dir, '.joserah', 'config.json'), 'utf8'));
  const configDir = fakeMarketplace(t, cfg.promptVersion, (text) => text + '\nan edit without a bump\n');
  const r = runTool('doctor.js', [dir], { env: { CLAUDE_CONFIG_DIR: configDir } });
  assert.strictEqual(r.status, 0, r.stdout);
  assert.match(r.stdout, /^warn\s+prompt source drift\s+— marketplace clone v\d+ differs from the installed v\d+ without a version bump/m);
});

test('doctor fails on a measurement written without its conditions, and names the line', (t) => {
  const dir = freshWs(t);
  const p = path.join(dir, '.joserah', 'knowledge', 'wiki', 'entities', 'box.md');
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, '# Box\n\n- [measurement] Box VRAM -> 20009 MiB\n  by: owner\n');
  const r = runTool('doctor.js', [dir]);
  assert.strictEqual(r.status, 1);
  assert.match(r.stdout, /^FAIL {2}typed claims consistent.*box\.md:3.*measurement-without-condition/m);
});

test('doctor reports the claim count on a clean workspace', (t) => {
  const r = runTool('doctor.js', [freshWs(t)]);
  assert.match(r.stdout, /^ok {4}typed claims consistent {2}— 0 error\(s\), 0 warning\(s\) in \d+ claim\(s\)/m);
});

// ---- the standing context has a size, and the owner hears about it (0.7.0) ---
// The directives file belongs to the owner and grows. Every character of it is
// now paid for at the start of every session, so the size is reported on every
// run and warned about before it is large enough to be cut.

test('doctor reports the size of the standing context on a healthy workspace', (t) => {
  const r = runTool('doctor.js', [freshWs(t)]);
  assert.strictEqual(r.status, 0, r.stdout);
  assert.match(r.stdout, /^ok\s+standing context size\s+— \d+ characters/m);
  assert.match(r.stdout, /AGENTS\.md \d+/, 'the breakdown names what is paying for it');
});

test('doctor warns, without failing, once the standing context passes the threshold', (t) => {
  const dir = freshWs(t);
  fs.writeFileSync(path.join(dir, '.joserah', 'directives.md'),
    '# Directives — w\n\n## Scope\n\n' + '- a standing rule that is here to take up room.\n'.repeat(200));
  const r = runTool('doctor.js', [dir]);
  assert.strictEqual(r.status, 0, r.stdout);
  assert.match(r.stdout, /^warn\s+standing context size\s+— \d+ characters/m);
  assert.match(r.stdout, /\.joserah\/directives\.md/);
  assert.match(r.stdout, /1 warning\(s\)\./);
});

// Until 0.13.0 this place held `AGENTS.md + MAX_LAYER_CHARS > WARN_TOTAL_CHARS`,
// on the premise that the total was the thing being truncated, so the warning
// had to arrive before the total could reach a cuttable size. That premise is
// retired on purpose: the cut is now per file (MAX_LAYER_CHARS) and per hook
// command (MAX_HOOK_CHARS), and neither is a function of the total, so the old
// assertion no longer expresses anything true. What replaces it is the
// guarantee that does hold — a layer over its cap is cut, and the injected
// text says so and names the file, so the owner hears it from the briefing
// rather than from a number that no longer tracks it. WARN_TOTAL_CHARS is now
// about what a session costs, not about what it loses.
test('a standing layer over its cap is cut, and the text says so', (t) => {
  const { MAX_LAYER_CHARS, MAX_HOOK_CHARS, directivesBlock } =
    require(path.join(PLUGIN_ROOT, 'hooks', 'lib', 'standing-context'));
  assert.ok(MAX_LAYER_CHARS < MAX_HOOK_CHARS,
    'no single layer may fill a whole hook command and starve the others');

  const dir = freshWs(t);
  fs.writeFileSync(path.join(dir, '.joserah', 'directives.md'),
    '# Directives — w\n\n## Scope\n\n' + '- a standing rule that is here to take up room.\n'.repeat(400));
  const block = directivesBlock(dir);
  assert.match(block, /\[cut\] \.joserah\/directives\.md is longer than \d+ characters/,
    'a cut layer has to announce itself inside the text it was cut from');
  assert.ok(block.length < MAX_HOOK_CHARS,
    `one layer came back at ${block.length} characters, which is a whole hook command`);
});

// The case the warning exists for, measured rather than assumed. 22,284
// characters is the real size of one live workspace's directives file. While
// standingContextSize() summed the capped blocks, that workspace was counted at
// the 5,000 cap and reported healthy while its rules were being cut — a warning
// measuring its own truncation, which is worse than no warning because it
// actively reassures.
test('a directives file far over the layer cap is counted at its real size and warns', (t) => {
  const dir = freshWs(t);
  const head = '# Directives — w\n\n## Scope\n\n';
  const line = '- a standing rule of the owner, written out at a realistic length.\n';
  let body = head;
  while (body.length < 22284) body += line;
  fs.writeFileSync(path.join(dir, '.joserah', 'directives.md'), body.slice(0, 22284));

  const r = runTool('doctor.js', [dir]);
  assert.strictEqual(r.status, 0, r.stdout);
  assert.match(r.stdout, /^warn\s+standing context size\s+— \d+ characters/m);
  const total = Number(r.stdout.match(/standing context size\s+— (\d+) characters/)[1]);
  assert.ok(total > 22284,
    `doctor reported ${total} characters for a workspace whose directives file alone is 22,284`);
});

test('the placeholder scan skips hidden tool directories and out-of-scope root entries', (t) => {
  const dir = freshWs(t);
  const cfgPath = path.join(dir, '.joserah', 'config.json');
  const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
  cfg.scope = ['notes'];
  fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));
  for (const rel of ['.codex/w.md', 'tmp/z.md', 'LOOSE.md']) {
    const p = path.join(dir, rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, 'A bare {{OWNER_NAME}} outside any code block.\n');
  }
  const r = runTool('doctor.js', [dir]);
  assert.match(r.stdout, /^ok\s+no unfilled \{\{placeholders\}\}/m, r.stdout);
});

test('the placeholder scan still reads a selected tree', (t) => {
  const dir = freshWs(t);
  const cfgPath = path.join(dir, '.joserah', 'config.json');
  const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
  cfg.scope = ['notes'];
  fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));
  fs.mkdirSync(path.join(dir, 'notes'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'notes', 'z.md'), 'A bare {{OWNER_NAME}} here.\n');
  const r = runTool('doctor.js', [dir]);
  assert.strictEqual(r.status, 1);
  assert.match(r.stdout, /no unfilled \{\{placeholders\}\}.*1 file/i);
});

// The public repository's history is going to be wiped and force-pushed. Every
// machine's marketplace clone then stops fast-forwarding, the daily
// `git pull --ff-only` fails, and the owner simply stops getting updates with
// nothing saying so. These three tests are the "nothing saying so" part.
//
// The whole fixture is local: a bare repo plays the remote, a real clone of it
// plays the marketplace clone under its own CLAUDE_CONFIG_DIR. Nothing reaches
// the network.
function marketplaceCloneFixture(t) {
  const { spawnSync } = require('child_process');
  const configDir = tmpdir(t);
  const g = (cwd, a) => spawnSync('git', ['-C', cwd, '-c', 'user.email=t@example.invalid',
    '-c', 'user.name=T', ...a], { encoding: 'utf8' });
  const seed = path.join(configDir, 'seed');
  const bare = path.join(configDir, 'origin.git');
  const clone = path.join(configDir, 'plugins', 'marketplaces', 'joserah');
  fs.mkdirSync(seed, { recursive: true });
  g(seed, ['init', '--quiet']);
  fs.writeFileSync(path.join(seed, 'a.txt'), 'one\n');
  g(seed, ['add', '-A']);
  g(seed, ['commit', '--quiet', '-m', 'one']);
  g(seed, ['branch', '-M', 'main']);
  spawnSync('git', ['init', '--bare', '--quiet', bare], { encoding: 'utf8' });
  spawnSync('git', ['-C', bare, 'symbolic-ref', 'HEAD', 'refs/heads/main'], { encoding: 'utf8' });
  g(seed, ['remote', 'add', 'origin', bare]);
  g(seed, ['push', '--quiet', 'origin', 'main']);
  fs.mkdirSync(path.dirname(clone), { recursive: true });
  spawnSync('git', ['clone', '--quiet', bare, clone], { encoding: 'utf8' });
  fs.writeFileSync(path.join(configDir, 'plugins', 'known_marketplaces.json'),
    JSON.stringify({ joserah: { source: { source: 'git', url: bare }, installLocation: clone } }, null, 2));
  return { configDir, clone, seed, g };
}

test('a force-pushed marketplace remote is reported, not silently stale', (t) => {
  const { spawnSync } = require('child_process');
  if (spawnSync('git', ['--version']).status !== 0) return t.skip('git unavailable');
  const dir = freshWs(t);
  const fx = marketplaceCloneFixture(t);
  // Exactly what wiping the public repo's history and force-pushing does: the
  // branch now points at an unrelated root commit.
  fx.g(fx.seed, ['checkout', '--quiet', '--orphan', 'fresh']);
  fs.writeFileSync(path.join(fx.seed, 'b.txt'), 'unrelated\n');
  fx.g(fx.seed, ['add', '-A']);
  fx.g(fx.seed, ['commit', '--quiet', '-m', 'unrelated root']);
  fx.g(fx.seed, ['push', '--quiet', '--force', 'origin', 'fresh:main']);

  const r = runTool('doctor.js', [dir], { env: { CLAUDE_CONFIG_DIR: fx.configDir } });
  assert.match(r.stdout, /^warn\s+marketplace clone diverged from its remote\s+—/m, r.stdout);
  assert.match(r.stdout, /reset --hard/, r.stdout);
});

test('an untouched marketplace clone says nothing at all', (t) => {
  const { spawnSync } = require('child_process');
  if (spawnSync('git', ['--version']).status !== 0) return t.skip('git unavailable');
  const dir = freshWs(t);
  const fx = marketplaceCloneFixture(t);
  const r = runTool('doctor.js', [dir], { env: { CLAUDE_CONFIG_DIR: fx.configDir } });
  assert.ok(!/marketplace clone diverged/.test(r.stdout), r.stdout);
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
});

test('no marketplace clone at all says nothing at all', (t) => {
  const dir = freshWs(t);
  const configDir = tmpdir(t);
  fs.mkdirSync(path.join(configDir, 'plugins'), { recursive: true });
  fs.writeFileSync(path.join(configDir, 'plugins', 'known_marketplaces.json'),
    JSON.stringify({ joserah: { installLocation: path.join(configDir, 'gone') } }, null, 2));
  const r = runTool('doctor.js', [dir], { env: { CLAUDE_CONFIG_DIR: configDir } });
  assert.ok(!/marketplace clone diverged/.test(r.stdout), r.stdout);
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
});

// 2026-10-01: projects/ is never tracked, so after the workspace is restored on
// another machine a note's link into it is legitimately dead. That is a warn;
// a dead link to anything else is still a failure.
test('doctor warns, not fails, on broken links into projects/', (t) => {
  const dir = freshWs(t);
  fs.mkdirSync(path.join(dir, '.joserah', 'knowledge', 'wiki'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.joserah', 'knowledge', 'wiki', 'p.md'),
    '# P\n\nSee [status](../../../projects/X/Y/docs/status.md) and [two](../../../projects/X/Y/docs/tasks.md).\n');
  const r = runTool('doctor.js', [dir]);
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /internal links resolve.*2 link\(s\) into projects\//);
});

test('doctor still fails on a broken link to a missing knowledge file', (t) => {
  const dir = freshWs(t);
  fs.mkdirSync(path.join(dir, '.joserah', 'knowledge', 'wiki'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.joserah', 'knowledge', 'wiki', 'p.md'),
    '# P\n\n[gone](missing.md) and [proj](../../../projects/X/Y/docs/status.md)\n');
  const r = runTool('doctor.js', [dir]);
  assert.strictEqual(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /FAIL\s+internal links resolve|internal links resolve/);
});

// 0.18.0 (crew plan, Task 6.3): doctor runs crew.js --check's own function.
test('doctor: crew definitions — missing, stale, config typo, fresh pass, crew off ok', (t) => {
  const dir = crewOn(freshWs(t));
  let r = runTool('doctor.js', [dir]);
  assert.strictEqual(r.status, 0, r.stdout);
  assert.match(r.stdout, /^ok\s+crew definitions current/m);
  const cfgPath = path.join(dir, '.joserah', 'config.json');
  const base = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
  const setCfg = (extra) => fs.writeFileSync(cfgPath, JSON.stringify({ ...base, ...extra }, null, 2));
  const scout = path.join(dir, '.claude', 'agents', 'scout.md');

  fs.rmSync(scout);
  r = runTool('doctor.js', [dir]);
  assert.strictEqual(r.status, 1);
  assert.match(r.stdout, /crew definition missing: scout/);
  runTool('crew.js', [dir]);

  setCfg({ crew: { scout: { effort: 'low' } } });
  r = runTool('doctor.js', [dir]);
  assert.strictEqual(r.status, 1);
  assert.match(r.stdout, /crew definition stale: scout/);
  assert.doesNotMatch(r.stdout, /crew definition (stale|missing): lead/);

  setCfg({ crew: { scuot: {} } });
  r = runTool('doctor.js', [dir]);
  assert.strictEqual(r.status, 1);
  assert.match(r.stdout, /crew config: unknown role "scuot"/);

  setCfg({ crew: false });
  r = runTool('doctor.js', [dir]);
  assert.strictEqual(r.status, 0, r.stdout);
  assert.match(r.stdout, /^ok\s+crew definitions current\s+— the crew is off: nothing to generate$/m, 'crew false: listed, ok');
  assert.doesNotMatch(r.stdout, /^(warn|FAIL)\s+crew/m, 'and never a finding');

  setCfg({ crew: undefined });
  runTool('crew.js', [dir]);
  r = runTool('doctor.js', [dir]);
  assert.strictEqual(r.status, 0, r.stdout);
  assert.match(r.stdout, /^ok\s+crew definitions current\s+— 5 definitions$/m, 'crew absent: on by default (owner, 2026-11-23)');
});

test('doctor: an owner file under a crew role name is reported, not failed', (t) => {
  const dir = crewOn(freshWs(t));
  fs.writeFileSync(path.join(dir, '.claude', 'agents', 'scout.md'), 'mine');
  const r = runTool('doctor.js', [dir]);
  assert.strictEqual(r.status, 0, r.stdout);
  assert.match(r.stdout, /warn\s+crew definitions current.*scout/);
});

// 2026-12-14 root-cause fix F11 (error 7): a hook or status-line path written as C:/Users/... or /home/... breaks the day the
// workspace moves to another machine. The scaffolded settings carry none; doctor warns when one is added by hand.
const PATHS_LINE = /^(ok|warn|FAIL)\s+settings paths are machine-independent/m;
function hookSettings(command) {
  return { hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command }] }] } };
}
test('F11: a fresh scaffold writes no machine-absolute path into .claude/settings.json, and doctor prints no line for it', (t) => {
  const dir = freshWs(t);
  const text = fs.readFileSync(path.join(dir, '.claude', 'settings.json'), 'utf8');
  assert.doesNotMatch(text, /[A-Za-z]:[\\/]|\/home\/|\/Users\//);
  assert.doesNotMatch(runTool('doctor.js', [dir]).stdout, PATHS_LINE);
});

test('F11: doctor warns on a machine-absolute hook path in settings.json and settings.local.json, naming file and place', (t) => {
  for (const [file, command, frag] of [
    ['settings.json', 'node "D:/atay/.claude/hooks/vault-guard.js"', 'D:/atay'],
    ['settings.json', 'node "C:\\Users\\x\\guard.js"', 'C:\\Users'],
    ['settings.local.json', 'node "/home/serkan/atay/.joserah/tools/usage-guard.js"', '/home/serkan'],
    ['settings.local.json', 'node /Users/ayse/w/hook.js', '/Users/ayse'],
  ]) {
    const dir = freshWs(t);
    const p = path.join(dir, '.claude', file);
    const base = fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : {};
    fs.writeFileSync(p, JSON.stringify({ ...base, ...hookSettings(command) }, null, 2));
    const r = runTool('doctor.js', [dir]);
    const line = r.stdout.split('\n').find((l) => PATHS_LINE.test(l)) || '';
    assert.match(line, /^warn\s/, `${file} ${frag}: ${r.stdout}`);
    assert.ok(line.includes(file), line);
    assert.ok(line.includes('hooks.PreToolUse'), line);
    assert.ok(line.includes('$CLAUDE_PROJECT_DIR'), 'the remedy is named in the line');
    assert.strictEqual(r.status, 0, 'a warning never fails the run');
  }
});

test('F11: $CLAUDE_PROJECT_DIR paths, URLs, backup files and relative permission rules are not flagged', (t) => {
  const dir = freshWs(t);
  const p = path.join(dir, '.claude', 'settings.json');
  const s = JSON.parse(fs.readFileSync(p, 'utf8'));
  s.permissions.deny.push('Read(/keys/**)', 'Read(~/.ssh/**)'); // project-anchored and home-relative: machine-independent
  s.permissions.allow = ['WebFetch(domain:github.com)'];
  Object.assign(s, hookSettings('node "$CLAUDE_PROJECT_DIR/.claude/hooks/vault-guard.js"'));
  s.statusLine = { type: 'command', command: 'node "${CLAUDE_PLUGIN_ROOT}/x.js" https://example.com/a' };
  fs.writeFileSync(p, JSON.stringify(s, null, 2));
  fs.writeFileSync(p + '.bak-2026-11-25', JSON.stringify(hookSettings('node "D:/atay/.claude/hooks/old.js"')));
  assert.doesNotMatch(runTool('doctor.js', [dir]).stdout, PATHS_LINE);
});

// 2026-12-14 (owner: "Neden Windows yolu? Kendi dizini olmalı, dinamik olmalı"): a permission rule written as an absolute
// machine path (`//d/atay/keys/**`) protects nothing on another machine. The relative form (`./keys/**`, or `/keys/**`
// anchored at the project) travels with the workspace. A hosted workspace's wall around its host is absolute on purpose
// and stays exempt (it is derived from config hosting.hostPath).
test('F11b: doctor warns on a machine-absolute permission rule, naming file, rule and the relative form', (t) => {
  for (const [list, rule] of [
    ['deny', 'Read(//d/atay/keys/**)'],
    ['deny', 'Read(C:/atay/keys/**)'],
    ['deny', 'Edit(/home/serkan/atay/keys/**)'],
    ['allow', 'Read(//Users/ayse/w/**)'],
    ['deny', 'Bash(cat /home/serkan/atay/keys/*)'],
  ]) {
    const dir = freshWs(t);
    const p = path.join(dir, '.claude', 'settings.json');
    const s = JSON.parse(fs.readFileSync(p, 'utf8'));
    (s.permissions[list] = s.permissions[list] || []).push(rule);
    fs.writeFileSync(p, JSON.stringify(s, null, 2));
    const r = runTool('doctor.js', [dir]);
    const line = r.stdout.split('\n').find((l) => PATHS_LINE.test(l)) || '';
    assert.match(line, /^warn\s/, `${rule}: ${r.stdout}`);
    assert.ok(line.includes(`permissions.${list}`), line);
    assert.ok(line.includes(rule), line);
    assert.ok(line.includes('./keys/**'), 'the relative form is named in the line');
    assert.strictEqual(r.status, 0, 'a warning never fails the run');
  }
});

test('F11b: a guest workspace\'s wall around its host path is exempt, a stray absolute rule beside it is not', (t) => {
  const dir = path.join(tmpdir(t), 'ws');
  const sc = runTool('scaffold.js', ['--target', dir, '--workspace', 'w', '--trust', 'guest', '--host-path', 'd:/atay']);
  assert.strictEqual(sc.status, 0, sc.stderr);
  const p = path.join(dir, '.claude', 'settings.json');
  const s = JSON.parse(fs.readFileSync(p, 'utf8'));
  assert.ok(s.permissions.deny.includes('Read(//d/atay/**)'), 'the wall is there');
  assert.doesNotMatch(runTool('doctor.js', [dir]).stdout, PATHS_LINE);
  s.permissions.deny.push('Read(//d/atay/keys/**)');
  fs.writeFileSync(p, JSON.stringify(s, null, 2));
  const line = runTool('doctor.js', [dir]).stdout.split('\n').find((l) => PATHS_LINE.test(l)) || '';
  assert.match(line, /^warn\s/);
  assert.ok(line.includes('Read(//d/atay/keys/**)'), line);
  assert.ok(!line.includes('Read(//d/atay/**)'), 'only the stray rule is named: ' + line);
});
