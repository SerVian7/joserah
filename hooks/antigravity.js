#!/usr/bin/env node
/**
 * Antigravity native hook adapter for Joserah (strict camelCase protojson).
 *
 * Antigravity launches hooks with OS CWD = <plugin_root> and passes the
 * session's workspace directory in stdin (`cwd` / `workspacePaths[0]`).
 * Translates SessionStart, PreInvocation, PreToolUse, and PostToolUse into
 * existing Joserah helpers and scripts with zero changes to Claude Code hooks.
 */
'use strict';
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const { findWorkspace, readConfig } = require('./lib/workspace');
const { AGENT_OVERLAY_MARKER, carriesRules } = require('./lib/standing-context');
const { identityLines, principlesDigestBlock } = require('./lib/brief-parts');
const { resolveAntigravityCrew } = require('../tools/lib/crew-config');
const { hostPathsFor, defaultTrustFor } = require('../tools/lib/permission-deny');
const jobsCheck = require('../tools/jobs-check');

const EVENT = process.argv[2] || '';
const PLUGIN_ROOT = path.resolve(process.env.PLUGIN_ROOT || path.join(__dirname, '..'));

const outJson = (obj) => process.stdout.write(JSON.stringify(obj));

function readStdin(idleMs = 200) {
  return new Promise((resolve) => {
    let raw = '';
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(raw);
    };
    let timer = setTimeout(finish, idleMs);
    const arm = () => {
      clearTimeout(timer);
      timer = setTimeout(finish, idleMs);
    };
    try {
      process.stdin.setEncoding('utf8');
      process.stdin.on('data', (chunk) => { raw += chunk; arm(); });
      process.stdin.on('end', finish);
      process.stdin.on('error', finish);
      process.stdin.resume();
    } catch {
      finish();
    }
  });
}

function readText(p) {
  try { return fs.readFileSync(p, 'utf8'); } catch { return ''; }
}

function safeConvId(raw) {
  const s = String(raw || 'default').replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 80);
  return s || 'default';
}

function statePaths(convId) {
  const dir = process.env.JOSERAH_STATE_DIR || os.tmpdir();
  const id = safeConvId(convId);
  return {
    dir,
    queue: path.join(dir, `joserah-agy-queue-${id}.json`),
    stamp: path.join(dir, `joserah-agy-turn-${id}.stamp`),
  };
}

function enqueueNotice(queueFile, notice) {
  if (!notice || !String(notice).trim()) return;
  try {
    fs.mkdirSync(path.dirname(queueFile), { recursive: true });
    let items = [];
    try {
      const parsed = JSON.parse(fs.readFileSync(queueFile, 'utf8'));
      if (Array.isArray(parsed)) items = parsed;
    } catch { /* no queue yet */ }
    items.push(String(notice).trim());
    fs.writeFileSync(queueFile, JSON.stringify(items), 'utf8');
  } catch { /* best-effort */ }
}

function flushQueue(queueFile) {
  try {
    if (!fs.existsSync(queueFile)) return [];
    const raw = fs.readFileSync(queueFile, 'utf8');
    fs.rmSync(queueFile, { force: true });
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x) => typeof x === 'string' && x.trim()) : [];
  } catch {
    try { fs.rmSync(queueFile, { force: true }); } catch { /* ignore */ }
    return [];
  }
}

function spawnHook(relPath, { cwd, input = '', allowPlain = false } = {}) {
  try {
    const script = path.join(PLUGIN_ROOT, ...relPath.split('/'));
    const r = spawnSync(process.execPath, [script], {
      cwd,
      input,
      encoding: 'utf8',
      timeout: 15000,
      env: { ...process.env, CLAUDE_PLUGIN_ROOT: PLUGIN_ROOT, PLUGIN_ROOT },
    });
    const out = String(r.stdout || '').trim();
    if (!out) return '';
    try {
      const parsed = JSON.parse(out);
      const ctx = parsed && parsed.hookSpecificOutput && parsed.hookSpecificOutput.additionalContext;
      return typeof ctx === 'string' ? ctx.trim() : '';
    } catch {
      return allowPlain ? out : '';
    }
  } catch {
    return '';
  }
}

function isInside(targetPath, parentPath) {
  const rel = path.relative(path.resolve(parentPath), path.resolve(targetPath));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function crewWorkflowBlock(root, cfg, convId) {
  let resolved;
  try {
    resolved = resolveAntigravityCrew(cfg);
  } catch (e) {
    return `\n## Antigravity Crew Standing Workflow\n[config error] ${e.message}`;
  }
  if (!resolved.enabled) return '';
  const r = resolved.roles;
  const voiceId = convId || '(current)';
  return [
    '',
    '## Antigravity Crew Standing Workflow',
    `- Plugin root: \`${PLUGIN_ROOT}\``,
    `- Workspace root: \`${root}\``,
    `- Voice Conversation ID: \`${voiceId}\``,
    `- Configured Gemini models (\`antigravityCrew\`): \`lead\`: ${r.lead.model} | \`architect\`: ${r.architect.model} | \`builder\`: ${r.builder.model} | \`scout\`: ${r.scout.model} | \`sentry\`: ${r.sentry.model} (Claude/Haiku models are forbidden in Antigravity).`,
    '',
    'Standing Voice -> Lead -> Crew procedure:',
    `1. Remarks, questions, and thoughts aloud get words only (P1). On the **first explicit work order** of this session, write \`.joserah/desk/jobs/<slug>.json\` (\`state: "run"\`), call \`define_subagent({ Name: "lead", Description: "Joserah Crew Lead", SystemPrompt: "...", EnableWriteTools: true, EnableSubagentTools: true, EnableMCPTools: false })\` once (\`define_subagent\` has **no** \`Model\` parameter, and \`EnableWriteTools: true\` is required because it defaults to \`false\`). Instruct Lead in \`SystemPrompt\` to read \`${PLUGIN_ROOT}/templates/crew/lead.md\` and \`${PLUGIN_ROOT}/skills/orchestrate/SKILL.md\` once and initialize its Ledger via \`node "${PLUGIN_ROOT}/tools/ledger.js" init "${root}" --session "${voiceId}" --agent "<leadConversationId>"\`. Then launch Lead via \`invoke_subagent({ TypeName: "lead", Role: "Joserah Crew Lead", Model: "${r.lead.model}", Prompt: "..." })\`, passing Voice's Conversation ID (\`${voiceId}\`) as \`send_message\` Recipient and the owner's verbatim words.`,
    '2. Reuse the same Lead via `send_message` for every subsequent work order or correction in this conversation (one Lead per conversation).',
    `3. Lead defines standard workers (\`scout\`, \`architect\`, \`builder\`, \`sentry\`) via \`define_subagent({ Name: "<role>", Description: "...", SystemPrompt: "...", EnableWriteTools: true, EnableSubagentTools: false, EnableMCPTools: false })\` — **except** a dedicated \`pilot\` screen/KVM subagent (\`Name: "pilot"\`), which sets \`EnableMCPTools: true\` so only Voice and \`pilot\` carry \`glkvm\`/\`screen\` MCP tools — and launches each via \`invoke_subagent({ TypeName: "<role>", Role: "<2-5 word role>", Model: "<roleModel>", Prompt: "<4-part brief>" })\` using their configured \`antigravityCrew\` Gemini models (\`pilot\` uses ${r.scout.model} or ${r.builder.model}; never \`claude-*\`, never \`haiku\`), enforcing the 8 non-overlapping stages (Questions -> Research -> Plan -> Design -> Code plan -> Code -> Trial -> Release) with Lead's Ledger-recorded approvals between every stage, \`.progress\` step timestamps, report written before \`send_message\`, and Distill.`,
    '4. When Lead reports `done · ...`, overwrite `.joserah/desk/jobs/<slug>.json` with `state: "done"` and the report link (PostToolUse fills `finished` and appends `## Done today` in today\'s journal).',
  ].join('\n');
}

function handleSessionStart(root, sessionCwd, input) {
  const cfg = readConfig(root) || {};
  const standing = [];

  const roleBody = readText(path.join(root, 'JOSERAH-ROLE.md')).replace(/\r\n/g, '\n').trim();
  if (roleBody) standing.push(`## Your role in this workspace (JOSERAH-ROLE.md)\n${roleBody}`);

  standing.push(['## This workspace', ...identityLines(cfg, false)].join('\n'));

  const workflow = crewWorkflowBlock(root, cfg, input.conversationId);
  if (workflow) standing.push(workflow.trim());

  const agentRaw = readText(path.join(root, '.joserah', 'agent.md')).replace(/\r\n/g, '\n');
  const overlayAt = agentRaw.lastIndexOf(AGENT_OVERLAY_MARKER);
  if (overlayAt !== -1) {
    const overlayBody = agentRaw.slice(overlayAt + AGENT_OVERLAY_MARKER.length).trim();
    if (overlayBody) standing.push(`## This assistant\n${overlayBody}`);
  }

  const directivesBody = readText(path.join(root, '.joserah', 'directives.md')).replace(/\r\n/g, '\n').trim();
  if (directivesBody && carriesRules(directivesBody)) {
    standing.push(`## Standing rules for this workspace (.joserah/directives.md)\n${directivesBody}`);
  }

  const digest = principlesDigestBlock(root).trim();
  if (digest) standing.push(digest);

  const messages = [];
  if (standing.length) messages.push(standing.join('\n\n'));

  const brief = spawnHook('hooks/session-brief.js', { cwd: sessionCwd });
  if (brief) messages.push(brief);

  const connect = spawnHook('hooks/connect-unread.js', {
    cwd: sessionCwd,
    input: JSON.stringify({ hook_event_name: 'SessionStart' }),
    allowPlain: true,
  });
  if (connect) messages.push(connect);

  if (!messages.length) return {};
  return { injectSteps: messages.map((m) => ({ systemMessage: { systemMessage: m } })) };
}

function stripSystemMessages(text) {
  return String(text || '')
    .replace(/<SYSTEM_MESSAGE>[\s\S]*?<\/SYSTEM_MESSAGE>/gi, ' ')
    .replace(/<SYSTEM_MESSAGE>[\s\S]*$/i, ' ')
    .replace(/The following is a <SYSTEM_MESSAGE> not actually sent by the user[^\n]*/gi, ' ')
    .trim();
}

function handlePreInvocation(root, sessionCwd, input) {
  const { dir, queue, stamp } = statePaths(input.conversationId);
  const messages = flushQueue(queue);

  if (Number(input.invocationNum) === 0) {
    const key = crypto
      .createHash('sha1')
      .update(`${input.conversationId || ''}|${input.initialNumSteps ?? ''}|${input.lastUserInput || ''}`)
      .digest('hex');
    let seen = false;
    try { seen = fs.readFileSync(stamp, 'utf8').trim() === key; } catch { /* unseen */ }
    if (!seen) {
      try {
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(stamp, key, 'utf8');
      } catch { /* best-effort */ }
      const cleanPrompt = stripSystemMessages(input.lastUserInput);
      const ups = spawnHook('hooks/user-prompt-submit.js', {
        cwd: sessionCwd,
        input: JSON.stringify({ prompt: cleanPrompt, session_id: input.conversationId || '' }),
      });
      if (ups) messages.push(ups);

      const connect = spawnHook('hooks/connect-unread.js', {
        cwd: sessionCwd,
        input: JSON.stringify({ hook_event_name: 'UserPromptSubmit' }),
        allowPlain: true,
      });
      if (connect) messages.push(connect);
    }
  }

  if (!messages.length) return {};
  return {
    injectSteps: messages.map((m) => ({ systemMessage: { systemMessage: m } })),
    terminationBehavior: '',
  };
}

const PRIVATE_PATH_RE = /\.joserah[\\/](personal|conversations)[\\/]private(?:[\\/]|$|[\s"'`;&|)])/i;
const KEYS_AGENTS_MD_RE = /keys[\\/]+AGENTS\.md\b/gi;
const REL_KEYS_FILE_RE = /(?:^|[\s"'=])(?:\.[\\/])?keys[\\/]+[A-Za-z0-9._*?[\]-]/i;
const REL_KEYS_DIR_RE = /(?:^|[\s"'=])(?:\.[\\/])?keys(?:[\\/]|(?=\s|$|["']))/i;
const REL_KEYS_SECRETS_RE = /(?:^|[\s"'=])(?:\.[\\/])?keys[\\/]+secrets\.json\b/i;
const FS_KEYS_VERB_RE = /^\s*(?:sudo\s+)?(?:ls|dir|find|tree|rm|cp|mv|tar|zip|rsync|chmod|chown)\b/i;
const SEGMENT_SPLIT_RE = /(?:&&|\|\||[;|\n&`]|(?:\$\())/;
const ALLOWED_KEYS_SEG_RE = /^\s*node\s+["']?[^\s"']*secret\.js["']?\s+--import\s+|^\s*node\s+["']?[^\s"']*secret-scan\.js["']?(?:\s|$)/;
const GUEST_CMD_RE = /^\s*(?:sudo\s+)?(?:shutdown|reboot|halt|poweroff|taskkill|kill|pkill|killall|systemctl|service|sc|docker|podman|docker-compose|apt|apt-get|choco|winget|powershell|pwsh|cmd|wmic)(?:\.exe)?(?:\s|$)|^\s*(?:sudo\s+)?(?:npm\s+install\s+-g|pip3?\s+install)(?:\s|$)/i;

function escapeReg(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function workspaceKeysRegexes(root) {
  const normRoot = path.resolve(root || '').replace(/[\\/]+$/, '');
  if (!normRoot) return { file: null, dir: null, secrets: null };
  const rootAlt = escapeReg(normRoot).replace(/(?:\\\\|\/)/g, '[\\\\/]');
  return {
    file: new RegExp(`(?:^|[\\s"'=])${rootAlt}[\\\\/]keys[\\\\/]+[A-Za-z0-9._*?\\[\\]-]`, 'i'),
    dir: new RegExp(`(?:^|[\\s"'=])${rootAlt}[\\\\/]keys(?:[\\\\/]|(?=\\s|$|["']))`, 'i'),
    secrets: new RegExp(`(?:^|[\\s"'=])${rootAlt}[\\\\/]keys[\\\\/]+secrets\\.json\\b`, 'i'),
  };
}

function mentionsWorkspaceKeys(strippedSeg, root) {
  if (REL_KEYS_FILE_RE.test(strippedSeg)) return true;
  const { file, dir } = workspaceKeysRegexes(root);
  if (file && file.test(strippedSeg)) return true;
  if (FS_KEYS_VERB_RE.test(strippedSeg)) {
    if (REL_KEYS_DIR_RE.test(strippedSeg)) return true;
    if (dir && dir.test(strippedSeg)) return true;
  }
  return false;
}

function mentionsWorkspaceSecrets(seg, root) {
  if (REL_KEYS_SECRETS_RE.test(seg)) return true;
  const { secrets } = workspaceKeysRegexes(root);
  return Boolean(secrets && secrets.test(seg));
}

function handlePreToolUse(root, sessionCwd, input) {
  const toolName = (input.toolCall && input.toolCall.name) || '';
  const args = (input.toolCall && input.toolCall.args) || {};
  const cfg = readConfig(root) || {};
  const trust = cfg.trust || defaultTrustFor(cfg.kind);
  const hostPaths = hostPathsFor(cfg, root);

  if (toolName === 'read_file' || toolName === 'write_file' || toolName === 'edit_file') {
    const rawPath = String(args.Path || '');
    if (!rawPath) return { decision: 'allow' };
    const target = path.resolve(sessionCwd, rawPath);
    const keysDir = path.join(root, 'keys');
    const keysAgents = path.resolve(keysDir, 'AGENTS.md');
    if (isInside(target, keysDir)) {
      if (toolName === 'read_file' && path.resolve(target) === keysAgents) {
        return { decision: 'allow' };
      }
      return { decision: 'deny', reason: '[vault] Access to keys/ is blocked (only read_file on keys/AGENTS.md is allowed).' };
    }
    if (isInside(target, path.join(root, '.joserah', 'personal', 'private')) ||
        isInside(target, path.join(root, '.joserah', 'conversations', 'private'))) {
      return { decision: 'deny', reason: '[privacy] Access to private workspace directories is blocked.' };
    }
    if (trust === 'guest') {
      if (!isInside(target, root) || hostPaths.some((hp) => isInside(target, hp))) {
        return { decision: 'deny', reason: '[guest] Access outside this guest workspace is blocked.' };
      }
    }
    return { decision: 'allow' };
  }

  if (toolName === 'run_command') {
    const cmd = String(args.CommandLine || '');
    const bareVault = [...cmd.matchAll(/\bnode\s+["']?[^\s"']*secret\.js["']?\s+(?!--)\S/g)]
      .some((m) => !/\$\(\s*$/.test(cmd.slice(0, m.index)));
    if (bareVault) {
      return {
        decision: 'deny',
        reason: '[vault] Do not look at the value. Call `node .joserah/tools/secret.js <name>` only inside $(...) of the command that uses it; `--list` shows the names.',
      };
    }
    if (PRIVATE_PATH_RE.test(cmd)) {
      return { decision: 'deny', reason: '[privacy] Shell access to private workspace directories is blocked.' };
    }
    const segments = cmd.split(SEGMENT_SPLIT_RE);
    for (const rawSeg of segments) {
      const seg = rawSeg.replace(/^\s*(?:[A-Za-z_][A-Za-z0-9_]*=\S+\s+)*/, '');
      const stripped = seg.replace(KEYS_AGENTS_MD_RE, '');
      if (mentionsWorkspaceKeys(stripped, root)) {
        const directSecrets = mentionsWorkspaceSecrets(seg, root);
        if (directSecrets || !ALLOWED_KEYS_SEG_RE.test(seg)) {
          return {
            decision: 'deny',
            reason: '[vault] Direct shell access to keys/ is blocked. Only `node .joserah/tools/secret.js --import ...` or `secret-scan.js` may touch keys/ (never keys/secrets.json directly).',
          };
        }
      }
      if (trust === 'guest' && GUEST_CMD_RE.test(seg)) {
        return { decision: 'deny', reason: '[guest] Machine-control command is blocked in a guest workspace.' };
      }
    }
    return { decision: 'allow' };
  }

  return { decision: 'allow' };
}

function handlePostToolUse(root, sessionCwd, input) {
  if (input.error) return {};
  const toolName = (input.toolCall && input.toolCall.name) || '';
  const args = (input.toolCall && input.toolCall.args) || {};
  const { queue } = statePaths(input.conversationId);
  const cfg = readConfig(root) || {};

  if ((toolName === 'write_file' || toolName === 'edit_file') && args.Path && cfg.dailyTracker !== false) {
    try {
      const absPath = path.resolve(sessionCwd, String(args.Path));
      const r = jobsCheck.afterWrite(root, absPath, new Date());
      if (r && r.errors && r.errors.length) {
        enqueueNotice(queue, `[jobs] ${path.basename(absPath)}: ${r.errors.join('; ')}`);
      }
    } catch { /* best-effort */ }
  } else if (toolName === 'run_command' && args.CommandLine) {
    const notice = spawnHook('hooks/post-tool-use.js', {
      cwd: sessionCwd,
      input: JSON.stringify({
        tool_input: { command: String(args.CommandLine) },
        cwd: sessionCwd,
        session_id: input.conversationId || '',
      }),
    });
    if (notice) enqueueNotice(queue, notice);
  }

  return {};
}

(async () => {
  try {
    const raw = await readStdin();
    let input = {};
    if (raw && raw.trim()) {
      try { input = JSON.parse(raw) || {}; } catch { input = {}; }
    }
    const sessionCwd = path.resolve(
      input.cwd || (Array.isArray(input.workspacePaths) && input.workspacePaths[0]) || process.cwd()
    );
    const root = findWorkspace(sessionCwd);
    if (!root) {
      outJson({});
      return;
    }
    let result = {};
    if (EVENT === 'SessionStart') result = handleSessionStart(root, sessionCwd, input);
    else if (EVENT === 'PreInvocation') result = handlePreInvocation(root, sessionCwd, input);
    else if (EVENT === 'PreToolUse') result = handlePreToolUse(root, sessionCwd, input);
    else if (EVENT === 'PostToolUse') result = handlePostToolUse(root, sessionCwd, input);
    outJson(result);
  } catch {
    outJson({});
  }
})();
