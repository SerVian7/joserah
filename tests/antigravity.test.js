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

  assert.strictEqual(res.injectSteps.length, 1);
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

// --- Opus 5.6 Review Fixes (Test-First) -------------------------------------

function runAgyHookRaw(event, rawInput, { env = {}, cwd = PLUGIN_ROOT } = {}) {
  const r = spawnSync(process.execPath, [AGY_HOOK, event], {
    cwd,
    input: rawInput,
    encoding: 'utf8',
    env: { ...process.env, PLUGIN_ROOT, ...env },
    timeout: 15000,
  });
  assert.strictEqual(r.status, 0, `hook ${event} exited ${r.status}: ${r.stderr}`);
  const out = r.stdout.trim();
  assert.ok(out.length > 0, `hook ${event} emitted empty stdout`);
  return JSON.parse(out);
}

test('Review Fix 1: PreToolUse fails closed on empty, malformed, incomplete payloads, corrupt config, and unknown trust', (t) => {
  const ws = makeWorkspace(t, { trust: 'owner' });
  const stateDir = tmpdir(t);
  const env = { JOSERAH_STATE_DIR: stateDir };

  // Empty & malformed stdin must deny (never {} or allow)
  assert.strictEqual(runAgyHookRaw('PreToolUse', '', { env }).decision, 'deny');
  assert.strictEqual(runAgyHookRaw('PreToolUse', '   \n\t ', { env }).decision, 'deny');
  assert.strictEqual(runAgyHookRaw('PreToolUse', '{bad json', { env }).decision, 'deny');
  assert.strictEqual(runAgyHookRaw('PreToolUse', '[]', { env }).decision, 'deny');
  assert.strictEqual(runAgyHookRaw('PreToolUse', 'null', { env }).decision, 'deny');

  // Missing workspace / toolCall / tool name
  assert.strictEqual(runAgyHook('PreToolUse', { toolCall: { name: 'read_file', args: { Path: 'a.txt' } } }, { env }).decision, 'deny');
  assert.strictEqual(runAgyHook('PreToolUse', { cwd: ws, workspacePaths: [ws] }, { env }).decision, 'deny');
  assert.strictEqual(runAgyHook('PreToolUse', { cwd: ws, workspacePaths: [ws], toolCall: { name: '   ', args: {} } }, { env }).decision, 'deny');

  // Missing required target/command arguments on matched tools
  assert.strictEqual(runAgyHook('PreToolUse', { cwd: ws, workspacePaths: [ws], toolCall: { name: 'read_file', args: {} } }, { env }).decision, 'deny');
  assert.strictEqual(runAgyHook('PreToolUse', { cwd: ws, workspacePaths: [ws], toolCall: { name: 'write_to_file', args: { Path: '' } } }, { env }).decision, 'deny');
  assert.strictEqual(runAgyHook('PreToolUse', { cwd: ws, workspacePaths: [ws], toolCall: { name: 'list_dir', args: {} } }, { env }).decision, 'deny');
  assert.strictEqual(runAgyHook('PreToolUse', { cwd: ws, workspacePaths: [ws], toolCall: { name: 'run_command', args: {} } }, { env }).decision, 'deny');
  assert.strictEqual(runAgyHook('PreToolUse', { cwd: ws, workspacePaths: [ws], toolCall: { name: 'shell_exec', args: { CommandLine: 123 } } }, { env }).decision, 'deny');

  // Valid cwd outside any Joserah workspace still allows
  const outside = tmpdir(t);
  assert.strictEqual(runAgyHook('PreToolUse', { cwd: outside, workspacePaths: [outside], toolCall: { name: 'read_file', args: { Path: path.join(outside, 'ok.txt') } } }, { env }).decision, 'allow');

  // Corrupt .joserah/config.json fails closed inside workspace
  const badCfgWs = makeWorkspace(t);
  fs.writeFileSync(path.join(badCfgWs, '.joserah', 'config.json'), '{not-valid-json', 'utf8');
  const badCfgRes = runAgyHook('PreToolUse', {
    cwd: badCfgWs, workspacePaths: [badCfgWs],
    toolCall: { name: 'read_file', args: { Path: path.join(badCfgWs, 'README.md') } },
  }, { env });
  assert.strictEqual(badCfgRes.decision, 'deny');
  assert.match(badCfgRes.reason || '', /config\.json/i);

  // Unrecognised trust narrows to guest (AGENTS.md §8 rule 10)
  const weirdWs = makeWorkspace(t, { trust: 'weird' });
  assert.strictEqual(runAgyHook('PreToolUse', {
    cwd: weirdWs, workspacePaths: [weirdWs],
    toolCall: { name: 'read_file', args: { Path: path.join(outside, 'nope.txt') } },
  }, { env }).decision, 'deny');
  assert.strictEqual(runAgyHook('PreToolUse', {
    cwd: weirdWs, workspacePaths: [weirdWs],
    toolCall: { name: 'run_command', args: { CommandLine: 'systemctl restart nginx' } },
  }, { env }).decision, 'deny');
  assert.strictEqual(runAgyHook('PreToolUse', {
    cwd: weirdWs, workspacePaths: [weirdWs],
    toolCall: { name: 'read_file', args: { Path: path.join(weirdWs, 'JOSERAH-ROLE.md') } },
  }, { env }).decision, 'allow');
});

test('Review Fix 2: PreToolUse blocks directory listing, search, extended file tools, and shell searches on keys/ and private dirs', (t) => {
  const ws = makeWorkspace(t, { trust: 'owner' });
  fs.mkdirSync(path.join(ws, 'projects', 'app'), { recursive: true });
  const stateDir = tmpdir(t);
  const pre = (workspace, name, args) => runAgyHook('PreToolUse', {
    conversationId: 'conv-search-guard', cwd: workspace, workspacePaths: [workspace],
    toolCall: { name, args },
  }, { env: { JOSERAH_STATE_DIR: stateDir } });

  // Directory listing tools
  assert.strictEqual(pre(ws, 'list_dir', { DirectoryPath: path.join(ws, 'keys') }).decision, 'deny');
  assert.strictEqual(pre(ws, 'list_directory', { Path: path.join(ws, 'keys') }).decision, 'deny');
  assert.strictEqual(pre(ws, 'list_dir', { DirectoryPath: path.join(ws, '.joserah', 'personal', 'private') }).decision, 'deny');
  assert.strictEqual(pre(ws, 'list_directory', { DirectoryPath: path.join(ws, '.joserah', 'conversations', 'private') }).decision, 'deny');
  assert.strictEqual(pre(ws, 'list_dir', { DirectoryPath: ws }).decision, 'allow');

  // Search tools on protected dirs and direct parents of private/
  assert.strictEqual(pre(ws, 'grep_search', { SearchPath: path.join(ws, 'keys'), Query: 'secret' }).decision, 'deny');
  assert.strictEqual(pre(ws, 'find_by_name', { SearchDirectory: path.join(ws, 'keys'), Pattern: '*' }).decision, 'deny');
  assert.strictEqual(pre(ws, 'find', { SearchPath: path.join(ws, '.joserah', 'conversations', 'private'), Pattern: '*.md' }).decision, 'deny');
  assert.strictEqual(pre(ws, 'code_search', { SearchPath: path.join(ws, '.joserah', 'personal'), Query: 'note' }).decision, 'deny');
  assert.strictEqual(pre(ws, 'grep_search', { SearchPath: path.join(ws, '.joserah', 'personal'), Query: 'note', Exclude: ['**/private/**'] }).decision, 'allow');
  assert.strictEqual(pre(ws, 'grep_search', { SearchPath: path.join(ws, 'projects', 'app'), Query: 'hello' }).decision, 'allow');
  assert.strictEqual(pre(ws, 'grep_search', { SearchPath: ws, Query: 'secret', Includes: ['keys/**'] }).decision, 'deny');
  assert.strictEqual(pre(ws, 'code_search', { Query: 'secret', Pattern: 'personal/private/*.md' }).decision, 'deny');

  // Extended file tool names + file:// URI support
  assert.strictEqual(pre(ws, 'view_file', { AbsolutePath: path.join(ws, 'keys', 'secrets.json') }).decision, 'deny');
  assert.strictEqual(pre(ws, 'view_file', { AbsolutePath: path.join(ws, 'keys', 'AGENTS.md') }).decision, 'allow');
  assert.strictEqual(pre(ws, 'view_file', { AbsolutePathUri: `file://${path.join(ws, 'keys', 'secrets.json')}` }).decision, 'deny');
  assert.strictEqual(pre(ws, 'write_to_file', { TargetFile: path.join(ws, 'keys', 'AGENTS.md') }).decision, 'deny');
  assert.strictEqual(pre(ws, 'replace_file_content', { TargetFile: path.join(ws, 'keys', 'AGENTS.md') }).decision, 'deny');
  assert.strictEqual(pre(ws, 'read_notebook', { NotebookPath: path.join(ws, 'keys', 'AGENTS.md') }).decision, 'deny');
  assert.strictEqual(pre(ws, 'move', { Source: path.join(ws, 'projects', 'app', 'a.txt'), Destination: path.join(ws, 'keys', 'a.txt') }).decision, 'deny');

  // Shell search verbs on keys/ and unexcluded recursive searches on .joserah/personal|conversations
  assert.strictEqual(pre(ws, 'run_command', { CommandLine: 'rg secret keys' }).decision, 'deny');
  assert.strictEqual(pre(ws, 'run_command', { CommandLine: 'grep -rn foo ./keys' }).decision, 'deny');
  assert.strictEqual(pre(ws, 'run_command', { CommandLine: 'fd . keys' }).decision, 'deny');
  assert.strictEqual(pre(ws, 'run_command', { CommandLine: 'du -a keys' }).decision, 'deny');
  assert.strictEqual(pre(ws, 'run_command', { CommandLine: 'rg foo .joserah/personal' }).decision, 'deny');
  assert.strictEqual(pre(ws, 'run_command', { CommandLine: `grep -rn foo ${path.join(ws, '.joserah', 'conversations')}` }).decision, 'deny');
  assert.strictEqual(pre(ws, 'run_command', { CommandLine: "find .joserah -not -path '*/private*'" }).decision, 'allow');
  assert.strictEqual(pre(ws, 'run_command', { CommandLine: "find .joserah/personal -not -path '*/private*'" }).decision, 'allow');
  assert.strictEqual(pre(ws, 'run_command', { CommandLine: 'ls .joserah' }).decision, 'allow');

  // hooks.json matcher includes search, listing, and extended tools
  const hooks = JSON.parse(fs.readFileSync(path.join(PLUGIN_ROOT, 'hooks.json'), 'utf8'));
  const preMatcher = hooks.joserah.PreToolUse[0].matcher;
  for (const tool of ['shell_exec', 'view_file', 'write_to_file', 'replace_file_content', 'grep_search', 'find_by_name', 'list_dir', 'list_directory', 'code_search', 'mquery']) {
    assert.ok(preMatcher.split('|').includes(tool), `PreToolUse matcher missing ${tool}`);
  }
});

test('Review Fix 3: SessionStart deduplicates repeat starts, transcript hits, active rule imports, and Recent learnings', (t) => {
  const learnedContent = [
    '# Learned',
    '',
    '## 2026-12-29 — Brand new correction not yet in principles',
    '**Rule:** Always test failing first.',
    '**Reason:** Caught a silent pass.',
    '',
    '## 2026-12-28 — Second correction',
    '**Rule:** Keep startup lean.',
    '**Reason:** Faster sessions.',
    '',
  ].join('\n');

  // Case A: idempotency by conversationId and single injectSteps entry
  const ws = makeWorkspace(t, {}, {
    principles: buildLargePrinciples(),
  });
  fs.writeFileSync(path.join(ws, '.joserah', 'learned.md'), learnedContent, 'utf8');
  const stateDir = tmpdir(t);
  const first = runAgyHook('SessionStart', {
    conversationId: 'conv-dedupe', cwd: ws, workspacePaths: [ws],
  }, { env: { JOSERAH_STATE_DIR: stateDir } });
  assert.strictEqual(first.injectSteps.length, 1);
  const firstText = first.injectSteps[0].systemMessage.systemMessage;
  assert.ok(firstText.includes('## Principles digest'), 'missing principles digest');
  assert.ok(firstText.includes('### Recent corrections'), 'missing Recent corrections');
  assert.ok(!firstText.includes('### Recent learnings (.joserah/learned.md)'), 'Recent learnings should be stripped when digest is present');

  const second = runAgyHook('SessionStart', {
    conversationId: 'conv-dedupe', cwd: ws, workspacePaths: [ws],
  }, { env: { JOSERAH_STATE_DIR: stateDir } });
  assert.deepStrictEqual(second, {});

  // Case B: transcriptPath already containing standing markers returns {}
  const transcriptPath = path.join(tmpdir(t), 'transcript.log');
  fs.writeFileSync(transcriptPath, 'prefix\n## Antigravity Crew Standing Workflow\nalready injected\n', 'utf8');
  const fromTranscript = runAgyHook('SessionStart', {
    conversationId: 'conv-transcript', cwd: ws, workspacePaths: [ws], transcriptPath,
  }, { env: { JOSERAH_STATE_DIR: stateDir } });
  assert.deepStrictEqual(fromTranscript, {});

  // Case C: .agents/rules/joserah.md (always_on) imports role + small directives (<20KB) -> skipped completely
  const wsSmallRule = makeWorkspace(t, {}, {
    role: '# Role\nUNIQUE-ROLE-BODY-SMALL\n',
    directives: '# Directives\n\n## Workspace Rules\nUNIQUE-SMALL-DIRECTIVES-BODY\n',
  });
  fs.mkdirSync(path.join(wsSmallRule, '.agents', 'rules'), { recursive: true });
  fs.writeFileSync(
    path.join(wsSmallRule, '.agents', 'rules', 'joserah.md'),
    '---\ntrigger: always_on\n---\n@[role](../../JOSERAH-ROLE.md)\n@[directives](../../.joserah/directives.md)\n',
    'utf8'
  );
  const smallRes = runAgyHook('SessionStart', {
    conversationId: 'conv-small-rule', cwd: wsSmallRule, workspacePaths: [wsSmallRule],
  }, { env: { JOSERAH_STATE_DIR: stateDir } });
  assert.strictEqual(smallRes.injectSteps.length, 1);
  const smallText = smallRes.injectSteps[0].systemMessage.systemMessage;
  assert.ok(!smallText.includes('UNIQUE-ROLE-BODY-SMALL'), 'role was duplicated despite active rule import');
  assert.ok(!smallText.includes('UNIQUE-SMALL-DIRECTIVES-BODY'), 'small directives duplicated despite active rule import');

  // Case D: .agents/rules/joserah.md imports >26KB directives -> injects ONLY tail (<12KB) containing TAIL-MARKER-UNCUT
  const lines = ['# Directives', ''];
  for (let i = 0; i < 65; i++) {
    lines.push(`## Section ${i}`);
    lines.push(`HEAD-SECTION-${i}: ` + 'Workspace rule text line. '.repeat(16));
    lines.push('');
  }
  lines.push('TAIL-MARKER-UNCUT');
  const bigDirectives = lines.join('\n') + '\n';
  assert.ok(Buffer.byteLength(bigDirectives, 'utf8') > 26000, `fixture too small: ${Buffer.byteLength(bigDirectives, 'utf8')}`);
  const wsBigRule = makeWorkspace(t, {}, {
    role: '# Role\nUNIQUE-ROLE-BODY-BIG\n',
    directives: bigDirectives,
  });
  fs.mkdirSync(path.join(wsBigRule, '.agents', 'rules'), { recursive: true });
  fs.writeFileSync(
    path.join(wsBigRule, '.agents', 'rules', 'joserah.md'),
    '---\ntrigger: always_on\n---\n@[role](../../JOSERAH-ROLE.md)\n@../../.joserah/directives.md\n',
    'utf8'
  );
  const bigRes = runAgyHook('SessionStart', {
    conversationId: 'conv-big-rule', cwd: wsBigRule, workspacePaths: [wsBigRule],
  }, { env: { JOSERAH_STATE_DIR: stateDir } });
  assert.strictEqual(bigRes.injectSteps.length, 1);
  const bigText = bigRes.injectSteps[0].systemMessage.systemMessage;
  assert.ok(!bigText.includes('UNIQUE-ROLE-BODY-BIG'), 'role duplicated in big rule test');
  assert.ok(bigText.includes('Standing rules tail (.joserah/directives.md'), 'missing tail header');
  assert.ok(bigText.includes('TAIL-MARKER-UNCUT'), 'tail marker missing');
  assert.ok(!bigText.includes('HEAD-SECTION-0:'), 'head of directives should not be duplicated');
  assert.ok(Buffer.byteLength(bigText.slice(bigText.indexOf('## Standing rules tail')), 'utf8') < 12000, 'tail block must be <12KB');

  // Case E: non-always_on rule file (trigger: model_decision) does NOT suppress SessionStart injection
  const wsLazyRule = makeWorkspace(t, {}, {
    role: '# Role\nLAZY-ROLE-MUST-INJECT\n',
    directives: '# Directives\n\n## Rules\nLAZY-DIRECTIVES-MUST-INJECT\n',
  });
  fs.mkdirSync(path.join(wsLazyRule, '.agents', 'rules'), { recursive: true });
  fs.writeFileSync(
    path.join(wsLazyRule, '.agents', 'rules', 'optional.md'),
    '---\ntrigger: model_decision\n---\n@[role](../../JOSERAH-ROLE.md)\n@[directives](../../.joserah/directives.md)\n',
    'utf8'
  );
  const lazyRes = runAgyHook('SessionStart', {
    conversationId: 'conv-lazy-rule', cwd: wsLazyRule, workspacePaths: [wsLazyRule],
  }, { env: { JOSERAH_STATE_DIR: stateDir } });
  const lazyText = lazyRes.injectSteps[0].systemMessage.systemMessage;
  assert.ok(lazyText.includes('LAZY-ROLE-MUST-INJECT'), 'model_decision rule wrongly suppressed role');
  assert.ok(lazyText.includes('LAZY-DIRECTIVES-MUST-INJECT'), 'model_decision rule wrongly suppressed directives');
});

test('Review Fix 4: PreToolUse tightens search false positives, ancestor leaks, and recursive .joserah shell walks', (t) => {
  const ws = makeWorkspace(t, { trust: 'owner' });
  const appDir = path.join(ws, 'projects', 'app');
  const knowledgeDir = path.join(ws, '.joserah', 'knowledge');
  const deskDir = path.join(ws, '.joserah', 'desk');
  const dotJoserah = path.join(ws, '.joserah');
  fs.mkdirSync(appDir, { recursive: true });
  fs.mkdirSync(knowledgeDir, { recursive: true });
  const stateDir = tmpdir(t);
  const pre = (name, args) => runAgyHook('PreToolUse', {
    conversationId: 'conv-ancestor-fix', cwd: ws, workspacePaths: [ws],
    toolCall: { name, args },
  }, { env: { JOSERAH_STATE_DIR: stateDir } });

  // False positive fixes: Query text & Include/Pattern scoped outside keys/ ancestors
  assert.strictEqual(pre('grep_search', { SearchPath: appDir, Query: 'keys' }).decision, 'allow');
  assert.strictEqual(pre('grep_search', { SearchPath: appDir, Query: 'keys/' }).decision, 'allow');
  assert.strictEqual(pre('grep_search', { SearchPath: appDir, Query: 'private' }).decision, 'allow');
  assert.strictEqual(pre('grep_search', { SearchPath: appDir, Query: 'hello', Includes: ['src/keys/**'] }).decision, 'allow');
  assert.strictEqual(pre('find_by_name', { SearchDirectory: appDir, Pattern: '*keys*' }).decision, 'allow');

  // Literal sensitive paths in Query remain denied
  assert.strictEqual(pre('grep_search', { SearchPath: appDir, Query: 'keys/secrets.json' }).decision, 'deny');
  assert.strictEqual(pre('grep_search', { SearchPath: appDir, Query: '.joserah/personal/private' }).decision, 'deny');
  assert.strictEqual(pre('code_search', { SearchPath: appDir, Query: '.joserah/conversations/private' }).decision, 'deny');

  // Include/Includes targeting keys/ at an ancestor of keys/ stays denied even with Excludes
  assert.strictEqual(pre('grep_search', { SearchPath: ws, Query: 'secret', Includes: ['keys/**'], Exclude: ['**/private/**', '**/keys/**'] }).decision, 'deny');
  assert.strictEqual(pre('grep_search', { SearchPath: ws, Query: 'secret', Includes: ['**/keys/**'], Exclude: ['**/private/**', '**/keys/**'] }).decision, 'deny');

  // Ancestor leak fixes: recursive SEARCH_TOOLS on ancestors of keys/ or private/
  const wsNoExcl = pre('grep_search', { SearchPath: ws, Query: 'foo' });
  assert.strictEqual(wsNoExcl.decision, 'deny');
  assert.strictEqual(wsNoExcl.reason, '[privacy] Recursive search at workspace/.joserah root requires scoping SearchPath to a subfolder or excluding keys/ and private/.');
  assert.strictEqual(pre('grep_search', { SearchPath: ws, Query: 'foo', Exclude: ['**/private/**'] }).decision, 'deny');
  assert.strictEqual(pre('grep_search', { SearchPath: ws, Query: 'foo', Exclude: ['**/keys/**'] }).decision, 'deny');
  assert.strictEqual(pre('grep_search', { SearchPath: ws, Query: 'foo', Exclude: ['**/private/**', '**/keys/**'] }).decision, 'allow');
  assert.strictEqual(pre('grep_search', { SearchPath: ws, Query: 'foo', Excludes: ['**/private/**', '**/keys/**'] }).decision, 'allow');

  assert.strictEqual(pre('grep_search', { SearchPath: dotJoserah, Query: 'foo' }).decision, 'deny');
  assert.strictEqual(pre('grep_search', { SearchPath: dotJoserah, Query: 'foo', Exclude: ['**/private/**'] }).decision, 'allow');
  assert.strictEqual(pre('code_search', { SearchPath: path.join(dotJoserah, 'personal'), Query: 'note' }).decision, 'deny');
  assert.strictEqual(pre('code_search', { SearchPath: path.join(dotJoserah, 'conversations'), Query: 'log' }).decision, 'deny');

  // Non-ancestor subfolders and flat listings stay allowed without Excludes
  assert.strictEqual(pre('grep_search', { SearchPath: knowledgeDir, Query: 'topic' }).decision, 'allow');
  assert.strictEqual(pre('grep_search', { SearchPath: deskDir, Query: 'task' }).decision, 'allow');
  assert.strictEqual(pre('list_dir', { DirectoryPath: ws }).decision, 'allow');
  assert.strictEqual(pre('list_dir', { DirectoryPath: dotJoserah }).decision, 'allow');
  assert.strictEqual(pre('list_directory', { DirectoryPath: dotJoserah }).decision, 'allow');

  // Shell recursive walks targeting .joserah itself
  assert.strictEqual(pre('run_command', { CommandLine: 'rg foo .joserah' }).decision, 'deny');
  assert.strictEqual(pre('run_command', { CommandLine: 'rg foo .joserah/' }).decision, 'deny');
  assert.strictEqual(pre('run_command', { CommandLine: 'rg foo ./.joserah' }).decision, 'deny');
  assert.strictEqual(pre('run_command', { CommandLine: 'find .joserah' }).decision, 'deny');
  assert.strictEqual(pre('run_command', { CommandLine: 'tree .joserah' }).decision, 'deny');
  assert.strictEqual(pre('run_command', { CommandLine: 'grep -rn foo .joserah' }).decision, 'deny');
  assert.strictEqual(pre('run_command', { CommandLine: 'ls -R .joserah' }).decision, 'deny');
  assert.strictEqual(pre('run_command', { CommandLine: `rg foo ${dotJoserah}` }).decision, 'deny');
  assert.strictEqual(pre('run_command', { CommandLine: "rg -g '!*private*' foo .joserah" }).decision, 'allow');
  assert.strictEqual(pre('run_command', { CommandLine: "find .joserah -not -path '*/private*'" }).decision, 'allow');
  assert.strictEqual(pre('run_command', { CommandLine: 'rg foo .joserah/knowledge' }).decision, 'allow');
  assert.strictEqual(pre('run_command', { CommandLine: 'ls .joserah' }).decision, 'allow');
});

test('Review Fix 5: PreToolUse blocks terminal recursive search gaps (., ./, .., implicit cwd, explicit root, cd && ...)', (t) => {
  const ws = makeWorkspace(t, { trust: 'owner' });
  const projectsDir = path.join(ws, 'projects');
  const hooksDir = path.join(ws, 'projects', 'Owner', 'joserah', 'hooks');
  fs.mkdirSync(hooksDir, { recursive: true });
  const stateDir = tmpdir(t);
  const preAt = (cwd, commandLine, workspace = ws) => runAgyHook('PreToolUse', {
    conversationId: 'conv-term-rec', cwd, workspacePaths: [workspace],
    toolCall: { name: 'run_command', args: { CommandLine: commandLine } },
  }, { env: { JOSERAH_STATE_DIR: stateDir } });

  // Workspace root (cwd: ws)
  assert.strictEqual(preAt(ws, 'grep -r kelime .').decision, 'deny');
  assert.strictEqual(preAt(ws, 'grep -r kelime ./').decision, 'deny');
  assert.strictEqual(preAt(ws, 'grep -rn kelime').decision, 'deny');
  assert.strictEqual(preAt(ws, 'grep -d recurse kelime .').decision, 'deny');
  assert.strictEqual(preAt(ws, 'rg kelime').decision, 'deny');
  assert.strictEqual(preAt(ws, 'rg -e kelime').decision, 'deny');
  assert.strictEqual(preAt(ws, 'find .').decision, 'deny');
  assert.strictEqual(preAt(ws, 'find').decision, 'deny');
  assert.strictEqual(preAt(ws, 'find -name "*.md"').decision, 'deny');
  assert.strictEqual(preAt(ws, 'tree').decision, 'deny');
  assert.strictEqual(preAt(ws, 'ls -R').decision, 'deny');
  assert.strictEqual(preAt(ws, 'ls -laR').decision, 'deny');
  assert.strictEqual(preAt(ws, 'fd kelime').decision, 'deny');
  assert.strictEqual(preAt(ws, `grep -r kelime ${ws}`).decision, 'deny');
  assert.strictEqual(preAt(ws, 'rg kelime ./*').decision, 'deny');
  assert.strictEqual(preAt(ws, 'rg kelime $PWD').decision, 'deny');
  assert.strictEqual(preAt(ws, `fd --search-path ${ws} kelime`).decision, 'deny');
  assert.strictEqual(preAt(ws, `fd --base-directory ${ws} kelime`).decision, 'deny');
  assert.strictEqual(preAt(ws, 'echo "$(rg kelime)"').decision, 'deny');

  // Partial or positive-only globs must still deny
  assert.strictEqual(preAt(ws, "rg kelime --glob '!keys/**'").decision, 'deny');
  assert.strictEqual(preAt(ws, "rg kelime --glob '!*private*'").decision, 'deny');
  assert.strictEqual(preAt(ws, "rg kelime --glob 'keys/**' --glob '*private*'").decision, 'deny');
  assert.strictEqual(preAt(ws, "rg kelime -g 'keys/**' -g '*private*'").decision, 'deny');

  // Proper exclusions and scoped subfolders allow
  assert.strictEqual(preAt(ws, "rg kelime --glob '!keys/**' --glob '!*private*'").decision, 'allow');
  assert.strictEqual(preAt(ws, "rg --iglob '!*KEYS*' --iglob '!*PRIVATE*' kelime").decision, 'allow');
  assert.strictEqual(preAt(ws, 'grep -rn --exclude-dir=keys --exclude-dir=private kelime .').decision, 'allow');
  assert.strictEqual(preAt(ws, 'grep -rn --exclude-dir={keys,private} kelime .').decision, 'allow');
  assert.strictEqual(preAt(ws, "find . -not -path '*/keys*' -not -path '*/private*'").decision, 'allow');
  assert.strictEqual(preAt(ws, "find . -path '*/keys*' -prune -o -path '*/private*' -prune -o -print").decision, 'allow');
  assert.strictEqual(preAt(ws, 'fd kelime -E keys -E private').decision, 'allow');
  assert.strictEqual(preAt(ws, "tree -I 'keys|private'").decision, 'allow');
  assert.strictEqual(preAt(ws, 'rg kelime projects/Owner/joserah/hooks').decision, 'allow');

  // Non-recursive, piped stdin, reverse ls -ltr, and scoped cd allow
  assert.strictEqual(preAt(ws, 'echo hi | grep hi').decision, 'allow');
  assert.strictEqual(preAt(ws, 'cat a.txt | grep -n foo').decision, 'allow');
  assert.strictEqual(preAt(ws, 'cat a.txt | grep -rn foo').decision, 'deny'); // grep -r walks cwd, piped stdin or not
  assert.strictEqual(preAt(ws, 'git status | rg modified').decision, 'allow');
  assert.strictEqual(preAt(ws, 'echo hi | rg -e hi').decision, 'allow');
  assert.strictEqual(preAt(ws, 'echo hi | rg hi .').decision, 'deny');
  assert.strictEqual(preAt(ws, 'echo hi | rg -e hi .').decision, 'deny');
  assert.strictEqual(preAt(ws, 'ls -ltr').decision, 'allow');
  assert.strictEqual(preAt(ws, 'ls -r').decision, 'allow');
  assert.strictEqual(preAt(ws, 'cd projects/Owner/joserah/hooks && rg kelime').decision, 'allow');
  assert.strictEqual(preAt(ws, 'cd "$SOME_DIR" && rg kelime').decision, 'deny');
  assert.strictEqual(preAt(ws, 'cd projects && cd - && rg kelime').decision, 'deny');
  assert.strictEqual(preAt(ws, 'cd projects && cd .. && rg kelime').decision, 'deny');
  assert.strictEqual(preAt(ws, `cd ${path.dirname(ws)} && rg kelime`).decision, 'deny');

  // Subfolder (cwd: ws/projects)
  assert.strictEqual(preAt(projectsDir, 'rg kelime ..').decision, 'deny');
  assert.strictEqual(preAt(projectsDir, `cd ${ws} && grep -r kelime .`).decision, 'deny');
  assert.strictEqual(preAt(projectsDir, `cd ${ws} && rg kelime`).decision, 'deny');
  assert.strictEqual(preAt(projectsDir, 'rg kelime').decision, 'allow');

  // Guest workspace walking outside via cd / ..
  const hostDir = tmpdir(t);
  const guestWs = makeWorkspace(t, { trust: 'guest', kind: 'hosted', hosting: { hostPath: hostDir } });
  fs.mkdirSync(path.join(guestWs, 'notes'), { recursive: true });
  assert.strictEqual(preAt(guestWs, 'cd .. && rg kelime', guestWs).decision, 'deny');
  assert.strictEqual(preAt(guestWs, 'rg kelime ..', guestWs).decision, 'deny');
  assert.strictEqual(preAt(guestWs, 'rg kelime notes', guestWs).decision, 'allow');

  // Unquoted subshells (...) and brace groups { ... }
  assert.strictEqual(preAt(ws, '(rg kelime)').decision, 'deny');
  assert.strictEqual(preAt(projectsDir, `(cd ${ws} && grep -r kelime .)`).decision, 'deny');
  assert.strictEqual(preAt(ws, '(cd projects/Owner/joserah/hooks && pwd) && rg kelime').decision, 'deny');
  assert.strictEqual(preAt(ws, '(cd projects/Owner/joserah/hooks && ls); rg kelime').decision, 'deny');
  assert.strictEqual(preAt(ws, '(cd projects/Owner/joserah/hooks && rg kelime)').decision, 'allow');
  assert.strictEqual(preAt(ws, '(cd projects/Owner/joserah/hooks && echo "$(rg kelime)")').decision, 'allow');
  assert.strictEqual(preAt(ws, '{ rg kelime; }').decision, 'deny');
  assert.strictEqual(preAt(ws, '{ cd projects/Owner/joserah/hooks && rg kelime; }').decision, 'allow');
  assert.strictEqual(preAt(ws, '{ cd projects/Owner/joserah/hooks && ls; } && rg kelime').decision, 'deny');
  assert.strictEqual(preAt(ws, 'find projects/Owner/joserah/hooks \\( -name "*.js" -o -name "*.md" \\)').decision, 'allow');
  assert.strictEqual(preAt(ws, 'echo hi | (rg kelime .)').decision, 'deny');
  assert.strictEqual(preAt(ws, '(echo hi) | rg kelime').decision, 'allow');
  assert.strictEqual(preAt(ws, '(((((ls)))))').decision, 'deny');

  // Shell -c inline command wrappers (sh/bash/zsh/dash/ksh)
  assert.strictEqual(preAt(ws, 'bash -c "rg kelime"').decision, 'deny');
  assert.strictEqual(preAt(ws, "sh -lc 'grep -r kelime .'").decision, 'deny');
  assert.strictEqual(preAt(ws, 'zsh -c "rg kelime"').decision, 'deny');
  assert.strictEqual(preAt(ws, "dash -ic 'grep -r kelime .'").decision, 'deny');
  assert.strictEqual(preAt(ws, 'ksh -c "rg kelime"').decision, 'deny');
  assert.strictEqual(preAt(ws, 'bash --command="rg kelime"').decision, 'deny');
  assert.strictEqual(preAt(ws, 'bash --command "rg kelime"').decision, 'deny');
  assert.strictEqual(preAt(ws, 'bash -o pipefail -c "rg kelime"').decision, 'deny');
  assert.strictEqual(preAt(ws, 'bash -c "rg kelime projects/Owner/joserah/hooks"').decision, 'allow');
  assert.strictEqual(preAt(ws, 'bash -c "cd projects/Owner/joserah/hooks && rg kelime"').decision, 'allow');
  assert.strictEqual(preAt(ws, `bash -c 'node .joserah/tools/secret.js foo'`).decision, 'deny');
  assert.strictEqual(preAt(ws, "bash -c 'cat .joserah/personal/pri''vate/note.md'").decision, 'deny');
});

test('Review Fix 6: PreToolUse resolves one effective directory, wrappers and wildcards for reads and searches alike', (t) => {
  const ws = makeWorkspace(t, { trust: 'owner' });
  const src = path.join(ws, 'projects', 'app', 'src');
  fs.mkdirSync(src, { recursive: true });
  const stateDir = tmpdir(t);
  const ask = (commandLine, cwd = ws, extra = {}) => runAgyHook('PreToolUse', {
    conversationId: 'conv-resolve', cwd, workspacePaths: [ws],
    toolCall: { name: 'run_command', args: { CommandLine: commandLine, ...extra } },
  }, { env: { JOSERAH_STATE_DIR: stateDir } });
  const denied = [
    // A directory change counts for reading too
    'cd keys && cat secrets.json',
    'cd keys; ls',
    'pushd keys && cat secrets.json',
    'if cd keys; then cat secrets.json; fi',
    'cd k*s && cat secrets.json',
    'cd .joserah/personal && cat private/x.md',
    'cd "$ROOT/.joserah/personal" && cat private/x.md',
    'cd .joserah && python3 -c "open(\'personal/private/x.md\')"',
    'cd projects && cat ../keys/x',
    'cd projects/missing; rg word',
    'env -C .joserah/personal cat private/x.md',
    'tar -C .joserah/personal -cf - private/x.md',
    // Wrappers and shell keywords in front of the command
    'env rg word',
    'env -u HOME FOO=1 rg word',
    'timeout -s KILL 10 rg word',
    'nice -n 5 grep -r word .',
    'time grep -r word .',
    'command rg word',
    'stdbuf -oL rg word',
    'busybox grep -r word .',
    'sudo timeout 10 nice rg word',
    'eval "rg word"',
    '! rg word',
    'if true; then rg word; fi',
    'if true; then (rg word); fi',
    'f() { rg word; }; f',
    // Wildcards, braces and home shorthand that reach a protected directory
    'cat */secrets.json',
    'cat k*ys/x',
    'cat {docs,keys}/x',
    'cat .joserah/personal/priv*/x',
    'cat .joserah/*/private/x',
    'ls *',
    'cat <keys/x',
    'cat "$ROOT/keys/x"',
    'cat $PWD/keys/x',
    // Copying a tree reads it
    'tar czf /tmp/x.tgz .',
    'tar -cf /tmp/x.tar --exclude=keys .',
    'cp -r . /tmp/x',
    'rsync -a . /tmp/x',
    'zip -r /tmp/x.zip .',
    'mv .joserah /tmp/x',
    // Depth limits that still enter, and names passed on
    'find . -maxdepth 2',
    'tree -L 2',
    'find . -maxdepth 1 -exec ls {} +',
    'find . -maxdepth 1 | xargs ls',
    'rg --files',
    // Tracked files include the private folders
    'git grep word',
    'git -C . grep --no-index word',
    'git ls-files | xargs grep word',
    // Nested text is still read as commands where it is one
    'while read f; do echo "$f"; done < <(find .)',
    'bash <<EOF\nrg word\nEOF',
    'cat <<EOF\n$(rg word)\nEOF',
    'cat > /tmp/a.txt <<EOF\ntext\nEOF\nrg word',
    "# don't skip the next line\nrg word",
    'echo "$(cat "a b" | wc -l)" && rg word',
    // grep -r ignores a piped stdin and walks the current directory
    'echo hi | grep -rn word',
  ];
  const allowed = [
    'cd projects/app && cat src/x.js',
    'cd projects/app/src && timeout 10 rg word',
    'cd "$SOME_DIR" && cat notes.md',
    'timeout 10 rg word projects',
    'if true; then rg word projects; fi',
    'command -v rg',
    'cat projects/*.md',
    'rg word *.md',
    'jq keys package.json',
    'cat "$BASE/$name/README.md"',
    // A pattern or an exclusion is not a path
    'rg "keys/" projects/app/src',
    'grep -rn "keys/x" projects',
    'find projects -path "keys/*"',
    // Nothing below the root is opened
    'rg --files projects',
    'rg --version',
    'fd --version',
    'find . -maxdepth 1',
    'tree -L 1',
    'du -sh .',
    'du -sh *',
    // Copies that leave the protected directories out
    'cp -r projects/app .',
    'rsync -a projects/ /tmp/x',
    'tar czf /tmp/x.tgz -C projects/app .',
    'tar xzf /tmp/x.tgz -C .',
    'tar czf /tmp/x.tgz --exclude=./keys --exclude=private .',
    "rsync -a --exclude='keys/' --exclude='private/' ./ /tmp/x",
    'git grep word projects',
    "git grep word -- ':!*private*'",
    'git ls-files',
    'git ls-files projects | xargs grep word',
    'rg -l word projects | xargs grep -rn other',
    // Text that is only written down
    'cat > /tmp/a.txt <<EOF\nrg word\nfind .\nEOF',
    "git commit -m \"$(cat <<'EOF'\nDon't find . here\nEOF\n)\"",
    'cat keys/AGENTS.md',
  ];
  const wrong = [
    ...denied.filter((c) => ask(c).decision !== 'deny').map((c) => `passes: ${c}`),
    ...allowed.filter((c) => ask(c).decision !== 'allow').map((c) => `stopped: ${c}`),
  ];
  assert.deepStrictEqual(wrong, []);

  // Started below or inside: the same directory rules hold
  assert.strictEqual(ask('cat private/x.md', path.join(ws, '.joserah', 'personal')).decision, 'deny');
  assert.strictEqual(ask('cat secrets.json', path.join(ws, 'keys')).decision, 'deny');
  assert.strictEqual(ask('cat secrets.json', ws, { Cwd: path.join(ws, 'keys') }).decision, 'deny');
  assert.strictEqual(ask('rg word', ws, { Cwd: src }).decision, 'allow');
});
