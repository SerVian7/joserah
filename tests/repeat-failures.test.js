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

test('AGENTS.md stays within 17500 bytes', () => {
  const n = fs.statSync(path.join(ROOT, 'templates', 'AGENTS.md')).size;
  assert.ok(n <= 17500, 'size ' + n);
});

test('pilot skill holds the screen lines; sentry only points to it', () => {
  const pilot = fs.readFileSync(path.join(ROOT, 'skills', 'pilot', 'SKILL.md'), 'utf8');
  assert.match(pilot, /Already in a menu that holds what the owner asked about:\*\* have it read there at once/);
  assert.match(pilot, /Never send a key, reset or power action without seeing the screen and saying it first/);
  assert.match(pilot, /Clear stale jobs before starting new ones, without pressing keys; one job at a time on a screen/);
  assert.match(pilot, /The pilot sets the decision model's goals and reads its log/);
  assert.match(pilot, /Never read big outputs/);
  assert.match(pilot, /Known key paths go in one batch/);
  assert.match(pilot, /On an owner update: pass it to the running pilot/);
  assert.match(pilot, /check which browser and machine a debug port reaches first/);
  assert.match(pilot, /onepw-secrets/);
  assert.match(pilot, /after every action it takes its own screenshot to confirm the result/);
  assert.match(pilot, /act at once when it appears/);
  assert.match(pilot, /shaped to how this owner or team worked before/);
  assert.match(pilot, /shape the roadmap and brief to that way, not a generic one/);
  assert.match(pilot, /drives a dev-mode browser itself over its debug port/);
  assert.match(pilot, /checked on screen, not guessed/);
  assert.match(sentry, /\*\*pilot\*\* skill's job/);
  assert.doesNotMatch(sentry, /Screen rules/);
});

test('onepw-secrets: a rejected password is never re-sent; credentials come from the password manager and are corrected in the existing record', () => {
  assert.match(secrets, /A rejected password is never re-sent/);
  assert.match(secrets, /a second password prompt may be the confirm box: check before calling it a rejection/i);
  assert.match(secrets, /Credentials come from the password manager and are corrected in the existing record, not a new one/);
});

test('AGENTS.md rule 3: a vault window only when the owner is asked in that message to type a value; no value means no window', () => {
  assert.match(agents, /ask them in that message to type it, then run `node \.joserah\/tools\/secret\.js --set <scope>\.<system>\.<field> --dialog`/);
  assert.match(agents, /No value: stop and report, no window\./);
});

// 0.30.7: owner, 2026-12-14: a tunnel called "up" from a service name in a listing; an AWS route and access claimed, never read.
test('AGENTS.md: a state is said only from a reading of that state; a clue is checked first or "bilmiyorum"-style unknown', () => {
  assert.match(agents, /A state \(on\/off, running, reachable, which route, what access\) is said only from a reading of that state/);
  assert.match(agents, /a name in a list or an address range is a clue: check it with one command first, or say it is unknown/);
});

test('AGENTS.md: a promise to the owner is recorded in the same turn, unasked', () => {
  assert.match(agents, /A promise to change is recorded in the same turn, unasked/);
});
