import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

// The file intake catalogue (assets/file-intake-catalogue.js) still ships: src-tauri/src/file_intake_catalogue.rs
// includes it at build time for the launcher panel's drop list. The window's own tool choice now runs on ui/proto/core.js
// CATALOGUE; tests/app-intake-parity.test.mjs holds it to this file and covers its search and limits.
// Moved back from legacy/tests/file-intake-search.mjs, which also tested the old page's intake script.
test('the catalogue the launcher reads stays strict JSON with 40 unique tools', () => {
  const source = readFileSync(new URL('../assets/file-intake-catalogue.js', import.meta.url), 'utf8');
  const json = source.slice(source.indexOf('/* catalogue-json-start */') + 26, source.indexOf('/* catalogue-json-end */'));
  const { groups } = JSON.parse(json);
  const tools = groups.flatMap((group) => group.tools.map(([id]) => id));
  assert.equal(tools.length, 40, 'src-tauri/src/file_intake_catalogue.rs expects the same count');
  assert.equal(new Set(tools).size, tools.length, 'tool ids are unique');
  const rust = readFileSync(new URL('../src-tauri/src/file_intake_catalogue.rs', import.meta.url), 'utf8');
  assert.match(rust, /include_str!\("\.\.\/\.\.\/assets\/file-intake-catalogue\.js"\)/, 'the launcher still reads this file');
});
