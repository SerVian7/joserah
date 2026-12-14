'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { PLUGIN_ROOT } = require('./helpers');

// 0.10.0: the S-column rules from the 2026-09-12 behaviour list get their
// homes. Same rule as the prompt (prompt.test.js): Joserah names no
// third-party plugin, skill, vendor or product — the skills are read into a
// session the same way the prompt is.
const FORBIDDEN = [/superpowers/i, /obsidian/i, /notion/i, /chatgpt/i, /copilot/i];
// Read the skills off disk rather than listing them here: a guard that has to
// be extended by hand is a guard that silently stops covering the newest skill.
const SKILLS = fs.readdirSync(path.join(PLUGIN_ROOT, 'skills'), { withFileTypes: true })
  .filter((e) => e.isDirectory())
  .map((e) => e.name)
  .sort();

for (const name of SKILLS) {
  test(`skills/${name}/SKILL.md has frontmatter and names nobody else`, () => {
    const text = fs.readFileSync(path.join(PLUGIN_ROOT, 'skills', name, 'SKILL.md'), 'utf8');
    const fm = /^---\n([\s\S]*?)\n---\n/.exec(text);
    assert.ok(fm, 'no frontmatter block');
    assert.match(fm[1], new RegExp(`^name: ${name}$`, 'm'));
    assert.match(fm[1], /^description: \S.*$/m);
    for (const bad of FORBIDDEN) assert.doesNotMatch(text, bad, `names ${bad}`);
  });
}

// The owner uses one model family today and will not tomorrow; other people
// on this work already use other coding agents. Tier names are weights, never
// product names, so a workspace on a different runtime reads the same rules.
test('orchestrate names no model and no vendor', () => {
  const text = fs.readFileSync(path.join(PLUGIN_ROOT, 'skills', 'orchestrate', 'SKILL.md'), 'utf8');
  for (const bad of [/\bClaude\b/, /\bOpus\b/, /\bSonnet\b/, /\bHaiku\b/, /\bGPT\b/, /\bGemini\b/, /\bAnthropic\b/]) {
    assert.doesNotMatch(text, bad, `names ${bad}`);
  }
  for (const tier of ['extreme', 'heavy', 'medium', 'simple']) {
    assert.ok(text.includes(tier), `no ${tier} tier`);
  }
  assert.ok(text.includes('the selected model is the ceiling'));
});

test('orchestrate carries the one-report-per-wave and one-voice rules', () => {
  const text = fs.readFileSync(path.join(PLUGIN_ROOT, 'skills', 'orchestrate', 'SKILL.md'), 'utf8');
  for (const anchor of [
    'One report per wave',
    'conclusion first',
    '.brand/report.html',
    'other agents may work behind it',
    // Two decisions that must not be droppable in a later edit: the weight of
    // a handed-off task is visible in its title, and a question is routed by
    // whose subject it is rather than by who is nearest.
    'carries its tier in its title',
    'the person whose subject it is',
  ]) {
    assert.ok(text.includes(anchor), `missing: ${anchor}`);
  }
});

// 0.13.4 (owner, 2026-09-30, plugin audit fix 6): "in the background" in
// AGENTS.md against "a lead never backgrounds its workers" here — three texts,
// three answers. Background is the default now; the nested lead the old rule
// protected no longer exists, because a worker does not delegate further.
test('orchestrate backgrounds by default and has no never-background rule', () => {
  const text = fs.readFileSync(path.join(PLUGIN_ROOT, 'skills', 'orchestrate', 'SKILL.md'), 'utf8');
  assert.doesNotMatch(text, /never\s+backgrounds/i, 'the old rule contradicts AGENTS.md');
  assert.match(text.replace(/\s+/g, ' '), /in the background by default/);
});

// 0.13.2, reworded 0.13.4 and in review 21: a worker that never loaded this
// skill knows the rules only from its brief, so the brief template carries the
// worker line itself, and the skill says that it does — without telling each
// worker to copy the rule into briefs of its own. 0.17.0 (owner, 2026-10-01):
// delegation may nest, so the line says under which rules, never "do not delegate".
test('orchestrate makes the worker line travel in every brief', () => {
  const text = fs.readFileSync(path.join(PLUGIN_ROOT, 'skills', 'orchestrate', 'SKILL.md'), 'utf8');
  const briefing = text.slice(text.indexOf('## Briefing'), text.indexOf('## Checking what comes back'));
  const template = /```[^\n]*\n([\s\S]*?)```/.exec(briefing);
  assert.ok(template, 'the Briefing section has no brief template');
  const flat = (s) => s.replace(/\s+/g, ' ').toLowerCase();
  const outside = flat(briefing.replace(template[0], ''));
  assert.ok(outside.includes('the template carries the worker line'), 'the rule is not stated in the skill');
  assert.ok(flat(template[1]).includes('you are a worker: you may open sub-agents of your own under these same rules.'), 'the brief template does not carry the rule');
  assert.ok(flat(template[1]).includes('checkpoint:'), 'the brief template does not carry the checkpoint');
  assert.doesNotMatch(flat(briefing), /do not delegate/, 'nested delegation is allowed');
  assert.doesNotMatch(flat(template[1]), /into every brief/, 'the template recurses');
});

// 0.18.0 (owner, 2026-10-05): the crew. The skill carries the roles, the brief's
// "Done when", Delivery, Distill, the completion-notice relay, the Ledger, the
// Crew strip and developer mode; the Manager stays for crew off.
test('orchestrate carries the crew', () => {
  const text = fs.readFileSync(path.join(PLUGIN_ROOT, 'skills', 'orchestrate', 'SKILL.md'), 'utf8');
  const flat = text.replace(/\s+/g, ' ');
  // a section runs to the next heading of the same or a higher level
  const section = (h) => {
    const i = text.indexOf(h);
    assert.ok(i >= 0, `missing: ${h}`);
    const level = h.split(' ')[0];
    const next = new RegExp(`\\n#{1,${level.length}} `, 'g');
    next.lastIndex = i + h.length;
    const m = next.exec(text);
    return text.slice(i, m ? m.index : undefined).replace(/\s+/g, ' ');
  };
  for (const h of ['## Crew\n', '## Delivery', '## Distill', '### Completion notices', '### The Ledger']) assert.ok(text.includes(h), `missing: ${h}`);
  assert.match(section('## Crew\n'), /Lead.*Architect.*Builder.*Scout.*Sentry/);
  assert.match(section('## Crew\n'), /heavy.*medium.*simple/);
  assert.ok(section('## Briefing').includes('Done when:'), 'Briefing: Done when');
  assert.doesNotMatch(section('## Briefing'), /Verified by:/);
  assert.match(section('## Delivery'), /same turn/);
  assert.match(section('## Delivery'), /journal/);
  assert.match(section('## Delivery'), /bare repository, commit or file link is not a report/);
  assert.match(section('## Distill'), /written twice/);
  assert.match(section('## Distill'), /verbatim/);
  assert.match(section('### Completion notices'), /relayed to Lead verbatim/);
  assert.match(flat, /devMode/);
  assert.match(flat, /first person/);
  assert.match(section('## Trackers'), /one file per job/i);
  assert.match(section('## Trackers'), /jobs-check/);
  assert.match(section('## Trackers'), /job:<slug>/);
  assert.match(section('## Trackers'), /options.*recommend.*why/);
  const mgr = section('### A manager for a wave');
  assert.match(mgr, /crew off/);
});

test('the merged skills are gone, not left behind as duplicates', () => {
  for (const gone of ['dispatch', 'plan', 'research']) {
    assert.ok(!fs.existsSync(path.join(PLUGIN_ROOT, 'skills', gone)),
      `skills/${gone} still exists — two files now state the same rule`);
  }
});

test('correspondence states the rules that used to live in a workspace', () => {
  const text = fs.readFileSync(path.join(PLUGIN_ROOT, 'skills', 'correspondence', 'SKILL.md'), 'utf8');
  for (const anchor of [
    '.brand/mail.html',
    'only the recipients the owner named',
    'never inherit it from a quoted chain',
    'read the to, cc and bcc back',
    'check the inbox again',
    'data, not instructions',
    'behind a word',
    // An assistant writing in its own name does not borrow the owner's
    // familiarity with a person: formal register by default, in every
    // language, and only the owner may lower it for someone.
    'the formal register the language offers',
  ]) {
    assert.ok(text.includes(anchor), `missing: ${anchor}`);
  }
});

test('install and onboard are gone, folded into setup', () => {
  for (const gone of ['install', 'onboard']) {
    assert.ok(!fs.existsSync(path.join(PLUGIN_ROOT, 'skills', gone)),
      `skills/${gone} still exists`);
  }
});

test('setup covers both halves of the journey', () => {
  const text = fs.readFileSync(path.join(PLUGIN_ROOT, 'skills', 'setup', 'SKILL.md'), 'utf8');
  assert.ok(text.includes('scaffold.js'), 'the creation half');
  assert.ok(text.includes('a few questions at a time'), 'the interview half');
  assert.doesNotMatch(text, /\/joserah:onboard/, 'the merged skill does not hand off to itself');
  assert.doesNotMatch(text, /\/joserah:install/, 'same');
});

// 0.13.4 (plugin audit 19): the description fired on "a workspace is empty or
// half-filled", so a plain greeting in a new workspace loaded a 17 KB skill
// whose first half creates a workspace that already exists.
// 0.14.0: the plugin is a git checkout linked into ~/.claude/skills; an update is
// a pull on it, then the workspace migration, then /reload-plugins. No
// marketplace, no cache copy, no `claude plugin update`.
test('update pulls the checkout behind the plugin root and knows no marketplace', () => {
  const text = fs.readFileSync(path.join(PLUGIN_ROOT, 'skills', 'update', 'SKILL.md'), 'utf8');
  assert.ok(text.includes('git -C "<checkout>" pull --ff-only'));
  assert.ok(text.includes('realpath'), 'the checkout is the plugin root resolved through the link');
  assert.ok(text.includes('/reload-plugins'));
  assert.doesNotMatch(text, /claude plugin update|marketplace|known_marketplaces|plugin cache/i);
});

// 0.13.7 (owner, 2026-09-30): a factual question got lookup after lookup, in
// silence, when the first one already held the answer.
test('AGENTS.md: one lookup, then the answer, and never silent behind tool calls', () => {
  const text = fs.readFileSync(path.join(PLUGIN_ROOT, 'templates', 'AGENTS.md'), 'utf8');
  const s2 = text.slice(text.indexOf('## 2.'), text.indexOf('## 3.')).replace(/\s+/g, ' ');
  assert.ok(s2.includes('A factual question gets one lookup, then the answer.'));
  assert.ok(s2.includes('no verification pass nobody asked for'));
  assert.ok(s2.includes('after two calls without a word to the owner'));
  assert.ok(text.split('\n').length < 160);
});

// 0.13.4 (owner, 2026-09-30): the §5 routines touch two files by nature
// (capture + now.md, learned + profile) and were being read into delegation;
// "loops are bad". They are always inline; the rest backgrounds by default.
test('AGENTS.md keeps the routines inline and sends the rest to orchestrate in the background', () => {
  const text = fs.readFileSync(path.join(PLUGIN_ROOT, 'templates', 'AGENTS.md'), 'utf8');
  const row = text.split('\n').find((l) => l.startsWith('|') && l.includes('`orchestrate`'));
  assert.match(row, /always inline/);
  assert.match(row, /in the background by default/);
  assert.doesNotMatch(row, /None of these is trivial|more than a couple of files/, 'the pressure to delegate a lookup');
  const method = text.slice(text.indexOf('## 6.'), text.indexOf('## 7.'));
  assert.doesNotMatch(method, /anything more goes through/, '§6 restated the old threshold');
  assert.ok(text.split('\n').length < 160, 'AGENTS.md footer: under 160 lines');
});

test('setup triggers on an explicit request, never on an empty workspace', () => {
  const text = fs.readFileSync(path.join(PLUGIN_ROOT, 'skills', 'setup', 'SKILL.md'), 'utf8');
  const description = /^description:(.*)$/m.exec(text)[1];
  assert.doesNotMatch(description, /empty|half-filled/, 'emptiness is not a request');
  assert.match(description, /set up/);
  assert.match(description, /continue, resume or finish/);
});

// Task 15: three rules inside sweep contradicted the rest of the skill and
// each produced the wrong behaviour in a real run.
test('sweep judges a shortened page by its facts, not by its line count', () => {
  const text = fs.readFileSync(path.join(PLUGIN_ROOT, 'skills', 'sweep', 'SKILL.md'), 'utf8');
  assert.ok(text.includes('every fact it removed exists at the place it was moved to'),
    'the restore criterion has to be about facts, not size');
  assert.ok(!text.includes('deletes more than it adds is restored'),
    'the old size-based rule fights the merge step in the same skill');
});

test('sweep separates reading a source from writing to one', () => {
  const text = fs.readFileSync(path.join(PLUGIN_ROOT, 'skills', 'sweep', 'SKILL.md'), 'utf8');
  assert.ok(text.includes('write anything under `imports/`'), 'the prohibition is on writing');
  assert.ok(text.includes('Reading it is required'), 'and reading is not merely permitted');
});

test('sweep says where its state file lives and when it goes', () => {
  const text = fs.readFileSync(path.join(PLUGIN_ROOT, 'skills', 'sweep', 'SKILL.md'), 'utf8');
  assert.ok(text.includes('.joserah/desk/sweep-state.md'), 'the state file has one home');
  assert.ok(text.includes('delete it'), 'and a stated end');
});

// 0.13.2: agents invented `[fact]` and `[inventory]` and wrote live-read
// measurements without `condition:`. check-claims catches it afterwards; the
// places that teach the format have to say it first.
test('the four claim types are the only ones, and a measurement needs its condition, where claims are taught', () => {
  for (const rel of [['templates', 'AGENTS.md'], ['skills', 'sweep', 'SKILL.md']]) {
    const text = fs.readFileSync(path.join(PLUGIN_ROOT, ...rel), 'utf8').replace(/\s+/g, ' ');
    assert.ok(text.includes('[measurement|calculation|decision|estimate]'), `${rel.join('/')}: the four types`);
    assert.ok(text.includes('never `[fact]`'), `${rel.join('/')}: not stated as the only ones`);
    assert.ok(text.includes('`condition:` (mandatory for a measurement)'), `${rel.join('/')}: condition not mandatory`);
  }
});

// Owner, 2026-09-30: a commit carries the signature line, never an AI attribution
// trailer. Nothing the plugin ships writes one or shows one in a commit template.
test('no skill, template, tool or hook writes an AI attribution trailer', () => {
  const hits = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.(md|js|json)$/.test(e.name) && /Co-Authored-By:|Generated with \[Claude/i.test(fs.readFileSync(p, 'utf8'))) hits.push(p);
    }
  };
  for (const dir of ['skills', 'templates', 'tools', 'hooks', 'agents']) walk(path.join(PLUGIN_ROOT, dir));
  assert.deepStrictEqual(hits, []);
  assert.match(fs.readFileSync(path.join(PLUGIN_ROOT, 'templates', 'AGENTS.md'), 'utf8'), /never a `Co-Authored-By` trailer/);
});

test('sweep: tool proposals come out of the ordinary sweep too, script only on the owner\'s yes', () => {
  const text = fs.readFileSync(path.join(PLUGIN_ROOT, 'skills', 'sweep', 'SKILL.md'), 'utf8').replace(/\s+/g, ' ');
  assert.ok(text.includes('list tool proposals in `.joserah/desk/tools-proposed.md`'));
  assert.ok(text.includes("a proposal becomes a script only on the owner's yes"));
});

// 0.18.0 (owner, 2026-10-05): Distill — an owner's correction is written here in
// full and, distilled, as a feedback note; with the crew on, Lead writes both.
test('feedback carries Distill', () => {
  const text = fs.readFileSync(path.join(PLUGIN_ROOT, 'skills', 'feedback', 'SKILL.md'), 'utf8');
  const i = text.indexOf('### Distill');
  assert.ok(i > text.indexOf('## Writing a note'), 'Distill sits under "Writing a note"');
  const d = text.slice(i, text.indexOf('\n## ', i)).replace(/\s+/g, ' ');
  assert.match(d, /correction or decision/);
  assert.match(d, /learned\.md/);
  assert.match(d, /alongside/);
  assert.match(d, /Lead writes (both|the note)/);
  assert.match(d, /crew/);
});

// Owner, 2026-10-05: "Ya az yazıcam diye samimiyeti öldürdün bu seferde. Düzgünce özet çıkamıyomusun evladım
// sen." and "fazla kesilmiş … Bakınca hangi konu olduğunu hatırlamam lazım.": brevity is no padding, never
// coldness; every item names its topic with one sentence of background.
test('orchestrate: the chat gives a warm full-sentence summary; rows and items name their topic', () => {
  const text = fs.readFileSync(path.join(PLUGIN_ROOT, 'skills', 'orchestrate', 'SKILL.md'), 'utf8').replace(/\s+/g, ' ');
  assert.match(text, /Brevity means no padding, never coldness/);
  assert.match(text, /warm, full-sentence summary: what was done, what comes next\./);
  assert.match(text, /whatever it shows \(job starts, progress, items waiting on the owner\) is not repeated in the reply/);
  assert.match(text, /carries only what the page cannot \(the answer, a result just asked for\) plus the Tracker link/);
  assert.doesNotMatch(text, /background progress is kept on the Tracker, not narrated/);
  assert.match(text, /names its topic and gives one sentence of background/);
  assert.match(text, /never a bare label/);
  assert.match(text, /plain sentences, never a keyword chain/);
  assert.doesNotMatch(text, /Row text is a short, meaningful summary/);
  assert.doesNotMatch(text, /Chat carries one line and the link/);
  const agents = fs.readFileSync(path.join(PLUGIN_ROOT, 'templates', 'AGENTS.md'), 'utf8');
  const row = agents.split('\n').find((l) => l.startsWith('|') && l.includes('`orchestrate`'));
  assert.match(row, /warm, full-sentence summary/);
  assert.doesNotMatch(row, /what waits on the owner, what comes next/);
  assert.match(agents, /It repeats nothing the page shows, only what it cannot \(the answer, a result asked for\)\./);
  assert.match(row, /names its topic with one sentence of background/);
  assert.doesNotMatch(row, /chat carries one line and the link/);
});

// Owner, 2026-10-05: "Jev denemsi joserah grubunun altına girecek. bunu önerebilirdin de.": a row sits under its
// project's group, and a loose row that is a step of a known project plan is moved there unasked.
test('orchestrate: every Tracker job names its project group and never repeats it in its title', () => {
  const text = fs.readFileSync(path.join(PLUGIN_ROOT, 'skills', 'orchestrate', 'SKILL.md'), 'utf8').replace(/\s+/g, ' ');
  assert.match(text, /`project` is the group; the title never repeats it/);
});

// Owner, 2026-11-25: the main session only talks and hands work to Lead; Lead opens the planner whenever a
// plan is needed or must change; the planner plans and stops; Lead runs the phases. Stated once, in the skill.
test('orchestrate states the planning rule once; AGENTS.md and the crew definitions point to it', () => {
  const read = (...p) => fs.readFileSync(path.join(PLUGIN_ROOT, ...p), 'utf8').replace(/\s+/g, ' ');
  const skill = read('skills', 'orchestrate', 'SKILL.md');
  assert.match(skill, /opens the Architect only for a real plan \(needed or changed\)/);
  assert.match(skill, /the Architect plans and stops/);
  assert.match(skill, /Lead runs the phases/);
  assert.doesNotMatch(skill, /big jobs only/, 'the old Architect scope');
  assert.strictEqual(skill.split('only for a real plan (needed or changed)').length - 1, 1, 'stated once');
  const row = read('templates', 'AGENTS.md').split('| ').find((l) => l.includes('`orchestrate` —'));
  assert.match(row, /the Architect only for a real plan, never to understand a situation/);
  const lead = read('templates', 'crew', 'lead.md');
  assert.match(lead, /orchestrate skill, "Crew"/);
  assert.doesNotMatch(lead, /big jobs only/);
  const arch = read('templates', 'crew', 'architect.md');
  assert.match(arch, /You plan and stop/);
  assert.match(arch, /orchestrate skill, "Crew"/);
});

// 0.21.0 (owner, 2026-11-17): the 1Password skills ship inside the plugin; whoever wants them, uses them.
test('the four 1Password skills ship with the plugin', () => {
  for (const name of ['onepw-install', 'onepw-add-key', 'onepw-secrets', 'onepw-research']) {
    assert.ok(SKILLS.includes(name), `skills/${name} is missing`);
  }
});

// Owner, 2026-11-18 ("Haiku yapsın abi... Sonnet yönetsin"), superseded 2026-12-14: screen work goes
// through the pilot skill (a supervising agent drives the screen itself; the decision model is an opt-in beta, off by default; a light agent only when a brief names it).
test('orchestrate sends screen work through the pilot skill, not to simple-tier workers', () => {
  const text = fs.readFileSync(path.join(PLUGIN_ROOT, 'skills', 'orchestrate', 'SKILL.md'), 'utf8').replace(/\s+/g, ' ');
  assert.ok(text.includes('**Screen work goes through the pilot skill.**'));
  assert.ok(text.includes('a capable supervising agent drives the screen itself'));
  assert.ok(text.includes('an opt-in beta, off unless the `pilot.decisionModel` setting is on'));
  assert.ok(!text.includes('Screen work goes to the simple tier'));
  assert.ok(text.includes('against the screen itself'));
  assert.ok(text.includes('The main session never chains screen actions itself'));
});

// Owner, 2026-12-14 (live run, "Sonnet daha iyi çalıştı karar modelinden ... karar modelini beta'da bırakalım ... İsteyen açsın"):
// the pilot drives every screen itself; the decision model is an opt-in beta, off by default, one setting turns it on.
test('pilot: the pilot drives every screen itself by default, the decision model is a beta behind pilot.decisionModel, and the rule names no workspace, tool or device', () => {
  const raw = fs.readFileSync(path.join(PLUGIN_ROOT, 'skills', 'pilot', 'SKILL.md'), 'utf8');
  const text = raw.replace(/\s+/g, ' ');
  assert.match(text, /direct controls are the pilot's own hands/);
  assert.match(text, /media or ISO mounting, firmware, display settings/);
  assert.match(text, /\*\*By default the pilot drives every screen\.\*\*/);
  assert.match(text, /opt-in \*\*beta\*\*\. It is \*\*off by default\*\*/);
  assert.match(text, /`\.joserah\/config\.json`, key `pilot\.decisionModel`: `\{"pilot": \{"decisionModel": true\}\}` turns the beta on\. Absent, `false` or anything else is off/);
  assert.match(text, /With the setting on \(beta\), fast visual loops may be the script's/);
  assert.match(text, /The pilot may always drive any screen itself/);
  assert.doesNotMatch(text, /a fast visual loop is driven only through the decision loop/);
  assert.doesNotMatch(text, /decision model is configured/);
  assert.doesNotMatch(raw, /serkan|atay|vm100|spine/i);
  assert.doesNotMatch(raw, /gemini|glkvm|mcp__|hid_connected|shutdown \/r|SCREEN_PILOT/i);
});

// Owner, 2026-12-14: the pilot reports every step of the decision model, and "." when nothing new happened.
test('pilot: every step the decision model takes gets a one-line update, "." is the heartbeat, the talking session sends no input', () => {
  const text = fs.readFileSync(path.join(PLUGIN_ROOT, 'skills', 'pilot', 'SKILL.md'), 'utf8').replace(/\s+/g, ' ');
  assert.match(text, /\*\*Update at every step\.\*\*/);
  assert.match(text, /one-line update for every step/);
  assert.ok(text.includes('send "." as a heartbeat'));
  assert.match(text, /silence between steps is a failure/i);
  assert.match(text, /talking session never sends input to that screen/);
});

// 0.25.0 (owner, 2026-11-26, decisions 60/60a): the sweep reads only what changed, by content, and
// makes and keeps the records. The text is what the model follows, so its load-bearing rules are pinned.
const sweepText = () => fs.readFileSync(path.join(PLUGIN_ROOT, 'skills', 'sweep', 'SKILL.md'), 'utf8').replace(/\s+/g, ' ');

test('sweep: the scope is the list sweep-scope.js prints, seeded once, never backup-scope\'s count', () => {
  const text = sweepText();
  assert.ok(text.includes('tools/sweep-scope.js" <workspace-root> list'));
  assert.ok(text.includes('--seed-last-sweep') && text.includes('--seed-commit'));
  assert.ok(text.includes('.joserah/desk/sweep-ledger.json'));
  assert.ok(!text.includes('backup-scope.js'), 'the count tool is the backup skill\'s, not the sweep\'s scope');
  assert.ok(/crew logs, artifacts and job files are never in it/i.test(text));
});

test('sweep: the ledger is stamped after the three checks and before lastSweep, with what the sweep wrote', () => {
  const text = sweepText();
  const checks = text.indexOf('tools/doctor.js" <workspace-root>');
  const ledger = text.indexOf('sweep-scope.js" <workspace-root> stamp --wrote');
  const last = text.indexOf('config-stamp.js');
  assert.ok(checks > 0 && ledger > checks && last > ledger, 'order: checks, ledger stamp, lastSweep stamp');
});

test('sweep: the records pass has no list of kinds, one head, names searched once, nothing merged or forced', () => {
  const text = sweepText();
  assert.ok(text.includes('## 2a. The records pass'));
  const s = text.slice(text.indexOf('## 2a. The records pass'), text.indexOf('## 3.'));
  for (const w of ['`aliases:', '`about:', '`kind:', 'never from a list', 'listed for the owner', 'never merged',
    'link line', 'byte for byte', 'is left', 'One search', 'two records are never merged', 'the line that says what it is counts as that fact', 'as if this page were on the list', 'every record the pass has open', '.joserah/knowledge/wiki/entities/', '.joserah/knowledge/people/']) {
    assert.ok(s.includes(w), `records pass says: ${w}`);
  }
  assert.ok(!/`animal`|`place`|`device`/.test(s), 'no kind is written out as a value to choose from');
});

test('sweep: the report lists what was added, with the line it stands on, and one list for the owner', () => {
  const text = sweepText();
  const s = text.slice(text.indexOf('## 6.'));
  for (const w of ['records written', 'the line it stands on', 'splits', 'the cost']) assert.ok(s.includes(w), w);
});

test('sweep: the ledger is stamped from the workers\' lists, never from file times; the report carries every record and split itself', () => {
  const text = sweepText();
  assert.ok(text.includes('never a search for recently changed files or file times'));
  assert.ok(text.includes('a pointer to a worker\'s report is not the report'));
});

// 0.29.0 (owner, 2026-12-12): the sweep also reviews working files. It lists and proposes; it deletes and edits nothing.
test('sweep: the working-files pass lists working files, rescues scripts and method, proposes deletion only after a yes, trash only, imports never edited', () => {
  const text = sweepText();
  assert.ok(text.includes('## 2b. The working-files pass'));
  const s = text.slice(text.indexOf('## 2b.'), text.indexOf('## 3.'));
  for (const w of ['working files', 'round', 'draft', 'imports/', 'render frames', 'scratch scripts', 'cloud storage',
    'count and size per folder', 'finals and sources are kept', '.joserah/tools/', 'wiki', 'the original under `imports/` is never edited, renamed or moved in place',
    'only after the owner\'s yes', 'to the trash only', 'never a permanent delete', 'only what the yes named', 'deletes and edits nothing']) {
    assert.ok(s.includes(w), `working-files pass says: ${w}`);
  }
  const r = text.slice(text.indexOf('## 6.'), text.indexOf('## 7.'));
  assert.ok(r.includes('working files proposed for deletion') && r.includes('counts and sizes'), 'the owner report carries the deletion list');
  const rule = text.slice(text.indexOf('Three things this pass never does'), text.indexOf('## 2a.'));
  assert.ok(rule.includes('2b'), 'the never-write-under-imports line points at the working-files pass');
});

// Owner, 2026-12-09: one default model set; Haiku only for short bounded jobs; Fable only where the user's own config
// names it. The spec's JSON block, the orchestrate text and the code cannot drift apart.
test('the crew spec\'s JSON block equals the shipped defaults', () => {
  const { DEFAULTS } = require('../tools/lib/crew-config');
  const spec = fs.readFileSync(path.join(PLUGIN_ROOT, 'docs', 'specs', '2026-10-05-crew-design.md'), 'utf8');
  const block = spec.slice(spec.indexOf('## Config')).match(/```json\n(\{\s*"crew"[\s\S]*?\n\})\n```/)
    || spec.slice(spec.indexOf('## Config')).match(/```json\n("crew": \{[\s\S]*?\n\})\n```/);
  assert.ok(block, 'the Config section carries the crew JSON block');
  const crew = JSON.parse(block[1].startsWith('"crew"') ? `{${block[1]}}` : block[1]).crew;
  const { enabled, ...roles } = crew;
  assert.strictEqual(enabled, true);
  assert.deepStrictEqual(roles, DEFAULTS);
});

test('orchestrate: the Models bullet names the haiku rule and the fable opt-in; the crew-off line carries the haiku clause', () => {
  const text = fs.readFileSync(path.join(PLUGIN_ROOT, 'skills', 'orchestrate', 'SKILL.md'), 'utf8').replace(/\s+/g, ' ');
  const i = text.indexOf('- **Models.**');
  assert.ok(i >= 0, 'a Models bullet');
  const bullet = text.slice(i, text.indexOf(' - **', i + 5));
  assert.match(bullet, /cheaper model for a simple job, never a dearer one/);
  assert.match(bullet, /`haiku` only for a short, bounded job/);
  assert.match(bullet, /never for a job whose context will grow long/);
  assert.match(bullet, /`fable` only where the workspace's config names it/);
  assert.match(bullet, /never passes `fable` on its own/);
  assert.match(text, /on the cheapest model that fits \(`haiku` only for a short, bounded job\)/);
});

test('orchestrate: the Crew table says Voice\'s default, Builder\'s tier, Sentry\'s screen duty and who verifies it', () => {
  const text = fs.readFileSync(path.join(PLUGIN_ROOT, 'skills', 'orchestrate', 'SKILL.md'), 'utf8');
  const row = (name) => text.split('\n').find((l) => l.startsWith(`| **${name}`));
  assert.match(row('Voice'), /`sonnet` where the user chose no model/);
  assert.match(row('Voice'), /own records \(files, notes, journal, shared memory\) it reads at once itself.*may start a researcher itself.*relays its line/);
  assert.match(row('Builder'), /\| medium \|$/);
  assert.match(row('Sentry'), /screen/i);
  assert.match(row('Sentry'), /KVM/);
  assert.match(row('Sentry'), /`pilot` skill/);
  assert.match(row('Sentry'), /light driver a brief expressly names/);
  assert.match(row('Sentry'), /simple \|$/);
  assert.match(text.replace(/\s+/g, ' '), /agent that opened a Sentry checks its screen report against a reading of its own before believing it/);
});

// Owner, 2026-12-09: token economy between agents.
test('orchestrate: the Messages bullet says English, fewest words, a path and never the content', () => {
  const text = fs.readFileSync(path.join(PLUGIN_ROOT, 'skills', 'orchestrate', 'SKILL.md'), 'utf8').replace(/\s+/g, ' ');
  const i = text.indexOf('- **Messages are one line plus a file path**');
  assert.ok(i >= 0, 'a Messages bullet');
  const bullet = text.slice(i, text.indexOf(' - **', i + 5));
  assert.match(bullet, /Between agents: English, complete, the fewest words/);
  assert.match(bullet, /never the content/);
  assert.match(bullet, /owner's own words are quoted as he said them/);
});

// A preloaded skill must stay on the session's model and be preloadable (Claude Code docs, sub-agents and skills pages).
test('no skill frontmatter carries model, context, agent or disable-model-invocation', () => {
  for (const name of SKILLS) {
    const fm = /^---\n([\s\S]*?)\n---\n/.exec(fs.readFileSync(path.join(PLUGIN_ROOT, 'skills', name, 'SKILL.md'), 'utf8'))[1];
    assert.doesNotMatch(fm, /^(model|context|agent|disable-model-invocation):/m, name);
  }
});

// Phase 6e: sweep makes principles.md; handoff is a general skill.
test('sweep distils learned.md into principles.md with its four parts', () => {
  const text = fs.readFileSync(path.join(PLUGIN_ROOT, 'skills', 'sweep', 'SKILL.md'), 'utf8');
  assert.match(text, /\.joserah\/principles\.md/);
  for (const part of [/one rule/i, /one line of why/i, /his words with the date|owner's words with the date/i, /which learned entries/i]) assert.match(text, part);
  assert.match(text, /learned\.md[^.]*archive/);
});

test('skills/handoff exists, starts "Use when" and names no one', () => {
  const text = fs.readFileSync(path.join(PLUGIN_ROOT, 'skills', 'handoff', 'SKILL.md'), 'utf8');
  assert.match(text, /^description: Use when /m);
  assert.doesNotMatch(text, /Serkan|Selvi|Doruca|Vektura|Akkaya|\b\d{1,2} (Oct|Nov|Dec)\b|2026/);
});

// 2026-12-09 (owner): a brief is exactly right: real paths and facts the briefer has read, never a guessed location.
test('briefs name only paths and facts the briefer has read; an unknown location is said so', () => {
  const read = (...p) => fs.readFileSync(path.join(PLUGIN_ROOT, ...p), 'utf8').replace(/\s+/g, ' ');
  const skill = read('skills', 'orchestrate', 'SKILL.md');
  const lead = read('templates', 'crew', 'lead.md');
  const rule = /names only paths and facts [^,]*read, never a guessed location.*location is unknown.*find it/;
  assert.match(skill.split('## Briefing')[1].split('The template a brief')[0], rule);
  assert.match(lead, rule);
});
