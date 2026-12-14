'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { PLUGIN_ROOT, tmpdir, runTool, fakeMarketplace } = require('./helpers');
const prompt = require(path.join(PLUGIN_ROOT, 'tools', 'lib', 'prompt'));

const TEMPLATE = path.join(PLUGIN_ROOT, 'templates', 'AGENTS.md');

function freshWs(t) {
  const dir = path.join(tmpdir(t), 'ws');
  runTool('scaffold.js', ['--target', dir, '--workspace', 'w', '--owner', 'O', '--language', 'en', '--role', 'r']);
  return dir;
}
function readCfg(dir) {
  return JSON.parse(fs.readFileSync(path.join(dir, '.joserah', 'config.json'), 'utf8'));
}

// ---- lib/prompt.js ------------------------------------------------------------

test('the template carries a prompt version and the library reads it', () => {
  const v = prompt.readPromptVersion(fs.readFileSync(TEMPLATE, 'utf8'));
  assert.ok(Number.isInteger(v) && v >= 1, `got ${v}`);
  assert.strictEqual(prompt.readPromptVersion('# no marker\n'), null);
});

test('promptSha ignores line endings and a BOM', () => {
  const lf = '<!-- joserah:prompt-version 1 -->\n# A\n\ntext\n';
  assert.strictEqual(prompt.promptSha(lf), prompt.promptSha(lf.replace(/\n/g, '\r\n')));
  assert.strictEqual(prompt.promptSha(lf), prompt.promptSha('\uFEFF' + lf));
  assert.notStrictEqual(prompt.promptSha(lf), prompt.promptSha(lf + 'x'));
});

test('resolvePromptSource falls back to the plugin when no marketplace clone is known', (t) => {
  const src = prompt.resolvePromptSource({ configDir: tmpdir(t) });
  assert.strictEqual(src.kind, 'plugin');
  assert.strictEqual(src.file, TEMPLATE);
});

test('resolvePromptSource prefers the marketplace clone when its prompt is newer', (t) => {
  const configDir = fakeMarketplace(t, 99);
  const src = prompt.resolvePromptSource({ configDir });
  assert.strictEqual(src.kind, 'marketplace');
  assert.strictEqual(src.version, 99);
});

test('resolvePromptSource keeps the plugin copy when the clone is older', (t) => {
  const configDir = fakeMarketplace(t, 0);
  const src = prompt.resolvePromptSource({ configDir });
  assert.strictEqual(src.kind, 'plugin');
});

test('resolvePromptSource honours an explicit override even when older', (t) => {
  const configDir = fakeMarketplace(t, 99);
  const override = path.join(tmpdir(t), 'src');
  fs.mkdirSync(path.join(override, 'templates'), { recursive: true });
  fs.writeFileSync(path.join(override, 'templates', 'AGENTS.md'), '<!-- joserah:prompt-version 0 -->\n# x\n');
  const src = prompt.resolvePromptSource({ configDir, override });
  assert.strictEqual(src.kind, 'override');
  assert.strictEqual(src.version, 0);
});

test('resolvePromptSource returns null when no candidate carries a version line', (t) => {
  const fakePlugin = path.join(tmpdir(t), 'plugin');
  fs.mkdirSync(path.join(fakePlugin, 'templates'), { recursive: true });
  fs.writeFileSync(path.join(fakePlugin, 'templates', 'AGENTS.md'), '# unversioned\n');
  assert.strictEqual(prompt.resolvePromptSource({ configDir: tmpdir(t), pluginRoot: fakePlugin }), null);
});

test('promptState: fresh scaffold is current; edits are hand-edited; a newer source is behind', (t) => {
  const dir = freshWs(t);
  const plugin = prompt.resolvePromptSource({ configDir: tmpdir(t) });
  assert.strictEqual(prompt.promptState(dir, readCfg(dir), plugin).state, 'current');

  const newer = prompt.resolvePromptSource({ configDir: fakeMarketplace(t, 99) });
  const behind = prompt.promptState(dir, readCfg(dir), newer);
  assert.strictEqual(behind.state, 'behind');
  assert.strictEqual(behind.available, 99);

  fs.appendFileSync(path.join(dir, 'AGENTS.md'), '\nmy own rule\n');
  assert.strictEqual(prompt.promptState(dir, readCfg(dir), plugin).state, 'hand-edited');

  fs.unlinkSync(path.join(dir, 'AGENTS.md'));
  assert.strictEqual(prompt.promptState(dir, readCfg(dir), plugin).state, 'missing');
});

test('promptState: no record means unrecorded, with matchesSource telling the two cases apart', (t) => {
  const dir = freshWs(t);
  const plugin = prompt.resolvePromptSource({ configDir: tmpdir(t) });
  const cfg = readCfg(dir);
  delete cfg.promptVersion; delete cfg.promptSha256;
  const same = prompt.promptState(dir, cfg, plugin);
  assert.strictEqual(same.state, 'unrecorded');
  assert.strictEqual(same.matchesSource, true);

  fs.writeFileSync(path.join(dir, 'AGENTS.md'), '# AGENTS.md — Core AI Folder\n\nold generation\n');
  const differs = prompt.promptState(dir, cfg, plugin);
  assert.strictEqual(differs.state, 'unrecorded');
  assert.strictEqual(differs.matchesSource, false);
  assert.strictEqual(differs.version, null);
});

test('decidePromptAction', () => {
  const d = prompt.decidePromptAction;
  assert.strictEqual(d({ state: 'current' }, {}), 'none');
  assert.strictEqual(d({ state: 'missing' }, {}), 'install');
  assert.strictEqual(d({ state: 'behind' }, {}), 'install');
  assert.strictEqual(d({ state: 'unrecorded', matchesSource: true }, {}), 'record');
  assert.strictEqual(d({ state: 'unrecorded', matchesSource: false }, {}), 'refused');
  assert.strictEqual(d({ state: 'unrecorded', matchesSource: false }, { force: true }), 'install');
  assert.strictEqual(d({ state: 'hand-edited' }, {}), 'refused');
  assert.strictEqual(d({ state: 'hand-edited' }, { force: true }), 'install');
});

test('installPrompt writes the file and records version + sha; recordOnly leaves the file alone', (t) => {
  const dir = freshWs(t);
  const src = prompt.resolvePromptSource({ configDir: fakeMarketplace(t, 14) });
  prompt.installPrompt(dir, src);
  assert.strictEqual(fs.readFileSync(path.join(dir, 'AGENTS.md'), 'utf8'), src.text);
  let cfg = readCfg(dir);
  assert.strictEqual(cfg.promptVersion, 43);
  assert.strictEqual(cfg.promptSha256, prompt.promptSha(src.text));

  fs.writeFileSync(path.join(dir, 'AGENTS.md'), 'untouched\n');
  const other = prompt.resolvePromptSource({ configDir: fakeMarketplace(t, 14) });
  prompt.installPrompt(dir, other, { recordOnly: true });
  assert.strictEqual(fs.readFileSync(path.join(dir, 'AGENTS.md'), 'utf8'), 'untouched\n');
  cfg = readCfg(dir);
  assert.strictEqual(cfg.promptVersion, 43);
});

// ---- refresh-prompt.js -------------------------------------------------------

test('refresh-prompt: a current workspace is left alone (action none)', (t) => {
  const dir = freshWs(t);
  const r = runTool('refresh-prompt.js', [dir]);
  assert.strictEqual(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.strictEqual(out.action, 'none');
  assert.strictEqual(out.before.state, 'current');
});

test('refresh-prompt: installs a newer prompt from the marketplace clone and records it', (t) => {
  const dir = freshWs(t);
  const configDir = fakeMarketplace(t, 44);
  const r = runTool('refresh-prompt.js', [dir], { env: { CLAUDE_CONFIG_DIR: configDir } });
  assert.strictEqual(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.strictEqual(out.action, 'install');
  assert.strictEqual(out.source.kind, 'marketplace');
  assert.strictEqual(out.source.version, 44);
  assert.match(fs.readFileSync(path.join(dir, 'AGENTS.md'), 'utf8'), /prompt-version 44/);
  assert.strictEqual(readCfg(dir).promptVersion, 44);
  // Second run: nothing left to do.
  const again = JSON.parse(runTool('refresh-prompt.js', [dir], { env: { CLAUDE_CONFIG_DIR: configDir } }).stdout);
  assert.strictEqual(again.action, 'none');
});

test('refresh-prompt --dry-run reports the install without writing', (t) => {
  const dir = freshWs(t);
  const before = fs.readFileSync(path.join(dir, 'AGENTS.md'), 'utf8');
  const r = runTool('refresh-prompt.js', [dir, '--dry-run'], { env: { CLAUDE_CONFIG_DIR: fakeMarketplace(t, 44) } });
  assert.strictEqual(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.strictEqual(out.action, 'install');
  assert.strictEqual(out.dryRun, true);
  assert.strictEqual(fs.readFileSync(path.join(dir, 'AGENTS.md'), 'utf8'), before);
  assert.notStrictEqual(readCfg(dir).promptVersion, 44);
});

test('refresh-prompt refuses a hand-edited AGENTS.md with exit 2, and --force replaces it keeping the old text', (t) => {
  const dir = freshWs(t);
  fs.appendFileSync(path.join(dir, 'AGENTS.md'), '\nmy own rule\n');
  const configDir = fakeMarketplace(t, 44);
  const refused = runTool('refresh-prompt.js', [dir], { env: { CLAUDE_CONFIG_DIR: configDir } });
  assert.strictEqual(refused.status, 2, refused.stdout + refused.stderr);
  const out = JSON.parse(refused.stdout);
  assert.strictEqual(out.action, 'refused');
  assert.strictEqual(out.before.state, 'hand-edited');
  assert.match(fs.readFileSync(path.join(dir, 'AGENTS.md'), 'utf8'), /my own rule/);

  const forced = runTool('refresh-prompt.js', [dir, '--force'], { env: { CLAUDE_CONFIG_DIR: configDir } });
  assert.strictEqual(forced.status, 0, forced.stderr);
  const f = JSON.parse(forced.stdout);
  assert.strictEqual(f.action, 'install');
  assert.match(f.saved, /^AGENTS\.md\.replaced-\d{4}-\d{2}-\d{2}$/);
  assert.match(fs.readFileSync(path.join(dir, f.saved), 'utf8'), /my own rule/);
  assert.doesNotMatch(fs.readFileSync(path.join(dir, 'AGENTS.md'), 'utf8'), /my own rule/);
  assert.strictEqual(readCfg(dir).promptVersion, 44);
});

test('refresh-prompt on a pre-versioning workspace: byte-identical is recorded, different is refused', (t) => {
  const dir = freshWs(t);
  const cfgPath = path.join(dir, '.joserah', 'config.json');
  const cfg = readCfg(dir);
  delete cfg.promptVersion; delete cfg.promptSha256;
  fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2) + '\n');

  const recorded = JSON.parse(runTool('refresh-prompt.js', [dir]).stdout);
  assert.strictEqual(recorded.action, 'record');
  assert.ok(Number.isInteger(readCfg(dir).promptVersion));

  fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2) + '\n');
  fs.writeFileSync(path.join(dir, 'AGENTS.md'), '# AGENTS.md — Core AI Folder\n\nold generation\n');
  const r = runTool('refresh-prompt.js', [dir]);
  assert.strictEqual(r.status, 2);
  const out = JSON.parse(r.stdout);
  assert.strictEqual(out.action, 'refused');
  assert.strictEqual(out.before.state, 'unrecorded');
  assert.match(out.reason, /--force/);
});

test('refresh-prompt installs a missing AGENTS.md without needing --force', (t) => {
  const dir = freshWs(t);
  fs.unlinkSync(path.join(dir, 'AGENTS.md'));
  const r = runTool('refresh-prompt.js', [dir]);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(JSON.parse(r.stdout).action, 'install');
  assert.ok(fs.existsSync(path.join(dir, 'AGENTS.md')));
});

test('refresh-prompt --source uses the given checkout even when older', (t) => {
  const dir = freshWs(t);
  const src = path.join(tmpdir(t), 'checkout');
  fs.mkdirSync(path.join(src, 'templates'), { recursive: true });
  fs.writeFileSync(path.join(src, 'templates', 'AGENTS.md'), '<!-- joserah:prompt-version 0 -->\n# older\n');
  // The workspace is at the plugin's version; an older override is "current" by comparison — nothing to do.
  const r = runTool('refresh-prompt.js', [dir, '--source', src]);
  assert.strictEqual(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.strictEqual(out.source.kind, 'override');
  assert.strictEqual(out.action, 'none');
});

test('refresh-prompt exits 1 outside a workspace', (t) => {
  const r = runTool('refresh-prompt.js', [tmpdir(t)]);
  assert.strictEqual(r.status, 1);
  assert.match(r.stderr, /not a Joserah workspace/);
});

// ---- plugin versions -----------------------------------------------------------

test('compareVersions orders dotted versions and treats missing components as zero', () => {
  const c = prompt.compareVersions;
  assert.ok(c('0.4.1', '0.4.0') > 0);
  assert.ok(c('0.4.0', '0.10.0') < 0);
  assert.strictEqual(c('0.4', '0.4.0'), 0);
  assert.ok(c(null, '0.0.1') < 0);
});

test('pluginVersions reads the installed plugin and the marketplace clone, null when absent', (t) => {
  const installed = JSON.parse(fs.readFileSync(path.join(PLUGIN_ROOT, '.claude-plugin', 'plugin.json'), 'utf8')).version;
  const none = prompt.pluginVersions({ configDir: tmpdir(t) });
  assert.strictEqual(none.installed, installed);
  assert.strictEqual(none.available, null);
  const some = prompt.pluginVersions({ configDir: fakeMarketplace(t, 1, null, { pluginVersion: '9.9.9' }) });
  assert.strictEqual(some.available, '9.9.9');
});

// ---- the shipped prompt ---------------------------------------------------------

test('prompt v19 carries the claim-line obligations, the role default, the vault, and names no third-party skill', () => {
  const text = fs.readFileSync(TEMPLATE, 'utf8');
  assert.strictEqual(prompt.readPromptVersion(text), 43);
  // 0.30.9 (prompt v42): the §5 orchestrate cell is routing only; the crew default, the Tracker and page rules live in the skill.
  const orch = fs.readFileSync(path.join(PLUGIN_ROOT, 'skills', 'orchestrate', 'SKILL.md'), 'utf8');
  assert.ok(orch.includes('On by default (owner, 2026-11-23)'), 'skill (v31): the crew is on by default (owner, 2026-11-23)');
  assert.ok(orch.includes('Write the `run` file in the same turn the work starts'), 'skill (v24): the agent-working row is added in the same turn (owner, 2026-10-02)');
  assert.ok(orch.includes('A page stands on its own.** Assume the owner reads neither the chat nor the agent'), 'skill (v24): pages stand on their own (owner, 2026-10-02)');
  assert.ok(orch.includes('Messages are one line plus a file path'), 'skill (v33): agents talk English, one line plus a path (owner, 2026-12-09)');
  assert.ok(text.includes('learned.md · principles.md ·'), '§4 (v33): the layout names principles.md, written by sweep');
  assert.ok(text.includes('See the `handoff` skill.'), '§5 (v33): the session-end row names the handoff skill');
  assert.match(text, /reads the workspace's own records at once and a live remote system after the owner's yes.*a single Lead or Scout suffices/, '§5 (v42): own records read at once, a live system after a yes, proportional dispatch (owner, 2026-12-14)');
  assert.match(orch, /`run` \(an agent[^\n]*`you`[^\n]*`wait`[^\n]*`plan`[^\n]*`done`/, 'skill (v30): explicit Daily Tracker states');
  assert.ok(orch.includes('written whole') && orch.includes('no read first'), 'skill (v30): the Tracker is job files, written whole (owner, 2026-10-13)');
  assert.ok(text.includes('is already a `you` job file there, linked to the page where it is decided — never only in chat.'), '§2 (v20): what is left for the owner is a Daily Tracker row at once (owner, 2026-10-01)');
  assert.ok(!text.includes('the reply ends with its link'), '§2 (v31): no reply ends with the Tracker link by default (owner, 2026-11-17)');
  assert.ok(text.includes('While a Daily Tracker is open, whatever you leave for the owner'), '§2 (v31): the Tracker line keeps the job-file rule');
  assert.ok(text.includes('shows it on sale now'), '§2 (v19): a product is proposed only when on sale now (owner, 2026-10-01)');
  assert.ok(text.includes('only recorded brand assets, a missing brand decision left out and listed'), '§2 (v19): brand elements never improvised (owner, 2026-10-01)');
  assert.ok(text.includes('also goes into its base — template, updater — in the same turn, unasked'), '§5 (v19): a shape correction reaches the base (owner, 2026-10-01)');
  assert.ok(text.includes('**Inside an order, finish it without asking:**'), '§2 (v42): inside an order, act, then report (owner, 2026-09-30)');
  assert.ok(text.includes('`workspace backup`, `shared memory <name>` or `project <name>` — and the remote it went to.'), '§2 (v15): the push names its target');
  assert.ok(text.includes("A shared-memory push waits for the owner's yes on its push notice; with `sharedMemoryAutoPush` true, push, report its file list in one line, and ask only when something is genuinely problematic."), '§2 (v21): the shared-memory push asks, unless sharedMemoryAutoPush');
  assert.ok(text.includes('| A commit or push lands in a project | The `[project]` line tells you'), '§5 (v17): project records keep up with their repos (owner via ctrl, 2026-09-30)');
  assert.ok(text.includes('anything destructive or live the order did not name waits for a yes**: files, records, live equipment and services alike'), 'rule 2 stays (v43: a named target is covered, live included)');
  assert.ok(text.includes('Joserah Orchestrator'), '§2 (v14): a commit ends with the signature line');
  assert.ok(text.includes('R&D summary first'), '§5 (v14): summary before deletion');
  assert.ok(!text.includes('no AI attribution'), '§2 (v14): the no-attribution line gave way to the signature');
  assert.ok(text.includes('say the name, never the value'), 'rule 3: the name is said, the value never');
  assert.ok(text.includes('What exists: `.joserah/vault-index.md` (names only); never open `keys/`'), 'rule 3: the index, not keys/');
  assert.ok(text.includes('--extract` moves it — you never copy it by hand'), 'rule 3: extract, not hand-copying');
  assert.ok(text.includes('goes into the vault at once, without asking'), 'rule 3: the vault');
  assert.ok(text.includes('say it asks for the value and echoes nothing'), 'rule 3 (v13): the owner types a secret in their own terminal');
  assert.ok(text.includes('a Joserah Vault window opens on their screen, they type the value there, you never see it'), 'rule 3 (v18): the assistant runs --set when local (owner, 2026-09-30)');
  assert.ok(text.includes('Over SSH or a remote session the window cannot open'), 'rule 3 (v18): remote falls back to the terminal');
  assert.ok(orch.includes('ask the worker'), 'skill (v13): progress is asked, not guessed');
  assert.ok(text.includes('$(node .joserah/tools/secret.js <name>)'), 'rule 3: embedded use only');
  assert.match(text, /\[measurement\|calculation\|decision\|estimate\]/);
  assert.match(text, /the measurement speaks/);
  assert.match(text, /default role .* is the brain/i);
  assert.doesNotMatch(text, /superpowers/i, 'Joserah names no third-party plugin (owner, 2026-09-12)');
  assert.doesNotMatch(text, /(^|[^a-z])raw\//m, 'the source folder is imports/');
});

// 0.9.0: the behaviour rules the owner decided on 2026-09-12 belong in every
// installation. Only the ones a plain MCP server can honour are here — work
// distribution and model choice are a harness capability, not a promise the
// product can keep everywhere, so they stayed out. Each id below is asserted by
// a phrase distinctive enough that a rewrite dropping the rule fails, and short
// enough that rewording the sentence around it does not.
test('prompt v11 carries every behaviour rule the owner put in the native prompt', () => {
  const text = fs.readFileSync(TEMPLATE, 'utf8');
  const rules = {
    // A — character, toward the owner
    A3: 'A turn ends when the answer is given',
    A4: 'Filing is not reporting',
    A5: 'never an internal label',
    A6: 'version numbers, tool names',
    A7: 'Take the general rule out of it',
    A8: '"not found" beats a guess',
    // B — decision
    B1: 'both are read, the measurement speaks',
    B2: 'A number never travels without its conditions',
    B3: 'the first plausible answer is not the answer',
    B4: 'the struck line is not used again',
    B5: 'a number with no source carries no weight',
    B7: 'The example they give is not the scope',
    B8: 'Write the principle, not the incident',
    B9: 'approve one they have not seen',
    B12: 'Cite a source only after opening it',
    // C — role, and the end of a session
    C6: 'default role in every session is the brain',
    C8: 'one entry point, one first task, the prompt to paste',
    // D — verification
    D1: 'No output, no claim',
    D2: 'the live system is the authority',
  };
  for (const [id, phrase] of Object.entries(rules)) {
    assert.ok(text.includes(phrase), `rule ${id} missing from the prompt: "${phrase}"`);
  }
});

// The file grew by accumulation twice and was cut twice (0.4.0, 0.9.0), then cut again only to fit a
// byte cap (0.30.0-0.30.5), a limit the owner never set. CONTRIBUTING names the line limit; bytes are no
// design tool: words are never cut to fit a number. What keeps the prompt coherent is the pair checks below.
test('the shipped prompt stays under the line limit CONTRIBUTING sets', () => {
  const lines = fs.readFileSync(TEMPLATE, 'utf8').split(/\r?\n/);
  while (lines.length && lines[lines.length - 1] === '') lines.pop();
  assert.ok(lines.length < 160, `templates/AGENTS.md is ${lines.length} lines; the limit is 160`);
  assert.match(fs.readFileSync(path.join(PLUGIN_ROOT, 'CONTRIBUTING.md'), 'utf8'), /under 160 lines/);
});

// 0.30.9 (root cause of 2026-12-14, R2/R7/R8/R10): a rule and its counter-rule in the same file made every
// correction overcorrect the other. No shipped instruction file may hold both sides of a pair.
function shippedTexts() {
  const out = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const f = path.join(d, e.name);
      if (e.isDirectory()) walk(f);
      else if (/\.(md|js)$/.test(e.name)) out.push([path.relative(PLUGIN_ROOT, f), fs.readFileSync(f, 'utf8').replace(/\s+/g, ' ')]);
    }
  };
  for (const d of ['templates', 'skills', 'hooks', 'agents']) if (fs.existsSync(path.join(PLUGIN_ROOT, d))) walk(path.join(PLUGIN_ROOT, d));
  return out;
}
const PAIRS = {
  // R2: three tests for "may I act". Owner 2026-12-14, "1a": one test, in §2 and rule 8.2 alike (a named target is covered, live
  // included; anything destructive or live the order did not name waits for a yes). Neither old side may stand: the
  // "routine, reversible / do not ask for it" test, nor "even when the same message asked for it".
  R2: [/do not ask for it|A routine, reversible step that follows from the request/, /even when the same message asked for it|rule 8\.2 still holds for deleting, overwriting or a live system/],
  // R7: a worker told "no progress messages" with no place for progress, against "a silent agent is not used".
  R7: [/Return only when done or blocked on a decision; no progress messages\./, /time-stamped line to your `?\.progress`? file/],
  // R8: two channels written into a worker's brief (Lead, and the main session) against one driver per job.
  R8: [/Messages from Lead or the main session are your/, /Voice may start a researcher itself|the main session opens parallel builders/],
  // R10: "a turn ends with the next step, every turn" against "a few lines" and "a single `.`".
  R10: [/A turn ends with what was done, the one thing they must do/, /Answer first, a few lines/],
};
for (const [id, [a, b]] of Object.entries(PAIRS)) {
  test(`no shipped file holds both sides of ${id}`, () => {
    const both = shippedTexts().filter(([, s]) => a.test(s) && b.test(s)).map(([f]) => f);
    assert.deepStrictEqual(both, [], `both sides of ${id} in: ${both.join(', ')}`);
  });
}
// A side that may not stand at all, whatever the file beside it says.
test('R2/R7/R8: the losing side of each pair is gone everywhere', () => {
  const bad = [];
  for (const [f, s] of shippedTexts()) {
    if (/Do the right thing; do not ask for it/.test(s)) bad.push(`${f}: "do not ask for it" (R2)`);
    if (/even when the same message asked for it/.test(s)) bad.push(`${f}: "even when the same message asked for it" (R2)`);
    if (/rule 8\.2 still holds for deleting, overwriting or a live system/.test(s)) bad.push(`${f}: a second wording of the may-I-act test (R2)`);
    if (/no progress messages(?! to anyone)/.test(s)) bad.push(`${f}: a bare "no progress messages" (R7)`);
    if (/Messages from Lead or the main session are your/.test(s)) bad.push(`${f}: a second order channel (R8)`);
    if (/may start a researcher itself(?! when no Lead holds that topic)/.test(s)) bad.push(`${f}: Voice may start a researcher with no bound (R8)`);
  }
  assert.deepStrictEqual(bad, []);
});

// 0.7.0: the role file and the workspace's directives are injected at session
// start. A prompt that still sends the session off to open them is telling it
// to fetch text it was already handed — wasteful, and confusing about which
// copy is authoritative.
test('the prompt does not send a session to open the two layers it is already given', () => {
  const text = fs.readFileSync(TEMPLATE, 'utf8');
  const head = text.slice(0, text.indexOf('## 1.'));
  assert.doesNotMatch(head, /Read next/, 'the "read next" instruction is what changed');
  assert.match(head, /injected/, 'it has to say the two layers are already in context');
  assert.match(head, /JOSERAH-ROLE\.md/);
  assert.match(head, /directives\.md/);
  assert.match(head, /Directives win/, 'which layer wins is still stated');
});

// 0.18.0 (owner, 2026-10-05): the crew. §5 carries one clause each; the detail
// lives in the orchestrate skill.
test('v27: crew clauses: §5 routes, the orchestrate skill carries the rules', () => {
  const t = fs.readFileSync(path.join(PLUGIN_ROOT, 'templates', 'AGENTS.md'), 'utf8');
  const o = fs.readFileSync(path.join(PLUGIN_ROOT, 'skills', 'orchestrate', 'SKILL.md'), 'utf8').replace(/\s+/g, ' ');
  assert.ok(Number(/^<!-- joserah:prompt-version (\d+) -->/.exec(t)[1]) >= 27, 'v27 or later');
  assert.match(t, /the main session only talks/);
  assert.match(t, /written twice/);
  // 0.30.9: the rest left the §5 cell (routing only); each rule still lives in the skill.
  assert.match(o, /report page|The report\*\* — a page that stands on its own/);
  assert.match(o, /the job's file is overwritten with state done/);
  assert.match(o, /A bare repository, commit or file link is not a report/);
  assert.match(o, /completion notice that reaches Voice goes to Lead verbatim/);
  assert.match(o, /Ledger/);
  assert.match(o, /devMode/);
  assert.match(o, /first person/);
  assert.ok(t.split('\n').length < 160);
});
