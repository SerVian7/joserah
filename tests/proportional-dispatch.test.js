'use strict';
require('./hide-windows.js');
// 0.30.1 (owner, 2026-12-14): the crew is not mandatory every time; dispatch is proportional.
// The always-Lead / always-Architect wording is gone; short proportional lines stand in its place.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { PLUGIN_ROOT } = require('./helpers');

const flat = (...p) => fs.readFileSync(path.join(PLUGIN_ROOT, ...p), 'utf8').replace(/\s+/g, ' ');
const agentsRow = () => flat('templates', 'AGENTS.md').split('| ').find((l) => l.includes('`orchestrate` —'));
const voiceRow = () => fs.readFileSync(path.join(PLUGIN_ROOT, 'skills', 'orchestrate', 'SKILL.md'), 'utf8').split('\n').find((l) => l.startsWith('| **Voice')).replace(/\s+/g, ' ');
const hookLine = () => flat('hooks', 'lib', 'brief-parts.js');

const OLD = [
  /Every job asked for goes to Lead/,
  /opens the Architect whenever a plan is needed/,
  /Lead opens the Architect whenever/,
  /Architect whenever/,
  /every job goes to Lead/i,
  /only long multi-step research goes to/,
];

const texts = {
  'templates/AGENTS.md': () => flat('templates', 'AGENTS.md'),
  'skills/orchestrate/SKILL.md': () => flat('skills', 'orchestrate', 'SKILL.md'),
  'templates/crew/lead.md': () => flat('templates', 'crew', 'lead.md'),
  'hooks/lib/brief-parts.js': hookLine,
};

test('the always-Lead / always-Architect wording is gone everywhere', () => {
  for (const [f, get] of Object.entries(texts)) {
    for (const re of OLD) assert.doesNotMatch(get(), re, `${f} still says ${re}`);
  }
});

test('AGENTS.md section 5 row carries the proportional dispatch lines', () => {
  const row = agentsRow();
  assert.match(row, /a single Lead or Scout suffices/i);
  assert.match(row, /the Architect only for a real plan, never to understand a situation/);
  assert.match(row, /Voice may start a researcher itself/);
  assert.match(row, /never does web research/);
  assert.match(row, /blocking work goes to an agent/);
  assert.match(row, /never invents[^.]*says what fits/);
});

test('orchestrate skill: Voice row and Planning bullet carry the same lines', () => {
  const row = voiceRow();
  assert.match(row, /may start a researcher itself/);
  assert.match(row, /never does web research/);
  assert.match(row, /blocking work goes to an agent/);
  assert.match(row, /never invents[^.;]*says what fits/);
  assert.match(row, /no fixed phrase/);
  const skill = texts['skills/orchestrate/SKILL.md']();
  assert.match(skill, /a single Lead or Scout suffices/);
  assert.match(skill, /opens the Architect only for a real plan \(needed or changed\), never to understand a situation/);
  assert.match(skill, /a quick look first/);
});

test('crew lead text: Architect only for a real plan, a quick look first', () => {
  const lead = texts['templates/crew/lead.md']();
  assert.match(lead, /Architect\*\* plans \(you open it only for a real plan, never to understand a situation: take a quick look first/);
});

test('the Voice briefing line carries the proportional lines, no canned phrase', () => {
  const t = hookLine();
  assert.match(t, /you may start a researcher yourself/);
  assert.match(t, /never do web research/);
  assert.match(t, /blocking work goes to an agent/);
  assert.match(t, /never invent[^.]*say what fits/);
  assert.match(t, /a single Lead or Scout/);
});
