'use strict';
// 0.30.9 (prompt v42, root cause of 2026-12-14): the three §2 bullets that each tested "may I act" in their
// own way ("Never leave them holding a question", "Do the right thing; do not ask for it", "Unasked actions")
// became one gate, placed first in §2. Rule 8.2 is untouched: deleting, overwriting or a live system still
// needs a yes. Prompt v43 (owner, 2026-12-14, "1a"): one test for it, in §2 and in rule 8.2 alike: a target the order
// names is covered, live included; anything destructive or live that the order did not name waits for a yes.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const text = fs.readFileSync(path.join(__dirname, '..', 'templates', 'AGENTS.md'), 'utf8');
const s2 = text.slice(text.indexOf('## 2. '), text.indexOf('## 3. '));
const bullets = s2.split('\n').filter((l) => l.startsWith('- **'));

test('the gate is the first thing in section 2, once, in four lines', () => {
  assert.ok(bullets[0].startsWith('- **Order or talk: decide this first, on every message.**'));
  assert.ok(bullets[1].startsWith('- **Inside an order, finish it without asking:**'));
  assert.ok(bullets[2].startsWith('- **Outside an order, propose it with what it gives.**'));
  assert.ok(bullets[3].startsWith('- **A turn ends when the answer is given.**'));
  assert.strictEqual(text.split('Order or talk: decide this first').length - 1, 1);
});

test('talk is not a work order: it gets words only', () => {
  assert.match(bullets[0], /Everything else is talk, not a work order/);
  assert.match(bullets[0], /Talk gets words only: nothing is started, stopped, changed, sent to an agent or added to the Tracker\./);
  assert.match(bullets[0], /Unsure which it is: one short question\./);
});

const TEST = 'A named target is covered, live included; anything destructive or live the order did not name waits for a yes';
test('inside an order every step is finished; one test for what still waits, the same in §2 and rule 8.2', () => {
  assert.ok(bullets[1].includes('every step it needs, through its commit, push, release and install, is done and reported in one line. ' + TEST + ' (rule 8.2).'));
  assert.ok(text.includes('2. **' + TEST + '**: files, records, live equipment and services alike. Read the state, say what will change, wait for a yes.'));
  assert.strictEqual(text.split(TEST).length - 1, 2, 'the test is worded twice at most: §2 and rule 8.2, never a third time');
  assert.ok(!text.includes('even when the same message asked for it'));
});

test('the three older tests for "may I act" are gone', () => {
  assert.ok(!text.includes('do not ask for it'));
  assert.ok(!text.includes('A routine, reversible step that follows from the request'));
  assert.ok(!text.includes('Never leave them holding a question'));
  assert.ok(!text.includes('A turn ends with what was done'));
  assert.ok(!text.includes('not a work order: talk it through, record it'), 'the clause moved up from the §5 cell');
});

test('the outside-an-order line keeps the owner\'s sentences on an objected action', () => {
  assert.match(bullets[2], /Already done and the owner objects: say concretely what it gives and leave it in place until they accept or reject it; never undo it on your own, never a bare apology\./);
});
