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

test('Unasked actions: routine steps of the asked work are the exception, everything else is proposed first', () => {
  const b = bullet('Unasked actions.');
  assert.ok(b, 'bullet present');
  assert.match(b, /Exception: the routine steps of the asked work named above are done, not proposed; everything else unasked is proposed first\./);
  assert.ok(b.includes('It never undoes it on its own and never answers with a bare apology.'), 'owner sentences kept');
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

test('the template stays within 17500 bytes', () => {
  assert.ok(Buffer.byteLength(text, 'utf8') <= 17500, 'size ' + Buffer.byteLength(text, 'utf8'));
});

test('the Voice text does not demand a warm summary every time', () => {
  const skill = fs.readFileSync(path.join(ROOT, 'skills', 'orchestrate', 'SKILL.md'), 'utf8').replace(/\s+/g, ' ');
  assert.match(skill, /A reply that needs the owner gives a warm, full-sentence summary/);
  assert.match(skill, /nothing needs the owner, the reply is a single "\."/);
  const row = text.split('\n').find((l) => l.startsWith('|') && l.includes('`orchestrate`'));
  assert.match(row, /A reply that needs the owner is a warm, full-sentence summary/);
});
