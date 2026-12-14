'use strict';
// Owner, 2026-12-14, "2a": prompt fixes collect and ship once a day, or when the owner says "release now".
// A correction is recorded and collected for the day's release; it never triggers its own release.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8').replace(/\s+/g, ' ');
const SENTENCE = 'A correction is recorded and collected for the day\'s release; it never triggers its own release.';

test('CONTRIBUTING "Releasing" states the rhythm', () => {
  const t = read('CONTRIBUTING.md');
  const releasing = t.slice(t.indexOf('## Releasing'));
  assert.ok(releasing.includes('Prompt fixes collect and ship once a day, or when the owner says "release now"'));
});

for (const [name, file] of [
  ['templates/AGENTS.md §5 correction row', ['templates', 'AGENTS.md']],
  ['orchestrate "Distill"', ['skills', 'orchestrate', 'SKILL.md']],
  ['feedback "Distill"', ['skills', 'feedback', 'SKILL.md']],
]) {
  test(`${name}: a correction is collected for the day's release, once, never its own release`, () => {
    const t = read(...file);
    assert.strictEqual(t.split(SENTENCE).length - 1, 1);
  });
}
