'use strict';
// 0.30.2: the owner's "unasked actions" rule is carried verbatim in templates/AGENTS.md section 2,
// right after the "Do the right thing; do not ask for it" bullet.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const text = fs.readFileSync(path.join(__dirname, '..', 'templates', 'AGENTS.md'), 'utf8');

const RULE = 'Anything the assistant would do that the owner did not ask for is first proposed, with what it gives. '
  + 'If it was already done and the owner objects, the assistant says it should have been proposed, '
  + 'says concretely what it gives, and leaves it in place until the owner accepts or rejects it. '
  + 'It never undoes it on its own and never answers with a bare apology.';

test('the unasked-actions rule is present, word for word', () => {
  assert.ok(text.includes(RULE), 'the owner\'s text must be present exactly');
  assert.ok(text.includes('**Unasked actions.** ' + RULE), 'headed as a section 2 bullet');
});

test('the unasked-actions rule sits in section 2, next to the "Do the right thing" bullet', () => {
  const s2 = text.indexOf('## 2. ');
  const s3 = text.indexOf('## 3. ');
  const right = text.indexOf('- **Do the right thing; do not ask for it.**');
  const rule = text.indexOf('- **Unasked actions.**');
  assert.ok(s2 >= 0 && right > s2 && right < s3, 'Do the right thing bullet in section 2');
  assert.ok(rule > right && rule < s3, 'unasked-actions bullet in section 2, after it');
  const between = text.slice(right, rule).split('\n').filter((l) => l.startsWith('- '));
  assert.ok(between.length <= 2, 'adjacent bullet (at most the right-thing bullet itself in between)');
});

test('the "Do the right thing" bullet keeps its meaning', () => {
  assert.ok(text.includes('A routine, reversible step that follows from the request (a commit, a push of your own work to its own remote, a backup, a note in your own folder) is done, then reported in one line.'));
  assert.ok(text.includes('A question the owner has to answer for routine work is a cost, not a courtesy.'));
});
