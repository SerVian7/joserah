'use strict';
/**
 * work-stage.js — which stage a worker is in, for the screen's job lanes (R-A16). Read only from real signals: the tool
 * it calls now, or the stage it states itself. No model call, no timer, no guessed percentage. Shared by the crew hook
 * (hooks/jobs.js) and the app's job runner (server/src/jobs.ts).
 *
 * - From what it does: each tool call maps to an activity (read, web, write, run, delegate); a stage line is written
 *   only when the activity changes, `of` = the activities the step has gone through, in the order first seen.
 * - Stated by the worker, which wins from then on: a line in its `.progress` checkpoint (the file it already writes
 *   after every finished unit), optionally after its `HHMM ` time:
 *     stage 2/5: link shelf     -> stage 2 of 5 is "link shelf"; progress 1 / 5 stages done
 *     stage: link shelf         -> a named stage with no count; progress = finished-unit lines so far
 *   Every other non-empty line is one finished unit.
 */
const ACTS = {
  read: { label: 'Okuyor', glyph: 'oku' },
  web: { label: 'Web’de bakıyor', glyph: 'web' },
  write: { label: 'Yazıyor', glyph: 'yaz' },
  run: { label: 'Komut çalıştırıyor', glyph: '>_' },
  delegate: { label: 'İş devrediyor', glyph: '⇢' },
};
const TOOLS = {
  Read: 'read', Grep: 'read', Glob: 'read', LS: 'read', NotebookRead: 'read',
  WebFetch: 'web', WebSearch: 'web',
  Write: 'write', Edit: 'write', MultiEdit: 'write', NotebookEdit: 'write',
  Bash: 'run', PowerShell: 'run',
  Agent: 'delegate', Task: 'delegate', SendMessage: 'delegate',
};
const activityOf = (tool) => (Object.prototype.hasOwnProperty.call(TOOLS, tool) ? TOOLS[tool] : null);

/**
 * The stage line for a tool call, or null when the activity did not change (or the tool says nothing).
 * `state` = {act?, acts?} kept per step by the caller; it is updated in place.
 */
function activityStage(tool, state) {
  const act = activityOf(tool);
  if (!act || act === state.act) return null;
  state.act = act;
  state.acts = [...new Set([...(state.acts || []), act])];
  return { kind: 'stage', key: act, of: state.acts.map((k) => ({ key: k, ...ACTS[k] })) };
}

const STAGE = /^(?:\d{3,4}\s+)?stage\s*(?:(\d{1,3})\s*\/\s*(\d{1,3}))?\s*:\s*(.+)$/i;
const MAX_STAGES = 12;
/** A .progress checkpoint read into at most one stage line and one progress line (both null when it says nothing). */
function progressLines(text) {
  const lines = String(text || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  let units = 0, cur = null, total = null;
  const named = [];   // unnumbered stages, in order
  const labels = {};  // numbered: i -> label
  for (const l of lines) {
    const m = STAGE.exec(l);
    if (!m) { units++; continue; }
    const label = m[3].trim().slice(0, 60);
    if (m[1] && m[2] && +m[1] >= 1 && +m[1] <= +m[2] && +m[2] <= MAX_STAGES) { cur = { i: +m[1] }; total = +m[2]; labels[+m[1]] = label; }
    else { if (!named.includes(label)) named.push(label); cur = { label }; total = null; }
  }
  if (!cur) return { stage: null, progress: units ? { kind: 'progress', done: units, of: null, unit: 'adım' } : null };
  if (cur.i) {
    const of = Array.from({ length: total }, (_x, k) => ({ key: `s${k + 1}`, label: labels[k + 1] || '', glyph: String(k + 1) }));
    return { stage: { kind: 'stage', key: `s${cur.i}`, of }, progress: { kind: 'progress', done: cur.i - 1, of: total, unit: 'aşama' } };
  }
  const list = named.slice(-MAX_STAGES), at = list.indexOf(cur.label);
  return { stage: { kind: 'stage', key: `n${at + 1}`, of: list.map((l, k) => ({ key: `n${k + 1}`, label: l, glyph: String(k + 1) })) },
    progress: units ? { kind: 'progress', done: units, of: null, unit: 'adım' } : null };
}

module.exports = { ACTS, activityOf, activityStage, progressLines };
