#!/usr/bin/env node
/**
 * crew.js — writes the crew's five agent definitions into a workspace.
 *
 *   node crew.js <workspace> [--check]
 *
 * Reads the `crew` block of .joserah/config.json (tools/lib/crew-config.js)
 * and writes `.claude/agents/{lead,architect,builder,scout,sentry}.md` in the
 * WORKSPACE, never the plugin's own agents/: models and efforts are set per
 * workspace, and effort can be set only in an agent definition's frontmatter.
 *
 * Each body comes from templates/crew/<role>.md: its first line is the
 * agent's description, the rest the body. Every written file carries STAMP;
 * a same-named file without it is the owner's own and is never overwritten,
 * only reported (`kept-owner <role>`).
 *
 * A definition holds no machine path (generated files are tracked in git backups): Lead's templates
 * say `<plugin root from your start context>`, and hooks/crew.js puts the root into Lead's start context.
 *
 * `--check` writes nothing: it builds each expected text and compares it
 * byte for byte with the file; a stamped file that differs, or a missing one,
 * is `drift`. An owner's file and a crew switched off are not drift.
 *
 * With the crew off it writes and removes nothing (`skipped-off <role>`): existing definitions stay as they are.
 *
 * The main session's default model line (tools/lib/voice-model.js) is written to .claude/settings.json by the same
 * call; its result is one more stdout line, `wrote|ok|kept-owner|removed|drift voice`, when it is in play.
 *
 * One line per role on stdout: `wrote|ok|kept-owner|skipped-off|drift <role>`
 * (`ok` only with --check). Exit 0 on success or a clean check; 1 on a
 * config error (its message, naming the key, on stderr), on drift with
 * --check, or when no workspace is found.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { findWorkspace, readConfig } = require('../hooks/lib/workspace');
const { resolveCrew, ROLES } = require('./lib/crew-config');
const { applyVoiceDefault } = require('./lib/voice-model');

const PLUGIN_ROOT = path.resolve(__dirname, '..');
const STAMP = '<!-- joserah:crew generated from config; do not hand-edit -->';

const agentPath = (root, role) => path.join(root, '.claude', 'agents', `${role}.md`);

function template(role) {
  const text = fs.readFileSync(path.join(PLUGIN_ROOT, 'templates', 'crew', `${role}.md`), 'utf8')
    .replace(/\r\n/g, '\n')
    .split('${CLAUDE_PLUGIN_ROOT}').join(PLUGIN_ROOT.replace(/\\/g, '/'));
  const nl = text.indexOf('\n');
  return { description: text.slice(0, nl).trim(), body: text.slice(nl + 1).replace(/^\n+/, '') };
}

// Skills whose full text is injected at a role's start (Claude Code: the `skills` frontmatter list; the plugin-namespaced form was seen injected live, 2026-12-09). Builder, Scout and Sentry preload none.
const PRELOAD = { lead: ['joserah:orchestrate', 'joserah:feedback'], architect: ['joserah:orchestrate'] };

// Workers that take everything from the brief start without CLAUDE.md (omitClaudeMd, Claude Code 2.1.271+); hooks/session-start.js gives them the directives and a digest of the hard rules back.
const OMIT_CLAUDE_MD = new Set(['builder', 'scout', 'sentry']);

/** The exact text a role's definition should have. */
function definition(role, { model, effort }) {
  const { description, body } = template(role);
  // Haiku only for short bounded jobs: a Haiku role is compacted at the 100k window, past which its price per token rises.
  const cap = /haiku/i.test(model) ? 'autoCompactWindow: 100000\n' : '';
  const skills = PRELOAD[role] ? `skills:\n${PRELOAD[role].map((s) => `  - ${s}\n`).join('')}` : '';
  return `---\nname: ${role}\ndescription: ${description}\nmodel: ${model}\neffort: ${effort}\n${OMIT_CLAUDE_MD.has(role) ? 'omitClaudeMd: true\n' : ''}${skills}${cap}---\n${STAMP}\n\n${body}`;
}

const isOwners = (file) => fs.existsSync(file) && !fs.readFileSync(file, 'utf8').includes(STAMP);

/**
 * Resolve the config and write the definitions (or, with `check`, only
 * compare them). Returns one `{ role, action }` per role (a `drift` for
 * an absent file also carries `missing: true`); throws the resolver's error
 * on a bad config. `cfg` is the parsed config when the caller has already
 * read it (doctor's checks read config.json once); by default it is read here.
 */
function generate(root, { check = false, cfg } = {}) {
  const crew = resolveCrew((cfg === undefined ? readConfig(root) : cfg) || {});
  // The main session's default model line (tools/lib/voice-model.js): written with the crew on, taken out again when it goes off.
  const voice = applyVoiceDefault(root, { check, enabled: crew.enabled });
  // Off: no definition is written or deleted: the owner may keep the switch off and still use the roles (2026-10-13).
  if (!crew.enabled) return withVoice(ROLES.map((role) => ({ role, action: 'skipped-off' })), voice);
  return withVoice(ROLES.map((role) => {
    const file = agentPath(root, role);
    if (isOwners(file)) return { role, action: 'kept-owner' };
    const text = definition(role, crew.roles[role]);
    if (check) {
      if (!fs.existsSync(file)) return { role, action: 'drift', missing: true };
      return { role, action: fs.readFileSync(file, 'utf8') === text ? 'ok' : 'drift' };
    }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text, 'utf8');
    return { role, action: 'wrote' };
  }), voice);
}

// The per-role results stay an array of five; the voice result rides along as a property.
const withVoice = (results, voice) => Object.assign(results, { voice });

function main(argv) {
  const target = argv.find((a) => !a.startsWith('--'));
  const root = target && findWorkspace(target);
  if (!root) {
    process.stderr.write('crew.js: no Joserah workspace at or above ' + (target || '(none given)') + '\n');
    return 1;
  }
  let results;
  try {
    results = generate(root, { check: argv.includes('--check') });
  } catch (e) {
    process.stderr.write(e.message + '\n');
    return 1;
  }
  for (const { role, action } of results) process.stdout.write(`${action} ${role}\n`);
  if (results.voice.action !== 'skipped') process.stdout.write(`${results.voice.action} voice\n`);
  return results.some((r) => r.action === 'drift') || results.voice.action === 'drift' ? 1 : 0;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));

module.exports = { generate, definition, STAMP, PLUGIN_ROOT };
