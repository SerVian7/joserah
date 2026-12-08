'use strict';
/**
 * The main session's (Voice's) default model, set without overriding a user's own (owner, 2026-12-09).
 *
 * Writes `env.ANTHROPIC_DEFAULT_MODEL` into the workspace's `.claude/settings.json`. Claude Code uses that variable
 * only when nothing else names a model: a model the user saved with `/model`, a `model` key in any settings file,
 * `--model` and `ANTHROPIC_MODEL` all win by Claude Code's own rule. The `model` key is not used, because it would
 * beat the user's saved choice at every new session.
 *
 * The plugin tells its own line from the user's by a stamp, `voiceModelStamp`, in `.joserah/config.json`: a value it
 * did not write is never changed. It reads and writes only this workspace's two files, never the user's home folder.
 *
 * action: skipped | wrote | ok | kept-owner | removed | drift (`check: true` writes nothing and says drift instead of wrote; a crew switched off is never drift).
 */
const fs = require('fs');
const path = require('path');
const { stampKey, removeKey } = require('./config-stamp');

const DEFAULT_MODEL = 'sonnet';
const VAR = 'ANTHROPIC_DEFAULT_MODEL';
const KEY = 'voiceModelStamp';

const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8').replace(/^﻿/, ''));

function applyVoiceDefault(root, { check = false, enabled = true } = {}) {
  const sFile = path.join(root, '.claude', 'settings.json');
  const cFile = path.join(root, '.joserah', 'config.json');
  let settings, cfg;
  try { settings = readJson(sFile); cfg = readJson(cFile); } catch { return { action: 'skipped' }; }
  if (!settings || typeof settings !== 'object' || Array.isArray(settings) || !cfg || typeof cfg !== 'object') return { action: 'skipped' };
  const env = settings.env && typeof settings.env === 'object' && !Array.isArray(settings.env) ? settings.env : {};
  const line = env[VAR];
  const stamp = typeof cfg[KEY] === 'string' ? cfg[KEY] : '';

  const save = (nextSettings, edit) => {
    fs.writeFileSync(sFile, JSON.stringify(nextSettings, null, 2) + '\n', 'utf8');
    const text = fs.readFileSync(cFile, 'utf8');
    const out = edit(text);
    if (out.changed) fs.writeFileSync(cFile, out.text, 'utf8');
  };
  const write = () => {
    if (check) return { action: 'drift' };
    save({ ...settings, env: { ...env, [VAR]: DEFAULT_MODEL } }, (text) => stampKey(text, KEY, DEFAULT_MODEL));
    return { action: 'wrote' };
  };

  if (enabled) {
    if ('model' in settings) return { action: 'kept-owner' };
    if (line === undefined) return stamp === '' ? write() : { action: 'kept-owner' };
    if (line !== stamp) return { action: 'kept-owner' };
    return line === DEFAULT_MODEL ? { action: 'ok' } : write();
  }
  if (line !== undefined && stamp !== '' && line === stamp) {
    if (check) return { action: 'skipped' };   // a crew switched off is never drift (crew.js --check)
    const { [VAR]: _gone, ...rest } = env;
    const next = { ...settings };
    if (Object.keys(rest).length) next.env = rest; else delete next.env;
    save(next, (text) => removeKey(text, KEY));
    return { action: 'removed' };
  }
  return { action: 'skipped' };
}

module.exports = { applyVoiceDefault, DEFAULT_MODEL, VAR };
