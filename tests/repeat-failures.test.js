'use strict';
// 0.30.4: owner, 2026-12-14, "TEKRAR!": thirteen failures that happened again, each placed where it belongs.
// Lines already present since 0.30.0-0.30.3 (unasked actions) are pinned in unasked-actions.test.js / short-reply.test.js.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8').replace(/\s+/g, ' ');
const agents = read('templates', 'AGENTS.md');
const sentry = read('templates', 'crew', 'sentry.md');
const secrets = read('skills', 'onepw-secrets', 'SKILL.md');

test('AGENTS.md: the live state and the newest record are read before anything is said about a machine; a record is history', () => {
  assert.match(agents, /A record is history/);
  assert.match(agents, /Read the live state and the newest record before saying anything about a machine/);
  assert.match(agents, /record and screen disagree: the screen wins/);
});

test('AGENTS.md: a cause is never stated as fact without a reading; say "unknown"', () => {
  assert.match(agents, /never state a cause as fact without a reading: say "unknown"/);
});

test('AGENTS.md: every command that might wait runs with a timeout; never go silent', () => {
  assert.match(agents, /Every command that might wait runs with a timeout; never go silent/);
});

test('AGENTS.md: replies answer first, a few lines, no lists or recap unless asked', () => {
  assert.match(agents, /Talk short, clear, everyday; never incomplete\.\*\* Answer first, a few lines, no lists or recap unless asked/);
});

test('AGENTS.md stays within 15600 bytes', () => {
  const n = fs.statSync(path.join(ROOT, 'templates', 'AGENTS.md')).size;
  assert.ok(n <= 15600, 'size ' + n);
});

test('sentry (screen work; skills/pilot is not on main yet): the screen lines', () => {
  assert.match(sentry, /Already in a menu that holds what the owner wants: read it there; never leave it before that/);
  assert.match(sentry, /Never send a key, reset or power action without seeing the screen and saying it first/);
  assert.match(sentry, /Clear stale jobs before starting new ones; one job at a time on a screen/);
  assert.match(sentry, /a supervisor sets the decision model's goals and reads its log; it never reads big outputs; known key paths go in one batch/);
  assert.match(sentry, /An owner update to a running job goes to its supervisor; stop\/restart only if a new way of working is ordered/);
  assert.match(sentry, /Check which browser and machine a debug port reaches before driving it; open browsers only in dev mode/);
  assert.match(sentry, /onepw-secrets/);
});

test('onepw-secrets: a rejected password is never re-sent; credentials come from the password manager and are corrected in the existing record', () => {
  assert.match(secrets, /A rejected password is never re-sent/);
  assert.match(secrets, /a second password prompt may be the confirm box: check before calling it a rejection/i);
  assert.match(secrets, /Credentials come from the password manager and are corrected in the existing record, not a new one/);
});
