'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { PLUGIN_ROOT, tmpdir, runTool, crewOn } = require('./helpers');
const { resolveCrew, ROLES } = require('../tools/lib/crew-config');

test('no crew key means on (owner, 2026-11-23); crew true is on with defaults, devMode off', () => {
  assert.strictEqual(resolveCrew({}).enabled, true, 'absent -> on');
  assert.deepStrictEqual(resolveCrew({}).roles, resolveCrew({ crew: true }).roles, 'absent: the same defaults as true');
  const c = resolveCrew({ crew: true });
  assert.strictEqual(c.enabled, true);
  assert.strictEqual(c.devMode, false);
  assert.deepStrictEqual(c.roles.lead, { model: 'opus', effort: 'medium' });
  assert.deepStrictEqual(c.roles.sentry, { model: 'haiku', effort: 'low' });
  assert.deepStrictEqual(Object.keys(c.roles), ROLES);
});

test('per-role override keeps the other field and the other roles', () => {
  const c = resolveCrew({ crew: { scout: { effort: 'low' } } });
  assert.deepStrictEqual(c.roles.scout, { model: 'sonnet', effort: 'low' });
  assert.deepStrictEqual(c.roles.builder, { model: 'opus', effort: 'high' });
});

test('crew false and enabled false switch it off', () => {
  assert.strictEqual(resolveCrew({ crew: false }).enabled, false);
  assert.strictEqual(resolveCrew({ crew: { enabled: false } }).enabled, false);
});

test('devMode is read from the top level only', () => {
  assert.strictEqual(resolveCrew({ devMode: true }).devMode, true);
  assert.throws(() => resolveCrew({ crew: { devMode: true } }), /devMode/, 'devMode inside crew is an unknown key');
});

test('unknown role or effort is an error', () => {
  assert.throws(() => resolveCrew({ crew: { scuot: {} } }), /scuot/);
  assert.throws(() => resolveCrew({ crew: { lead: { effort: 'hgih' } } }), /hgih/);
});

test('a typo in a field name or a non-object role is an error too', () => {
  assert.throws(() => resolveCrew({ crew: { lead: { efort: 'high' } } }), /efort/);
  assert.throws(() => resolveCrew({ crew: { scout: 'low' } }), /scout/);
  assert.throws(() => resolveCrew({ crew: { lead: { model: 'opus\nname: x' } } }), /lead/, 'a model value cannot break the frontmatter');
});

test('every role template carries job, limits, reply and the log rule', () => {
  for (const r of ROLES) {
    const t = fs.readFileSync(path.join(PLUGIN_ROOT, 'templates', 'crew', `${r}.md`), 'utf8');
    for (const h of ['## Job', '## Limits', '## Reply']) assert.ok(t.includes(h), `${r}: ${h}`);
    assert.match(t, /\.joserah\/desk\/crew\//, `${r}: log location`);
    assert.match(t, /write .*log .*before/i, `${r}: result to the log before the reply`);
    assert.doesNotMatch(t, /^---/m, `${r}: no frontmatter, the generator writes it`);
  }
  const lead = fs.readFileSync(path.join(PLUGIN_ROOT, 'templates', 'crew', 'lead.md'), 'utf8');
  for (const s of ['Ledger', 'ledger.js add', 'ledger.js open', 'Done today', 'Distill', 'started:', 'Job:', 'Rules:', 'Done when:', 'Report:'])
    assert.ok(lead.includes(s), `lead: ${s}`);
  // the session that sees the event writes the strip (owner, 2026-10-05): Voice, told by Lead's start line
  assert.ok(!lead.includes('tracker.js" crew'), 'lead: does not write the strip itself');
  const started = lead.split('\n').find((l) => l.includes('started:'));
  for (const s of ['agent <id>', '<model>', '<effort>']) assert.ok(started && started.includes(s), `lead: started line carries ${s}`);
  for (const r of ROLES.filter((x) => x !== 'lead')) {
    const w = fs.readFileSync(path.join(PLUGIN_ROOT, 'templates', 'crew', `${r}.md`), 'utf8');
    assert.match(w, /never your own (strip )?entry/i, `${r}: a worker never writes its own entry`);
  }
});

const ws = (t, cfgExtra = {}) => {
  const dir = path.join(tmpdir(t), 'ws');
  runTool('scaffold.js', ['--target', dir, '--workspace', 'w', '--owner', 'A B']);
  const p = path.join(dir, '.joserah', 'config.json');
  // The crew is off by default: switch it on and generate, as an owner would, then apply the extras.
  fs.writeFileSync(p, JSON.stringify({ ...JSON.parse(fs.readFileSync(p, 'utf8')), crew: true }, null, 2));
  runTool('crew.js', [dir]);
  fs.writeFileSync(p, JSON.stringify({ ...JSON.parse(fs.readFileSync(p, 'utf8')), ...cfgExtra }, null, 2));
  return dir;
};
const agent = (dir, r) => path.join(dir, '.claude', 'agents', `${r}.md`);

test('defaults write five stamped definitions with model and effort', (t) => {
  const dir = ws(t);
  const r = runTool('crew.js', [dir]);
  assert.strictEqual(r.status, 0, r.stderr);
  const lead = fs.readFileSync(agent(dir, 'lead'), 'utf8');
  assert.match(lead, /^---\nname: lead\n/);
  assert.match(lead, /\nmodel: opus\n/);
  assert.match(lead, /\neffort: medium\n/);
  assert.match(lead, /joserah:crew generated from config/);
});

test('crew off writes nothing', (t) => {
  const dir = ws(t, { crew: false });
  fs.rmSync(path.join(dir, '.claude', 'agents'), { recursive: true, force: true }); // scaffold wrote them (on by default)
  assert.strictEqual(runTool('crew.js', [dir]).status, 0);
  assert.ok(!fs.existsSync(agent(dir, 'lead')));
});

test('an unstamped same-named file is kept and reported', (t) => {
  const dir = ws(t);
  fs.mkdirSync(path.dirname(agent(dir, 'scout')), { recursive: true });
  fs.writeFileSync(agent(dir, 'scout'), 'mine');
  const r = runTool('crew.js', [dir]);
  assert.strictEqual(fs.readFileSync(agent(dir, 'scout'), 'utf8'), 'mine');
  assert.match(r.stdout, /kept-owner scout/);
});

test('a config error exits 1 and names the key', (t) => {
  const dir = ws(t, { crew: { scuot: {} } });
  const r = runTool('crew.js', [dir]);
  assert.strictEqual(r.status, 1);
  assert.match(r.stderr, /scuot/);
});

test('description from the template first line; plugin root resolved in the body', (t) => {
  const dir = ws(t);
  runTool('crew.js', [dir]);
  const scout = fs.readFileSync(agent(dir, 'scout'), 'utf8');
  const first = fs.readFileSync(path.join(PLUGIN_ROOT, 'templates', 'crew', 'scout.md'), 'utf8').split('\n')[0];
  assert.ok(scout.includes('\ndescription: ' + first + '\n'), 'description is the first line');
  assert.match(scout, /\nmodel: sonnet\n/);
  const lead = fs.readFileSync(agent(dir, 'lead'), 'utf8');
  assert.doesNotMatch(lead, /\$\{CLAUDE_PLUGIN_ROOT\}/, 'a subagent has no CLAUDE_PLUGIN_ROOT in its shell');
  assert.ok(lead.includes(PLUGIN_ROOT.replace(/\\/g, '/') + '/tools/ledger.js'));
});

test('--check finds drift and writes nothing', (t) => {
  const dir = ws(t);
  runTool('crew.js', [dir]);
  const p = path.join(dir, '.joserah', 'config.json');
  const cfg = JSON.parse(fs.readFileSync(p, 'utf8')); cfg.crew = { scout: { effort: 'low' } };
  fs.writeFileSync(p, JSON.stringify(cfg));
  const before = fs.readFileSync(agent(dir, 'scout'), 'utf8');
  const r = runTool('crew.js', [dir, '--check']);
  assert.strictEqual(r.status, 1);
  assert.match(r.stdout, /drift scout/);
  assert.strictEqual(fs.readFileSync(agent(dir, 'scout'), 'utf8'), before);
  assert.strictEqual(runTool('crew.js', [dir]).status, 0);
  assert.strictEqual(runTool('crew.js', [dir, '--check']).status, 0);
});

test('--check: a missing definition is drift; an owner file and crew off are not', (t) => {
  const dir = ws(t);
  fs.rmSync(agent(dir, 'lead')); // scaffold wrote it; take it away
  let r = runTool('crew.js', [dir, '--check']);
  assert.strictEqual(r.status, 1);
  assert.match(r.stdout, /drift lead/);
  assert.ok(!fs.existsSync(agent(dir, 'lead')), '--check never writes');
  runTool('crew.js', [dir]);
  fs.writeFileSync(agent(dir, 'scout'), 'mine');
  r = runTool('crew.js', [dir, '--check']);
  assert.strictEqual(r.status, 0, r.stdout);
  assert.match(r.stdout, /kept-owner scout/);
  const off = ws(t, { crew: false });
  assert.strictEqual(runTool('crew.js', [off, '--check']).status, 0);
});

// Owner, 2026-10-13 (via Lead): the crew switch off does not delete the role definitions: the owner keeps it off
// and still uses the roles. Replaces the 2026-10-05 rule that took away stamped files.
test('crew off never deletes a role definition, stamped or an owner file', (t) => {
  const dir = ws(t); // scaffold wrote all five, stamped
  fs.writeFileSync(agent(dir, 'scout'), 'mine');
  const before = Object.fromEntries(ROLES.map((r) => [r, fs.readFileSync(agent(dir, r), 'utf8')]));
  const p = path.join(dir, '.joserah', 'config.json');
  for (const off of [false, { enabled: false }]) {
    const cfg = JSON.parse(fs.readFileSync(p, 'utf8'));
    cfg.crew = off;
    fs.writeFileSync(p, JSON.stringify(cfg));
    const r = runTool('crew.js', [dir]);
    assert.strictEqual(r.status, 0, r.stderr);
    for (const role of ROLES) {
      assert.strictEqual(fs.readFileSync(agent(dir, role), 'utf8'), before[role], `${role} left exactly as it was`);
      assert.match(r.stdout, new RegExp(`^skipped-off ${role}$`, 'm'));
    }
    assert.doesNotMatch(r.stdout, /removed/);
  }
});

test('crew off with --check removes nothing', (t) => {
  const dir = ws(t, { crew: false });
  const r = runTool('crew.js', [dir, '--check']);
  assert.strictEqual(r.status, 0);
  assert.ok(fs.existsSync(agent(dir, 'lead')), '--check never writes or removes');
});

test('no crew template, skill, hook or prompt names the retired tools/tracker.js', () => {
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
  for (const dir of ['templates', 'skills', 'hooks', 'agents']) {
    for (const f of walk(path.join(PLUGIN_ROOT, dir))) assert.ok(!/tools\/tracker\.js/.test(fs.readFileSync(f, 'utf8')), `${f} still names tools/tracker.js`);
  }
});

// Talk is not a work order: what the owner tells, comments on or gives feedback
// about is talked through and recorded by the main session; work goes to Lead
// only when the owner asks for it. Every place that states the dispatch rule
// carries the sentence, and none still says every other job goes to Lead.
test('the dispatch rule says talk about a topic is not a work order', () => {
  const rule = /not a work order/;
  for (const f of ['templates/AGENTS.md', 'skills/orchestrate/SKILL.md', 'docs/specs/2026-10-05-crew-design.md', 'hooks/lib/brief-parts.js']) {
    const text = fs.readFileSync(path.join(PLUGIN_ROOT, f), 'utf8');
    assert.match(text, rule, `${f} lacks the rule`);
    assert.ok(!/every other job goes to Lead/.test(text), `${f} still says every other job goes to Lead`);
  }
});
