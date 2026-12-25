import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

// A very large file with a name column is scanned without its column names, because they alone would pass the
// 2,000-find limit, and the review answer says so: `column_values_skipped` (API-CONTRACT.md 1.141.0). Hide personal
// details keeps that field when it checks the answer (ui/wire/privacy.js reviewOf) and says it under the list
// (ui/look/hide.js, the .hd-tail line), in the owner's words, only when it is true.
const read = f => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const hide = read('ui/look/hide.js'), wire = read('ui/wire/privacy.js');
const SAID = 'Names in columns were not searched in a file this large.';

// reviewOf as it is written, with the names it uses from the lines above it.
const half = wire.slice(wire.indexOf('  const PII_TYPES='), wire.indexOf('  const piiForm='));
assert.ok(half.includes('function reviewOf(r,name){'), 'reviewOf is where this test expects it');
const whatLine = hide.split('\n').find(l => l.startsWith('const HD_WHAT='));
// The answer is for the file that was chosen (its name is checked too: tests/app-gaps-pdf-files.test.mjs).
const checked = vm.runInNewContext(`${whatLine}\n${half}\nreviewOf`, {}), reviewOf = r => checked(r, 'people.csv');
const answer = extra => ({ filename: 'people.csv', format: 'CSV', pages: null, sheets: null, more: false, blocks: [{ id: 'text', where: 'Text', text: 'name,email\nJordan Ellis,jordan@example.com\n' }],
  matches: [{ id: 'a'.repeat(24), type: 'email', label: 'Email address', value: 'jordan@example.com', hidden: 'j•••••@example.com', suggested: true, block: 'text', start: 24, end: 42 }], ...extra });

test('the checked review answer keeps column_values_skipped, as true or false only', () => {
  assert.equal(reviewOf(answer({ column_values_skipped: true })).skipped, true);
  for (const other of [false, undefined, null, 'true', 1, {}]) assert.equal(reviewOf(answer({ column_values_skipped: other })).skipped, false, JSON.stringify(other));
  assert.equal(reviewOf(answer({})).skipped, false, 'an engine that does not send it');
  // Beside `more`, in the same whitelisted object: nothing else of the answer comes through.
  assert.deepEqual(Object.keys(reviewOf(answer({ column_values_skipped: true, extra: 'x' }))).sort(), ['blocks', 'format', 'matches', 'more', 'pages', 'sheets', 'skipped']);
});

// The .hd-tail line of the side panel, as it is written, for one review.
const tailLine = hide.split('\n').filter(l => l.trim().startsWith('<p class="hd-tail">'));
assert.equal(tailLine.length, 1, 'one .hd-tail line in ui/look/hide.js');
const tail = (rep, rows = [1]) => vm.runInNewContext(`\`${tailLine[0].trim().replace(/`;$/, '')}\``, { HIDE: { rep }, rows });

test('the sentence is under the list only when the file was scanned without its column names', () => {
  const on = tail({ pages: null, more: false, skipped: true });
  assert.ok(on.includes(` ${SAID}`), on);
  assert.equal(on.split(SAID).length - 1, 1);
  for (const rep of [{ pages: null, more: false, skipped: false }, { pages: null, more: true, skipped: false }, { pages: [{}], more: false }]) assert.ok(!tail(rep).includes('Names in columns'), JSON.stringify(rep));
  // With the long-file sentence it comes after it, in the same paragraph, and nothing else is added to the page.
  const both = tail({ pages: null, more: true, skipped: true });
  assert.match(both, /^<p class="hd-tail">The search can miss things, so read the page once\. Select any other words to hide them\. Only the start of this long file is shown here; all of it was searched\. Names in columns were not searched in a file this large\.<\/p>$/);
  assert.equal(tail({ pages: null, more: false, skipped: false }), '<p class="hd-tail">The search can miss things, so read the page once. Select any other words to hide them.</p>');
  assert.equal(hide.split(SAID).length - 1, 1, 'the sentence is written once');
});
