import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { fileToolsCodeSource } from '../scripts/build-app-ui.mjs';

// File utilities (plan 2026-12-20-redesign-phase-d5-files-storage-privacy, D5-3): the bounds, formats, lists and
// options of 1.0.190's file tools are cut out of assets/officekit-file-tools.js; the build stops by name when one moves
// or answers differently, and the page halves are never part of the cut.
const source = fs.readFileSync(new URL('../assets/officekit-file-tools.js', import.meta.url), 'utf8');
const named = /build-app-ui: the Files tools code could not be cut out of assets\/officekit-file-tools\.js/;

test('the cut holds 1.0.190’s pure file-tool code and none of its page code', () => {
  const code = fileToolsCodeSource(source);
  for (const name of ['function checksumMatch', 'function renameOptions', 'function splitChunk', 'function compareCsv', 'function findRows', 'const PART_SIZES'])
    assert.ok(code.includes(name), name);
  for (const page of ['buildPage', 'document.', 'invoke(', 'fetch(']) assert.ok(!code.includes(page), page);
});

test('the build stops by name when the file-tool code moves or answers differently', () => {
  assert.throws(() => fileToolsCodeSource(source.replace('const MIN_PART_BYTES = 1024;', 'const MIN_PART_BYTES = 1;').replace('bytes >= MIN_PART_BYTES', 'bytes >= 0')), named);
  assert.throws(() => fileToolsCodeSource(source.replace('function checksumMatch', 'function checksumCheck')), named);
  assert.throws(() => fileToolsCodeSource(source.replace("digits = Math.min(12", "digits = Math.min(2")), named);
  assert.throws(() => fileToolsCodeSource(source.replace("pattern_type: 'sequence'", "pattern_type: 'number'")), named);
  assert.throws(() => fileToolsCodeSource(''), named);
});
