'use strict';
require('./hide-windows.js');
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { PLUGIN_ROOT, tmpdir } = require('./helpers');

const briefParts = require(path.join(PLUGIN_ROOT, 'hooks', 'lib', 'brief-parts.js'));
const crewConfig = require(path.join(PLUGIN_ROOT, 'tools', 'lib', 'crew-config.js'));
const ledgerTool = require(path.join(PLUGIN_ROOT, 'tools', 'ledger.js'));
const ledgerLib = require(path.join(PLUGIN_ROOT, 'tools', 'lib', 'ledger.js'));

const AGY_HOOK = path.join(PLUGIN_ROOT, 'hooks', 'antigravity.js');

function makeWorkspace(t, cfg = {}, extras = {}) {
  const ws = tmpdir(t);
  fs.mkdirSync(path.join(ws, '.joserah', 'desk', 'tasks'), { recursive: true });
  fs.mkdirSync(path.join(ws, '.joserah', 'desk', 'inbox'), { recursive: true });
  fs.mkdirSync(path.join(ws, '.joserah', 'desk', 'jobs'), { recursive: true });
  fs.mkdirSync(path.join(ws, '.joserah', 'personal', 'private'), { recursive: true });
  fs.mkdirSync(path.join(ws, '.joserah', 'conversations', 'private'), { recursive: true });
  fs.mkdirSync(path.join(ws, 'keys'), { recursive: true });
  const baseCfg = {
    workspaceName: 'test-ws',
    ownerName: 'Test Owner',
    assistantName: 'Mira',
    dialogueLanguage: 'Turkish',
    trust: 'owner',
    kind: 'home',
    ...cfg,
  };
  fs.writeFileSync(path.join(ws, '.joserah', 'config.json'), JSON.stringify(baseCfg, null, 2) + '\n', 'utf8');
  fs.writeFileSync(path.join(ws, 'JOSERAH-ROLE.md'), extras.role ?? '# Role\nYou are Mira talking to Test Owner.\n', 'utf8');
  if (extras.directives !== undefined) {
    fs.writeFileSync(path.join(ws, '.joserah', 'directives.md'), extras.directives, 'utf8');
  }
  if (extras.principles !== undefined) {
    fs.writeFileSync(path.join(ws, '.joserah', 'principles.md'), extras.principles, 'utf8');
  }
  if (extras.agent !== undefined) {
    fs.writeFileSync(path.join(ws, '.joserah', 'agent.md'), extras.agent, 'utf8');
  }
  return ws;
}

function runAgyHook(event, payload, { env = {}, cwd = PLUGIN_ROOT } = {}) {
  assert.ok(fs.existsSync(AGY_HOOK), `hooks/antigravity.js missing at ${AGY_HOOK}`);
  const r = spawnSync(process.execPath, [AGY_HOOK, event], {
    cwd,
    input: JSON.stringify(payload),
    encoding: 'utf8',
    env: { ...process.env, PLUGIN_ROOT, ...env },
    timeout: 15000,
  });
  assert.strictEqual(r.status, 0, `hook ${event} exited ${r.status}: ${r.stderr}`);
  const out = r.stdout.trim();
  assert.ok(out.length > 0, `hook ${event} emitted empty stdout`);
  return JSON.parse(out);
}

function buildLargePrinciples() {
  const lines = [
    '---',
    'title: Principles',
    'type: note',
    '---',
    '',
    '# Principles',
    'Covers = learned.md heading lines.',
    '',
  ];
  for (let i = 1; i <= 14; i++) {
    lines.push(`## P${i} Principle ${i}`);
    lines.push(`Rule: Core rule number ${i} stays intact.`);
    lines.push(`Why: reason ${i}.`);
    lines.push(`Owner: "quote ${i}" (2026-12-01)`);
    if (i === 1) lines.push('One line (comment is not an order): remarks are talk only.');
    if (i === 5) lines.push('Owner rule: always ask before deleting live state.');
    if (i === 7) lines.push('~~Old struck line~~');
    if (i === 7) lines.push('superseded: replaced by P7 Rule');
    for (let j = 0; j < 20; j++) {
      lines.push(`P${i} failed again: long incident story ${j} ${'x'.repeat(160)}`);
    }
    lines.push(`Covers: ${i}00, ${i}01`);
    lines.push('');
  }
  lines.push('## Relations');
  lines.push('- should not appear in digest');
  lines.push('');
  lines.push('## Superseded');
  lines.push('- old superseded entry should not appear');
  return lines.join('\n');
}

// --- Task 1: Shared Library Helpers -----------------------------------------

test('Task 1: principlesDigestBlock returns empty when file missing or empty', (t) => {
  assert.strictEqual(typeof briefParts.principlesDigestBlock, 'function', 'principlesDigestBlock not exported');
  const ws = makeWorkspace(t);
  assert.strictEqual(briefParts.principlesDigestBlock(ws), '');
  fs.writeFileSync(path.join(ws, '.joserah', 'principles.md'), '   \n\n', 'utf8');
  assert.strictEqual(briefParts.principlesDigestBlock(ws), '');
});

test('Task 1: principlesDigestBlock compacts 50KB fixture under 6000 chars and keeps all P1-P14 rules', (t) => {
  assert.strictEqual(typeof briefParts.principlesDigestBlock, 'function', 'principlesDigestBlock not exported');
  const raw = buildLargePrinciples();
  assert.ok(raw.length > 48000, `fixture too small: ${raw.length}`);
  const ws = makeWorkspace(t, {}, { principles: raw });
  const digest = briefParts.principlesDigestBlock(ws);
  assert.ok(digest.startsWith('\n## Principles digest (.joserah/principles.md — rules only; Lead reads full file on disk for Distill)\n'));
  assert.ok(digest.length < 6000, `digest too large: ${digest.length}`);
  for (let i = 1; i <= 14; i++) {
    assert.ok(digest.includes(`## P${i} Principle ${i}`), `missing heading P${i}`);
    assert.ok(digest.includes(`Rule: Core rule number ${i} stays intact.`), `missing Rule P${i}`);
    assert.ok(digest.includes(`Why: reason ${i}.`), `missing Why P${i}`);
  }
  assert.ok(digest.includes('One line (comment is not an order):'), 'missing One line');
  assert.ok(digest.includes('Owner rule: always ask before deleting live state.'), 'missing Owner rule');
  assert.ok(!/failed again/i.test(digest), 'incident log leaked into digest');
  assert.ok(!digest.includes('Owner: "quote'), 'Owner quote leaked into digest');
  assert.ok(!digest.includes('Covers ='), 'Covers header leaked into digest');
  assert.ok(!digest.includes('Covers:'), 'Covers footer leaked into digest');
  assert.ok(!digest.includes('~~Old struck line~~'), 'struck line leaked into digest');
  assert.ok(!digest.includes('superseded:'), 'superseded line leaked into digest');
  assert.ok(!digest.includes('## Relations'), 'Relations section leaked into digest');
  assert.ok(!digest.includes('## Superseded'), 'Superseded section leaked into digest');
  assert.ok(!digest.includes('\n\n\n'), '3+ consecutive newlines not collapsed');
});

test('Task 1: resolveAntigravityCrew defaults, overrides, and rejects Claude/Haiku without touching resolveCrew', () => {
  assert.strictEqual(typeof crewConfig.resolveAntigravityCrew, 'function', 'resolveAntigravityCrew not exported');
  assert.deepStrictEqual(crewConfig.ANTIGRAVITY_DEFAULTS, {
    lead: { model: 'Gemini Neon (High)' },
    architect: { model: 'Gemini Carbon (High)' },
    builder: { model: 'Gemini Helium (High)' },
    scout: { model: 'Gemini Helium (Medium)' },
    sentry: { model: 'Gemini Helium (Medium)' },
  });

  const def = crewConfig.resolveAntigravityCrew({});
  assert.strictEqual(def.enabled, true);
  assert.deepStrictEqual(def.roles, crewConfig.ANTIGRAVITY_DEFAULTS);

  // Does not interfere with Claude cfg.crew
  const dual = {
    crew: { lead: { model: 'claude-opus-5-6', effort: 'high' }, sentry: { model: 'haiku', effort: 'low' } },
    antigravityCrew: { builder: { model: 'Gemini Neon (High)' } },
  };
  assert.strictEqual(crewConfig.resolveCrew(dual).roles.lead.model, 'claude-opus-5-6');
  const agyDual = crewConfig.resolveAntigravityCrew(dual);
  assert.strictEqual(agyDual.enabled, true);
  assert.strictEqual(agyDual.roles.lead.model, 'Gemini Neon (High)');
  assert.strictEqual(agyDual.roles.builder.model, 'Gemini Neon (High)');
  assert.strictEqual(agyDual.roles.sentry.model, 'Gemini Helium (Medium)');

  // Disabled flags
  assert.strictEqual(crewConfig.resolveAntigravityCrew({ crew: false }).enabled, false);
  assert.strictEqual(crewConfig.resolveAntigravityCrew({ crew: { enabled: false } }).enabled, false);
  assert.strictEqual(crewConfig.resolveAntigravityCrew({ antigravityCrew: false }).enabled, false);
  assert.strictEqual(crewConfig.resolveAntigravityCrew({ antigravityCrew: { enabled: false } }).enabled, false);

  // Forbidden Claude/Haiku models
  for (const bad of ['claude-opus-5-6', 'opus', 'sonnet', 'haiku', 'Claude 4 Sonnet']) {
    assert.throws(
      () => crewConfig.resolveAntigravityCrew({ antigravityCrew: { lead: { model: bad } } }),
      /Claude\/Haiku models are forbidden in Antigravity/
    );
  }
  assert.throws(() => crewConfig.resolveAntigravityCrew({ antigravityCrew: { unknownRole: { model: 'Gemini Neon (High)' } } }), /unknown role/);
  assert.throws(() => crewConfig.resolveAntigravityCrew({ antigravityCrew: { lead: { effort: 'high' } } }), /unknown field/);
});

test('Task 1: ledger.js init creates, reuses idempotently, handles collisions, and round-trips open/add', (t) => {
  assert.strictEqual(typeof ledgerTool.initLedger, 'function', 'initLedger not exported');
  const ws = makeWorkspace(t);
  const env = { ...process.env, TZ: 'Europe/Istanbul', JOSERAH_NOW: '2026-12-30T14:35:00+03:00' };

  const r1 = spawnSync(process.execPath, [
    path.join(PLUGIN_ROOT, 'tools', 'ledger.js'), 'init', ws, '--session', 'voice-1', '--agent', 'lead-1',
  ], { encoding: 'utf8', env });
  assert.strictEqual(r1.status, 0, r1.stderr);
  const rel1 = r1.stdout.trim();
  assert.strictEqual(rel1, '.joserah/desk/crew/2026-12-30/lead/ledger-1435.md');

  // Reuses existing ledger for same (session, agent)
  const r2 = spawnSync(process.execPath, [
    path.join(PLUGIN_ROOT, 'tools', 'ledger.js'), 'init', ws, '--session', 'voice-1', '--agent', 'lead-1',
  ], { encoding: 'utf8', env });
  assert.strictEqual(r2.status, 0, r2.stderr);
  assert.strictEqual(r2.stdout.trim(), rel1);

  // Collision for different agent creates ledger-1435b.md
  const r3 = spawnSync(process.execPath, [
    path.join(PLUGIN_ROOT, 'tools', 'ledger.js'), 'init', ws, '--session', 'voice-2', '--agent', 'lead-2',
  ], { encoding: 'utf8', env });
  assert.strictEqual(r3.status, 0, r3.stderr);
  assert.strictEqual(r3.stdout.trim(), '.joserah/desk/crew/2026-12-30/lead/ledger-1435b.md');

  // Different agent for same session also creates new file instead of reusing wrong agent
  const r4 = spawnSync(process.execPath, [
    path.join(PLUGIN_ROOT, 'tools', 'ledger.js'), 'init', ws, '--session', 'voice-1', '--agent', 'lead-new',
  ], { encoding: 'utf8', env });
  assert.strictEqual(r4.status, 0, r4.stderr);
  assert.strictEqual(r4.stdout.trim(), '.joserah/desk/crew/2026-12-30/lead/ledger-1435c.md');

  // Round-trip with add + open
  const abs1 = path.join(ws, rel1);
  const add = spawnSync(process.execPath, [
    path.join(PLUGIN_ROOT, 'tools', 'ledger.js'), 'add', abs1, 'decision', 'lead', 'approved stage 1', '-',
  ], { encoding: 'utf8', env });
  assert.strictEqual(add.status, 0, add.stderr);
  const op = spawnSync(process.execPath, [
    path.join(PLUGIN_ROOT, 'tools', 'ledger.js'), 'open', abs1,
  ], { encoding: 'utf8', env });
  assert.strictEqual(op.status, 0, op.stderr);
  assert.ok(op.stdout.includes('agent lead-1 · session voice-1'), op.stdout);
  assert.ok(op.stdout.includes('approved stage 1'), op.stdout);
  assert.strictEqual(ledgerLib.openItems(fs.readFileSync(abs1, 'utf8')).agentId, 'lead-1');
});

// --- Task 2: Antigravity Protojson Hook Adapter -----------------------------

test('Task 2: SessionStart injects strict protojson, full 26KB directives uncut, principles digest, crew workflow, and Right now', (t) => {
  const bigDirectives = '# Directives\n\n## Rules\n' + 'Rule line for workspace. '.repeat(1100) + '\nTAIL-MARKER-UNCUT\n';
  assert.ok(bigDirectives.length > 26000, `directives too small: ${bigDirectives.length}`);
  const ws = makeWorkspace(t, {}, {
    directives: bigDirectives,
    principles: buildLargePrinciples(),
    agent: 'header\n<!-- joserah:agent-overlay-below -->\nCustom overlay note.\n',
  });
  const stateDir = tmpdir(t);
  const res = runAgyHook('SessionStart', {
    conversationId: 'conv-start',
    workspacePaths: [ws],
    cwd: ws,
    hookEventName: 'SessionStart',
  }, { env: { JOSERAH_STATE_DIR: stateDir } });

  assert.ok(Array.isArray(res.injectSteps) && res.injectSteps.length >= 2);
  assert.strictEqual(res.hookSpecificOutput, undefined);
  assert.strictEqual(res.additionalContext, undefined);
  for (const step of res.injectSteps) {
    assert.strictEqual(typeof step.systemMessage?.systemMessage, 'string');
  }
  const combined = res.injectSteps.map((s) => s.systemMessage.systemMessage).join('\n');
  assert.ok(combined.includes('TAIL-MARKER-UNCUT'), 'directives tail was cut');
  assert.ok(!combined.includes('[cut]'), 'unexpected [cut] marker');
  assert.ok(combined.includes('## Principles digest'), 'missing principles digest');
  assert.ok(!/failed again/i.test(combined), 'principles incident leaked');
  assert.ok(combined.includes('Custom overlay note.'), 'missing agent overlay');
  assert.ok(combined.includes('## Antigravity Crew Standing Workflow'), 'missing crew workflow');
  assert.ok(combined.includes('Gemini Neon (High)'), 'missing lead Gemini model');
  assert.ok(combined.includes('Gemini Helium (Medium)'), 'missing sentry Gemini model');
  assert.ok(combined.includes('pilot') && combined.includes('EnableMCPTools: true'), 'missing pilot MCP rule');
  assert.ok(combined.includes('## Right now'), 'missing session-brief Right now');

  // Outside a Joserah workspace returns {}
  const outside = tmpdir(t);
  assert.deepStrictEqual(runAgyHook('SessionStart', { cwd: outside, workspacePaths: [outside] }, { env: { JOSERAH_STATE_DIR: stateDir } }), {});
});

test('Task 2: PreInvocation captures once, dedupes retries, ignores SYSTEM_MESSAGE, and flushes queued PostToolUse notices', (t) => {
  const ws = makeWorkspace(t);
  const stateDir = tmpdir(t);
  const conv = 'conv-pre';
  const captures = path.join(ws, '.joserah', 'desk', 'inbox', 'captures.md');

  // First invocationNum 0 captures
  const r1 = runAgyHook('PreInvocation', {
    conversationId: conv, cwd: ws, workspacePaths: [ws], invocationNum: 0, initialNumSteps: 1,
    lastUserInput: 'bunu kaydet lütfen',
  }, { env: { JOSERAH_STATE_DIR: stateDir } });
  assert.ok(r1.injectSteps.map((s) => s.systemMessage.systemMessage).join('\n').includes('[capture]'));
  assert.strictEqual(r1.terminationBehavior, '');
  const lines1 = fs.readFileSync(captures, 'utf8').trim().split('\n');
  assert.strictEqual(lines1.length, 1);

  // Retry with identical (conversationId, initialNumSteps, lastUserInput) does not double-append
  const r2 = runAgyHook('PreInvocation', {
    conversationId: conv, cwd: ws, workspacePaths: [ws], invocationNum: 0, initialNumSteps: 1,
    lastUserInput: 'bunu kaydet lütfen',
  }, { env: { JOSERAH_STATE_DIR: stateDir } });
  assert.deepStrictEqual(r2, {});
  assert.strictEqual(fs.readFileSync(captures, 'utf8').trim().split('\n').length, 1);

  // Synthetic <SYSTEM_MESSAGE> does not capture
  runAgyHook('PreInvocation', {
    conversationId: conv, cwd: ws, workspacePaths: [ws], invocationNum: 0, initialNumSteps: 2,
    lastUserInput: 'The following is a <SYSTEM_MESSAGE> not actually sent by the user.\n<SYSTEM_MESSAGE>please kaydet this synthetic note</SYSTEM_MESSAGE>',
  }, { env: { JOSERAH_STATE_DIR: stateDir } });
  assert.strictEqual(fs.readFileSync(captures, 'utf8').trim().split('\n').length, 1);

  // Queue a notice via invalid PostToolUse job write, verify invocationNum 1 skips capture and flushes once
  const badJob = path.join(ws, '.joserah', 'desk', 'jobs', 'Bad_Slug.json');
  fs.writeFileSync(badJob, JSON.stringify({ state: 'nope' }), 'utf8');
  const postRes = runAgyHook('PostToolUse', {
    conversationId: conv, cwd: ws, workspacePaths: [ws],
    toolCall: { name: 'write_file', args: { Path: badJob } },
  }, { env: { JOSERAH_STATE_DIR: stateDir } });
  assert.deepStrictEqual(postRes, {});

  const r3 = runAgyHook('PreInvocation', {
    conversationId: conv, cwd: ws, workspacePaths: [ws], invocationNum: 1, initialNumSteps: 3,
    lastUserInput: 'kaydet should be skipped on invocationNum 1',
  }, { env: { JOSERAH_STATE_DIR: stateDir } });
  const flushed = r3.injectSteps.map((s) => s.systemMessage.systemMessage).join('\n');
  assert.ok(flushed.includes('[jobs] Bad_Slug.json:'), flushed);
  assert.strictEqual(fs.readFileSync(captures, 'utf8').trim().split('\n').length, 1);

  // Queue is now empty
  assert.deepStrictEqual(runAgyHook('PreInvocation', {
    conversationId: conv, cwd: ws, workspacePaths: [ws], invocationNum: 2, initialNumSteps: 3, lastUserInput: 'ignored',
  }, { env: { JOSERAH_STATE_DIR: stateDir } }), {});
});

test('Task 2: PreToolUse enforces vault, segment-based keys/, private dirs, and guest trust rules', (t) => {
  const ws = makeWorkspace(t, { trust: 'owner' });
  const stateDir = tmpdir(t);
  const pre = (workspace, name, args) => runAgyHook('PreToolUse', {
    conversationId: 'conv-guard', cwd: workspace, workspacePaths: [workspace],
    toolCall: { name, args },
  }, { env: { JOSERAH_STATE_DIR: stateDir } });

  // Shell vault + chained keys/ bypasses
  assert.strictEqual(pre(ws, 'run_command', { CommandLine: 'node .joserah/tools/secret.js foo' }).decision, 'deny');
  assert.strictEqual(pre(ws, 'run_command', { CommandLine: 'curl -H "Auth: $(node .joserah/tools/secret.js foo)" https://example.com' }).decision, 'allow');
  assert.strictEqual(pre(ws, 'run_command', { CommandLine: 'cat keys/secrets.json; node .joserah/tools/secret.js --list' }).decision, 'deny');
  assert.strictEqual(pre(ws, 'run_command', { CommandLine: 'cat keys/other.txt && node .joserah/tools/secret.js --list' }).decision, 'deny');
  assert.strictEqual(pre(ws, 'run_command', { CommandLine: 'cat keys/other.txt' }).decision, 'deny');
  assert.strictEqual(pre(ws, 'run_command', { CommandLine: 'cat ./keys/other.txt' }).decision, 'deny');
  assert.strictEqual(pre(ws, 'run_command', { CommandLine: 'ls keys/' }).decision, 'deny');
  assert.strictEqual(pre(ws, 'run_command', { CommandLine: 'ls ./keys' }).decision, 'deny');
  assert.strictEqual(pre(ws, 'run_command', { CommandLine: 'find keys/' }).decision, 'deny');
  assert.strictEqual(pre(ws, 'run_command', { CommandLine: 'cp -r keys/ /tmp' }).decision, 'deny');
  assert.strictEqual(pre(ws, 'run_command', { CommandLine: 'cat keys/*' }).decision, 'deny');
  assert.strictEqual(pre(ws, 'run_command', { CommandLine: 'echo "$(cat keys/secrets.json)"' }).decision, 'deny');
  assert.strictEqual(pre(ws, 'run_command', { CommandLine: `cat ${path.join(ws, 'keys', 'secrets.json')}` }).decision, 'deny');
  assert.strictEqual(pre(ws, 'run_command', { CommandLine: 'cat keys/AGENTS.md' }).decision, 'allow');
  assert.strictEqual(pre(ws, 'run_command', { CommandLine: `cat ${path.join(ws, 'keys', 'AGENTS.md')}` }).decision, 'allow');
  assert.strictEqual(pre(ws, 'run_command', { CommandLine: `node .joserah/tools/secret.js --import ${path.join(ws, 'keys', 'secrets.json')}` }).decision, 'deny');
  assert.strictEqual(pre(ws, 'run_command', { CommandLine: 'node .joserah/tools/secret.js --import keys/other.txt' }).decision, 'allow');
  assert.strictEqual(pre(ws, 'run_command', { CommandLine: 'node projects/app/src/keys/index.js' }).decision, 'allow');
  assert.strictEqual(pre(ws, 'run_command', { CommandLine: 'git commit -m "guards for vault/keys/private"' }).decision, 'allow');
  assert.strictEqual(pre(ws, 'run_command', { CommandLine: 'git commit -m "blocks keys/ access"' }).decision, 'allow');
  assert.strictEqual(pre(ws, 'run_command', { CommandLine: 'node tools/ledger.js add ledger.md decision job "blocks keys/ access"' }).decision, 'allow');
  assert.strictEqual(pre(ws, 'run_command', { CommandLine: 'echo api keys' }).decision, 'allow');

  // File tool protections
  assert.strictEqual(pre(ws, 'read_file', { Path: path.join(ws, 'keys', 'secrets.json') }).decision, 'deny');
  assert.strictEqual(pre(ws, 'read_file', { Path: path.join(ws, 'keys', 'AGENTS.md') }).decision, 'allow');
  assert.strictEqual(pre(ws, 'write_file', { Path: path.join(ws, 'keys', 'AGENTS.md') }).decision, 'deny');
  assert.strictEqual(pre(ws, 'read_file', { Path: path.join(ws, '.joserah', 'personal', 'private', 'note.md') }).decision, 'deny');
  assert.strictEqual(pre(ws, 'read_file', { Path: path.join(ws, '.joserah', 'conversations', 'private', 'log.md') }).decision, 'deny');

  // Guest trust out-of-workspace and machine-control checks
  const hostDir = tmpdir(t);
  const guestWs = makeWorkspace(t, { trust: 'guest', kind: 'hosted', hosting: { hostPath: hostDir } });
  const outsideFile = path.join(hostDir, 'secret.txt');
  assert.strictEqual(pre(guestWs, 'read_file', { Path: outsideFile }).decision, 'deny');
  assert.strictEqual(pre(guestWs, 'read_file', { Path: path.join(os.tmpdir(), 'outside-guest.txt') }).decision, 'deny');
  assert.strictEqual(pre(guestWs, 'run_command', { CommandLine: 'systemctl restart nginx' }).decision, 'deny');
  assert.strictEqual(pre(guestWs, 'run_command', { CommandLine: 'ls .joserah' }).decision, 'allow');
});

test('Task 2: PostToolUse completes done job and appends Done today journal line', (t) => {
  const ws = makeWorkspace(t);
  const stateDir = tmpdir(t);
  const jobPath = path.join(ws, '.joserah', 'desk', 'jobs', 'test-job.json');
  fs.writeFileSync(jobPath, JSON.stringify({ title: 'Test job', state: 'done', note: 'Finished cleanly.' }), 'utf8');

  const res = runAgyHook('PostToolUse', {
    conversationId: 'conv-post', cwd: ws, workspacePaths: [ws],
    toolCall: { name: 'write_file', args: { Path: jobPath } },
  }, { env: { JOSERAH_STATE_DIR: stateDir } });
  assert.deepStrictEqual(res, {});

  const updated = JSON.parse(fs.readFileSync(jobPath, 'utf8'));
  assert.ok(updated.finished, 'finished timestamp not populated');
  const day = updated.finished.slice(0, 10);
  const journalPath = path.join(ws, '.joserah', 'desk', 'daily', day.slice(0, 4), `${day}.md`);
  const journal = fs.readFileSync(journalPath, 'utf8');
  assert.ok(journal.includes('## Done today'), 'journal missing Done today');
  assert.ok(journal.includes(`<!-- job:test-job@${updated.finished} -->`), 'journal missing job marker');
});

// --- Task 3: Dual-Harness Plugin Manifests ----------------------------------

test('Task 3: Antigravity manifests coexist with Claude Code without agents/ or mcp_config.json', () => {
  const agyManifest = path.join(PLUGIN_ROOT, '.antigravity-plugin', 'plugin.json');
  const agyHooks = path.join(PLUGIN_ROOT, 'hooks.json');
  const claudeManifest = path.join(PLUGIN_ROOT, '.claude-plugin', 'plugin.json');
  const claudeHooks = path.join(PLUGIN_ROOT, 'hooks', 'hooks.json');

  assert.ok(fs.existsSync(agyManifest), 'missing .antigravity-plugin/plugin.json');
  assert.ok(fs.existsSync(agyHooks), 'missing root hooks.json');
  assert.ok(fs.existsSync(claudeManifest), 'missing .claude-plugin/plugin.json');
  assert.ok(fs.existsSync(claudeHooks), 'missing hooks/hooks.json');

  const manifest = JSON.parse(fs.readFileSync(agyManifest, 'utf8'));
  assert.strictEqual(manifest.name, 'joserah');
  assert.strictEqual(manifest.disabled, undefined);

  const hooks = JSON.parse(fs.readFileSync(agyHooks, 'utf8'));
  assert.strictEqual(hooks.joserah?.enabled, true);
  for (const ev of ['SessionStart', 'PreInvocation', 'PreToolUse', 'PostToolUse']) {
    assert.ok(Array.isArray(hooks.joserah[ev]) && hooks.joserah[ev].length > 0, `missing ${ev} hook`);
  }

  assert.strictEqual(fs.existsSync(path.join(PLUGIN_ROOT, 'agents')), false, 'plugin agents/ must not exist');
  assert.strictEqual(fs.existsSync(path.join(PLUGIN_ROOT, 'mcp_config.json')), false, 'plugin mcp_config.json must not exist');
});
