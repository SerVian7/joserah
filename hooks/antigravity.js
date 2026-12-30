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
const { fileURLToPath } = require('url');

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
    session: path.join(dir, `joserah-agy-session-${id}.stamp`),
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

const AGY_RULE_BYTE_CAP = 24000;
const AGY_SAFE_RULE_BYTES = 22000;
const AGY_DIRECTIVES_TAIL_OFFSET_BYTES = 18000;

function ruleFileIsAlwaysActive(filePath, content) {
  if (path.basename(filePath).toUpperCase() === 'GEMINI.MD') return true;
  const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(content);
  if (!fm) return true;
  const trig = /^trigger\s*:\s*(.+)$/im.exec(fm[1]);
  if (!trig) return true;
  const val = trig[1].trim().replace(/^['"]|['"]$/g, '').toLowerCase();
  return val === 'always_on';
}

function layersViaAntigravityRules(root) {
  const found = { role: false, directives: false, principles: false };
  const candidates = [path.join(root, 'GEMINI.md')];
  const rulesDir = path.join(root, '.agents', 'rules');
  try {
    for (const entry of fs.readdirSync(rulesDir, { withFileTypes: true })) {
      if (entry.isFile() && /\.md$/i.test(entry.name)) {
        candidates.push(path.join(rulesDir, entry.name));
      }
    }
  } catch { /* no .agents/rules directory */ }

  const roleTarget = path.resolve(root, 'JOSERAH-ROLE.md');
  const directivesTarget = path.resolve(root, '.joserah', 'directives.md');
  const principlesTarget = path.resolve(root, '.joserah', 'principles.md');

  for (const ruleFile of candidates) {
    let content;
    try { content = fs.readFileSync(ruleFile, 'utf8'); } catch { continue; }
    if (!ruleFileIsAlwaysActive(ruleFile, content)) continue;
    const baseDir = path.dirname(ruleFile);
    const refs = [];
    for (const m of content.matchAll(/@\[[^\]]*\]\(([^)]+)\)/g)) refs.push(m[1]);
    for (const m of content.matchAll(/^@(?:\.\/)?(\S+)\s*$/gm)) refs.push(m[1]);
    for (const rawRef of refs) {
      const ref = rawRef.trim().replace(/^['"]|['"]$/g, '');
      if (!ref || /^https?:\/\//i.test(ref)) continue;
      let resolved;
      try {
        const clean = ref.toLowerCase().startsWith('file://') ? fileURLToPath(ref) : ref;
        resolved = path.resolve(baseDir, clean);
      } catch {
        continue;
      }
      if (resolved === roleTarget) found.role = true;
      else if (resolved === directivesTarget) found.directives = true;
      else if (resolved === principlesTarget) found.principles = true;
    }
  }
  return found;
}

function directivesTailPastRuleCap(directivesBody, offsetBytes = AGY_DIRECTIVES_TAIL_OFFSET_BYTES) {
  const buf = Buffer.from(directivesBody, 'utf8');
  if (buf.length <= offsetBytes) return directivesBody;
  let startByte = offsetBytes;
  while (startByte > 0 && (buf[startByte] & 0xC0) === 0x80) startByte -= 1;
  const approxCharIdx = buf.toString('utf8', 0, startByte).length;

  let cutIdx = approxCharIdx;
  const h2 = directivesBody.lastIndexOf('\n## ', approxCharIdx);
  if (h2 !== -1 && (approxCharIdx - h2) <= 4000) {
    cutIdx = h2 + 1;
  } else {
    const nl = directivesBody.lastIndexOf('\n', approxCharIdx);
    if (nl !== -1 && (approxCharIdx - nl) <= 2000) {
      cutIdx = nl + 1;
    } else {
      const sp = directivesBody.lastIndexOf(' ', approxCharIdx);
      if (sp !== -1 && (approxCharIdx - sp) <= 500) cutIdx = sp + 1;
    }
  }
  return directivesBody.slice(cutIdx).trim();
}

function hasTranscriptMarkers(transcriptPath) {
  if (typeof transcriptPath !== 'string' || !transcriptPath.trim()) return false;
  try {
    if (!fs.existsSync(transcriptPath)) return false;
    const text = fs.readFileSync(transcriptPath, 'utf8');
    return text.includes('## Antigravity Crew Standing Workflow') ||
      text.includes('## Right now (computed for this session)');
  } catch {
    return false;
  }
}

function writeSessionStamp(dir, sessionFile) {
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(sessionFile, new Date().toISOString(), 'utf8');
  } catch { /* best-effort */ }
}

function handleSessionStart(root, sessionCwd, input) {
  const { dir, session } = statePaths(input.conversationId);
  const hasConvId = typeof input.conversationId === 'string' && input.conversationId.trim().length > 0;
  if (hasConvId && fs.existsSync(session)) return {};
  if (hasTranscriptMarkers(input.transcriptPath)) {
    if (hasConvId) writeSessionStamp(dir, session);
    return {};
  }

  const cfg = readConfig(root) || {};
  const imported = layersViaAntigravityRules(root);
  const standing = [];

  const roleBody = readText(path.join(root, 'JOSERAH-ROLE.md')).replace(/\r\n/g, '\n').trim();
  const roleImported = imported.role && Buffer.byteLength(roleBody, 'utf8') <= AGY_RULE_BYTE_CAP;
  if (roleBody && !roleImported) {
    standing.push(`## Your role in this workspace (JOSERAH-ROLE.md)\n${roleBody}`);
  }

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
    const dirBytes = Buffer.byteLength(directivesBody, 'utf8');
    if (!imported.directives) {
      standing.push(`## Standing rules for this workspace (.joserah/directives.md)\n${directivesBody}`);
    } else if (dirBytes > AGY_SAFE_RULE_BYTES) {
      const tail = directivesTailPastRuleCap(directivesBody);
      standing.push(`## Standing rules tail (.joserah/directives.md — remainder past Antigravity's 24 KB rule-file cap; remove legacy .agents/rules import to load once)\n${tail}`);
    }
  }

  const principlesRaw = readText(path.join(root, '.joserah', 'principles.md'));
  const principlesImported = imported.principles && Buffer.byteLength(principlesRaw, 'utf8') <= AGY_SAFE_RULE_BYTES;
  const digest = principlesImported ? '' : principlesDigestBlock(root).trim();
  if (digest) standing.push(digest);

  const messages = [];
  if (standing.length) messages.push(standing.join('\n\n'));

  let brief = spawnHook('hooks/session-brief.js', { cwd: sessionCwd });
  if (brief && digest) {
    brief = brief.replace(/\n### Recent learnings \(\.joserah\/learned\.md\)[\s\S]*$/, '').trim();
  }
  if (brief) messages.push(brief);

  const connect = spawnHook('hooks/connect-unread.js', {
    cwd: sessionCwd,
    input: JSON.stringify({ hook_event_name: 'SessionStart' }),
    allowPlain: true,
  });
  if (connect) messages.push(connect);

  if (hasConvId) writeSessionStamp(dir, session);

  if (!messages.length) return {};
  return { injectSteps: [{ systemMessage: { systemMessage: messages.join('\n\n') } }] };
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
const FS_KEYS_VERB_RE = /^\s*(?:sudo\s+)?(?:ls|dir|find|tree|rm|cp|mv|tar|zip|rsync|chmod|chown|grep|egrep|fgrep|zgrep|rg|ripgrep|ag|ack|fd|fdfind|locate|stat|file|du|cat|head|tail|less|more|bat|strings|xxd|hexdump|od|base64|sed|awk|jq|yq)\b/i;
const ALLOWED_KEYS_SEG_RE = /^\s*node\s+["']?[^\s"']*secret\.js["']?\s+--import\s+|^\s*node\s+["']?[^\s"']*secret-scan\.js["']?(?:\s|$)/;
const GUEST_CMD_RE = /^\s*(?:sudo\s+)?(?:shutdown|reboot|halt|poweroff|taskkill|kill|pkill|killall|systemctl|service|sc|docker|podman|docker-compose|apt|apt-get|choco|winget|powershell|pwsh|cmd|wmic)(?:\.exe)?(?:\s|$)|^\s*(?:sudo\s+)?(?:npm\s+install\s+-g|pip3?\s+install)(?:\s|$)/i;
const ALWAYS_RECURSIVE_VERBS = new Set(['rg', 'ripgrep', 'ag', 'ack', 'fd', 'fdfind', 'find', 'tree', 'du']);
const GREP_FAMILY_VERBS = new Set(['grep', 'egrep', 'fgrep', 'zgrep']);
const RG_FAMILY_VERBS = new Set(['rg', 'ripgrep', 'ag', 'ack']);
const SHELL_WRAPPER_VERBS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh']);
const SHELL_WRAPPER_VALUE_FLAGS = new Set(['-o', '+o', '-O', '+O', '--rcfile', '--init-file']);
const MAX_SHELL_DEPTH = 4;
const EXCLUDE_KEYS_RE = /(?:^|[^a-z])keys(?:[^a-z]|$)/i;
const EXCLUDE_PRIVATE_RE = /(?:^|[^a-z])private(?:[^a-z]|$)/i;

const READ_FILE_TOOLS = new Set(['read_file', 'view_file', 'view_file_outline', 'view_code_item', 'read_notebook']);
const WRITE_FILE_TOOLS = new Set(['write_file', 'edit_file', 'write_to_file', 'replace_file_content', 'multi_replace_file_content', 'file_change', 'write_blob', 'move', 'edit_notebook']);
const POST_WRITE_TOOLS = new Set(['write_file', 'edit_file', 'write_to_file', 'replace_file_content', 'multi_replace_file_content', 'file_change']);
const LIST_DIR_TOOLS = new Set(['list_dir', 'list_directory']);
const SEARCH_TOOLS = new Set(['grep_search', 'find', 'find_by_name', 'search_directory', 'code_search', 'mquery']);
const SHELL_TOOLS = new Set(['run_command', 'shell_exec']);

const FILE_PATH_KEYS = [
  'Path', 'path', 'Paths', 'paths',
  'TargetFile', 'targetFile', 'TargetFileUri', 'targetFileUri', 'TargetFiles', 'targetFiles',
  'AbsolutePath', 'absolutePath', 'AbsolutePathUri', 'absolutePathUri', 'AbsolutePaths', 'absolutePaths',
  'File', 'file', 'Source', 'source', 'Destination', 'destination', 'NotebookPath', 'notebookPath',
];
const SEARCH_DIR_KEYS = [
  'SearchPath', 'searchPath', 'SearchPathUri', 'searchPathUri',
  'SearchDirectory', 'searchDirectory',
  'DirectoryPath', 'directoryPath', 'DirectoryPathUri', 'directoryPathUri',
  'Path', 'path', 'Paths', 'paths',
  'AbsolutePath', 'absolutePath', 'AbsolutePaths', 'absolutePaths',
  'Directory', 'directory',
];
const SEARCH_FILTER_KEYS = ['Include', 'include', 'Includes', 'includes', 'Pattern', 'pattern'];
const SEARCH_QUERY_KEYS = ['Query', 'query'];
const SEARCH_EXCLUDE_KEYS = ['Exclude', 'Excludes', 'exclude', 'excludes'];
const SEARCH_FILTER_PRIVATE_RE = /(?:\.joserah[\\/])?(?:personal|conversations)[\\/]private(?:[\\/]|$|[\s"'*`,;])/i;
const SEARCH_FILTER_KEYS_RE = /(?:^|[\s"'*!/\\])keys(?:[\\/]|$)/i;
const SEARCH_QUERY_SENSITIVE_RE = /keys[\\/]+secrets\.json|\.joserah[\\/](?:personal|conversations)[\\/]private/i;
const PRIVATE_EXCLUDE_RE = /(?:^|[*\\/\s])private(?:$|[*\\/\s])/i;
const KEYS_EXCLUDE_RE = /(?:^|[*\\/\s])keys(?:$|[*\\/\s])/i;

function escapeReg(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function workspaceKeysRegexes(root) {
  const normRoot = path.resolve(root || '').replace(/[\\/]+$/, '');
  if (!normRoot) return { file: null, dir: null, secrets: null, privateParent: null };
  const rootAlt = escapeReg(normRoot).replace(/(?:\\\\|\/)/g, '[\\\\/]');
  return {
    file: new RegExp(`(?:^|[\\s"'=])${rootAlt}[\\\\/]keys[\\\\/]+[A-Za-z0-9._*?\\[\\]-]`, 'i'),
    dir: new RegExp(`(?:^|[\\s"'=])${rootAlt}[\\\\/]keys(?:[\\\\/]|(?=\\s|$|["']))`, 'i'),
    secrets: new RegExp(`(?:^|[\\s"'=])${rootAlt}[\\\\/]keys[\\\\/]+secrets\\.json\\b`, 'i'),
    privateParent: new RegExp(`(?:^|[\\s"'=])${rootAlt}[\\\\/]\\.joserah(?:[\\\\/](?:personal|conversations))?(?:[\\\\/]?)(?=\\s|$|["'])`, 'i'),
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

const SHELL_RECURSIVE_DENY_REASON = '[privacy] Recursive shell search/walk covering workspace root or .joserah must scope to a subfolder or explicitly exclude protected directories (e.g. --glob \'!keys/**\' --glob \'!*private*\', --exclude-dir={keys,private}, or -not -path \'*/keys/*\' -not -path \'*/private/*\').';

const GREP_SHORT_VALUE_FLAGS = new Set(['e', 'f', 'm', 'A', 'B', 'C', 'd', 'D']);
const GREP_LONG_VALUE_FLAGS = new Set([
  '--regexp', '--file', '--exclude', '--exclude-dir', '--exclude-from', '--include',
  '--label', '--directories', '--binary-files', '--color', '--colour',
  '--context', '--after-context', '--before-context', '--max-count', '--group-separator',
]);
const RG_SHORT_VALUE_FLAGS = new Set(['e', 'f', 'g', 't', 'T', 'm', 'A', 'B', 'C', 'j', 'E', 'M', 'r']);
const RG_LONG_VALUE_FLAGS = new Set([
  '--regexp', '--file', '--glob', '--iglob', '--type', '--type-not', '--type-add',
  '--max-count', '--context', '--after-context', '--before-context',
  '--max-depth', '--maxdepth', '--max-filesize', '--threads', '--color', '--colors',
  '--encoding', '--replace', '--pre', '--pre-glob', '--ignore-file',
  '--exclude', '--exclude-dir', '--exclude-from', '--include', '--ignore-dir',
  '--label', '--directories', '--binary-files', '--dfa-size-limit', '--regex-size-limit',
  '--path-separator', '--sort', '--sortr',
]);
const FD_SHORT_VALUE_FLAGS = new Set(['e', 'E', 't', 'd', 'S', 'o', 'j', 'c']);
const FD_LONG_VALUE_FLAGS = new Set([
  '--extension', '--exclude', '--type', '--max-depth', '--maxdepth', '--min-depth',
  '--size', '--changed-within', '--changed-before', '--owner', '--threads', '--color',
  '--base-directory', '--search-path', '--ignore-file', '--format', '--path-separator',
  '--strip-cwd-prefix', '--and',
]);
const TREE_SHORT_VALUE_FLAGS = new Set(['L', 'P', 'I', 'o', 'H', 'T']);
const TREE_LONG_VALUE_FLAGS = new Set(['--charset', '--filelimit', '--timefmt', '--sort']);
const DU_SHORT_VALUE_FLAGS = new Set(['d', 'B', 'X', 't']);
const DU_LONG_VALUE_FLAGS = new Set([
  '--max-depth', '--block-size', '--exclude', '--exclude-from', '--time', '--time-style', '--threshold',
]);
const LS_SHORT_VALUE_FLAGS = new Set(['I', 'w', 'T']);
const LS_LONG_VALUE_FLAGS = new Set([
  '--ignore', '--hide', '--width', '--tabsize', '--time', '--time-style', '--color',
  '--format', '--sort', '--quoting-style', '--indicator-style', '--block-size',
]);
const SUDO_VALUE_FLAGS = new Set(['-u', '-g', '-C', '-D', '-h', '-p', '-r', '-t', '-U']);
const STANDALONE_REDIR_RE = /^(?:\d*(?:>>?|<<?|<&|>&|<>|<<<)|&>>?)$/;
const ATTACHED_REDIR_RE = /^(?:\d*(?:>>?|<<?|<&|>&|<>|<<<)|&>>?).+$/;

function splitTopLevelClauses(cmd) {
  const clauses = [];
  let cur = '';
  let inSingle = false;
  let inDouble = false;
  let parenDepth = 0;
  let braceDepth = 0;
  let i = 0;
  while (i < cmd.length) {
    const ch = cmd[i];
    if (inSingle) {
      cur += ch;
      if (ch === "'") inSingle = false;
      i += 1;
      continue;
    }
    if (ch === '\\' && i + 1 < cmd.length) {
      cur += ch + cmd[i + 1];
      i += 2;
      continue;
    }
    if (inDouble) {
      cur += ch;
      if (ch === '"') inDouble = false;
      i += 1;
      continue;
    }
    if (ch === "'") { inSingle = true; cur += ch; i += 1; continue; }
    if (ch === '"') { inDouble = true; cur += ch; i += 1; continue; }
    if (ch === '(') { parenDepth += 1; cur += ch; i += 1; continue; }
    if (ch === ')') { if (parenDepth > 0) parenDepth -= 1; cur += ch; i += 1; continue; }
    if (ch === '{' && (cur.trim() === '' || /[({|]\s*$/.test(cur)) && /[\s\n;]/.test(cmd[i + 1] || '')) {
      braceDepth += 1;
      cur += ch;
      i += 1;
      continue;
    }
    if (ch === '}' && braceDepth > 0 && (cur.trim() === '' || /[\s;&|({]$/.test(cur)) && (!cmd[i + 1] || /[\s;&|\n)}]/.test(cmd[i + 1]))) {
      braceDepth -= 1;
      cur += ch;
      i += 1;
      continue;
    }
    if (parenDepth === 0 && braceDepth === 0) {
      if ((ch === '&' && cmd[i + 1] === '&') || (ch === '|' && cmd[i + 1] === '|')) {
        if (cur.trim()) clauses.push(cur);
        cur = '';
        i += 2;
        continue;
      }
      if (ch === ';' || ch === '\n') {
        if (cur.trim()) clauses.push(cur);
        cur = '';
        i += 1;
        continue;
      }
      if (ch === '&') {
        const prev = cur.slice(-1);
        const next = cmd[i + 1] || '';
        if (prev === '>' || prev === '<' || next === '>') {
          cur += ch;
          i += 1;
          continue;
        }
        if (cur.trim()) clauses.push(cur);
        cur = '';
        i += 1;
        continue;
      }
    }
    cur += ch;
    i += 1;
  }
  if (cur.trim()) clauses.push(cur);
  return clauses;
}

function splitTopLevelPipes(clause) {
  const stages = [];
  let cur = '';
  let inSingle = false;
  let inDouble = false;
  let parenDepth = 0;
  let braceDepth = 0;
  let i = 0;
  while (i < clause.length) {
    const ch = clause[i];
    if (inSingle) {
      cur += ch;
      if (ch === "'") inSingle = false;
      i += 1;
      continue;
    }
    if (ch === '\\' && i + 1 < clause.length) {
      cur += ch + clause[i + 1];
      i += 2;
      continue;
    }
    if (inDouble) {
      cur += ch;
      if (ch === '"') inDouble = false;
      i += 1;
      continue;
    }
    if (ch === "'") { inSingle = true; cur += ch; i += 1; continue; }
    if (ch === '"') { inDouble = true; cur += ch; i += 1; continue; }
    if (ch === '(') { parenDepth += 1; cur += ch; i += 1; continue; }
    if (ch === ')') { if (parenDepth > 0) parenDepth -= 1; cur += ch; i += 1; continue; }
    if (ch === '{' && (cur.trim() === '' || /[({|]\s*$/.test(cur)) && /[\s\n;]/.test(clause[i + 1] || '')) {
      braceDepth += 1;
      cur += ch;
      i += 1;
      continue;
    }
    if (ch === '}' && braceDepth > 0 && (cur.trim() === '' || /[\s;&|({]$/.test(cur)) && (!clause[i + 1] || /[\s;&|\n)}]/.test(clause[i + 1]))) {
      braceDepth -= 1;
      cur += ch;
      i += 1;
      continue;
    }
    if (ch === '|' && parenDepth === 0 && braceDepth === 0) {
      if (clause[i + 1] === '|') {
        cur += '||';
        i += 2;
        continue;
      }
      if (clause[i + 1] === '&') {
        if (cur.trim()) stages.push(cur);
        cur = '';
        i += 2;
        continue;
      }
      if (cur.trim()) stages.push(cur);
      cur = '';
      i += 1;
      continue;
    }
    cur += ch;
    i += 1;
  }
  if (cur.trim()) stages.push(cur);
  return stages;
}

function unwrapShellGroup(seg) {
  let start = 0;
  while (start < seg.length && /\s/.test(seg[start])) start += 1;
  if (start >= seg.length) return null;
  const opener = seg[start];
  if (opener !== '(' && !(opener === '{' && /[\s\n;]/.test(seg[start + 1] || ''))) {
    return null;
  }
  let depth = 1;
  let inSingle = false;
  let inDouble = false;
  let i = start + 1;
  while (i < seg.length && depth > 0) {
    const ch = seg[i];
    if (inSingle) {
      if (ch === "'") inSingle = false;
      i += 1;
      continue;
    }
    if (ch === '\\' && i + 1 < seg.length) {
      i += 2;
      continue;
    }
    if (inDouble) {
      if (ch === '"') inDouble = false;
      i += 1;
      continue;
    }
    if (ch === "'") { inSingle = true; i += 1; continue; }
    if (ch === '"') { inDouble = true; i += 1; continue; }
    if (opener === '(') {
      if (ch === '(') depth += 1;
      else if (ch === ')') depth -= 1;
    } else {
      const prev = seg[i - 1] || '';
      const next = seg[i + 1] || '';
      if (ch === '{' && /[\s;&|({]/.test(prev) && /[\s\n;]/.test(next)) depth += 1;
      else if (ch === '}' && /[\s;&|({]/.test(prev) && (!next || /[\s;&|\n)}]/.test(next))) depth -= 1;
    }
    i += 1;
  }
  if (depth !== 0) return null;
  const inner = seg.slice(start + 1, i - 1);
  const rest = seg.slice(i).trim();
  return { kind: opener === '(' ? 'subshell' : 'brace', inner, rest };
}

function extractShellWrapperCommand(stageSeg) {
  const tokens = stripCommandPrefix(tokenizeShell(stageSeg));
  if (!tokens.length) return null;
  const verb = path.basename(tokens[0].value).toLowerCase();
  if (!SHELL_WRAPPER_VERBS.has(verb)) return null;
  let hasCommandFlag = false;
  for (let i = 1; i < tokens.length; i += 1) {
    const v = tokens[i].value;
    if (v === '--') {
      return (hasCommandFlag && i + 1 < tokens.length) ? tokens[i + 1].value : null;
    }
    if (v === '--command') {
      return i + 1 < tokens.length ? tokens[i + 1].value : null;
    }
    if (v.startsWith('--command=')) {
      return v.slice('--command='.length);
    }
    if (SHELL_WRAPPER_VALUE_FLAGS.has(v)) {
      i += 1;
      continue;
    }
    if (v.startsWith('--')) continue;
    if (v.startsWith('-') && v.length > 1) {
      const flags = v.slice(1);
      if (flags.includes('c')) hasCommandFlag = true;
      if (flags.endsWith('o') || flags.endsWith('O')) i += 1;
      continue;
    }
    if (v.startsWith('+') && v.length > 1) {
      const flags = v.slice(1);
      if (flags.endsWith('o') || flags.endsWith('O')) i += 1;
      continue;
    }
    return hasCommandFlag ? v : null;
  }
  return null;
}

function checkDirectVaultAndPrivate(cmd) {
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
  return null;
}

function extractCommandSubstitutions(text) {
  const subs = [];
  let inSingle = false;
  let inDouble = false;
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (inSingle) {
      if (ch === "'") inSingle = false;
      i += 1;
      continue;
    }
    if (ch === '\\' && i + 1 < text.length) {
      i += 2;
      continue;
    }
    if (ch === "'" && !inDouble) { inSingle = true; i += 1; continue; }
    if (ch === '"') { inDouble = !inDouble; i += 1; continue; }
    if (ch === '$' && text[i + 1] === '(' && text[i + 2] !== '(') {
      let depth = 1;
      let j = i + 2;
      let subSingle = false;
      let subDouble = false;
      while (j < text.length && depth > 0) {
        const sc = text[j];
        if (subSingle) {
          if (sc === "'") subSingle = false;
          j += 1;
          continue;
        }
        if (sc === '\\' && j + 1 < text.length) {
          j += 2;
          continue;
        }
        if (sc === "'" && !subDouble) { subSingle = true; j += 1; continue; }
        if (sc === '"') { subDouble = !subDouble; j += 1; continue; }
        if (!subDouble) {
          if (sc === '(') depth += 1;
          else if (sc === ')') depth -= 1;
        }
        j += 1;
      }
      const inner = text.slice(i + 2, depth === 0 ? j - 1 : j).trim();
      if (inner) subs.push(inner);
      i = j;
      continue;
    }
    if (ch === '`') {
      let j = i + 1;
      let inner = '';
      while (j < text.length) {
        if (text[j] === '\\' && j + 1 < text.length && (text[j + 1] === '`' || text[j + 1] === '\\' || text[j + 1] === '$')) {
          inner += text[j + 1];
          j += 2;
          continue;
        }
        if (text[j] === '`') break;
        inner += text[j];
        j += 1;
      }
      if (inner.trim()) subs.push(inner.trim());
      i = j + 1;
      continue;
    }
    i += 1;
  }
  return subs;
}

function tokenizeShell(seg) {
  const tokens = [];
  let i = 0;
  while (i < seg.length) {
    while (i < seg.length && /\s/.test(seg[i])) i += 1;
    if (i >= seg.length) break;
    let value = '';
    let hasDynamic = false;
    let quoted = false;
    let inSingle = false;
    let inDouble = false;
    while (i < seg.length) {
      const ch = seg[i];
      if (inSingle) {
        if (ch === "'") { inSingle = false; i += 1; continue; }
        value += ch;
        i += 1;
        continue;
      }
      if (inDouble) {
        if (ch === '\\' && i + 1 < seg.length) {
          const next = seg[i + 1];
          if (next === '"' || next === '\\' || next === '$' || next === '`') {
            value += next;
          } else {
            value += ch + next;
          }
          i += 2;
          continue;
        }
        if (ch === '"') { inDouble = false; i += 1; continue; }
        if (ch === '$' || ch === '`') hasDynamic = true;
        value += ch;
        i += 1;
        continue;
      }
      if (/\s/.test(ch)) break;
      if (ch === '\\' && i + 1 < seg.length) {
        value += seg[i + 1];
        i += 2;
        continue;
      }
      if (ch === "'") { inSingle = true; quoted = true; i += 1; continue; }
      if (ch === '"') { inDouble = true; quoted = true; i += 1; continue; }
      if (ch === '$' || ch === '`') hasDynamic = true;
      value += ch;
      i += 1;
    }
    if (!quoted && STANDALONE_REDIR_RE.test(value)) {
      // Skip redirection operator and the following word
      while (i < seg.length && /\s/.test(seg[i])) i += 1;
      let rs = false;
      let rd = false;
      while (i < seg.length) {
        const ch = seg[i];
        if (rs) { if (ch === "'") rs = false; i += 1; continue; }
        if (ch === '\\' && i + 1 < seg.length) { i += 2; continue; }
        if (rd) { if (ch === '"') rd = false; i += 1; continue; }
        if (/\s/.test(ch)) break;
        if (ch === "'") rs = true;
        else if (ch === '"') rd = true;
        i += 1;
      }
      continue;
    }
    if (!quoted && ATTACHED_REDIR_RE.test(value)) {
      continue;
    }
    tokens.push({ value, hasDynamic, quoted });
  }
  return tokens;
}

function stripCommandPrefix(tokens) {
  let idx = 0;
  while (idx < tokens.length) {
    while (idx < tokens.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[idx].value)) idx += 1;
    if (idx < tokens.length && path.basename(tokens[idx].value) === 'sudo') {
      idx += 1;
      while (idx < tokens.length) {
        const v = tokens[idx].value;
        if (v === '--') { idx += 1; break; }
        if (!v.startsWith('-') || v === '-') break;
        if (SUDO_VALUE_FLAGS.has(v)) { idx += 2; continue; }
        idx += 1;
      }
      continue;
    }
    break;
  }
  return tokens.slice(idx);
}

function applyCdTarget(tokens, effectiveCwd, root) {
  if (!tokens.length || path.basename(tokens[0].value) !== 'cd') return null;
  let idx = 1;
  while (idx < tokens.length && (tokens[idx].value === '-L' || tokens[idx].value === '-P' || tokens[idx].value === '--')) {
    const prev = tokens[idx].value;
    idx += 1;
    if (prev === '--') break;
  }
  if (idx >= tokens.length) return os.homedir();
  const target = tokens[idx];
  const val = target.value;
  if (val === '~') return os.homedir();
  if (target.hasDynamic || val === '-' || val.includes('$') || val.includes('`')) return root;
  if (val.startsWith('~/')) return path.resolve(os.homedir(), val.slice(2));
  return path.resolve(effectiveCwd, val);
}

function parseOptionDrivenArgs(args, shortValueFlags, longValueFlags, options = {}) {
  const positionals = [];
  const parsedFlags = [];
  let afterDoubleDash = false;
  for (let i = 0; i < args.length; i += 1) {
    const tok = args[i];
    const v = tok.value;
    if (!afterDoubleDash && options.stopAt && options.stopAt.has(v)) break;
    if (!afterDoubleDash && v === '--') {
      afterDoubleDash = true;
      continue;
    }
    if (!afterDoubleDash && v.startsWith('--') && v.length > 2) {
      const eq = v.indexOf('=');
      if (eq !== -1) {
        const flag = v.slice(0, eq);
        const val = v.slice(eq + 1);
        parsedFlags.push({ flag, val, tok });
      } else if (longValueFlags.has(v)) {
        const nextTok = i + 1 < args.length ? args[i + 1] : null;
        if (nextTok) i += 1;
        parsedFlags.push({ flag: v, val: nextTok ? nextTok.value : '', valTok: nextTok, tok });
      } else {
        parsedFlags.push({ flag: v, val: null, tok });
      }
      continue;
    }
    if (!afterDoubleDash && v.startsWith('-') && v.length > 1) {
      for (let j = 1; j < v.length; j += 1) {
        const sc = v[j];
        const flag = `-${sc}`;
        if (shortValueFlags.has(sc)) {
          if (j + 1 < v.length) {
            const attached = v.slice(j + 1);
            parsedFlags.push({ flag, val: attached, valTok: { value: attached, hasDynamic: tok.hasDynamic, quoted: tok.quoted }, tok });
          } else {
            const nextTok = i + 1 < args.length ? args[i + 1] : null;
            if (nextTok) i += 1;
            parsedFlags.push({ flag, val: nextTok ? nextTok.value : '', valTok: nextTok, tok });
          }
          break;
        }
        parsedFlags.push({ flag, val: null, tok });
      }
      continue;
    }
    positionals.push(tok);
  }
  return { positionals, parsedFlags };
}

function matchesNeedle(val, needle) {
  if (!val) return false;
  return needle === 'keys' ? EXCLUDE_KEYS_RE.test(val) : EXCLUDE_PRIVATE_RE.test(val);
}

function hasExclusionFor(verb, args, parsedFlags, needle) {
  if (RG_FAMILY_VERBS.has(verb)) {
    for (const pf of parsedFlags) {
      if (pf.flag === '--glob' || pf.flag === '--iglob' || pf.flag === '-g') {
        const val = String(pf.val || '').trim();
        if (val.startsWith('!') && matchesNeedle(val.slice(1), needle)) return true;
      } else if (pf.flag === '--ignore-dir' || pf.flag === '--exclude-dir' || pf.flag === '--exclude') {
        if (matchesNeedle(pf.val, needle)) return true;
      }
    }
    return false;
  }
  if (GREP_FAMILY_VERBS.has(verb)) {
    for (const pf of parsedFlags) {
      if (pf.flag === '--exclude-dir' || pf.flag === '--exclude') {
        if (matchesNeedle(pf.val, needle)) return true;
      }
    }
    return false;
  }
  if (verb === 'fd' || verb === 'fdfind') {
    for (const pf of parsedFlags) {
      if (pf.flag === '-E' || pf.flag === '--exclude') {
        if (matchesNeedle(pf.val, needle)) return true;
      }
    }
    return false;
  }
  if (verb === 'tree') {
    for (const pf of parsedFlags) {
      if (pf.flag === '-I') {
        if (matchesNeedle(pf.val, needle)) return true;
      }
    }
    return false;
  }
  if (verb === 'du') {
    for (const pf of parsedFlags) {
      if (pf.flag === '--exclude') {
        if (matchesNeedle(pf.val, needle)) return true;
      }
    }
    return false;
  }
  if (verb === 'ls') {
    for (const pf of parsedFlags) {
      if (pf.flag === '-I' || pf.flag === '--ignore' || pf.flag === '--hide') {
        if (matchesNeedle(pf.val, needle)) return true;
      }
    }
    return false;
  }
  if (verb === 'find') {
    for (let i = 0; i < args.length; i += 1) {
      const cur = args[i].value;
      const next = i + 1 < args.length ? args[i + 1].value : '';
      const next2 = i + 2 < args.length ? args[i + 2].value : '';
      const next3 = i + 3 < args.length ? args[i + 3].value : '';
      if ((cur === '-not' || cur === '!') && (next === '-path' || next === '-ipath' || next === '-name' || next === '-iname' || next === '-wholename' || next === '-iwholename')) {
        if (matchesNeedle(next2, needle)) return true;
      }
      if ((cur === '-path' || cur === '-ipath' || cur === '-name' || cur === '-iname' || cur === '-wholename' || cur === '-iwholename') &&
          (next2 === '-prune' || next3 === '-prune')) {
        if (matchesNeedle(next, needle)) return true;
      }
    }
    return false;
  }
  return false;
}

function resolveSearchTarget(tok, baseCwd, root) {
  const raw = tok.value;
  if (tok.hasDynamic || raw.includes('$') || raw.includes('`')) return path.resolve(root);
  let expanded = raw;
  if (expanded === '~') expanded = os.homedir();
  else if (expanded.startsWith('~/')) expanded = path.resolve(os.homedir(), expanded.slice(2));

  if (/[*?[]/.test(expanded)) {
    const isAbs = expanded.startsWith('/') || /^[A-Za-z]:[\\/]/.test(expanded);
    const sepRe = /[\\/]/;
    const parts = expanded.split(sepRe);
    const wildIdx = parts.findIndex((p) => /[*?[]/.test(p));
    const prefixParts = wildIdx === -1 ? parts : parts.slice(0, wildIdx);
    if (isAbs) {
      const joined = prefixParts.join('/');
      if (!joined) return path.resolve('/');
      if (/^[A-Za-z]:$/.test(joined)) return path.resolve(`${joined}/`);
      return path.resolve(joined.startsWith('/') ? joined : `/${joined}`);
    }
    const relPrefix = prefixParts.length ? prefixParts.join('/') : '.';
    return path.resolve(baseCwd, relPrefix);
  }
  return path.resolve(baseCwd, expanded);
}

function resolveRecursiveTargets(verb, args, pipeIndex) {
  if (verb === 'find') {
    let i = 0;
    while (i < args.length) {
      const v = args[i].value;
      if (v === '-H' || v === '-L' || v === '-P' || /^-O\d*$/.test(v)) { i += 1; continue; }
      if (v === '-D') { i += 2; continue; }
      break;
    }
    const paths = [];
    while (i < args.length) {
      const v = args[i].value;
      if (v.startsWith('-') || v === '(' || v === '!' || v === ',') break;
      paths.push(args[i]);
      i += 1;
    }
    return {
      isRecursive: true,
      pathTokens: paths.length ? paths : [{ value: '.', hasDynamic: false, quoted: false }],
      parsedFlags: [],
      baseOverride: null,
    };
  }

  if (GREP_FAMILY_VERBS.has(verb)) {
    const { positionals, parsedFlags } = parseOptionDrivenArgs(args, GREP_SHORT_VALUE_FLAGS, GREP_LONG_VALUE_FLAGS);
    const isRecursive = parsedFlags.some((pf) => (
      pf.flag === '-r' ||
      pf.flag === '-R' ||
      pf.flag === '--recursive' ||
      pf.flag === '--dereference-recursive' ||
      ((pf.flag === '-d' || pf.flag === '--directories') && pf.val === 'recurse')
    ));
    if (!isRecursive) return { isRecursive: false, pathTokens: [], parsedFlags, baseOverride: null };
    const hasExplicitPattern = parsedFlags.some((pf) => pf.flag === '-e' || pf.flag === '--regexp' || pf.flag === '-f' || pf.flag === '--file');
    let pathTokens = hasExplicitPattern ? positionals : positionals.slice(1);
    if (!pathTokens.length && pipeIndex === 0) {
      pathTokens = [{ value: '.', hasDynamic: false, quoted: false }];
    }
    return { isRecursive: true, pathTokens, parsedFlags, baseOverride: null };
  }

  if (RG_FAMILY_VERBS.has(verb)) {
    const { positionals, parsedFlags } = parseOptionDrivenArgs(args, RG_SHORT_VALUE_FLAGS, RG_LONG_VALUE_FLAGS);
    const hasExplicitPattern = parsedFlags.some((pf) => pf.flag === '-e' || pf.flag === '--regexp' || pf.flag === '-f' || pf.flag === '--file');
    let pathTokens = hasExplicitPattern ? positionals : positionals.slice(1);
    if (!pathTokens.length && pipeIndex === 0) {
      pathTokens = [{ value: '.', hasDynamic: false, quoted: false }];
    }
    return { isRecursive: true, pathTokens, parsedFlags, baseOverride: null };
  }

  if (verb === 'fd' || verb === 'fdfind') {
    const { positionals, parsedFlags } = parseOptionDrivenArgs(args, FD_SHORT_VALUE_FLAGS, FD_LONG_VALUE_FLAGS, {
      stopAt: new Set(['-x', '--exec', '-X', '--exec-batch']),
    });
    const explicitSearchPaths = [];
    let baseOverride = null;
    for (const pf of parsedFlags) {
      if (pf.flag === '--search-path' && pf.val) {
        explicitSearchPaths.push(pf.valTok || { value: pf.val, hasDynamic: pf.val.includes('$') || pf.val.includes('`'), quoted: false });
      } else if (pf.flag === '--base-directory' && pf.val) {
        baseOverride = pf.valTok || { value: pf.val, hasDynamic: pf.val.includes('$') || pf.val.includes('`'), quoted: false };
      }
    }
    let pathTokens = [...explicitSearchPaths, ...positionals.slice(1)];
    if (!pathTokens.length) {
      pathTokens = baseOverride ? [baseOverride] : [{ value: '.', hasDynamic: false, quoted: false }];
    }
    return { isRecursive: true, pathTokens, parsedFlags, baseOverride };
  }

  if (verb === 'tree') {
    const { positionals, parsedFlags } = parseOptionDrivenArgs(args, TREE_SHORT_VALUE_FLAGS, TREE_LONG_VALUE_FLAGS);
    return {
      isRecursive: true,
      pathTokens: positionals.length ? positionals : [{ value: '.', hasDynamic: false, quoted: false }],
      parsedFlags,
      baseOverride: null,
    };
  }

  if (verb === 'du') {
    const { positionals, parsedFlags } = parseOptionDrivenArgs(args, DU_SHORT_VALUE_FLAGS, DU_LONG_VALUE_FLAGS);
    return {
      isRecursive: true,
      pathTokens: positionals.length ? positionals : [{ value: '.', hasDynamic: false, quoted: false }],
      parsedFlags,
      baseOverride: null,
    };
  }

  if (verb === 'ls') {
    const { positionals, parsedFlags } = parseOptionDrivenArgs(args, LS_SHORT_VALUE_FLAGS, LS_LONG_VALUE_FLAGS);
    const isRecursive = parsedFlags.some((pf) => pf.flag === '-R' || pf.flag === '--recursive');
    if (!isRecursive) return { isRecursive: false, pathTokens: [], parsedFlags, baseOverride: null };
    return {
      isRecursive: true,
      pathTokens: positionals.length ? positionals : [{ value: '.', hasDynamic: false, quoted: false }],
      parsedFlags,
      baseOverride: null,
    };
  }

  return { isRecursive: false, pathTokens: [], parsedFlags: [], baseOverride: null };
}

function checkRecursiveSearchStage(stageSeg, pipeIndex, effectiveCwd, ctx) {
  const rawTokens = tokenizeShell(stageSeg);
  const tokens = stripCommandPrefix(rawTokens);
  if (!tokens.length) return null;
  const verb = path.basename(tokens[0].value).toLowerCase();
  if (!ALWAYS_RECURSIVE_VERBS.has(verb) && !GREP_FAMILY_VERBS.has(verb) && verb !== 'ls') return null;

  const args = tokens.slice(1);
  const { isRecursive, pathTokens, parsedFlags, baseOverride } = resolveRecursiveTargets(verb, args, pipeIndex);
  if (!isRecursive || !pathTokens.length) return null;

  const baseCwd = baseOverride ? resolveSearchTarget(baseOverride, effectiveCwd, ctx.root) : effectiveCwd;
  const hasKeysExclude = hasExclusionFor(verb, args, parsedFlags, 'keys');
  const hasPrivateExclude = hasExclusionFor(verb, args, parsedFlags, 'private');

  for (const tok of pathTokens) {
    const dir = resolveSearchTarget(tok, baseCwd, ctx.root);
    if (isInside(dir, ctx.keysDir)) {
      return { decision: 'deny', reason: '[vault] Direct shell search/walk inside keys/ is blocked.' };
    }
    if (isInside(dir, ctx.personalPrivate) || isInside(dir, ctx.conversationsPrivate)) {
      return { decision: 'deny', reason: '[privacy] Shell search/walk inside private workspace directories is blocked.' };
    }
    if (ctx.trust === 'guest' && (!isInside(dir, ctx.root) || ctx.hostPaths.some((hp) => isInside(dir, hp) || isInside(hp, dir)))) {
      return { decision: 'deny', reason: '[guest] Shell search/walk outside this guest workspace is blocked.' };
    }
    const needsKeysExclude = isInside(ctx.keysDir, dir);
    const needsPrivateExclude = isInside(ctx.personalPrivate, dir) || isInside(ctx.conversationsPrivate, dir);
    if ((needsKeysExclude && !hasKeysExclude) || (needsPrivateExclude && !hasPrivateExclude)) {
      return { decision: 'deny', reason: SHELL_RECURSIVE_DENY_REASON };
    }
  }
  return null;
}

function stripExclusionFlagsForKeysCheck(stageSeg) {
  const rawTokens = tokenizeShell(stageSeg);
  const tokens = stripCommandPrefix(rawTokens);
  if (!tokens.length) return stageSeg;
  const verb = path.basename(tokens[0].value).toLowerCase();
  if (!ALWAYS_RECURSIVE_VERBS.has(verb) && !GREP_FAMILY_VERBS.has(verb) && verb !== 'ls') {
    return stageSeg;
  }
  const hasSecretsRef = (s) => /secrets\.json/i.test(String(s || ''));
  let out = stageSeg;
  const esc = (s) => escapeReg(s);

  if (GREP_FAMILY_VERBS.has(verb) || RG_FAMILY_VERBS.has(verb)) {
    out = out.replace(/(?:^|\s)--(?:exclude-dir|exclude|ignore-dir)(?:=|\s+)(?:"[^"]*"|'[^']*'|[^\s]+)/gi, (m) => (
      hasSecretsRef(m) ? m : ' '
    ));
  }
  if (RG_FAMILY_VERBS.has(verb)) {
    out = out.replace(/(?:^|\s)(?:--glob|--iglob|-g)(?:=|\s+)(?:"![^"]*"|'![^']*'|![^\s]+)/gi, (m) => (
      hasSecretsRef(m) ? m : ' '
    ));
  }
  if (verb === 'fd' || verb === 'fdfind') {
    out = out.replace(/(?:^|\s)(?:--exclude(?:=|\s+)|-E\s*)(?:"[^"]*"|'[^']*'|[^\s]+)/gi, (m) => (
      hasSecretsRef(m) ? m : ' '
    ));
  }
  if (verb === 'tree') {
    out = out.replace(/(?:^|\s)-I\s*(?:"[^"]*"|'[^']*'|[^\s]+)/gi, (m) => (
      hasSecretsRef(m) ? m : ' '
    ));
  }
  if (verb === 'du') {
    out = out.replace(/(?:^|\s)--exclude(?:=|\s+)(?:"[^"]*"|'[^']*'|[^\s]+)/gi, (m) => (
      hasSecretsRef(m) ? m : ' '
    ));
  }
  if (verb === 'ls') {
    out = out.replace(/(?:^|\s)(?:--ignore|--hide|-I)(?:=|\s+)(?:"[^"]*"|'[^']*'|[^\s]+)/gi, (m) => (
      hasSecretsRef(m) ? m : ' '
    ));
  }
  if (verb === 'find') {
    const args = tokens.slice(1);
    for (let i = 0; i < args.length; i += 1) {
      const cur = args[i].value;
      const next = i + 1 < args.length ? args[i + 1].value : '';
      const next2 = i + 2 < args.length ? args[i + 2].value : '';
      if ((cur === '-not' || cur === '!') &&
          (next === '-path' || next === '-ipath' || next === '-name' || next === '-iname' || next === '-wholename' || next === '-iwholename') &&
          !hasSecretsRef(next2)) {
        out = out.replace(new RegExp(`(?:${esc(cur)})\\s+${esc(next)}\\s+["']?${esc(next2)}["']?`, 'g'), ' ');
      }
      if ((cur === '-path' || cur === '-ipath' || cur === '-name' || cur === '-iname' || cur === '-wholename' || cur === '-iwholename') &&
          !hasSecretsRef(next) &&
          (next2 === '-prune' || (i + 3 < args.length && args[i + 3].value === '-prune'))) {
        out = out.replace(new RegExp(`${esc(cur)}\\s+["']?${esc(next)}["']?`, 'g'), ' ');
      }
    }
  }
  return out;
}

function checkShellCommand(cmd, initialCwd, ctx, depth = 0) {
  if (depth > MAX_SHELL_DEPTH) {
    return { decision: 'deny', reason: '[privacy] Nested shell wrapper/subshell depth limit exceeded.' };
  }
  let effectiveCwd = path.resolve(initialCwd);
  const clauses = splitTopLevelClauses(cmd);
  for (const clause of clauses) {
    const pipeline = splitTopLevelPipes(clause);
    if (pipeline.length === 1 && !unwrapShellGroup(pipeline[0])) {
      const cdTokens = stripCommandPrefix(tokenizeShell(pipeline[0]));
      const nextCwd = applyCdTarget(cdTokens, effectiveCwd, ctx.root);
      if (nextCwd !== null) {
        const subs = extractCommandSubstitutions(pipeline[0]);
        for (const sub of subs) {
          const subDeny = checkShellCommand(sub, effectiveCwd, ctx, depth + 1);
          if (subDeny) return subDeny;
        }
        effectiveCwd = nextCwd;
        const seg = pipeline[0].replace(/^\s*(?:[A-Za-z_][A-Za-z0-9_]*=\S+\s+)*/, '');
        const stripped = seg.replace(KEYS_AGENTS_MD_RE, '');
        if (mentionsWorkspaceKeys(stripped, ctx.root)) {
          const directSecrets = mentionsWorkspaceSecrets(seg, ctx.root);
          if (directSecrets || !ALLOWED_KEYS_SEG_RE.test(seg)) {
            return {
              decision: 'deny',
              reason: '[vault] Direct shell access to keys/ is blocked. Only `node .joserah/tools/secret.js --import ...` or `secret-scan.js` may touch keys/ (never keys/secrets.json directly).',
            };
          }
        }
        continue;
      }
    }

    for (let pipeIndex = 0; pipeIndex < pipeline.length; pipeIndex += 1) {
      const stageSeg = pipeline[pipeIndex];
      const group = unwrapShellGroup(stageSeg);
      if (group) {
        const groupDeny = checkShellCommand(group.inner, effectiveCwd, ctx, depth + 1);
        if (groupDeny) return groupDeny;
        if (group.rest) {
          const restDirect = checkDirectVaultAndPrivate(group.rest);
          if (restDirect) return restDirect;
          const restSubs = extractCommandSubstitutions(group.rest);
          for (const sub of restSubs) {
            const subDeny = checkShellCommand(sub, effectiveCwd, ctx, depth + 1);
            if (subDeny) return subDeny;
          }
          const restStripped = group.rest.replace(KEYS_AGENTS_MD_RE, '');
          if (mentionsWorkspaceKeys(restStripped, ctx.root) || mentionsWorkspaceSecrets(group.rest, ctx.root)) {
            return {
              decision: 'deny',
              reason: '[vault] Direct shell access to keys/ is blocked. Only `node .joserah/tools/secret.js --import ...` or `secret-scan.js` may touch keys/ (never keys/secrets.json directly).',
            };
          }
        }
        continue;
      }

      const subs = extractCommandSubstitutions(stageSeg);
      for (const sub of subs) {
        const subDeny = checkShellCommand(sub, effectiveCwd, ctx, depth + 1);
        if (subDeny) return subDeny;
      }

      const seg = stageSeg.replace(/^\s*(?:[A-Za-z_][A-Za-z0-9_]*=\S+\s+)*/, '');
      const stripped = stripExclusionFlagsForKeysCheck(seg).replace(KEYS_AGENTS_MD_RE, '');
      if (mentionsWorkspaceKeys(stripped, ctx.root) || mentionsWorkspaceSecrets(seg, ctx.root)) {
        const directSecrets = mentionsWorkspaceSecrets(seg, ctx.root);
        if (directSecrets || !ALLOWED_KEYS_SEG_RE.test(seg)) {
          return {
            decision: 'deny',
            reason: '[vault] Direct shell access to keys/ is blocked. Only `node .joserah/tools/secret.js --import ...` or `secret-scan.js` may touch keys/ (never keys/secrets.json directly).',
          };
        }
      }
      const inlineCmd = extractShellWrapperCommand(stageSeg);
      if (inlineCmd !== null) {
        const directDeny = checkDirectVaultAndPrivate(inlineCmd);
        if (directDeny) return directDeny;
        const wrapDeny = checkShellCommand(inlineCmd, effectiveCwd, ctx, depth + 1);
        if (wrapDeny) return wrapDeny;
      }
      const recDeny = checkRecursiveSearchStage(stageSeg, pipeIndex, effectiveCwd, ctx);
      if (recDeny) return recDeny;
      if (ctx.trust === 'guest' && GUEST_CMD_RE.test(seg)) {
        return { decision: 'deny', reason: '[guest] Machine-control command is blocked in a guest workspace.' };
      }
    }
  }
  return null;
}

function extractStringValues(args, keys) {
  const out = [];
  for (const k of keys) {
    const v = args[k];
    if (typeof v === 'string' && v.trim()) {
      out.push(v.trim());
    } else if (Array.isArray(v)) {
      for (const item of v) {
        if (typeof item === 'string' && item.trim()) out.push(item.trim());
      }
    }
  }
  return out;
}

function normalizePathArg(rawVal, sessionCwd) {
  const trimmed = String(rawVal).trim();
  const fsPath = trimmed.toLowerCase().startsWith('file://') ? fileURLToPath(trimmed) : trimmed;
  return path.resolve(sessionCwd, fsPath);
}

function readStrictConfig(root) {
  const raw = fs.readFileSync(path.join(root, '.joserah', 'config.json'), 'utf8').replace(/^\uFEFF/, '');
  const parsed = JSON.parse(raw);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('config is not a plain object');
  }
  return parsed;
}

function resolveTrust(cfg) {
  if (cfg.trust === undefined || cfg.trust === null || cfg.trust === '') {
    return defaultTrustFor(cfg.kind);
  }
  if (cfg.trust === 'owner' || cfg.trust === 'guest') {
    return cfg.trust;
  }
  return 'guest';
}

function handlePreToolUse(root, sessionCwd, input) {
  const toolName = (input.toolCall && typeof input.toolCall.name === 'string') ? input.toolCall.name.trim() : '';
  const args = (input.toolCall && input.toolCall.args && typeof input.toolCall.args === 'object' && !Array.isArray(input.toolCall.args))
    ? input.toolCall.args
    : {};

  let cfg;
  try {
    cfg = readStrictConfig(root);
  } catch {
    return { decision: 'deny', reason: '[vault] PreToolUse guard failed closed: unreadable .joserah/config.json.' };
  }
  const trust = resolveTrust(cfg);
  const hostPaths = hostPathsFor(cfg, root);
  const keysDir = path.join(root, 'keys');
  const keysAgents = path.resolve(keysDir, 'AGENTS.md');
  const personalDir = path.resolve(root, '.joserah', 'personal');
  const conversationsDir = path.resolve(root, '.joserah', 'conversations');
  const personalPrivate = path.join(personalDir, 'private');
  const conversationsPrivate = path.join(conversationsDir, 'private');

  if (READ_FILE_TOOLS.has(toolName) || WRITE_FILE_TOOLS.has(toolName)) {
    const rawPaths = extractStringValues(args, FILE_PATH_KEYS);
    if (!rawPaths.length) {
      return { decision: 'deny', reason: `[vault] PreToolUse guard failed closed: missing target path for ${toolName}.` };
    }
    let targets;
    try {
      targets = rawPaths.map((p) => normalizePathArg(p, sessionCwd));
    } catch {
      return { decision: 'deny', reason: `[vault] PreToolUse guard failed closed: invalid target path URI for ${toolName}.` };
    }
    for (const target of targets) {
      if (isInside(target, keysDir)) {
        if (READ_FILE_TOOLS.has(toolName) && toolName !== 'read_notebook' && path.resolve(target) === keysAgents) {
          continue;
        }
        return { decision: 'deny', reason: '[vault] Access to keys/ is blocked (only read_file/view_file on keys/AGENTS.md is allowed).' };
      }
      if (isInside(target, personalPrivate) || isInside(target, conversationsPrivate)) {
        return { decision: 'deny', reason: '[privacy] Access to private workspace directories is blocked.' };
      }
      if (trust === 'guest') {
        if (!isInside(target, root) || hostPaths.some((hp) => isInside(target, hp))) {
          return { decision: 'deny', reason: '[guest] Access outside this guest workspace is blocked.' };
        }
      }
    }
    return { decision: 'allow' };
  }

  if (LIST_DIR_TOOLS.has(toolName) || SEARCH_TOOLS.has(toolName)) {
    const rawDirs = extractStringValues(args, SEARCH_DIR_KEYS);
    if (LIST_DIR_TOOLS.has(toolName) && !rawDirs.length) {
      return { decision: 'deny', reason: `[vault] PreToolUse guard failed closed: missing target directory for ${toolName}.` };
    }
    let targets;
    try {
      targets = rawDirs.length
        ? rawDirs.map((p) => normalizePathArg(p, sessionCwd))
        : [path.resolve(sessionCwd)];
    } catch {
      return { decision: 'deny', reason: `[vault] PreToolUse guard failed closed: invalid target directory URI for ${toolName}.` };
    }

    const queryValues = extractStringValues(args, SEARCH_QUERY_KEYS);
    for (const qv of queryValues) {
      if (SEARCH_QUERY_SENSITIVE_RE.test(qv)) {
        return { decision: 'deny', reason: '[privacy] Search query referencing keys/secrets.json or private directories is blocked.' };
      }
    }

    const anyTargetTouchesKeys = targets.some((dir) => isInside(keysDir, dir));
    const filterValues = extractStringValues(args, SEARCH_FILTER_KEYS);
    for (const fv of filterValues) {
      const stripped = fv.replace(KEYS_AGENTS_MD_RE, '');
      if (SEARCH_FILTER_PRIVATE_RE.test(stripped)) {
        return { decision: 'deny', reason: '[privacy] Search filter/pattern referencing private directories is blocked.' };
      }
      if (anyTargetTouchesKeys && SEARCH_FILTER_KEYS_RE.test(stripped)) {
        return { decision: 'deny', reason: '[vault] Search filter/pattern referencing keys/ is blocked.' };
      }
    }

    const excludes = extractStringValues(args, SEARCH_EXCLUDE_KEYS);
    const excludesPrivate = excludes.some((e) => PRIVATE_EXCLUDE_RE.test(e));
    const excludesKeys = excludes.some((e) => KEYS_EXCLUDE_RE.test(e));

    for (const dir of targets) {
      if (isInside(dir, keysDir)) {
        return { decision: 'deny', reason: '[vault] Listing or searching inside keys/ is blocked.' };
      }
      if (isInside(dir, personalPrivate) || isInside(dir, conversationsPrivate)) {
        return { decision: 'deny', reason: '[privacy] Listing or searching inside private workspace directories is blocked.' };
      }
      if (SEARCH_TOOLS.has(toolName)) {
        const hitsPrivateAncestor = isInside(personalPrivate, dir) || isInside(conversationsPrivate, dir);
        const hitsKeysAncestor = isInside(keysDir, dir);
        if ((hitsPrivateAncestor && !excludesPrivate) || (hitsKeysAncestor && !excludesKeys)) {
          return { decision: 'deny', reason: '[privacy] Recursive search at workspace/.joserah root requires scoping SearchPath to a subfolder or excluding keys/ and private/.' };
        }
      }
      if (trust === 'guest') {
        if (!isInside(dir, root) || hostPaths.some((hp) => isInside(dir, hp) || isInside(hp, dir))) {
          return { decision: 'deny', reason: '[guest] Listing or searching outside this guest workspace is blocked.' };
        }
      }
    }
    return { decision: 'allow' };
  }

  if (SHELL_TOOLS.has(toolName)) {
    const cmd = [args.CommandLine, args.commandLine, args.Command, args.command].find((v) => typeof v === 'string');
    if (cmd === undefined) {
      return { decision: 'deny', reason: `[vault] PreToolUse guard failed closed: missing command line for ${toolName}.` };
    }
    const directDeny = checkDirectVaultAndPrivate(cmd);
    if (directDeny) return directDeny;
    const ctx = {
      root: path.resolve(root),
      trust,
      hostPaths,
      keysDir: path.resolve(keysDir),
      personalPrivate: path.resolve(personalPrivate),
      conversationsPrivate: path.resolve(conversationsPrivate),
    };
    const shellDeny = checkShellCommand(cmd, path.resolve(sessionCwd), ctx);
    if (shellDeny) return shellDeny;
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
  const targetPath = args.Path || args.TargetFile || args.AbsolutePath || args.path || args.targetFile || args.absolutePath;
  const cmd = args.CommandLine || args.commandLine || args.Command || args.command;

  if (POST_WRITE_TOOLS.has(toolName) && targetPath && cfg.dailyTracker !== false) {
    try {
      const absPath = path.resolve(sessionCwd, String(targetPath));
      const r = jobsCheck.afterWrite(root, absPath, new Date());
      if (r && r.errors && r.errors.length) {
        enqueueNotice(queue, `[jobs] ${path.basename(absPath)}: ${r.errors.join('; ')}`);
      }
    } catch { /* best-effort */ }
  } else if (SHELL_TOOLS.has(toolName) && cmd) {
    const notice = spawnHook('hooks/post-tool-use.js', {
      cwd: sessionCwd,
      input: JSON.stringify({
        tool_input: { command: String(cmd) },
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
    if (EVENT === 'PreToolUse') {
      if (!raw || !raw.trim()) {
        outJson({ decision: 'deny', reason: '[vault] PreToolUse guard failed closed on invalid hook payload.' });
        return;
      }
      let input;
      try {
        input = JSON.parse(raw);
      } catch {
        outJson({ decision: 'deny', reason: '[vault] PreToolUse guard failed closed on invalid hook payload.' });
        return;
      }
      if (!input || typeof input !== 'object' || Array.isArray(input)) {
        outJson({ decision: 'deny', reason: '[vault] PreToolUse guard failed closed on invalid hook payload.' });
        return;
      }
      const rawCwd = input.cwd || (Array.isArray(input.workspacePaths) && input.workspacePaths[0]);
      if (typeof rawCwd !== 'string' || !rawCwd.trim()) {
        outJson({ decision: 'deny', reason: '[vault] PreToolUse guard failed closed on invalid hook payload.' });
        return;
      }
      if (!input.toolCall || typeof input.toolCall !== 'object' || Array.isArray(input.toolCall) ||
          typeof input.toolCall.name !== 'string' || !input.toolCall.name.trim()) {
        outJson({ decision: 'deny', reason: '[vault] PreToolUse guard failed closed on invalid hook payload.' });
        return;
      }
      const sessionCwd = path.resolve(rawCwd);
      const root = findWorkspace(sessionCwd);
      if (!root) {
        outJson({ decision: 'allow' });
        return;
      }
      outJson(handlePreToolUse(root, sessionCwd, input));
      return;
    }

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
    else if (EVENT === 'PostToolUse') result = handlePostToolUse(root, sessionCwd, input);
    outJson(result);
  } catch {
    if (EVENT === 'PreToolUse') {
      outJson({ decision: 'deny', reason: '[vault] PreToolUse guard failed closed on internal error.' });
    } else {
      outJson({});
    }
  }
})();
