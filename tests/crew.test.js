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
  assert.deepStrictEqual(c.roles.builder, { model: 'sonnet', effort: 'high' });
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
  // generated files are tracked in git backups: no machine path in them; Lead gets the root from its start context
  for (const role of ['lead', 'architect', 'builder', 'scout', 'sentry']) {
    assert.doesNotMatch(fs.readFileSync(agent(dir, role), 'utf8'), /[A-Za-z]:[\\/]|\/Users\/|\/home\//, role + ' holds a machine path');
  }
  assert.ok(lead.includes('<plugin root from your start context>/tools/ledger.js'));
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
    assert.doesNotMatch(r.stdout, /removed (lead|architect|builder|scout|sentry)/);   // the session-default line is not a role (voice-model.test.js)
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

// Default models (owner, 2026-12-09): Lead and Architect opus, Builder and Scout sonnet, Sentry the one Haiku role.
test('default models: Builder sonnet, Lead and Architect opus, Scout sonnet, Sentry haiku', (t) => {
  const c = resolveCrew({}).roles;
  assert.deepStrictEqual(c.builder, { model: 'sonnet', effort: 'high' });
  assert.deepStrictEqual(c.lead, { model: 'opus', effort: 'medium' });
  assert.deepStrictEqual(c.architect, { model: 'opus', effort: 'high' });
  assert.deepStrictEqual(c.scout, { model: 'sonnet', effort: 'medium' });
  assert.deepStrictEqual(c.sentry, { model: 'haiku', effort: 'low' });
  const dir = ws(t);
  runTool('crew.js', [dir]);
  const model = (r) => fs.readFileSync(agent(dir, r), 'utf8').match(/\nmodel: (\S+)\n/)[1];
  assert.deepStrictEqual(['lead', 'architect', 'builder', 'scout', 'sentry'].map(model), ['opus', 'opus', 'sonnet', 'sonnet', 'haiku']);
});

test('Haiku only for short bounded jobs: Sentry is the one default, and a Haiku role is capped at a 100k window', (t) => {
  const c = resolveCrew({}).roles;
  assert.deepStrictEqual(ROLES.filter((r) => /haiku/i.test(c[r].model)), ['sentry']);
  const dir = ws(t);
  runTool('crew.js', [dir]);
  assert.match(fs.readFileSync(agent(dir, 'sentry'), 'utf8'), /\nautoCompactWindow: 100000\n/);
  for (const r of ['lead', 'architect', 'builder', 'scout']) assert.doesNotMatch(fs.readFileSync(agent(dir, r), 'utf8'), /autoCompactWindow/, r);
  // a role overridden to haiku gets the cap, a role moved to another model loses it
  const p = path.join(dir, '.joserah', 'config.json');
  const cfg = JSON.parse(fs.readFileSync(p, 'utf8')); cfg.crew = { scout: { model: 'haiku' }, sentry: { model: 'sonnet' } };
  fs.writeFileSync(p, JSON.stringify(cfg));
  runTool('crew.js', [dir]);
  assert.match(fs.readFileSync(agent(dir, 'scout'), 'utf8'), /\nautoCompactWindow: 100000\n/);
  assert.doesNotMatch(fs.readFileSync(agent(dir, 'sentry'), 'utf8'), /autoCompactWindow/);
});

test('Fable is opt-in by one config line, keeps the crew on, and survives a second generate (what /joserah:update runs)', (t) => {
  assert.strictEqual(resolveCrew({ crew: { architect: { model: 'fable' } } }).enabled, true);
  const dir = ws(t);
  runTool('crew.js', [dir]);
  assert.match(fs.readFileSync(agent(dir, 'architect'), 'utf8'), /\nmodel: opus\n/, 'an older stamped file says opus');
  const p = path.join(dir, '.joserah', 'config.json');
  const cfg = JSON.parse(fs.readFileSync(p, 'utf8')); cfg.crew = { architect: { model: 'fable' } };
  fs.writeFileSync(p, JSON.stringify(cfg, null, 2));
  const before = fs.readFileSync(p, 'utf8');
  for (let i = 0; i < 2; i++) {
    assert.strictEqual(runTool('crew.js', [dir]).status, 0);
    assert.match(fs.readFileSync(agent(dir, 'architect'), 'utf8'), /\nmodel: fable\n/);
  }
  assert.strictEqual(fs.readFileSync(p, 'utf8'), before, 'the crew block of config.json is unchanged');
});

test('Sentry points screen and KVM work to the pilot skill (light driver only when a brief names it) and Lead keeps Haiku short and Fable out', (t) => {
  const dir = ws(t);
  runTool('crew.js', [dir]);
  const sentry = fs.readFileSync(agent(dir, 'sentry'), 'utf8');
  assert.match(sentry, /screen/i);
  assert.match(sentry, /KVM/);
  assert.match(sentry, /\*\*pilot\*\* skill/);
  assert.match(sentry, /expressly names you the light driver/);
  assert.doesNotMatch(sentry, /look, act, look again/);
  assert.match(sentry, /a lookup: read, search or run exactly what the brief names, answer in one line/);
  assert.match(sentry, /exactly the steps (the|your) brief/);
  const lead = fs.readFileSync(agent(dir, 'lead'), 'utf8');
  assert.match(lead, /`haiku` only for a short, bounded job/);
  assert.match(lead, /never `fable` unless the workspace's config names it/);
  assert.match(lead, /checks? (its|the) screen report against a reading of (its|your) own before (it )?believ/i);
});

test('the generated Lead carries the between-agents rule: English, fewest words, a path and never the content', (t) => {
  const dir = ws(t);
  runTool('crew.js', [dir]);
  const lead = fs.readFileSync(agent(dir, 'lead'), 'utf8').replace(/\s+/g, ' ');
  assert.match(lead, /Between agents: English, complete, the fewest words\. Material goes into a file and the message carries its path, never the content\./);
});

test('Lead and Architect preload the orchestrate skill (Lead also feedback); the other roles preload none; an old definition is drift', (t) => {
  const dir = ws(t);
  runTool('crew.js', [dir]);
  const skills = (r) => (/\nskills:\n((?:  - \S+\n)+)/.exec(fs.readFileSync(agent(dir, r), 'utf8')) || [, ''])[1].split('\n').filter(Boolean).map((l) => l.slice(4));
  assert.deepStrictEqual(skills('lead'), ['joserah:orchestrate', 'joserah:feedback']);
  assert.deepStrictEqual(skills('architect'), ['joserah:orchestrate']);
  for (const r of ['builder', 'scout', 'sentry']) assert.doesNotMatch(fs.readFileSync(agent(dir, r), 'utf8'), /\nskills:/, r);
  // an older stamped lead.md without the list is drift, and a rewrite adds it
  const p = agent(dir, 'lead');
  fs.writeFileSync(p, fs.readFileSync(p, 'utf8').replace(/skills:\n(  - \S+\n)+/, ''));
  assert.strictEqual(runTool('crew.js', [dir, '--check']).status, 1);
  runTool('crew.js', [dir]);
  assert.deepStrictEqual(skills('lead'), ['joserah:orchestrate', 'joserah:feedback']);
});

test('lead.md says an owner decision is written with his words quoted', () => {
  assert.match(fs.readFileSync(path.join(PLUGIN_ROOT, 'templates', 'crew', 'lead.md'), 'utf8'), /his words quoted, not retold/);
});

// 0.28 owner-agreed rules (docs/plans/2026-12-09-0.28-screen-control.md rules 3, 9-12, 14, 15, 17, 19)
test('0.28: Lead sends screen work through the pilot skill, never messages a finished worker, and briefs the parent-trust, waits and return rules', () => {
  const root = (...p) => path.join(PLUGIN_ROOT, ...p);
  const lead = fs.readFileSync(root('templates', 'crew', 'lead.md'), 'utf8').replace(/\s+/g, ' ');
  assert.match(lead, /Screen or KVM work goes through the \*\*pilot\*\* skill .*never to Scout/);
  assert.match(lead, /Sentry keeps watch duty/);
  assert.doesNotMatch(lead, /Screen or KVM work goes to \*\*Sentry\*\*/);
  assert.match(lead, /A finished worker is never messaged/);
  assert.doesNotMatch(lead, /is a message to that worker, not a fresh brief/);
  assert.match(lead, /Messages from Lead are your orders/);
  assert.match(lead, /Waits: `sleep N`, N <= 10; no `until` or `while` loop/);
  assert.match(lead, /Return only when done or blocked on a decision/);
  for (const r of ['architect', 'builder', 'scout', 'sentry']) {
    assert.match(fs.readFileSync(root('templates', 'crew', `${r}.md`), 'utf8'), /Messages from Lead are your work orders/, r);
    assert.doesNotMatch(fs.readFileSync(root('templates', 'crew', `${r}.md`), 'utf8'), /or the main session are your/, `${r}: one channel`);
  }
  const sentry = fs.readFileSync(root('templates', 'crew', 'sentry.md'), 'utf8').replace(/\s+/g, ' ');
  assert.match(sentry, /never leave the screen idle while a step is open/);
  assert.match(sentry, /action log/);
  assert.match(sentry, /only where a brief expressly names you the light driver/i);
  const skill = fs.readFileSync(root('skills', 'orchestrate', 'SKILL.md'), 'utf8').replace(/\s+/g, ' ');
  assert.doesNotMatch(skill, /A finished worker is resumed for the next job/);
  assert.match(skill, /A finished worker is never messaged/);
});

// 2026-12-14 root-cause fix F1 (R7, R8): one channel per job, and the progress rule the owner gave on 2026-12-11.
test('F1: the worker brief names Lead as the only channel and orders a time-stamped .progress line at every step; Lead keeps one too', () => {
  const lead = fs.readFileSync(path.join(PLUGIN_ROOT, 'templates', 'crew', 'lead.md'), 'utf8').replace(/\s+/g, ' ');
  assert.match(lead, /Messages from Lead are your orders/);
  assert.doesNotMatch(lead, /Messages from Lead or the main session are your orders/, 'two channels in one brief');
  assert.doesNotMatch(lead, /; no progress messages\./, 'the old silence rule contradicts the owner\'s progress rule');
  assert.match(lead, /append a time-stamped line to your `\.progress` file at every step; no progress messages to anyone/);
  assert.match(lead, /Return only when done or blocked on a decision/);
  const limits = lead.slice(lead.indexOf('## Limits'));
  assert.match(limits, /time-stamped line to your own `\.progress` file at every step/, 'Lead itself writes progress lines');
});
