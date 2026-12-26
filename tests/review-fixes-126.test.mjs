// Regression guards for the fixes made after the CodeRabbit review of PR #126. Each one checks the exact line the
// fix depends on, because these scripts run in the browser and cannot be imported here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const read = (...parts) => readFileSync(join(here, '..', ...parts), 'utf8');

test('a weather reading that arrives off the Home is stored, not drawn over Files or a tool page', () => {
  const look = read('ui', 'look', 'look.js');
  assert.match(look, /st\.view==='start'\)renderStart\(\)/);
  assert.doesNotMatch(look, /\$\('#v-start'\)\)renderStart\(\)/);
});

test('saving unchanged Markdown still saves when the title changed', () => {
  const audio = read('ui', 'wire', 'audio.js');
  assert.match(audio, /x\.result\.markdown===markdown&&\(x\.title\|\|''\)===title/);
});

test('the native menu-bar feed keeps battery-less devices and counts left and right, not the case', () => {
  const feed = read('assets', 'officekit-workspace.js');
  assert.match(feed, /\[device\.percent, device\.left, device\.right\]/);
  assert.match(feed, /lowest === null \? 'BT'/);
  assert.doesNotMatch(feed, /Number\.isFinite\(device\.percent\)/);
});
