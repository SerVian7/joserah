/**
 * The doctor's checks, as data: one entry per check site, in the order doctor
 * runs them.
 *
 * Each entry carries three things and nothing else:
 *   id        a stable slug, never printed — what a test, a bug report or a
 *             future `--only` flag can name a check by, so renaming the
 *             owner-facing line never renames the thing itself.
 *   remedies  zero or more rows of the remedy table in skills/doctor/SKILL.md,
 *             `{ key, text }`, in the order they appear there. The prose lives
 *             in the skill because that is where the assistant reads it; it is
 *             repeated here so tests/doctor-registry.test.js can assert the two
 *             agree in both directions. That table drifted twice before this
 *             file existed — a check grew a failure mode and no row was added,
 *             a row outlived the check it described.
 *   run(ctx)  the check itself. Returns null (nothing to print), one result, or
 *             an array of results. A result is `check(name, ok, detail)` or
 *             `warn(name, detail)` — the same two shapes doctor.js used to push
 *             onto its own array, so a check moved here prints exactly what it
 *             printed before.
 *
 * `ctx` is built once by tools/doctor.js and is the only way in: an entry must
 * not re-read config.json or re-resolve the prompt source. Adding a check is
 * adding an entry here, plus its remedy row in both places.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawnSync } = require('child_process');
const { denyFor, hostPathsFor, defaultTrustFor } = require('./permission-deny');
const { HIDDEN_KEEP_NAMES, ALWAYS_IN_SCOPE, scopeFrom } = require('./untouchable');
const { FORMAT_VERSION, roleFor, parseFrontmatter, FEEDBACK_AREAS } = require('./note-format');
// The standing layers the session-start hook injects, and what they cost: the
// size check below must measure exactly what a session is handed, so it asks
// the hook's own library rather than re-deriving it here.
const { standingContextSize, WARN_TOTAL_CHARS, CLAUDE_MD, CLAUDE_MD_MARKER, CLAUDE_MD_IMPORTS, claudeMdImports } =
  require('../../hooks/lib/standing-context');

// The two result shapes, named as they were when they pushed onto doctor's own
// array — so the body of a check reads here exactly as it read there.
function check(name, ok, detail) { return { name, ok, detail: detail || '' }; }
function warn(name, detail) { return { name, ok: true, warn: true, detail: detail || '' }; }

// `.claude/` is not ours — Claude Code creates it on its own, and it must not
// be mandatory in general (owner: ".claude bu klasör otomatik oluşuyor ...
// zorunlu da olmamalı"). That stands for workspaces predating 0.3.0, and for
// an owner who deliberately removed it. But scaffold.js has ALWAYS written
// this file since 0.3.0 — so on a workspace `.joserah/config.json` records as
// created by 0.3.0 or later, absence means deleted, or restored from a
// pre-0.3.0 backup missing the K3 fix, not a legitimate "never had one".
// Failing only in that case keeps older workspaces and deliberate removals
// working while catching the case the rest of this branch exists to catch:
// "never claim clean if you did not look".
// A path that exists only on one machine: a Windows drive (`C:/`, `D:\`), or a home folder (`/home/<user>`, `/Users/<user>`).
// Group 2 is the part shown to the owner; the leading group keeps `https://` and `domain:` from reading as a drive.
const MACHINE_PATH = /(^|[^A-Za-z0-9])([A-Za-z]:[\\/][^\s"']*?(?=[\\/]|$|\s|"|')|\/(?:home|Users)\/[^\s"'\\/]+)/;

// A permission rule `Tool(argument)`; for the file tools the argument is a gitignore-style path: `//x/...` is absolute from the
// filesystem root, `C:/...` a drive, `/home/<user>/...` a home folder. `./x`, `/x` (project-anchored) and `~/x` are machine-independent.
const PERMISSION_RULE = /^([A-Za-z]+)\((.*)\)$/s;
const MACHINE_RULE_PATH = /^(?:\/\/[^\s]|[A-Za-z]:[\\/]|\/(?:home|Users)\/)/;

function versionAtLeast(version, min) {
  const parse = (v) => String(v || '').split('.').map((n) => parseInt(n, 10) || 0);
  const a = parse(version), b = parse(min);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const av = a[i] || 0, bv = b[i] || 0;
    if (av !== bv) return av > bv;
  }
  return true; // equal counts as "at least"
}

// P3-3 + P0-1, used by the project-backups entry: `git -C <dir> ...` answers
// for the nearest ANCESTOR repository when <dir> is not a repository of its
// own, so every answer there needs the `rev-parse --show-toplevel` guard below.
// Doctor talks to the network in exactly one place (the marketplace-clone
// check below) and must never hang there, so that one call carries its own
// short deadline.
const FETCH_TIMEOUT_MS = 10000;
// The relocate warns print a command that runs from anywhere: the plugin's own copy, by absolute path.
const RELOCATE = path.join(__dirname, '..', 'relocate.js');

function gitIn(dir, argv) {
  const r = spawnSync('git', ['-C', dir, ...argv], { encoding: 'utf8' });
  return r.status === 0 ? r.stdout.trim() : null;
}

const CHECKS = [
  {
    id: 'workspace-marker',
    remedies: [],
    run({ root, cfg }) {
      return check('workspace marker readable', !!cfg, root);
    },
  },

  {
    id: 'node-version',
    remedies: [],
    run() {
      return check('node version >= 18', Number(process.versions.node.split('.')[0]) >= 18, process.version);
    },
  },

  {
    id: 'required-files',
    remedies: [
      {
        key: 'Missing core file (other than `keys/AGENTS.md`)',
        text: "Recreate it from the plugin's `templates/`. Templates carry `{{OWNER_ROLE_LINE}}`, which config.json does not store — ask the owner for it; if they decline, substitute an empty string. Never invent it.",
      },
      {
        key: '`exists: keys/AGENTS.md` FAIL',
        text: '**Do not read-then-write this one.** The workspace\'s `Read(./keys/**)` deny rule matches a `keys/` directory at any depth — including the plugin\'s own `templates/keys/`, per the README\'s Security section — so a normal read of the template fails with a confusing denial. Copy the file instead, without ever reading its content into the conversation: `cp "${CLAUDE_PLUGIN_ROOT}/templates/keys/AGENTS.md" <workspace>/keys/AGENTS.md` (PowerShell: `Copy-Item "${CLAUDE_PLUGIN_ROOT}/templates/keys/AGENTS.md" "<workspace>/keys/AGENTS.md"`).',
      },
      {
        key: '`exists: .joserah/directives.md` FAIL',
        text: 'Run `node "${CLAUDE_PLUGIN_ROOT}/tools/migrate.js" <workspace>` — it creates the file from the template with the workspace name filled in and never touches an existing one.',
      },
    ],
    run({ root, cfg }) {
      // `AGENTS.md` stays the router, so no workspace is tied to one vendor's tool
      // (owner, 2026-08-30). Since 0.13.3 Claude Code gets it through a CLAUDE.md
      // stub that only imports it; that file has its own check (`claude-md`).
      const required = ['AGENTS.md', '.joserah/desk/tasks/now.md', '.joserah/learned.md',
                        '.joserah/desk/inbox/captures.md', '.joserah/personal/profile.md',
                        '.joserah/agent.md', '.joserah/directives.md'];

      // A hosted workspace runs on the host's accounts and the host's `keys/` by
      // design, so it has no `keys/` of its own and must not be told to grow one.
      if (cfg && cfg.kind !== 'hosted') required.push('keys/AGENTS.md');

      // A remedy is only printed for a file something can actually install again.
      // migrate.js writes .joserah/agent.md and .joserah/directives.md when they
      // are missing (see its R17 block and the directives block after it) and is
      // the only tool that will — scaffold.js refuses to run twice on an existing
      // workspace, and forcing it past that refusal overwrites directives.md and
      // learned.md wholesale, which is the owner's own prose.
      const REQUIRED_REMEDY = {
        '.joserah/agent.md': `missing — run: node tools/migrate.js ${root}`,
        '.joserah/directives.md': `missing — run: node tools/migrate.js ${root}`,
      };

      const out = [];
      for (const f of required) {
        const present = fs.existsSync(path.join(root, f));
        out.push(check(`exists: ${f}`, present, present ? '' : (REQUIRED_REMEDY[f] || '')));
      }
      return out;
    },
  },

  {
    id: 'trust',
    remedies: [],
    // `trust` decides the entire deny set, so it is resolved here — above the
    // settings entry below — for two separate reasons.
    //
    // denyFor throws on a value it does not recognise, and that throw used to
    // land inside the settings block's JSON try/catch: a corrupted trust level
    // was reported as "present but not valid JSON", pointing the owner at the
    // wrong file entirely.
    //
    // And a workspace that is somebody else's memory hosted here (`hosted`) or
    // reached by several people (`shared`) must never have a missing `trust`
    // quietly defaulted to `owner`. That default certified the nine-rule owner
    // set — no machine-control rules at all — as the full expected set, on
    // exactly the workspaces the guest wall exists for.
    //
    // The resolved level is written to `ctx.trust` for the settings entry to
    // read: the order of this array is what guarantees it is there in time, and
    // is why neither entry may be reordered past the other.
    run(ctx) {
      const { cfg } = ctx;
      ctx.trust = null;
      const recorded = cfg ? cfg.trust : undefined;
      // Same question defaultTrustFor answers for scaffold.js's write paths —
      // "which kinds must never have a missing trust silently forgiven?" — but
      // used here to fail loudly instead of to pick a default: reusing it keeps
      // the two tools from ever independently drifting on which kinds those are.
      const needsExplicitTrust = cfg && defaultTrustFor(cfg.kind) === 'guest';
      if (!cfg) {
        // An unreadable config is not a "home" workspace with no trust key — it
        // is a workspace this tool knows nothing about, `kind` included. Saying
        // anything else here would be a claim the file cannot support.
        return check('trust level', false, 'config.json could not be read or parsed — nothing to check it against');
      } else if (recorded === 'owner' || recorded === 'guest') {
        ctx.trust = recorded;
        return check('trust level', true, recorded);
      } else if (recorded === undefined || recorded === null) {
        if (needsExplicitTrust) {
          return check('trust level', false,
            `config.json records no "trust" for a "${cfg.kind}" workspace — it must say "owner" or "guest"; without it the deny set cannot be checked at all`);
        }
        ctx.trust = defaultTrustFor(cfg.kind);
        return check('trust level', true, 'not recorded — a "home" workspace is its owner\'s own');
      }
      return check('trust level', false, `unknown trust level ${JSON.stringify(recorded)} — expected "owner" or "guest"`);
    },
  },

  {
    id: 'claude-settings',
    remedies: [],
    run({ root, cfg, trust }) {
      const settingsPath = path.join(root, '.claude', 'settings.json');
      const createdBy = cfg && cfg.createdByPluginVersion;
      const mandatory = versionAtLeast(createdBy, '0.3.0');
      if (!fs.existsSync(settingsPath)) {
        // Distinct check name (not "(present)") so the skill text that quotes
        // the present-case name verbatim (skills/backup/SKILL.md) stays accurate.
        return check('.claude/settings.json (absent)', !mandatory,
          mandatory
            ? `missing, but this workspace was created by plugin ${createdBy} (>= 0.3.0), which always writes this file — run: scaffold.js --settings-only --target <dir>`
            : `absent — fine, this workspace predates 0.3.0 (created by ${createdBy || 'unknown'}), when .claude/ was not always written`);
      }
      let ok = false, detail = 'present but invalid';
      if (!trust) {
        // Nothing to compare against: saying "ok" here would be the exact
        // false clean report the trust check above exists to prevent.
        detail = 'present, but which rules belong in it cannot be decided — see the trust level check above';
      } else {
        try {
          const parsed = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
          const deny = (parsed.permissions && parsed.permissions.deny) || [];
          const expected = denyFor(trust, { hostPaths: hostPathsFor(cfg, root) });
          const missing = expected.filter((r) => !deny.includes(r));
          ok = missing.length === 0;
          detail = ok ? `present with the full ${trust} deny set`
                     : `present but missing ${missing.length} rule(s) from the ${trust} deny set: ${missing.join(', ')}`;
        } catch (err) {
          detail = `present but not valid JSON: ${err.message}`;
        }
      }
      return check('.claude/settings.json (present)', ok, detail);
    },
  },

  {
    id: 'settings-paths',
    remedies: [
      { key: '`settings paths are machine-independent` warn', text: 'Nothing is broken today: a hook or status-line command in `.claude/settings*.json` names a path on this machine (`C:/Users/...`, `/home/...`), so it stops working the day the workspace moves or another machine opens it. The file is the owner\'s, so tell them in one line and offer to rewrite each command on their yes as `node "$CLAUDE_PROJECT_DIR/<path inside the workspace>"` (or `${CLAUDE_PLUGIN_ROOT}` for a plugin\'s own file); never edit the file unasked. A permission rule that names a path on this machine (`Read(//d/atay/keys/**)`, `Read(C:/...)`, `Read(/home/...)`) protects nothing elsewhere: offer, on their yes, to rewrite it relative to the project (`Read(./keys/**)`, or `/keys/**` anchored at the project root); a hosted workspace\'s wall around its host folder is absolute on purpose and is not flagged.' },
    ],
    // 2026-12-14 (root-cause fix F11): a hook or status-line command that names a path on this machine breaks the day the
    // workspace moves or another machine opens it (the vault guard once pointed at D:/atay/.claude/hooks/...). The scaffolded
    // settings carry no such path; this finds one added by hand. Prints nothing when clean, so a healthy workspace's output
    // is unchanged. Permission rules are checked separately below; a guest workspace's host wall is exempt. Backup copies (`settings.json.bak-*`) are not settings files and are not read.
    run({ root, cfg, trust }) {
      const found = [];
      const ruleFound = [];
      // A guest workspace's wall around its host is absolute on purpose (config hosting.hostPath); those exact rules are exempt.
      let wall = new Set();
      if (trust === 'guest') { try { wall = new Set(denyFor('guest', { hostPaths: hostPathsFor(cfg, root) })); } catch { /* unknown trust: no exemption */ } }
      for (const name of ['settings.json', 'settings.local.json']) {
        const file = path.join(root, '.claude', name);
        let parsed;
        try { parsed = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); } catch { continue; }
        const walk = (node, where) => {
          if (typeof node === 'string') {
            const m = MACHINE_PATH.exec(node);
            if (m) found.push(`${name} ${where} (${m[2]})`);
          } else if (Array.isArray(node)) node.forEach((v, i) => walk(v, `${where}[${i}]`));
          else if (node && typeof node === 'object') {
            for (const [k, v] of Object.entries(node)) if (!(where === '' && k === 'permissions')) walk(v, where ? `${where}.${k}` : k);
          }
        };
        walk(parsed, '');
        // Permission rules: a path rule written as `//d/atay/keys/**`, `C:/...` or `/home/...` protects nothing on another machine.
        for (const list of ['allow', 'deny', 'ask']) {
          const rules = parsed.permissions && parsed.permissions[list];
          if (!Array.isArray(rules)) continue;
          rules.forEach((rule, i) => {
            if (typeof rule !== 'string' || wall.has(rule)) return;
            const m = PERMISSION_RULE.exec(rule);
            if (!m) return;
            const arg = m[2];
            const abs = m[1] === 'Bash' ? MACHINE_PATH.test(arg) : MACHINE_RULE_PATH.test(arg);
            if (abs) ruleFound.push(`${name} permissions.${list}[${i}] (${rule})`);
          });
        }
      }
      if (!found.length && !ruleFound.length) return null;
      const parts = [];
      if (found.length) parts.push(`${found.length} path(s) name this machine: ${found.join('; ')} — write them as "$CLAUDE_PROJECT_DIR/..." so the workspace can move`);
      if (ruleFound.length) parts.push(`${ruleFound.length} permission rule(s) name this machine: ${ruleFound.join('; ')} — write them relative to the project (./keys/**, or /keys/** anchored at the project root) so they still protect it on any machine`);
      return warn('settings paths are machine-independent', parts.join('; and '));
    },
  },

  {
    id: 'legacy-keys',
    remedies: [
      { key: '`no legacy .joserah/keys directory` FAIL', text: 'Run the Migrate section below.' },
    ],
    // I14: .joserah/keys was the pre-0.3.0 credentials location. Unlike the
    // archive and link-check tools — which merely exclude it forever — doctor
    // must fail here: this is the migration signal that tells an owner to move
    // their credentials to keys/ at the workspace root. The detail is gated on
    // the same boolean the check uses, so a healthy workspace's passing line
    // carries no text — a passing check must not read like an active problem.
    run({ root }) {
      const legacy = fs.existsSync(path.join(root, '.joserah', 'keys'));
      return check('no legacy .joserah/keys directory', !legacy,
        legacy ? 'legacy layout — credentials moved to keys/ in 0.3.0; see the doctor skill\'s Migrate section' : '');
    },
  },

  {
    id: 'legacy-knowledge-raw',
    remedies: [
      {
        key: '`legacy .joserah/knowledge/raw present` warn',
        text: 'Run `node "${CLAUDE_PLUGIN_ROOT}/tools/relocate.js" <workspace>` — one command carries the source material from whichever historical location the workspace is frozen at all the way to `imports/` at the workspace root, rewriting the links that cited the old locations.',
      },
    ],
    // Source material used to live under .joserah/knowledge/raw, and later at
    // raw/ in the workspace root; today it lives at imports/. One command,
    // relocate.js, carries a workspace from either old location to today's. This
    // is a warning, not a failure: nothing is broken by leftover files here, but
    // they are stray and easy to miss since nothing else in the workspace still
    // reads this location.
    run({ root }) {
      const legacyRaw = path.join(root, '.joserah', 'knowledge', 'raw');
      if (fs.existsSync(legacyRaw) && fs.readdirSync(legacyRaw).length) {
        return warn('legacy .joserah/knowledge/raw present',
          `source material now lives in imports/ at the workspace root — run: node "${RELOCATE}" ${root}`);
      }
      return null;
    },
  },

  {
    id: 'legacy-root-raw',
    remedies: [
      {
        key: '`legacy raw/ at the workspace root` warn',
        text: 'Run `node "${CLAUDE_PLUGIN_ROOT}/tools/relocate.js" <workspace>` — the same one command: from a root `raw/` it moves the source material to `imports/`, flattening `raw/imports/`, and rewrites citations.',
      },
    ],
    // 2026-09-12: raw/ at the root was renamed imports/ (owner's decision). A
    // workspace scaffolded between 2026-08-31 and then still has raw/; warning,
    // not failure — the tools still recognise it as a legacy location.
    run({ root }) {
      const legacyRootRaw = path.join(root, 'raw');
      if (fs.existsSync(legacyRootRaw) && fs.readdirSync(legacyRootRaw).some((e) => e !== 'README.md')) {
        return warn('legacy raw/ at the workspace root',
          `source material now lives in imports/ — run: node "${RELOCATE}" ${root}`);
      }
      return null;
    },
  },

  {
    id: 'role-file',
    remedies: [],
    // JOSERAH-ROLE.md is copied verbatim from templates/roles/ by kind at
    // scaffold time, never re-rendered from config.json. A mismatch here means
    // the workspace was scaffolded under one role and its `kind` was changed
    // afterwards without re-scaffolding — the same class of drift the
    // verify-links.js check below catches for a different file.
    run({ root, cfg, pluginDir, normalizeEol }) {
      const rolePath = path.join(root, 'JOSERAH-ROLE.md');
      const role = roleFor(cfg && cfg.kind);
      const templatePath = path.join(pluginDir, '..', 'templates', 'roles', `joserah-${role}.md`);
      let ok = false, detail;
      if (!fs.existsSync(rolePath)) {
        // Never scaffold.js: that command cannot run as printed on a workspace
        // that already exists, and forcing it past its own refusal makes
        // copyTree overwrite .joserah/directives.md and .joserah/learned.md
        // wholesale — the owner's standing rules, which the note scan itself
        // calls immutable. migrate.js installs this file and touches nothing
        // else, so it is the only safe remedy to hand an agent.
        detail = `missing — run: node tools/migrate.js ${root}`;
      } else {
        // R20: same cause as the verify-links.js check below — a workspace with
        // no .gitattributes checks this file out as CRLF on Windows with
        // autocrlf=true while the plugin's template on disk stays LF, so the
        // comparison runs through the shared normalizeEol helper too. A genuine
        // role mismatch (kind changed after scaffolding) still differs once
        // normalised, so this still catches the case the check exists for.
        ok = normalizeEol(fs.readFileSync(rolePath, 'utf8')) === normalizeEol(fs.readFileSync(templatePath, 'utf8'));
        detail = ok ? '' : `does not match the "${role}" role template for kind "${(cfg && cfg.kind) || 'home'}" — was kind changed after scaffolding? Delete it and run: node tools/migrate.js ${root}`;
      }
      return check('exists: JOSERAH-ROLE.md', ok, detail);
    },
  },

  {
    id: 'agent-overlay',
    remedies: [],
    // R11: the session-start hook injects only the text sitting below this exact
    // marker (see AGENT_OVERLAY_MARKER in doctor.js) — an owner who hand-edits
    // .joserah/agent.md and loses the marker gets a permanent, silent no-op,
    // while every check above this one still reports the file as present. Non-
    // fatal: a rewritten agent.md is the owner's own call, not a doctor failure,
    // so `ok` here is unconditional — only the detail carries the finding, gated
    // on the same boolean, so a healthy workspace's line reads clean.
    run({ root, AGENT_OVERLAY_MARKER }) {
      const agentPath = path.join(root, '.joserah', 'agent.md');
      if (fs.existsSync(agentPath)) {
        const hasMarker = fs.readFileSync(agentPath, 'utf8').includes(AGENT_OVERLAY_MARKER);
        return check('agent.md overlay marker present', true,
          hasMarker ? '' : 'missing — the session-start hook injects only text below this marker, so nothing in this file reaches any session right now');
      }
      return null;
    },
  },

  {
    id: 'claude-md',
    remedies: [
      {
        key: '`CLAUDE.md imports the standing layers` FAIL',
        text: 'Run `node "${CLAUDE_PLUGIN_ROOT}/tools/migrate.js" <workspace>` — it writes the plugin\'s CLAUDE.md, or refreshes it, and never touches one the owner wrote. Until then the session-start hook still carries the layers, cut to its budget.',
      },
      {
        key: '`CLAUDE.md imports the standing layers` warn',
        text: 'The workspace\'s CLAUDE.md is the owner\'s own, so nothing rewrites it. Tell the owner in one line and offer to add the `@` lines doctor names to it, on their yes. Nothing is lost meanwhile: the session-start hook carries every layer the file does not import, cut to its budget.',
      },
    ],
    // 0.13.3: the standing layers reach a session through the workspace-root
    // CLAUDE.md that @-imports them (CLAUDE_MD in hooks/lib/standing-context.js).
    // The plugin's stub must be exactly the current one; an owner-written file
    // is never rewritten, so a missing import there is a warning, not a failure.
    run({ root }) {
      const name = 'CLAUDE.md imports the standing layers';
      const file = path.join(root, 'CLAUDE.md');
      if (!fs.existsSync(file)) return check(name, false, `missing — run: node tools/migrate.js ${root}`);
      const text = fs.readFileSync(file, 'utf8');
      if (text.includes(CLAUDE_MD_MARKER)) {
        return text.replace(/\r\n/g, '\n') === CLAUDE_MD ? check(name, true)
          : check(name, false, `differs from the plugin's stub — run: node tools/migrate.js ${root}`);
      }
      const imported = claudeMdImports(root);
      const lacking = CLAUDE_MD_IMPORTS.filter((rel) => !imported.has(rel));
      return lacking.length
        ? warn(name, `owner-written, so never rewritten; the session-start hook carries what it does not import — add: ${lacking.map((r) => '@' + r).join(' ')}`)
        : check(name, true, 'owner-written');
    },
  },

  {
    id: 'standing-context-size',
    remedies: [
      {
        key: '`standing context size` warn',
        text: 'Nothing is broken: it means every session now starts by reading more than it comfortably should, before a word of the actual work. Say the number in plain words and offer to prune `.joserah/directives.md` — keep the rules that must hold in *every* session, move the detail into `.joserah/knowledge/` notes that can be read when they are needed, and delete what stopped being true. Never edit that file without the owner: it is theirs. Left alone it eventually passes the injector\'s per-file cap, and a file over that cap arrives cut short (with a `[cut]` line saying so).',
      },
    ],
    // 0.7.0: JOSERAH-ROLE.md and .joserah/directives.md are injected into every
    // session instead of being pointed at. The directives file is the owner's
    // and grows, and nothing else in the workspace would ever tell them what
    // that costs — so the size of everything a session is handed before it
    // starts is reported on every run, and warned about while every layer is
    // still whole (see WARN_TOTAL_CHARS, which is deliberately below
    // "AGENTS.md + one file at the cap"). Informational, never a failure: a
    // long rule set is the owner's own call, not a broken workspace.
    run({ root }) {
      const { total, parts } = standingContextSize(root);
      const breakdown = parts.map(([name, len]) => `${name} ${len}`).join(', ');
      const detail = `${total} characters reach every session before any work (${breakdown})`;
      if (total > WARN_TOTAL_CHARS) {
        return warn('standing context size',
          `${detail} — past ${WARN_TOTAL_CHARS}; prune .joserah/directives.md, keeping only what must hold in every session`);
      }
      return check('standing context size', true, detail);
    },
  },

  {
    id: 'feedback-notes',
    remedies: [],
    // Step 4/Task 19: informational only, like the check above — an unreported
    // feedback note is something to look at, not a broken workspace. Absent
    // .joserah/feedback/ prints nothing at all rather than a "0 notes" line no
    // one asked for.
    run({ root }) {
      const feedbackDir = path.join(root, '.joserah', 'feedback');
      if (fs.existsSync(feedbackDir)) {
        const counts = FEEDBACK_AREAS.map((area) => {
          const areaDir = path.join(feedbackDir, area);
          if (!fs.existsSync(areaDir)) return `${area}: 0 unreported`;
          const unreported = fs.readdirSync(areaDir).filter((f) => {
            if (!f.endsWith('.md')) return false;
            const { data } = parseFrontmatter(fs.readFileSync(path.join(areaDir, f), 'utf8'));
            return !data.reported || data.reported === 'null';
          }).length;
          return `${area}: ${unreported} unreported`;
        });
        return check('feedback notes', true, counts.join(', '));
      }
      return null;
    },
  },

  {
    id: 'workspace-version',
    remedies: [],
    // Informational only: a workspace merely created by an older plugin version
    // is not itself unhealthy. The behavioral drift that version could cause is
    // caught by the two checks around this one (legacy keys dir, verify-links.js
    // drift), not by this one.
    // BOM-tolerant read, matching scaffold.js's readJson — PowerShell redirection
    // and some Windows editors write a leading BOM that JSON.parse rejects.
    run({ cfg, pluginDir }) {
      const pluginVersion = JSON.parse(
        fs.readFileSync(path.join(pluginDir, '..', '.claude-plugin', 'plugin.json'), 'utf8')
          .replace(/^﻿/, '')).version;
      return check('workspace/plugin version', true,
        `workspace created by ${cfg && cfg.createdByPluginVersion || 'unknown'}, plugin is ${pluginVersion}`);
    },
  },

  {
    id: 'plugin-location',
    remedies: [],
    // 0.14.0: Claude Code loads the plugin from a git checkout linked into
    // ~/.claude/skills/ (joserah@skills-dir). Node resolves our own path
    // through that link, so the question asked is the other way round: does
    // any entry in the skills dir resolve to the checkout doctor runs from?
    // A warn, never a FAIL: AGENTS.md-only mode (Antigravity, other tools)
    // has no link on purpose.
    run({ pluginDir }) {
      const real = (p) => { try { return fs.realpathSync.native(p); } catch { return null; } };
      const root = path.resolve(pluginDir, '..');
      const skills = path.join(os.homedir(), '.claude', 'skills');
      const link = path.join(skills, 'joserah');
      const move = `link a git checkout of Joserah as ${link} (CHANGELOG.md, 0.14.0), then restart Claude Code`;
      if (root.startsWith(path.join(os.homedir(), '.claude', 'plugins') + path.sep)) {
        return warn('plugin loaded from the skills dir', `loaded from a copy in the plugin cache (${root}) — uninstall it, ${move}`);
      }
      const target = real(root);
      let entries = [];
      try { entries = fs.readdirSync(skills); } catch { /* no skills dir */ }
      const via = entries.find((e) => real(path.join(skills, e)) === target);
      if (via && fs.existsSync(path.join(target, '.git'))) {
        return check('plugin loaded from the skills dir', true, `${path.join(skills, via)} → ${target}`);
      }
      return warn('plugin loaded from the skills dir',
        `${target} is not linked from ${skills} — fine in AGENTS.md-only mode; for Claude Code, ${move}`);
    },
  },

  {
    id: 'format-version',
    remedies: [],
    run({ root, cfg }) {
      const fv = cfg && cfg.formatVersion;
      return check('format version', fv === FORMAT_VERSION,
        fv === FORMAT_VERSION
          ? `workspace is on format v${FORMAT_VERSION}`
          : `workspace is on format v${fv || 1}, current is v${FORMAT_VERSION} — run: node tools/migrate.js ${root}`);
    },
  },

  {
    id: 'prompt',
    remedies: [
      {
        key: '`prompt (AGENTS.md) current` FAIL — *behind*',
        text: 'Run `node "${CLAUDE_PLUGIN_ROOT}/tools/refresh-prompt.js" <workspace>`. Then tell the owner a **new conversation** is enough — no restart.',
      },
      {
        key: '`prompt (AGENTS.md) current` FAIL — *hand-edited* or *no install record and differs*',
        text: 'Do not overwrite. Follow `/joserah:update` step 4: show the owner what differs, move their lines to `.joserah/directives.md`, then `refresh-prompt.js <workspace> --force` on their yes — the displaced text is kept as `AGENTS.md.replaced-<date>` beside it.',
      },
      {
        key: '`prompt (AGENTS.md) current` warn — *matches but nothing recorded it*',
        text: 'Run `refresh-prompt.js <workspace>` — it only writes the record.',
      },
    ],
    // AGENTS.md is plugin-owned and versioned apart from the plugin (lib/prompt.js):
    // its sha is recorded at install time, so this can tell "behind" (bytes still
    // match the record, a newer prompt exists) from "hand-edited" (bytes differ
    // from the record) — and only the first is safe to overwrite. Skipped when the
    // file is missing: the `exists: AGENTS.md` check above already fails for that.
    // The prompt state is resolved once by the runner and handed in, because the
    // prompt-source-drift entry below reads the same three values.
    run({ root, prompt }) {
      const { source, st, srcName } = prompt;
      if (st.state === 'missing') return null;
      if (!source) {
        return check('prompt (AGENTS.md) current', false,
          'no prompt source found — neither the marketplace clone nor this plugin carries a versioned templates/AGENTS.md');
      } else if (st.state === 'current') {
        return check('prompt (AGENTS.md) current', true, `v${st.version} (${source.kind})`);
      } else if (st.state === 'behind') {
        return check('prompt (AGENTS.md) current', false,
          `v${st.version === null ? '?' : st.version}, ${srcName} has v${source.version} — run: node tools/refresh-prompt.js ${root}`);
      } else if (st.state === 'hand-edited') {
        return check('prompt (AGENTS.md) current', false,
          `hand-edited — differs from the recorded install (v${st.recordedVersion}); move what matters to .joserah/directives.md, then run: node tools/refresh-prompt.js ${root} --force`);
      } else if (st.state === 'unrecorded' && st.matchesSource) {
        return warn('prompt (AGENTS.md) current',
          `matches v${source.version} but nothing recorded it — run: node tools/refresh-prompt.js ${root} (records only)`);
      }
      return check('prompt (AGENTS.md) current', false,
        `no install record and differs from the current prompt (${srcName} v${source.version}) — predates prompt versioning or hand-edited; compare, move what matters to .joserah/directives.md, then run: node tools/refresh-prompt.js ${root} --force`);
    },
  },

  {
    id: 'prompt-source-drift',
    remedies: [
      {
        key: '`prompt source drift` warn',
        text: "A developer's slip, not the owner's: the prompt text changed without its version line. Report it via `/joserah:feedback`; nothing to do in the workspace.",
      },
    ],
    // A developer's slip, not an owner's problem: the source text changed
    // but its version line did not, so no workspace will ever see it as
    // behind. Informational — the owner cannot fix it, but should not be
    // told everything is current when it is not.
    run({ prompt }) {
      const { source, st, srcName } = prompt;
      if (source && st.state === 'current' && !st.matchesSource) {
        return warn('prompt source drift',
          `${srcName} v${source.version} differs from the installed v${st.version} without a version bump — bump the prompt-version line in templates/AGENTS.md`);
      }
      return null;
    },
  },

  {
    id: 'local-verify-links',
    remedies: [
      {
        key: '`local verify-links.js current` FAIL',
        text: 'Copy **both** plugin files over the workspace\'s copies — `tools/verify-links.js` → `.joserah/tools/verify-links.js` and `tools/lib/untouchable.js` → `.joserah/tools/lib/untouchable.js` (the checker requires the library, so it only works if both travel) — then re-run doctor.',
      },
    ],
    // G1/K4-mech: the workspace's own copy of verify-links.js is written once at
    // scaffold time and never updated by anything after that. If it has drifted
    // from the plugin's copy, it can silently stop checking what it claims to —
    // which is exactly what happened before this check existed. This is name-
    // based directory matching (see the placeholder walk below), not a
    // substitute for the legacy-keys check above.
    //
    // Two files travel that way, not one: verify-links.js and the
    // lib/untouchable.js it requires, which scaffold.js copies next to it. Both
    // are checked here, under the one check name the doctor and update skills and
    // tests/doctor.test.js key off.
    run({ root, pluginDir, normalizeEol }) {
      const pairs = [
        ['verify-links.js', path.join(root, '.joserah', 'tools', 'verify-links.js'), path.join(pluginDir, 'verify-links.js')],
        ['lib/untouchable.js', path.join(root, '.joserah', 'tools', 'lib', 'untouchable.js'), path.join(pluginDir, 'lib', 'untouchable.js')],
      ];
      // A workspace with no .gitattributes of its own (pre-R18, or restored from
      // a backup taken before it) checks out under whatever the owner's global
      // core.autocrlf says. On Windows with autocrlf=true — the plugin's own
      // target platform — git rewrites the checkout to CRLF while this file's
      // canonical copy on disk stays LF, so a copy re-taken minutes ago still
      // differs byte-for-byte from the plugin's copy, on every such workspace, always.
      // That is a checkout convention, not evidence of staleness, so the
      // comparison runs through the shared normalizeEol above (R20) — same
      // helper, same reason, as the JOSERAH-ROLE.md check; a genuine content
      // difference still differs after normalising and still fails below.
      const problems = [];
      for (const [label, localPath, canonicalPath] of pairs) {
        if (!fs.existsSync(localPath)) { problems.push(`${label} missing`); continue; }
        if (normalizeEol(fs.readFileSync(localPath, 'utf8')) !== normalizeEol(fs.readFileSync(canonicalPath, 'utf8'))) {
          problems.push(`${label} stale`);
        }
      }
      return check('local verify-links.js current', problems.length === 0,
        problems.length
          ? `${problems.join(', ')} — re-copy tools/verify-links.js and tools/lib/untouchable.js from the plugin`
          : 'matches the plugin copy');
    },
  },

  {
    id: 'local-secret',
    remedies: [
      {
        key: '`local secret.js current` FAIL',
        text: 'Copy the plugin\'s `tools/secret.js` over `.joserah/tools/secret.js` — the vault tool the prompt calls by that path. It creates `keys/secrets.json` on its first `--set`; never read that file. Re-run doctor.',
      },
    ],
    // 0.12.0: the vault tool travels the same way as verify-links.js — copied
    // at scaffold time, compared here, re-copied by update on a FAIL.
    run({ root, pluginDir, normalizeEol }) {
      const local = path.join(root, '.joserah', 'tools', 'secret.js');
      if (!fs.existsSync(local)) return check('local secret.js current', false, 'missing — copy tools/secret.js from the plugin');
      const same = normalizeEol(fs.readFileSync(local, 'utf8')) === normalizeEol(fs.readFileSync(path.join(pluginDir, 'secret.js'), 'utf8'));
      if (!same) return check('local secret.js current', false, 'stale — re-copy tools/secret.js from the plugin');
      // 0.16.0: the Joserah Vault window it opens travels beside it (source: the memory template).
      const dialog = path.join(root, '.joserah', 'tools', 'lib', 'vault-dialog.js');
      const current = fs.existsSync(dialog) && normalizeEol(fs.readFileSync(dialog, 'utf8'))
        === normalizeEol(fs.readFileSync(path.join(pluginDir, '..', 'templates', 'memory', 'tools', 'lib', 'vault-dialog.js'), 'utf8'));
      return check('local secret.js current', current, current ? 'matches the plugin copy'
        : 'lib/vault-dialog.js missing or stale — copy templates/memory/tools/lib/vault-dialog.js to .joserah/tools/lib/');
    },
  },

  {
    id: 'vault-index',
    remedies: [
      {
        key: '`vault index current` warn',
        text: 'Run `node .joserah/tools/secret.js --index`; it rewrites `.joserah/vault-index.md` from the store, names only. If it says the store is not in the standard shape, run `/joserah:update` — the migration imports it. Doctor compares counts only and never reads a value.',
      },
    ],
    // 0.15.0: the index is the one vault file the assistant reads, so it has
    // to match the store. Names come from `secret.js --list`, never the file.
    run({ root, pluginDir }) {
      if (!fs.existsSync(path.join(root, 'keys', 'secrets.json'))) return null;
      const r = spawnSync(process.execPath, [path.join(pluginDir, 'secret.js'), '--list'], { cwd: root, encoding: 'utf8' });
      if (r.status !== 0) return warn('vault index current', 'the store could not be listed (not in the standard shape?) — /joserah:update imports it');
      const stored = r.stdout.split(/\r?\n/).filter(Boolean).length;
      const idxPath = path.join(root, '.joserah', 'vault-index.md');
      const listed = fs.existsSync(idxPath)
        ? fs.readFileSync(idxPath, 'utf8').split(/\r?\n/).filter((l) => l.startsWith('- ')).length : 0;
      if (listed === stored) return check('vault index current', true, `${stored} names`);
      return warn('vault index current', `the index lists ${listed} names, the vault holds ${stored} — run node .joserah/tools/secret.js --index`);
    },
  },

  {
    id: 'crew-definitions',
    remedies: [
      {
        key: '`crew definitions current` FAIL',
        text: '*missing* or *stale*: run `node "${CLAUDE_PLUGIN_ROOT}/tools/crew.js" <workspace>` — it rewrites the stamped definitions in `.claude/agents/` from config. *crew config*: the `crew` block in `.joserah/config.json` has a typo the line names; fix that key with the owner, then run `crew.js`. If `.claude/agents/` did not exist when the session started, a restart is needed once, told in one line.',
      },
      {
        key: '`crew definitions current` warn',
        text: 'A file the owner wrote sits under a crew role\'s name in `.claude/agents/`, so that role runs on the owner\'s file, not the generated one. Never overwrite it: say so in one line and let the owner rename or remove it, then run `crew.js`.',
      },
    ],
    // 0.18.0: the five agent definitions crew.js writes from config. The check
    // is crew.js --check's own function (generate with check: true), fed the
    // config this run already read — one comparison, not a second copy of it.
    // Crew off (`"crew": false`; the default is on since 2026-11-23): listed, ok, nothing to generate.
    run({ root, cfg }) {
      if (!cfg) return null;
      const { generate } = require('../crew');
      let results;
      try {
        results = generate(root, { check: true, cfg });
      } catch (e) {
        const what = e.message.replace(/^crew(?:\.(\w+))?: /, (m, role) => (role ? `${role}: ` : ''));
        return check('crew definitions current', false, `crew config: ${what}`);
      }
      if (results.every((r) => r.action === 'skipped-off')) return check('crew definitions current', true, 'the crew is off: nothing to generate');
      const drift = results.filter((r) => r.action === 'drift')
        .map((r) => `crew definition ${r.missing ? 'missing' : 'stale'}: ${r.role}`);
      if (drift.length) return check('crew definitions current', false, `${drift.join(', ')} — run crew.js`);
      const owners = results.filter((r) => r.action === 'kept-owner').map((r) => r.role);
      if (owners.length) return warn('crew definitions current', `the owner's own file under a crew role name: ${owners.join(', ')}`);
      // The main session's default model line (tools/lib/voice-model.js): a warning, not a failure; crew.js writes it.
      if (results.voice && results.voice.action === 'drift') return warn('crew definitions current', 'the main session\'s default model line is not in .claude/settings.json yet — run crew.js');
      return check('crew definitions current', true, `${results.length} definitions`);
    },
  },

  {
    id: 'placeholders',
    remedies: [
      { key: 'Unfilled placeholder', text: 'Ask for the value, then substitute it' },
    ],
    // The scan must ignore {{PLACEHOLDER}}-shaped text inside fenced/inline code —
    // plan and design docs legitimately *discuss* the templating mechanism (e.g.
    // a ```js block showing '{{OWNER_NAME}}': owner, or backticked
    // `{{OWNER_ROLE_LINE}}` in prose), and an owner cannot "fix" their own
    // documentation to clear a false alarm. stripCode below is duplicated from
    // verify-links.js rather than shared: scaffold.js copies verify-links.js into
    // every workspace with only lib/untouchable.js beside it, and the drift
    // check above compares both copies byte-for-byte against the plugin's — a
    // require() of any other shared helper would fail to resolve in every
    // workspace and break both the link check and the drift check.
    // The skip list is WALK_SKIP_NAMES from lib/untouchable.js, handed in on ctx
    // as the second argument because this walk runs in its own `node -e` process
    // and cannot require the library: bare directory names matched at ANY depth,
    // so a nested knowledge/projects/ stays out of the scan exactly as before.
    // Under `node -e <src> a b`, process.argv[1] is `a` and process.argv[2] is
    // `b`, so `root` keeps its place.
    run({ root, cfg, WALK_SKIP_NAMES }) {
      // The hidden-directory rule and the owner's `scope` travel as DATA for
      // the same reason the skip list does: this walk runs in its own
      // `node -e` process and cannot require the library. `rel` is tracked
      // through the recursion so scope can be decided on the first segment.
      const extra = JSON.stringify({
        hiddenKeep: HIDDEN_KEEP_NAMES, always: ALWAYS_IN_SCOPE, scope: scopeFrom(cfg),
      });
      const leftover = spawnSync('node', ['-e', `
  const fs=require('fs'),path=require('path');let hits=0;
  const SKIP=JSON.parse(process.argv[2]),X=JSON.parse(process.argv[3]);
  const inScope=(rel)=>{if(!Array.isArray(X.scope))return true;
    const f=rel.split('/')[0].toLowerCase();return X.always.includes(f)||X.scope.includes(f);};
  function stripCode(t){return t.replace(/\`\`\`[\\s\\S]*?\`\`\`/g,m=>m.replace(/[^\\n]/g,' ')).replace(/\`[^\`\\n]*\`/g,m=>' '.repeat(m.length));}
  (function walk(d,rel){for(const e of fs.readdirSync(d,{withFileTypes:true})){
    const r=rel?rel+'/'+e.name:e.name;
    if(!inScope(r))continue;
    if(e.isDirectory()){if(!SKIP.includes(e.name)&&!(e.name.length>1&&e.name[0]==='.'&&!X.hiddenKeep.includes(e.name)))walk(path.join(d,e.name),r);}
    else if(e.name.endsWith('.md')&&/{{[A-Z_]+}}/.test(stripCode(fs.readFileSync(path.join(d,e.name),'utf8'))))hits++;}})(process.argv[1],'');
  console.log(hits);`, root, JSON.stringify(WALK_SKIP_NAMES), extra], { encoding: 'utf8' });
      return check('no unfilled {{placeholders}}', leftover.stdout.trim() === '0', `${leftover.stdout.trim()} file(s)`);
    },
  },

  {
    id: 'shared-memories',
    remedies: [
      {
        key: '`shared memory <name>` warn',
        text: 'The workspace names a shared memory (`shared` in config.json) that is missing or unhealthy. Missing: ask the owner for the repository link and run `node "${CLAUDE_PLUGIN_ROOT}/tools/scaffold.js" --join-memory <url> --target <workspace>` after removing the stale entry, or remove the entry on their yes. Unhealthy: run doctor on the memory\'s own path and act on what it says there.',
      },
    ],
    // 0.14.0: each memory is its own repository under .joserah/shared/; the
    // workspace checks only that the ones it names are there and healthy.
    run({ root, cfg }) {
      return require('./memory').sharedChecks(root, cfg);
    },
  },

  {
    id: 'links',
    remedies: [
      { key: 'Broken link', text: 'Find the moved target and repoint the link' },
    ],
    // M3/K4-mech: run the plugin's own copy, never the workspace's — a stale or
    // missing workspace copy must never blind this check or get blamed for
    // broken links it never looked for.
    run({ root, pluginDir }) {
      const links = spawnSync('node', [path.join(pluginDir, 'verify-links.js'), root], { encoding: 'utf8' });
      const out = (links.stdout || '').trim();
      if (links.status === 0) return check('internal links resolve', true, out.split('\n')[0]);
      // 2026-10-01: projects/ is never tracked, so on a machine the workspace
      // was restored to, a note's link into it is legitimately dead. Those
      // breaks are a warn; a break to anything else fails as before. Done here
      // by parsing the checker's output because verify-links.js is copied into
      // every workspace and doctor fails a workspace whose copy differs.
      const rows = out.split(/\r?\n/).filter((l) => /^ {2}\S/.test(l));
      if (!/^BROKEN LINKS/.test(out) || !rows.length) {
        return check('internal links resolve', false, out.split('\n')[0]);
      }
      const projectsDir = path.resolve(root, 'projects');
      let soft = 0;
      for (const row of rows) {
        const m = row.trim().match(/^(.+?):\d+ → (.+)$/);
        if (!m || /^\[\[/.test(m[2]) || /\(backslash separators/.test(m[2])) continue;
        let t = m[2].trim().replace(/^<|>$/g, '').split('#')[0];
        try { t = decodeURIComponent(t); } catch { /* literal % — use the raw text */ }
        if (!t) continue;
        const rel = path.relative(projectsDir, path.resolve(root, path.dirname(m[1]), t));
        if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) soft++;
      }
      const hard = rows.length - soft;
      if (hard > 0) return check('internal links resolve', false, `BROKEN LINKS (${hard}):`);
      return warn('internal links resolve',
        `${soft} link(s) into projects/ point at folders absent on this machine — projects are never tracked, so this is expected after a restore`);
    },
  },

  {
    id: 'claims',
    remedies: [
      {
        key: '`typed claims consistent` FAIL',
        text: 'Open the named file and line. A measurement gets its `condition:` (hardware, engine, settings, date); a struck line gets `superseded:` naming its successor; a calculation beside a measurement of the same subject is struck and pointed at it. Re-run doctor.',
      },
    ],
    // Typed claims (design 2026-09-12): a measurement without its conditions is
    // the exact record shape that produced a wrong answer to the owner, so it is
    // a failure, not a warning. check-claims.js prints its own summary line last.
    run({ root, pluginDir }) {
      const claims = spawnSync(process.execPath, [path.join(pluginDir, 'check-claims.js'), root], { encoding: 'utf8' });
      const lines = (claims.stdout || '').trim().split('\n').filter(Boolean);
      return check('typed claims consistent', claims.status === 0,
        claims.status === 0 ? (lines[lines.length - 1] || '') : (lines[0] || (claims.stderr || '').trim()));
    },
  },

  {
    id: 'migrations-pending',
    remedies: [
      {
        key: '`structure migrations applied` warn',
        text: "The plugin ships one note per release that changes what a workspace should look like, in its own `docs/migrations/`. Read every note newer than `migratedTo` in config.json, oldest first, and do what each one says — some steps are a tool, some are the owner's decision — then stamp `migratedTo` at the installed version. `/joserah:update` step 3b walks this.",
      },
    ],
    // `update` moves the shell and `migrate.js` does only what someone wrote
    // code for. A release that changes what a workspace should LOOK like has
    // nowhere to say so — which is how a workspace sits releases behind on
    // layout while every check passes. The notes are that missing sentence;
    // this is the only thing that notices they were never read.
    run({ cfg, pluginDir }) {
      const dir = path.join(pluginDir, '..', 'docs', 'migrations');
      if (!fs.existsSync(dir)) return null;
      // A note newer than the installed plugin is staged for a release that has
      // not shipped (written before its version bump): the code it describes is
      // not installed, and update stamps `migratedTo` at the installed version,
      // so asking for it now would leave it pending forever. It counts from the
      // release that ships it.
      let installed = null;
      try {
        installed = JSON.parse(fs.readFileSync(path.join(pluginDir, '..', '.claude-plugin', 'plugin.json'), 'utf8')).version;
      } catch { /* unknown: every note counts */ }
      const notes = fs.readdirSync(dir).filter((f) => /^\d+\.\d+\.\d+\.md$/.test(f)).map((f) => f.slice(0, -3))
        .filter((v) => !installed || versionAtLeast(installed, v));
      if (!notes.length) return null;
      // No `migratedTo` yet: fall back to the version that created the
      // workspace, so a workspace scaffolded by this very release is not told
      // to catch up on notes that describe how it was already built.
      const from = (cfg && (cfg.migratedTo || cfg.createdByPluginVersion)) || null;
      if (!from) {
        return warn('structure migrations applied',
          `${notes.length} note(s) exist and config.json records no version to compare them against`);
      }
      const pending = notes.filter((v) => !versionAtLeast(from, v)).sort();
      if (!pending.length) return null;
      return warn('structure migrations applied', `${pending.length} newer than ${from}: ${pending.join(', ')}`);
    },
  },

  {
    id: 'sweep-due',
    remedies: [
      {
        key: '`knowledge sweep` warn',
        text: 'Run `/joserah:sweep`. Nothing is broken — the content is behind the format: `update` deliberately never reads prose, so numbers stay as sentences until a sweep turns them into claims. A regular sweep reads only what changed since the last one and is small; a long-deferred first one is not.',
      },
    ],
    // The one check whose subject is the notes themselves rather than the
    // scaffolding around them. Measured from the last sweep, or — when there
    // has never been one — from the day the workspace was created, so a
    // workspace made this morning is not nagged. 0.15.1: due after a week or
    // five journal days (hooks/lib/workspace.js, shared with the briefing).
    run({ root, cfg }) {
      const s = require('../../hooks/lib/workspace').sweepDue(root, cfg);
      if (!s) return null;
      if (s.invalid) return warn('knowledge sweep', `config.json records "${s.invalid}", which is not a date`);
      if (!s.due) return null;
      return warn('knowledge sweep', s.never
        ? `never swept — ${s.days} days and ${s.journalDays} journal days of notes have never been read for claims`
        : `${s.days} days since the last one, ${s.journalDays} journal days since it`);
    },
  },

  {
    id: 'bash-for-hooks',
    remedies: [],
    // G3/I12: the plugin's hooks are declared with shell:"bash". On Windows that
    // silently never fires without Git for Windows on PATH — the single most
    // common Windows failure mode, and nothing else in this tool would ever
    // surface it.
    run() {
      if (process.platform !== 'win32') return null;
      const bash = spawnSync('bash', ['--version'], { encoding: 'utf8' });
      return check('bash available for hooks', bash.status === 0,
        bash.status === 0 ? (bash.stdout.split('\n')[0] || '').trim()
          : 'not found — the plugin\'s hooks are declared with shell:"bash" and will NEVER fire; install Git for Windows');
    },
  },

  {
    id: 'project-backups',
    remedies: [
      {
        key: '`projects/<Owner>/<Project>` warn (no repository of its own / no remote / N commit(s) not pushed)',
        text: 'Not something doctor can fix by itself — it means no copy of that work exists anywhere else, or its history is incomplete everywhere but this machine. Say so plainly and ask the owner whether to `git init`, add a remote, or push, from inside that project\'s own directory — never proceed as if the workspace were fully backed up while one of these is open.',
      },
    ],
    // P3-3 + P0-1: audit every projects/{Owner}/{Project} (or projects/{Owner}
    // with no second level) directory for whether it is actually backed up
    // anywhere. This is the check the backup skill (Task 7) points owners at
    // instead of duplicating: `git -C <dir> remote get-url origin` answers for
    // the nearest ANCESTOR repository when <dir> is not a repository of its own,
    // which once made the backup manifest claim a project was backed up by the
    // workspace's own remote when no copy of that project's work existed
    // anywhere else. `rev-parse --show-toplevel` is the guard: only when it
    // prints <dir> itself is any other git command run there trustworthy.
    // (gitIn is at the top of this file, beside the other shared helpers.)
    run({ root }) {
      // Shared with secret-scan.js and measure-stage.js — see its comment for why
      // the drive-letter case matters here.
      const { sameRepoPath } = require('./git-root');
      const projectsDir = path.join(root, 'projects');
      const gitOk = spawnSync('git', ['--version'], { encoding: 'utf8' }).status === 0;
      const out = [];
      if (gitOk && fs.existsSync(projectsDir)) {
        const level1 = fs.readdirSync(projectsDir, { withFileTypes: true }).filter((e) => e.isDirectory());
        for (const owner of level1) {
          const ownerDir = path.join(projectsDir, owner.name);
          // A project can sit directly at projects/<Name> as a repo in its own
          // right — its working tree already contains a `.git` directory, so it
          // never has zero subdirectories, and treating its subdirectories as
          // candidates would audit a repo's own internals (`.git`, `docs/`, ...) as
          // if they were separate unbacked projects while never checking the repo
          // itself. So: only descend into the Owner/Project layout when the owner
          // directory is NOT itself a repository of its own.
          const ownerTop = gitIn(ownerDir, ['rev-parse', '--show-toplevel']);
          const ownerIsRepo = ownerTop !== null && sameRepoPath(ownerTop, ownerDir);
          let candidates;
          if (ownerIsRepo) {
            candidates = [ownerDir];
          } else {
            const entries = fs.readdirSync(ownerDir, { withFileTypes: true }).filter((e) => e.isDirectory());
            candidates = entries.length ? entries.map((e) => path.join(ownerDir, e.name)) : [ownerDir];
          }
          for (const dir of candidates) {
            const rel = path.relative(root, dir).split(path.sep).join('/');
            // A directory is a repository of its own ONLY if git names it as its own
            // toplevel. Anything else means git is answering for an ancestor — the
            // exact lie the backup manifest once told (P0-1).
            const top = gitIn(dir, ['rev-parse', '--show-toplevel']);
            const isOwnRepo = top !== null && sameRepoPath(top, dir);
            if (!isOwnRepo) { out.push(warn(`${rel}`, 'no repository of its own — no copy of this work exists anywhere else')); continue; }
            const remote = gitIn(dir, ['remote', 'get-url', 'origin']);
            if (!remote) { out.push(warn(`${rel}`, 'repository with no remote — history exists only on this machine')); continue; }
            const unpushed = gitIn(dir, ['log', '--branches', '--not', '--remotes', '--oneline']);
            if (unpushed) out.push(warn(`${rel}`, `${unpushed.split('\n').length} commit(s) not pushed to ${remote}`));
          }
        }
      }
      return out;
    },
  },

  {
    id: 'marketplace-clone-diverged',
    remedies: [
      {
        key: '`marketplace clone diverged from its remote` warn',
        text: "The plugin's own repository had its history rewritten and force-pushed, so this machine's marketplace clone can no longer fast-forward: the `git pull --ff-only` that refreshes it fails every time and the owner silently stops receiving updates. Say so plainly, then offer to repair the clone (it discards any local change there, so say that too), or removing and re-adding the marketplace in Claude Code.",
      },
    ],
    // A force-push upstream leaves `pull --ff-only` refusing forever, and
    // nothing else in this tool would ever say so — the owner just stops
    // getting updates. What this CANNOT do offline: after a force-push the
    // clone's own origin/* refs are stale too, so the divergence is invisible
    // until something fetches. So this fetches — with a short timeout, and
    // failing open in every direction: no git, no clone, no upstream, no
    // network, a timeout or any other error prints nothing at all. Doctor must
    // never fail, hang, or invent a finding because the network was down.
    // The clone is the one Claude Code recorded (prompt.js reads
    // known_marketplaces.json under CLAUDE_CONFIG_DIR) — not a guessed path.
    run() {
      const { marketplaceCloneDir } = require('./prompt');
      const { sameRepoPath } = require('./git-root');
      const clone = marketplaceCloneDir();
      if (!clone || !fs.existsSync(clone)) return [];
      // Same P0-1 guard as project-backups: `git -C <dir>` answers for the
      // nearest ANCESTOR repo when <dir> is not one itself.
      const top = gitIn(clone, ['rev-parse', '--show-toplevel']);
      if (top === null || !sameRepoPath(top, clone)) return [];
      const git = (argv) => spawnSync('git', ['-C', clone, ...argv], { encoding: 'utf8', timeout: FETCH_TIMEOUT_MS });
      const upstream = git(['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}']);
      if (upstream.status !== 0) return [];
      const ref = upstream.stdout.trim();
      if (git(['fetch', '--quiet']).status !== 0) return [];
      // Exactly the question `pull --ff-only` asks. Exit 1 means "not an
      // ancestor" — diverged; 0 means fine; anything else is an error and is
      // not a finding.
      if (git(['merge-base', '--is-ancestor', 'HEAD', ref]).status !== 1) return [];
      return [warn('marketplace clone diverged from its remote',
        `${clone} can no longer fast-forward from ${ref} — its history was rewritten upstream, so the pull that refreshes it fails and no plugin updates arrive; run: git -C ${clone} fetch origin && git -C ${clone} reset --hard origin/main (discards local changes there), or remove and re-add the marketplace in Claude Code`)];
    },
  },
];

module.exports = { CHECKS };
