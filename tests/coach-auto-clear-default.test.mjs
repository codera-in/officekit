// Live Workspace auto-clear starts at 2 minutes (approved 2026-12-05, docs/ui-research/2026-12-05-tools-landing-and-workspaces.md).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const script = fs.readFileSync('assets/coach-workspace.js', 'utf8');
const html = fs.readFileSync('assets/coach-workspace.html', 'utf8');

test('the menu lists 2, 5 and 10 minutes, then Off, with 2 minutes selected', () => {
  const options = [...html.matchAll(/<option value="(\d+)"( selected)?>([^<]+)<\/option>/g)].map(([, value, selected, label]) => ({ value, label, selected: Boolean(selected) }));
  assert.deepEqual(options.map(option => option.label), ['After 2 min', 'After 5 min', 'After 10 min', 'Off']);
  assert.deepEqual(options.filter(option => option.selected).map(option => option.value), ['2']);
});

test('a missing or unknown saved value falls back to 2 minutes, and a saved choice is kept', () => {
  assert.match(script, /const AUTO_CLEAR_DEFAULT = '2';/);
  assert.match(script, /return \['0', '2', '5', '10'\]\.includes\(value\) \? value : AUTO_CLEAR_DEFAULT;/);
  assert.match(script, /catch \{ return AUTO_CLEAR_DEFAULT; \}/);
});

test('the chosen minutes become a timer in milliseconds', () => {
  assert.match(script, /const duration = Number\(el\('ws-auto-clear'\)\.value\) \* 60_000;/);
});
