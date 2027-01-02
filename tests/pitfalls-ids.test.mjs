import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

// Every pitfall has its own number, so a reference (a commit, a test, a review) names one defect. New entries go
// at the top of Active, but the highest number is not always the first one: take the highest number in the file, plus one.
// CodeRabbit on PR #145 found a new entry that reused P-296.
test('no two pitfalls share a number', () => {
  const text = fs.readFileSync(new URL('../docs/PITFALLS.md', import.meta.url), 'utf8');
  const ids = [...text.matchAll(/^### (P-\d+) — (.*)$/gm)]
    .filter(([, , title]) => title.trim() !== '<short title>') // the template entry
    .map(([, id]) => id);
  assert.ok(ids.length > 10, 'the headings are found');
  const seen = new Set(), twice = ids.filter(id => seen.has(id) || !seen.add(id));
  assert.deepEqual(twice, []);
});
