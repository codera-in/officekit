// "Close the preview after" choices (approved 2026-12-05): 30 seconds, 1, 2 and 5 minutes, or Never.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const script = fs.readFileSync('assets/officekit-capture-bar.js', 'utf8');
const settings = fs.readFileSync('src-tauri/src/capture_bar/settings.rs', 'utf8');

test('the dropdown offers exactly 30 seconds, 1, 2 and 5 minutes, and Never', () => {
  const options = script.match(/const CLOSE_OPTIONS = (\[[\s\S]*?\]\]);/)?.[1];
  assert.ok(options, 'the options list exists');
  assert.deepEqual([...options.matchAll(/\[(\d+), '([^']+)'\]/g)].map(([, value, label]) => [Number(value), label]), [
    [30, '30 seconds'],
    [60, '1 minute'],
    [120, '2 minutes'],
    [300, '5 minutes'],
    [0, 'Never — until dismissed'],
  ]);
});

test('the native side accepts the same values and no longer accepts 3, 6 or 10 seconds', () => {
  assert.match(settings, /const CLOSE_CHOICES: \[u32; 5\] = \[0, 30, 60, 120, 300\];/);
  assert.match(settings, /const RETIRED_CLOSE_CHOICES: \[u32; 3\] = \[3, 6, 10\];/);
  assert.match(settings, /close_after_seconds: 30,/);
  assert.match(settings, /"Choose 30 seconds, 1, 2 or 5 minutes, or Never"/);
});

test('a saved 3, 6 or 10 second choice moves to 30 seconds when the file loads', () => {
  assert.match(settings, /if RETIRED_CLOSE_CHOICES\.contains\(&stored\.close_after_seconds\) \{\s*stored\.close_after_seconds = 30;/);
});
