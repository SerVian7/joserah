#!/usr/bin/env node
/**
 * Antigravity native hook adapter for Joserah (strict camelCase protojson).
 *
 * Antigravity launches hooks with OS CWD = <plugin_root> and passes the
 * session's workspace directory in stdin (`cwd` / `workspacePaths[0]`).
 * Translates SessionStart, PreInvocation, PreToolUse, and PostToolUse into
 * existing Joserah helpers and scripts with zero changes to Claude Code hooks.
 *
 * What the command guard can and cannot see. It reads a command's text and never runs it: every
 * stage is reduced to the command that really runs (wrappers and shell keywords off), the directory
 * it runs in, and the paths it names, and one test (reachOf) sets those against the protected
 * directories for reads, searches and copies alike. It stops slips, not someone set on getting
 * round it. Out of its reach, because the text does not say it:
 * - a path a program works out itself: a script file, or code that joins, walks or decodes names;
 * - a name held in a variable (`d=keys; cat $d/x`) or handed on by a pipe or a loop
 *   (`ls | xargs cat`, `for d in *`); a variable at the front of a path is taken as the root;
 * - a link that leads into a protected directory, and a `cd` made inside { … } for what follows it;
 * - a directory given to a program not listed here (a container mount, an archiver), and the
 *   recursive forms of PowerShell and cmd; a file named under a protected directory is seen
 *   whatever the program.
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
// Verbs that open or change the directory they are given by its bare name
const DIR_VERBS = new Set([
  'ls', 'dir', 'find', 'tree', 'rm', 'cp', 'mv', 'scp', 'tar', 'zip', 'rsync', 'chmod', 'chown',
  'grep', 'egrep', 'fgrep', 'zgrep', 'rg', 'ripgrep', 'ag', 'ack', 'fd', 'fdfind', 'locate', 'stat', 'file', 'du',
  'cat', 'head', 'tail', 'less', 'more', 'bat', 'strings', 'xxd', 'hexdump', 'od', 'base64',
]);
const CD_VERBS = new Set(['cd', 'chdir', 'pushd', 'popd', 'set-location', 'push-location', 'pop-location']);
const ALLOWED_KEYS_SEG_RE = /^\s*node\s+["']?[^\s"']*secret\.js["']?\s+--import\s+|^\s*node\s+["']?[^\s"']*secret-scan\.js["']?(?:\s|$)/;
const GUEST_CMD_RE = /^(?:shutdown|reboot|halt|poweroff|taskkill|kill|pkill|killall|systemctl|service|sc|docker|podman|docker-compose|apt|apt-get|choco|winget|powershell|pwsh|cmd|wmic)(?:\s|$)|^(?:npm\s+install\s+-g|pip3?\s+install)(?:\s|$)/i;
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

const VAULT_DENY = { decision: 'deny', reason: '[vault] Direct shell access to keys/ is blocked. Only `node .joserah/tools/secret.js --import ...` or `secret-scan.js` may touch keys/ (never keys/secrets.json directly).' };
const PRIVACY_DENY = { decision: 'deny', reason: '[privacy] Shell access to private workspace directories is blocked.' };
const SHELL_RECURSIVE_DENY_REASON = '[privacy] Recursive shell search/walk/copy covering workspace root or .joserah must scope to a subfolder or explicitly exclude protected directories (e.g. --glob \'!keys/**\' --glob \'!*private*\', --exclude-dir={keys,private}, --exclude=keys --exclude=private, or -not -path \'*/keys/*\' -not -path \'*/private/*\').';

// How each search, walk or copy verb reads its words. short/long: flags that take a value;
// pattern: the first plain word is a pattern unless one of these flags gives it; recursive: the
// flags that make it descend (none listed: it always does); exclude: flags that leave a directory
// out; depth: flags that limit how deep it goes; info: flags that only print; copies: it reads
// what it copies, and output says which word is its destination.
const GREP_SPEC = {
  short: new Set('efmABCdD'),
  long: new Set([
    '--regexp', '--file', '--exclude', '--exclude-dir', '--exclude-from', '--include',
    '--label', '--directories', '--binary-files', '--color', '--colour',
    '--context', '--after-context', '--before-context', '--max-count', '--group-separator',
  ]),
  pattern: ['-e', '--regexp', '-f', '--file'],
  recursive: ['-r', '-R', '--recursive', '--dereference-recursive'],
  exclude: ['--exclude-dir'],
  info: ['-V'],
};
const RG_SPEC = {
  short: new Set('efgtTmABCjEMrd'),
  long: new Set([
    '--regexp', '--file', '--glob', '--iglob', '--type', '--type-not', '--type-add',
    '--max-count', '--context', '--after-context', '--before-context',
    '--max-depth', '--maxdepth', '--max-filesize', '--threads', '--color', '--colors',
    '--encoding', '--replace', '--pre', '--pre-glob', '--ignore-file',
    '--exclude', '--exclude-dir', '--exclude-from', '--include', '--ignore-dir',
    '--label', '--directories', '--binary-files', '--dfa-size-limit', '--regex-size-limit',
    '--path-separator', '--sort', '--sortr',
  ]),
  pattern: ['-e', '--regexp', '-f', '--file', '--files', '--type-list'],
  exclude: ['--ignore-dir', '--exclude-dir', '--exclude'],
  depth: ['-d', '--max-depth', '--maxdepth'],
  info: ['-V', '-h', '--type-list'],
};
const FD_SPEC = {
  short: new Set('eEtdSojc'),
  long: new Set([
    '--extension', '--exclude', '--type', '--max-depth', '--maxdepth', '--min-depth',
    '--size', '--changed-within', '--changed-before', '--owner', '--threads', '--color',
    '--base-directory', '--search-path', '--ignore-file', '--format', '--path-separator',
    '--strip-cwd-prefix', '--and',
  ]),
  pattern: [],
  exclude: ['-E', '--exclude'],
  depth: ['-d', '--max-depth', '--maxdepth'],
  info: ['-V', '-h'],
  stopAt: new Set(['-x', '--exec', '-X', '--exec-batch']),
};
const VERB_SPECS = {
  grep: GREP_SPEC, egrep: GREP_SPEC, fgrep: GREP_SPEC, zgrep: GREP_SPEC,
  'git grep': { ...GREP_SPEC, recursive: undefined, exclude: [], info: [] },
  'git ls-files': { short: new Set('xX'), long: new Set(['--exclude', '--exclude-from', '--with-tree']) },
  rg: RG_SPEC, ripgrep: RG_SPEC, ag: RG_SPEC, ack: RG_SPEC,
  fd: FD_SPEC, fdfind: FD_SPEC,
  tree: {
    short: new Set('LPIoHT'),
    long: new Set(['--charset', '--filelimit', '--timefmt', '--sort']),
    exclude: ['-I'],
    depth: ['-L'],
  },
  du: {
    short: new Set('dBXt'),
    long: new Set(['--max-depth', '--block-size', '--exclude', '--exclude-from', '--time', '--time-style', '--threshold']),
    exclude: ['--exclude'],
    depth: ['-d', '--max-depth'],
  },
  ls: {
    short: new Set('IwT'),
    long: new Set([
      '--ignore', '--hide', '--width', '--tabsize', '--time', '--time-style', '--color',
      '--format', '--sort', '--quoting-style', '--indicator-style', '--block-size',
    ]),
    recursive: ['-R', '--recursive'],
    exclude: ['-I', '--ignore', '--hide'],
  },
  cp: {
    short: new Set('tS'),
    long: new Set(['--target-directory', '--suffix']),
    recursive: ['-r', '-R', '-a', '--recursive', '--archive'],
    copies: true,
    output: 'last',
  },
  mv: { short: new Set('tS'), long: new Set(['--target-directory', '--suffix']), copies: true, output: 'last' },
  scp: { short: new Set('cFiJlPoSDX'), long: new Set(), recursive: ['-r'], copies: true, output: 'last' },
  rsync: {
    short: new Set('eBfTM'),
    long: new Set([
      '--exclude', '--include', '--exclude-from', '--include-from', '--files-from', '--filter', '--rsh', '--rsync-path',
      '--log-file', '--out-format', '--bwlimit', '--backup-dir', '--suffix', '--chmod', '--chown', '--port',
      '--password-file', '--link-dest', '--compare-dest', '--copy-dest', '--partial-dir', '--temp-dir', '--timeout',
      '--max-size', '--min-size',
    ]),
    recursive: ['-a', '-r', '--archive', '--recursive'],
    exclude: ['--exclude'],
    copies: true,
    output: 'last',
  },
  tar: {
    short: new Set('fCTXbgHIKLNV'),
    long: new Set(['--file', '--directory', '--exclude', '--exclude-from', '--files-from', '--format', '--transform', '--use-compress-program']),
    recursive: ['-c', '-r', '-u', '--create', '--append', '--update'],
    exclude: ['--exclude'],
    copies: true,
  },
  zip: { short: new Set('bntP'), long: new Set(), recursive: ['-r', '-R', '--recurse-paths'], exclude: ['-x'], copies: true, output: 'first' },
};
// Flags of a search verb whose value is text or a name filter, never a file to open
const TEXT_VALUE_FLAGS = new Set(['-e', '--regexp', '--replace', '--exclude', '--include', '--label']);

// What may stand in front of the command that really runs: its options that take a value, those
// that change directory, and how many plain words come before the command.
const COMMAND_WRAPPERS = {
  sudo: { values: ['-u', '-g', '-C', '-D', '-h', '-p', '-r', '-t', '-U', '--chdir', '--user', '--group'], dir: ['-D', '--chdir'] },
  doas: { values: ['-u', '-C'] },
  env: { values: ['-u', '--unset', '-C', '--chdir'], dir: ['-C', '--chdir'] },
  timeout: { values: ['-s', '-k', '--signal', '--kill-after'], operands: 1 },
  nice: { values: ['-n', '--adjustment'] },
  ionice: { values: ['-c', '-n', '--class', '--classdata'] },
  stdbuf: { values: ['-i', '-o', '-e', '--input', '--output', '--error'] },
  time: { values: ['-f', '-o', '--format', '--output'] },
  watch: { values: ['-n', '--interval'] },
  xargs: { values: ['-a', '-d', '-E', '-I', '-L', '-n', '-P', '-s', '--arg-file', '--delimiter', '--max-lines', '--max-args', '--max-procs', '--max-chars'] },
  taskset: { operands: 1 },
  flock: { values: ['-w', '--timeout', '-E'], operands: 1 },
  exec: { values: ['-a'] },
  command: {}, builtin: {}, nohup: {}, setsid: {}, busybox: {}, toybox: {},
};
const GIT_VALUE_FLAGS = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--exec-path']);
// Shell words that only introduce a command: `if cmd`, `then cmd`, `! cmd`, `name() {`, `pattern) cmd`.
const SHELL_KEYWORD_RE = /^\s*(?:(?:if|then|elif|else|do|while|until|coproc|!)(?=[\s(])|time(?=\s+[({])|\{(?=\s)|function\s+[\w:-]+(?:\s*\(\))?|[\w:-]+\s*\(\)|case\s+\S+\s+in(?=\s)|[^\s()'"`]+\)(?=\s))\s*/;
const REDIR_OP_RE = /&?[<>]+[&|]?/y;
const HEREDOC_RE = /<<(-?)[ \t]*(?:'([^'\n]+)'|"([^"\n]+)"|\\?([^\s<>|&;()'"`]+))/y;

/**
 * Lifts out of a command text what the splitters below must not trip over: command and process
 * substitutions become `$_S<n>_`, here-document bodies `<<_D<n>_` (both kept in `nested`), and
 * comments go. mode: '' the whole text, ')' inside $( … ) up to its end, 'doc' a here-document body.
 */
function liftNested(text, nested, start = 0, mode = '') {
  const out = [];
  const inner = { subs: [], docs: [] };
  let pending = [];
  let inDouble = mode === 'doc';
  let parens = 0;
  let i = start;
  const keepSub = (body, mark = '') => out.push(`${mark}$_S${nested.subs.push(body.trim()) - 1}_`);
  while (i < text.length) {
    const ch = text[i];
    const next = text[i + 1];
    if (ch === '\\' && next !== undefined) {
      if (next !== '\n') out.push(ch + next);
      i += 2;
      continue;
    }
    if (ch === '`') {
      let j = i + 1;
      while (j < text.length && text[j] !== '`') j += text[j] === '\\' ? 2 : 1;
      keepSub(text.slice(i + 1, j).replace(/\\([`\\$])/g, '$1'));
      i = j + 1;
      continue;
    }
    const isProcess = !inDouble && (ch === '<' || ch === '>') && next === '(';
    if (isProcess || (ch === '$' && next === '(' && text[i + 2] !== '(')) {
      const { end } = liftNested(text, inner, i + 2, ')');
      keepSub(text.slice(i + 2, end), isProcess ? ' /dev/fd/' : '');
      i = end + 1;
      continue;
    }
    if (inDouble) {
      if (ch === '"' && mode !== 'doc') inDouble = false;
      out.push(ch);
      i += 1;
      continue;
    }
    if (ch === "'") {
      const close = text.indexOf("'", i + 1);
      const end = close === -1 ? text.length : close + 1;
      out.push(text.slice(i, end));
      i = end;
      continue;
    }
    if (ch === '$' && (next === "'" || next === '"')) { i += 1; continue; }
    if (ch === '#' && /(?:^|[\s;&|(])$/.test(out.length ? out[out.length - 1] : '')) {
      while (i < text.length && text[i] !== '\n') i += 1;
      continue;
    }
    if (text.startsWith('<<<', i)) { out.push('<<<'); i += 3; continue; }
    HEREDOC_RE.lastIndex = i;
    const m = ch === '<' ? HEREDOC_RE.exec(text) : null;
    if (m) {
      pending.push({ at: out.length, tabs: m[1] === '-', word: m[2] || m[3] || m[4], literal: !m[4] || m[0].includes('\\') });
      out.push(m[0]);
      i += m[0].length;
      continue;
    }
    if (ch === '\n' && pending.length) {
      out.push(ch);
      i += 1;
      for (const doc of pending) {
        const lines = text.slice(i).split('\n');
        const last = lines.findIndex((l) => (doc.tabs ? l.replace(/^\t+/, '') : l).replace(/\r$/, '') === doc.word);
        if (last === -1) break; // no end line: the text stays where it is and is read as commands
        out[doc.at] = `<<_D${nested.docs.push({ body: lines.slice(0, last).join('\n'), literal: doc.literal }) - 1}_`;
        i += lines.slice(0, last + 1).join('\n').length + 1;
      }
      pending = [];
      continue;
    }
    if (ch === '"') inDouble = true;
    else if (ch === '(') parens += 1;
    else if (ch === ')') {
      if (mode === ')' && parens === 0) break;
      parens -= 1;
    }
    out.push(ch);
    i += 1;
  }
  return { text: out.join(''), end: i };
}

/** Clauses with the operator that ends each: { text, op }. */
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
        if (cur.trim()) clauses.push({ text: cur, op: ch + ch });
        cur = '';
        i += 2;
        continue;
      }
      if (ch === ';' || ch === '\n') {
        if (cur.trim()) clauses.push({ text: cur, op: ch });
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
        if (cur.trim()) clauses.push({ text: cur, op: ch });
        cur = '';
        i += 1;
        continue;
      }
    }
    cur += ch;
    i += 1;
  }
  if (cur.trim()) clauses.push({ text: cur, op: '' });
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

/** The command text a stage runs through `eval`, `sh -c` or one quoted string (watch "cmd"), or null. */
function extractShellWrapperCommand(tokens) {
  if (!tokens.length) return null;
  const verb = verbOf(tokens);
  if (verb === 'eval' || (tokens[0].quoted && /\s/.test(tokens[0].value))) return tokens.slice(verb === 'eval' ? 1 : 0).map((t) => t.value).join(' ');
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
    return PRIVACY_DENY;
  }
  return null;
}

/**
 * Words of one stage. `value` is the word as the shell passes it on, `raw` keeps its backslashes
 * (Windows separators), `glob` says an unquoted wildcard or brace is in it, `redirect` is the
 * operator when the word is a redirection's target.
 */
function tokenizeShell(seg) {
  const tokens = [];
  let i = 0;
  const readWord = () => {
    const word = { value: '', raw: '', glob: false, quoted: false };
    let quote = '';
    while (i < seg.length) {
      const ch = seg[i];
      if (quote ? ch === quote : (ch === "'" || ch === '"')) {
        quote = quote ? '' : ch;
        word.quoted = true;
        i += 1;
        continue;
      }
      if (ch === '\\' && quote !== "'" && i + 1 < seg.length) {
        word.raw += ch + seg[i + 1];
        word.value += (quote && !/["\\$`]/.test(seg[i + 1]) ? ch : '') + seg[i + 1];
        i += 2;
        continue;
      }
      if (!quote) {
        if (/[\s<>]/.test(ch)) break;
        if (/[*?[{]/.test(ch) && !(ch === '{' && seg[i - 1] === '$')) word.glob = true;
      }
      word.value += ch;
      word.raw += ch;
      i += 1;
    }
    return word;
  };
  while (i < seg.length) {
    if (/\s/.test(seg[i])) { i += 1; continue; }
    REDIR_OP_RE.lastIndex = i;
    const op = REDIR_OP_RE.exec(seg);
    if (op) {
      i += op[0].length;
      while (i < seg.length && /\s/.test(seg[i])) i += 1;
      const target = readWord();
      if (op[0] !== '<<') tokens.push({ ...target, redirect: op[0] });
      continue;
    }
    const word = readWord();
    if (!word.quoted && /^\d+$/.test(word.value) && /[<>]/.test(seg[i] || '')) continue; // the 2 of 2>file
    tokens.push(word);
  }
  return tokens;
}

function verbOf(tokens) {
  return tokens.length ? path.basename(tokens[0].value).toLowerCase().replace(/\.exe$/, '') : '';
}

/** Takes assignments and wrappers off the front; `dirs` are the directories a wrapper changes to. */
function stripCommandPrefix(tokens) {
  const dirs = [];
  let xargs = false;
  let idx = 0;
  while (idx < tokens.length) {
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[idx].value)) { idx += 1; continue; }
    const name = verbOf(tokens.slice(idx, idx + 1));
    if (!Object.hasOwn(COMMAND_WRAPPERS, name)) break;
    const { values = [], dir = [], operands = 0 } = COMMAND_WRAPPERS[name];
    if (name === 'xargs') xargs = true;
    idx += 1;
    while (idx < tokens.length && /^-./.test(tokens[idx].value)) {
      const v = tokens[idx].value;
      idx += 1;
      if (v === '--') break;
      if (name === 'command' && /^-[vV]+$/.test(v)) return { prefix: tokens, tokens: [], dirs, xargs };
      const eq = v.indexOf('=');
      if (eq !== -1 && dir.includes(v.slice(0, eq))) dirs.push({ value: v.slice(eq + 1), raw: '' });
      if (!values.includes(v)) continue;
      if (dir.includes(v) && idx < tokens.length) dirs.push(tokens[idx]);
      idx += 1;
    }
    idx += operands;
  }
  const prefix = tokens.slice(0, idx);
  const rest = tokens.slice(idx);
  if (verbOf(rest) !== 'git') return { prefix, tokens: rest, dirs, xargs };

  // git grep and git ls-files walk a tree like the search verbs do; -C is where they start
  let at = 1;
  while (at < rest.length && /^-./.test(rest[at].value)) {
    if (rest[at].value === '-C' && rest[at + 1]) dirs.push(rest[at + 1]);
    at += GIT_VALUE_FLAGS.has(rest[at].value) ? 2 : 1;
  }
  const sub = rest[at] ? rest[at].value : '';
  const walks = sub === 'grep' || sub === 'ls-files';
  return { prefix, tokens: walks ? [{ value: `git ${sub}`, raw: '' }, ...rest.slice(at + 1)] : rest, dirs, xargs };
}

/** What the checks ask about one pipeline stage: the command that really runs, and where. */
function resolveStage(stageSeg, effectiveCwd, ctx) {
  const words = tokenizeShell(stageSeg);
  const redirects = words.filter((t) => t.redirect);
  const { prefix, tokens, dirs, xargs } = stripCommandPrefix(words.filter((t) => !t.redirect));
  const cwd = dirs.reduce((base, tok) => resolveSearchTarget(tok, base, ctx).path, effectiveCwd);
  return { prefix, tokens, redirects, xargs, cwd, verb: verbOf(tokens), args: tokens.slice(1) };
}

function isDirectory(p) {
  try { return fs.statSync(p).isDirectory(); } catch { return false; }
}

/** Directory after a cd or pushd stage, null when the stage is neither. An unknown target counts as the root. */
function applyCdTarget({ verb, args, cwd }, ctx) {
  if (!CD_VERBS.has(verb)) return null;
  const target = args.find((t) => t.value === '-' || !/^-/.test(t.value));
  if (!target) return verb === 'cd' || verb === 'chdir' ? os.homedir() : ctx.root;
  if (target.value === '-' || /^\+\d+$/.test(target.value)) return ctx.root;
  const resolved = resolveSearchTarget(target, cwd, ctx);
  return resolved.partial ? ctx.root : resolved.path;
}

function parseOptionDrivenArgs(args, shortValueFlags, longValueFlags) {
  const positionals = [];
  const parsedFlags = [];
  let afterDoubleDash = false;
  for (let i = 0; i < args.length; i += 1) {
    const tok = args[i];
    const v = tok.value;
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
            parsedFlags.push({ flag, val: attached, valTok: { value: attached, raw: '', glob: tok.glob }, tok });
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

const FIND_PATTERN_TESTS = new Set(['-path', '-ipath', '-name', '-iname', '-wholename', '-iwholename', '-regex', '-iregex', '-lname', '-ilname']);
const isGitExclude = (tok) => /^:(?:[!^]|\(exclude\))/.test(tok.value);

/** Does this flag leave a directory out? rg's --glob does only when it starts with `!`. */
function isExclusionFlag(verb, pf) {
  if (RG_FAMILY_VERBS.has(verb) && ['--glob', '--iglob', '-g'].includes(pf.flag)) return String(pf.val || '').trim().startsWith('!');
  return Object.hasOwn(VERB_SPECS, verb) && (VERB_SPECS[verb].exclude || []).includes(pf.flag);
}

function hasExclusionFor(verb, args, parsedFlags, needle) {
  if (verb === 'find') {
    return args.some((tok, i) => {
      const at = (n) => (args[i + n] ? args[i + n].value : '');
      if (!FIND_PATTERN_TESTS.has(tok.value) || !matchesNeedle(at(1), needle)) return false;
      return at(-1) === '-not' || at(-1) === '!' || at(2) === '-prune' || at(3) === '-prune';
    });
  }
  if (verb.startsWith('git ')) return args.some((tok) => isGitExclude(tok) && matchesNeedle(tok.value, needle));
  return parsedFlags.some((pf) => isExclusionFlag(verb, pf) && matchesNeedle(pf.val, needle));
}

function expandBraces(text) {
  const m = /^(.*?)\{([^{}]*,[^{}]*)\}(.*)$/s.exec(text);
  if (!m) return [text];
  return m[2].split(',').slice(0, 20).flatMap((part) => expandBraces(m[1] + part + m[3])).slice(0, 200);
}

/**
 * One path word against its directory: { path, glob, unknown, partial }. An unknown variable at the
 * front is taken as the workspace root (unknown); one further in stays as text (partial).
 */
function resolveSearchTarget(tok, baseCwd, ctx) {
  let expanded = (process.platform === 'win32' && tok.raw ? tok.raw : tok.value)
    .replace(/^~(?=[\\/]|$)/, () => os.homedir())
    .replace(/\$(?:HOME\b|\{HOME\})/g, () => os.homedir())
    .replace(/\$(?:PWD\b|\{PWD\})/g, () => baseCwd);
  const lead = /^\$(?:\{[^}]*\}|\w+|.)/.exec(expanded);
  if (lead) expanded = ctx.root + expanded.slice(lead[0].length);
  return {
    path: path.resolve(baseCwd, expanded),
    glob: Boolean(tok.glob) || /[*?[]/.test(baseCwd),
    unknown: Boolean(lead),
    partial: /\$[\w{]/.test(expanded),
  };
}

const pathParts = (p) => p.split(/[\\/]+/).filter(Boolean);

function matchesPart(pattern, name, glob) {
  if (pattern.toLowerCase() === name.toLowerCase()) return true;
  if (!glob || !/[*?[]/.test(pattern)) return false;
  if (name.startsWith('.') && !pattern.startsWith('.')) return false; // the shell skips dot names
  const source = pattern.replace(/\*+|\?|\[[!^]?[^\]]+\]|[\s\S]/g, (m) => {
    if (m[0] === '*') return '.*';
    if (m === '?') return '.';
    if (m.length === 1) return escapeReg(m);
    const negated = /^\[[!^]/.test(m);
    return `[${negated ? '^' : ''}${m.slice(negated ? 2 : 1, -1).replace(/[\\\]^[]/g, '\\$&')}]`;
  });
  try { return new RegExp(`^${source}$`, 'i').test(name); } catch { return true; }
}

/**
 * How a path, wildcards included, stands to a protected directory: 'inside' (rest = what follows),
 * 'self', 'above' (depth = levels down to it), or null.
 */
function reachOf(target, glob, protectedDir) {
  const t = pathParts(target);
  const d = pathParts(protectedDir);
  const walk = (i, j) => {
    if (j === d.length) return i === t.length ? { kind: 'self', depth: 0 } : { kind: 'inside', rest: t.slice(i) };
    if (i === t.length) return { kind: 'above', depth: d.length - j };
    if (glob && t[i] === '**') return walk(i, j + 1) || walk(i + 1, j);
    return matchesPart(t[i], d[j], glob) ? walk(i + 1, j + 1) : null;
  };
  return walk(0, 0);
}

/** Every protected directory a path word touches. guessUnknown: a variable inside the path may be any name. */
function reachedZones(tok, baseCwd, ctx, guessUnknown = false) {
  const variants = tok.glob ? expandBraces(tok.value) : [tok.value];
  return variants.flatMap((value) => {
    const target = resolveSearchTarget(variants.length > 1 ? { value, glob: true } : tok, baseCwd, ctx);
    if (guessUnknown && target.partial) {
      target.path = target.path.replace(/\$(?:\{[^}]*\}|\w+)/g, '*');
      target.glob = true;
    }
    return ctx.zones
      .map((zone) => ({ zone, reach: reachOf(target.path, target.glob, zone.dir), glob: target.glob, unknown: target.unknown }))
      .filter((hit) => hit.reach);
  });
}

const HERE = { value: '.', raw: '.' };

/**
 * What a search, walk or copy verb is given: its path words (never its pattern or its exclusions),
 * whether it descends and how deep, and `named`, all words it may open. Null for any other verb.
 */
function resolveRecursiveTargets({ verb, args, xargs, cwd }, pipeIndex) {
  if (verb === 'find') {
    let i = 0;
    while (i < args.length && /^-(?:[HLPD]|O\d*)$/.test(args[i].value)) i += args[i].value === '-D' ? 2 : 1;
    const start = i;
    while (i < args.length && !/^(?:-|[(!,]$)/.test(args[i].value)) i += 1;
    const paths = args.slice(start, i);
    const at = args.findIndex((t) => t.value === '-maxdepth');
    const opens = args.some((t) => /^-(?:exec|ok)/.test(t.value));
    return {
      isRecursive: true,
      pathTokens: paths.length ? paths : [HERE],
      named: args.filter((t, n) => !(n && FIND_PATTERN_TESTS.has(args[n - 1].value))),
      parsedFlags: args.slice(0, 1).map((t) => ({ flag: t.value.replace(/^-(?=(?:version|help)$)/, '--') })),
      baseOverride: null,
      maxDepth: at === -1 || opens ? Infinity : Number(args[at + 1] && args[at + 1].value),
    };
  }

  const spec = Object.hasOwn(VERB_SPECS, verb) ? VERB_SPECS[verb] : null;
  if (!spec) return null;
  const cut = spec.stopAt ? args.findIndex((t) => spec.stopAt.has(t.value)) : -1;
  let own = cut === -1 ? args : args.slice(0, cut);
  // tar's first word may be its options without a dash
  if (verb === 'tar' && own.length && /^[A-Za-z]+$/.test(own[0].value)) own = [{ value: `-${own[0].value}`, raw: '' }, ...own.slice(1)];
  const { positionals, parsedFlags } = parseOptionDrivenArgs(own, spec.short, spec.long);
  const has = (...flags) => parsedFlags.some((pf) => flags.includes(pf.flag));
  const valueToken = (pf) => pf.valTok || { value: String(pf.val), raw: '' };

  let words = spec.pattern && !has(...spec.pattern) ? positionals.slice(1) : positionals;
  if (verb === 'zip') { // everything after -x is left out
    const x = own.findIndex((t) => t.value === '-x');
    if (x !== -1) {
      own.slice(x + 1).forEach((t) => parsedFlags.push({ flag: '-x', val: t.value }));
      words = words.filter((t) => own.indexOf(t) < x);
    }
  }
  const named = [
    ...words.filter((t) => !(verb.startsWith('git ') && isGitExclude(t))),
    ...parsedFlags.filter((pf) => pf.val && !isExclusionFlag(verb, pf) && !(spec.pattern && TEXT_VALUE_FLAGS.has(pf.flag))).map(valueToken),
    ...(cut === -1 ? [] : args.slice(cut)),
  ];
  const isRecursive = !spec.recursive || has(...spec.recursive)
    || parsedFlags.some((pf) => (pf.flag === '-d' || pf.flag === '--directories') && pf.val === 'recurse');

  let pathTokens = words;
  let baseOverride = null;
  if (spec.copies) {
    if (spec.output === 'last' && !has('-t', '--target-directory')) pathTokens = words.slice(0, -1);
    if (spec.output === 'first') pathTokens = words.slice(1);
    pathTokens = pathTokens.filter((t) => !/^[^\\/]{2,}:/.test(t.value)); // host:path is another machine
    if (verb === 'tar') { // each -C counts for the words after it
      const dirs = parsedFlags.filter((pf) => (pf.flag === '-C' || pf.flag === '--directory') && pf.val);
      pathTokens = pathTokens.map((t) => {
        const before = dirs.filter((pf) => own.indexOf(pf.tok) < own.indexOf(t)).pop();
        return before ? { ...t, base: valueToken(before) } : t;
      });
    }
  } else {
    if (verb === 'fd' || verb === 'fdfind') {
      const base = parsedFlags.find((pf) => pf.flag === '--base-directory' && pf.val);
      if (base) baseOverride = valueToken(base);
      pathTokens = [...parsedFlags.filter((pf) => pf.flag === '--search-path' && pf.val).map(valueToken), ...words];
    }
    // git also takes revisions and patterns there: only what is on disk narrows the walk
    if (verb.startsWith('git ')) pathTokens = words.filter((t) => fs.existsSync(path.resolve(cwd, t.value)));
    // rg reads a piped stdin instead of the directory; grep -r walks the directory all the same.
    // Behind xargs the names come from the pipe.
    const readsStdin = xargs || (RG_FAMILY_VERBS.has(verb) && pipeIndex > 0);
    if (!pathTokens.length && !readsStdin) pathTokens = [HERE];
  }

  const depth = parsedFlags.filter((pf) => (spec.depth || []).includes(pf.flag)).pop();
  const totalOnly = verb === 'du' && has('-s', '--summarize');
  return { isRecursive, pathTokens, named, parsedFlags, baseOverride, maxDepth: totalOnly ? 0 : Number(depth ? depth.val : Infinity) };
}

function checkRecursiveSearchStage(stage, pipeIndex, feedsXargs, ctx) {
  const { verb, args, cwd } = stage;
  const targets = resolveRecursiveTargets(stage, pipeIndex);
  if (!targets || !targets.isRecursive) return null;
  // Tracked names alone are no content; handed on to a reader they are a walk
  if (verb === 'git ls-files' && !feedsXargs) return null;
  const { pathTokens, parsedFlags, baseOverride } = targets;
  const spec = VERB_SPECS[verb] || {};
  if (parsedFlags.some((pf) => ['--version', '--help', ...(spec.info || [])].includes(pf.flag))) return null;
  const maxDepth = feedsXargs || Number.isNaN(targets.maxDepth) ? Infinity : targets.maxDepth;
  const baseCwd = baseOverride ? resolveSearchTarget(baseOverride, cwd, ctx).path : cwd;
  // git reads tracked files only, and keys/ is never tracked
  const trackedOnly = verb.startsWith('git ') && !parsedFlags.some((pf) => pf.flag === '--no-index' || pf.flag === '--no-exclude-standard');

  for (const tok of pathTokens) {
    const base = tok.base ? resolveSearchTarget(tok.base, baseCwd, ctx).path : baseCwd;
    for (const { zone, reach, glob, unknown } of reachedZones(tok, base, ctx, true)) {
      if (trackedOnly && zone.needle === 'keys') continue;
      if (reach.kind === 'inside' || (reach.kind === 'self' && !glob)) return zone.deny;
      if (spec.copies && unknown && reach.kind === 'above') continue; // `cp -r "$SRC" x`: no sign of the root
      if (maxDepth <= reach.depth) continue;
      if (!hasExclusionFor(verb, args, parsedFlags, zone.needle)) return { decision: 'deny', reason: SHELL_RECURSIVE_DENY_REASON };
    }
    if (ctx.trust === 'guest' && !spec.copies) {
      const full = resolveSearchTarget(tok, base, ctx).path;
      const wild = full.search(/[*?[{]/);
      const dir = wild === -1 ? full : path.dirname(`${full.slice(0, wild)}x`);
      if (!isInside(dir, ctx.root) || ctx.hostPaths.some((hp) => isInside(dir, hp) || isInside(hp, dir))) {
        return { decision: 'deny', reason: '[guest] Shell search/walk outside this guest workspace is blocked.' };
      }
    }
  }
  return null;
}

/** The ways one word can name a path: whole, after a flag letter, `=` or `@`, or spelled out inside a longer text. */
function pathCandidates({ value, glob, redirect }, cwd) {
  const whole = [];
  if (redirect !== '<<<' && !/\s/.test(value)) {
    whole.push(value);
    if (/^-[A-Za-z]./.test(value)) whole.push(value.slice(2));
    const tail = /[=@](.+)$/.exec(value);
    if (tail) whole.push(tail[1].replace(/^@/, ''));
  }
  const inText = value.split(/[\s"'=(),;<>`|&]+/).filter((w) => /[^\\/]/.test(w) && /keys|private/i.test(cwd + w));
  return [...whole.map((v) => ({ value: v, raw: '', glob, whole: true })), ...inText.map((v) => ({ value: v, raw: '' }))];
}

/** Does any word of the stage open something in a protected directory? */
function checkProtectedPaths(stage, stageSeg, pipeIndex, ctx) {
  const { prefix, args, tokens, redirects, verb, cwd } = stage;
  const targets = resolveRecursiveTargets(stage, pipeIndex);
  const words = [...prefix, ...(targets ? targets.named : tokens), ...redirects];
  // A -C or --directory of the command itself moves the paths beside it
  const bases = [cwd];
  args.forEach((t, i) => {
    if ((t.value === '-C' || t.value === '--directory') && args[i + 1]) bases.push(resolveSearchTarget(args[i + 1], cwd, ctx).path);
  });
  const importer = ALLOWED_KEYS_SEG_RE.test(stageSeg.replace(/^\s*(?:[A-Za-z_][A-Za-z0-9_]*=\S+\s+)*/, ''));
  const listsGlobbed = (verb === 'ls' || verb === 'dir') && !args.some((t) => /^-[A-Za-z]*d|^--directory$/.test(t.value));

  for (const word of words) {
    const raw = word.raw || word.value;
    const spellings = raw.includes('\\') ? [word, { ...word, value: raw.replace(/\\+/g, '/') }] : [word];
    for (const base of bases) {
      for (const cand of spellings.flatMap((w) => pathCandidates(w, base))) {
        for (const { zone, reach, glob } of reachedZones(cand, base, ctx)) {
          if (reach.kind === 'self' && cand.whole && (glob ? listsGlobbed : DIR_VERBS.has(verb))) return zone.deny;
          if (reach.kind !== 'inside') continue;
          if (zone.needle === 'keys' && reach.rest.length === 1) {
            if (/^AGENTS\.md(?:[.,:;!?\])]+\d*)*$/i.test(reach.rest[0])) continue;
            if (importer && !matchesPart(reach.rest[0], 'secrets.json', glob)) continue;
          }
          return zone.deny;
        }
      }
    }
  }
  return null;
}

/** No command runs from inside a protected directory: every plain name there would be one of its files. */
function checkStartDirectory(cwd, ctx) {
  const hit = ctx.zones.find((zone) => {
    const reach = reachOf(cwd, true, zone.dir);
    return reach && reach.kind !== 'above';
  });
  return hit ? hit.deny : null;
}

/** `if`, `then`, `do`, `!`, `name() {` … off the front, up to a ( ) or { } group. */
function stripShellKeywords(seg) {
  let rest = seg;
  while (!unwrapShellGroup(rest)) {
    const m = SHELL_KEYWORD_RE.exec(rest);
    if (!m) break;
    rest = rest.slice(m[0].length);
  }
  return rest;
}

/** Command texts nested in a stage: its substitutions, and a here-document where a shell reads it. */
function nestedCommandsOf(stageSeg, stage, runsStdin, ctx) {
  const { subs, docs } = ctx.nested;
  const commands = [...stageSeg.matchAll(/\$_S(\d+)_/g)].map((m) => subs[m[1]] || '');
  const texts = [...stageSeg.matchAll(/<<_D(\d+)_/g)].map((m) => docs[m[1]]).filter(Boolean);
  for (const doc of texts) {
    if (runsStdin) {
      commands.push(doc.body);
    } else if (!doc.literal) {
      const from = subs.length;
      liftNested(doc.body, ctx.nested, 0, 'doc');
      commands.push(...subs.slice(from));
    }
  }
  if (runsStdin) commands.push(...stage.redirects.filter((t) => t.redirect === '<<<').map((t) => t.value));
  // Otherwise the text is data; it may still be a script, so a protected path spelled out in it counts
  stage.redirects.push(...texts.map((doc) => ({ value: doc.body, raw: '', redirect: '<<<' })));
  return commands;
}

function checkShellCommand(cmd, initialCwd, ctx, depth = 0) {
  if (depth > MAX_SHELL_DEPTH) {
    return { decision: 'deny', reason: '[privacy] Nested shell wrapper/subshell depth limit exceeded.' };
  }
  let effectiveCwd = path.resolve(initialCwd);
  for (const { text: clause, op } of splitTopLevelClauses(liftNested(cmd, ctx.nested).text)) {
    const pipeline = splitTopLevelPipes(clause).map((text) => {
      const seg = stripShellKeywords(text);
      const group = unwrapShellGroup(seg);
      const own = group ? group.rest : seg; // after a group only its redirections follow
      return { group, seg: own, stage: resolveStage(own, effectiveCwd, ctx) };
    });
    const runsStdin = pipeline.some(({ stage }) => SHELL_WRAPPER_VERBS.has(stage.verb) || stage.xargs);

    for (const [pipeIndex, { group, seg, stage }] of pipeline.entries()) {
      if (group) {
        const groupDeny = checkShellCommand(group.inner, effectiveCwd, ctx, depth + 1);
        if (groupDeny) return groupDeny;
      }
      for (const nested of nestedCommandsOf(seg, stage, runsStdin, ctx)) {
        const nestedDeny = checkShellCommand(nested, effectiveCwd, ctx, depth + 1);
        if (nestedDeny) return nestedDeny;
      }
      const pathDeny = checkProtectedPaths(stage, seg, pipeIndex, ctx);
      if (pathDeny) return pathDeny;
      const inlineCmd = extractShellWrapperCommand(stage.tokens);
      if (inlineCmd !== null) {
        const inlineDeny = checkDirectVaultAndPrivate(inlineCmd) || checkShellCommand(inlineCmd, stage.cwd, ctx, depth + 1);
        if (inlineDeny) return inlineDeny;
      }
      const feedsXargs = pipeline.slice(pipeIndex + 1).some((later) => later.stage.xargs);
      const recDeny = checkRecursiveSearchStage(stage, pipeIndex, feedsXargs, ctx);
      if (recDeny) return recDeny;
      if (ctx.trust === 'guest' && GUEST_CMD_RE.test([stage.verb, ...stage.args.map((t) => t.value)].join(' '))) {
        return { decision: 'deny', reason: '[guest] Machine-control command is blocked in a guest workspace.' };
      }
    }

    const nextCwd = pipeline.length === 1 ? applyCdTarget(pipeline[0].stage, ctx) : null;
    // A directory that is not there leaves the shell where it was, unless && stops the rest
    if (nextCwd !== null && (op === '&&' || /[*?[]/.test(nextCwd) || isDirectory(nextCwd))) {
      const startDeny = checkStartDirectory(nextCwd, ctx);
      if (startDeny) return startDeny;
      effectiveCwd = nextCwd;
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
      nested: { subs: [], docs: [] },
      zones: [
        { dir: path.resolve(keysDir), needle: 'keys', deny: VAULT_DENY },
        { dir: path.resolve(personalPrivate), needle: 'private', deny: PRIVACY_DENY },
        { dir: path.resolve(conversationsPrivate), needle: 'private', deny: PRIVACY_DENY },
      ],
    };
    // The tool may name its own directory for the command
    const ownCwd = [args.Cwd, args.cwd].find((v) => typeof v === 'string' && v.trim());
    const startCwd = ownCwd ? normalizePathArg(ownCwd, sessionCwd) : path.resolve(sessionCwd);
    const startDeny = checkStartDirectory(startCwd, ctx);
    if (startDeny) return startDeny;
    const shellDeny = checkShellCommand(cmd, startCwd, ctx);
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
