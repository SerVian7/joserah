'use strict';
// 0.30.3: owner's words: "konuşması gerekmiyorsa nokta atabilir ... Uzun uzun doldurma." The routine-step
// exception to "Unasked actions", one short-everyday-complete line, and the "." reply when nothing needs the owner.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const text = fs.readFileSync(path.join(ROOT, 'templates', 'AGENTS.md'), 'utf8');
const s2 = text.slice(text.indexOf('## 2. '), text.indexOf('## 3. '));
const bullet = (head) => s2.split('\n').find((l) => l.startsWith('- **' + head));

// 0.30.9 (prompt v42): the "Unasked actions" bullet and its exception became the gate's three lines.
test('the gate: inside an order it is finished, outside one it is proposed first', () => {
  const inside = bullet('Inside an order, finish it without asking:');
  assert.ok(inside, 'bullet present');
  assert.match(inside, /through its commit, push, release and install, is done and reported in one line/);
  const outside = bullet('Outside an order, propose it with what it gives.');
  assert.ok(outside, 'bullet present');
  assert.match(outside, /never undo it on your own, never a bare apology/);
});

test('one line for everyone: talk short, clear, everyday, never incomplete', () => {
  const b = bullet('Talk short, clear, everyday');
  assert.ok(b, 'bullet present in section 2');
  assert.match(b, /never incomplete/);
});

test('when nothing needs the owner the reply is a single "."', () => {
  const b = bullet('When nothing needs the owner');
  assert.ok(b, 'bullet present in section 2');
  assert.match(b, /the reply is a single `\.`/);
  assert.match(b, /no filler, no restating/);
  assert.match(b, /agent's notice/);
});

test('the Voice text does not demand a warm summary every time', () => {
  const skill = fs.readFileSync(path.join(ROOT, 'skills', 'orchestrate', 'SKILL.md'), 'utf8').replace(/\s+/g, ' ');
  assert.match(skill, /A reply that needs the owner gives a warm, full-sentence summary/);
  assert.match(skill, /nothing needs the owner, the reply is a single "\."/);
});
