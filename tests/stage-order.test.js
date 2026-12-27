'use strict';
// Owner, 2026-12-27: a job that is built runs
// in stages that never overlap, the first one Lead's questions; plan and code plan are each written by one agent with nothing else
// running; Voice passes Lead only what the owner wrote as work.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const flat = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8').replace(/\s+/g, ' ');
const skill = () => flat('skills', 'orchestrate', 'SKILL.md');
const stages = () => skill().split('### The order of stages')[1].split(' ### ')[0];

test('orchestrate names the eight stages in order', () => {
  const names = [...stages().matchAll(/\| \d \*\*([^*]+)\*\* \|/g)].map((m) => m[1]);
  assert.deepStrictEqual(names, ['Questions', 'Research', 'Plan', 'Design', 'Code plan', 'Code', 'Trial', 'Release']);
  assert.match(stages(), /Stages never overlap: none starts before the one before it is finished and Lead has approved it/);
});

// Owner, 2026-12-27: Lead's approval is named between the stages.
test("Lead's approval is a step of its own between the stages, written down before the next one opens", () => {
  const order = [...stages().matchAll(/\| (?:\d )?\*\*([^*]+)\*\* \|/g)].map((m) => m[1]);
  const L = "Lead's approval";
  assert.deepStrictEqual(order, ['Questions', 'Research', L, 'Plan', L, 'Design', L, 'Code plan', L, 'Code', L, 'Trial', L, 'Release']);
  assert.match(stages(), /Lead's approval is a step of its own and is never skipped/);
  assert.match(stages(), /reads the result itself/);
  assert.match(stages(), /writes the approval or the refusal in the Ledger/);
  assert.match(stages(), /Whoever names the order names Lead's approvals with it/);
  assert.match(flat('templates', 'crew', 'lead.md'), /Your approval is a step of its own between the stages and is never skipped/);
});

test('Lead asks first: only what the work needs, clear, once, through Voice', () => {
  const row = stages().split(/\| \d \*\*/).find((r) => r.startsWith('Questions**'));
  assert.match(row, /only the questions the work cannot start without/);
  assert.match(row, /never a flood/);
  assert.match(row, /in one message, through Voice/);
  assert.match(row, /Nothing needed: none is asked/);
});

test('plan and code plan: one agent on opus, nothing else runs meanwhile', () => {
  for (const n of ['Plan', 'Code plan']) {
    const row = stages().split(/\| \d \*\*/).find((r) => r.startsWith(n + '**'));
    assert.match(row, /One Architect on `opus` writes it; nothing else runs meanwhile/, n);
  }
});

test('Lead may refuse a stage; code files have one owner; the trial is done by others', () => {
  assert.match(stages(), /Lead may refuse the results and open new research/);
  assert.match(stages(), /Lead has it redone/);
  assert.match(stages(), /Each file has one owner/);
  assert.match(stages(), /agents who did not write the code/);
});

test('Voice passes Lead only what the owner wrote as work', () => {
  assert.match(skill(), /Voice → Lead: only what the owner wrote as work, in the owner's words, nothing added or narrowed; talk, comments and discussion are not passed on/);
  assert.ok(!/plus anything only Voice knows/.test(skill()));
});

test('Lead and Architect point to the stages', () => {
  assert.match(flat('templates', 'crew', 'lead.md'), /"The order of stages"/);
  assert.match(flat('templates', 'crew', 'architect.md'), /"The order of stages"/);
});
