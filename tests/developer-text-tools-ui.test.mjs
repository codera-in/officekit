// Tools batch 1 (TB-8): request builders, response checks and the Lines, Find and Text views of Developer utilities.
import strictAssert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { FakeDocument, countedButtons } from './helpers/fake-dom.mjs';

const assert = { ...strictAssert, deepEqual: (actual, expected, message) => strictAssert.deepStrictEqual(JSON.parse(JSON.stringify(actual)), expected, message) };
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const sliceSource = read('assets/officekit-slice-developer.js');
const viewsSource = read('assets/officekit-dev-views.js');

function load({ responses = [] } = {}) {
  const doc = new FakeDocument();
  const host = doc.createElement('section');
  host.id = 'tab-converter';
  doc.body.append(host);
  const windowListeners = {};
  const context = {
    console, TextEncoder, JSON, Date, Math, Number, Array, Object, String, Set, Map, Promise, Error, Intl, URL, Blob, RegExp,
    document: doc,
    setTimeout: fn => { fn(); return 1; },
    clearTimeout: () => {},
    officekitApiUrl: value => value,
    OfficeKitExtensions: { register() {} },
    copied: [],
    saved: [],
    fetchCalls: [],
    officekitCopyResultText: async text => { context.copied.push(text); },
    officekitDownloadResultBlob: async (blob, name) => { context.saved.push(name); },
    addEventListener: (type, handler) => { (windowListeners[type] ||= []).push(handler); },
    dispatchEvent: event => { for (const handler of windowListeners[event.type] || []) handler(event); return true; },
    fetch: async (url, init) => {
      context.fetchCalls.push({ url, body: JSON.parse(init.body) });
      const next = responses.shift();
      if (typeof next === 'function') return next(url, JSON.parse(init.body));
      return next || { ok: true, status: 200, json: async () => ({}) };
    },
  };
  context.window = context;
  context.setConverterMode = mode => context.OfficeKitDevViews.open(mode);
  vm.createContext(context);
  vm.runInContext(sliceSource, context, { filename: 'officekit-slice-developer.js' });
  vm.runInContext(viewsSource, context, { filename: 'officekit-dev-views.js' });
  return { context, doc, slice: context.OfficeKitDeveloperSlice, views: context.OfficeKitDevViews };
}

const ok = body => ({ ok: true, status: 200, json: async () => body });
const failed = (status, body) => ({ ok: false, status, json: async () => body });
const flush = () => new Promise(resolve => setImmediate(resolve));

// ---------------------------------------------------------------- builders and validators

test('text transformation, line, replace and extract requests follow the contract', () => {
  const { slice } = load();
  assert.deepEqual(slice.textTransformRequest({ text: 'Hi', transform: 'slug' }), { path: '/api/developer/text-transformations', body: { text: 'Hi', transform: 'slug' } });
  assert.throws(() => slice.textTransformRequest({ text: 'Hi', transform: 'shout' }), /Text input is invalid/);
  assert.deepEqual(slice.lineOperationsRequest({ text: 'a', trim: true, removeEmpty: 1, dedupe: false, ignoreCase: true, sort: 'natural', then: 'shuffle' }), {
    path: '/api/developer/line-operations',
    body: { text: 'a', trim: true, remove_empty: true, dedupe: false, ignore_case: true, sort: 'natural', then: 'shuffle' },
  });
  assert.throws(() => slice.lineOperationsRequest({ text: 'a', sort: 'random' }), /Text input is invalid/);
  assert.deepEqual(slice.textReplaceRequest({ text: 'a', find: 'a', replace: 'b', pattern: true, matchCase: false, wholeWords: true }), {
    path: '/api/developer/text-replacements',
    body: { text: 'a', find: 'a', replace: 'b', pattern: true, match_case: false, whole_words: true },
  });
  assert.throws(() => slice.textReplaceRequest({ text: 'a', find: '' }), /Type what to find/);
  assert.throws(() => slice.textReplaceRequest({ text: 'a', find: 'x'.repeat(4097) }), /Text input is invalid/);
  assert.deepEqual(slice.textExtractRequest({ text: 'a', kind: 'emails' }), { path: '/api/developer/text-extractions', body: { text: 'a', kind: 'emails', unique: true, sort: false } });
  assert.deepEqual(slice.textExtractRequest({ text: 'a', kind: 'pattern', pattern: '\\d', unique: false, sort: true }).body, { text: 'a', kind: 'pattern', pattern: '\\d', unique: false, sort: true });
  assert.throws(() => slice.textExtractRequest({ text: 'a', kind: 'pattern', pattern: '' }), /Type a pattern/);
  assert.throws(() => slice.textExtractRequest({ text: 'a', kind: 'colours' }), /Text input is invalid/);
  assert.throws(() => slice.textTransformRequest({ text: 'é'.repeat(524289), transform: 'slug' }), /Text input is invalid/);
});

test('response validators reject malformed payloads', () => {
  const { slice } = load();
  assert.equal(slice.expectTextTransform({ result: 'x', transform: 'slug' }).result, 'x');
  assert.throws(() => slice.expectTextTransform({ result: 1 }), /invalid response/);
  const lines = { result: 'a', lines_in: 1, lines_out: 1, removed_empty: 0, removed_duplicates: 0 };
  assert.equal(slice.expectLineOperations(lines).lines_out, 1);
  assert.throws(() => slice.expectLineOperations({ ...lines, lines_in: '1' }), /invalid response/);
  const replaced = { result: 'b', matches: 1, lines_with_matches: 1, spans: [{ start: 0, end: 1 }], spans_truncated: false };
  assert.equal(slice.expectTextReplace(replaced).matches, 1);
  assert.throws(() => slice.expectTextReplace({ ...replaced, spans: [{ start: 2, end: 1 }] }), /invalid response/);
  const extracted = { items: ['a@x.io'], total: 1, unique_count: 1, spans: [], spans_truncated: false };
  assert.equal(slice.expectTextExtract(extracted).items[0], 'a@x.io');
  assert.throws(() => slice.expectTextExtract({ ...extracted, items: [1] }), /invalid response/);
});

test('pattern errors keep their code and position, never the pattern', async () => {
  const { slice, context } = load({ responses: [failed(422, { detail: 'The pattern is not valid.', code: 'pattern_invalid', position: 3 }), failed(422, { detail: 'x', code: 'pattern_timeout' }), failed(422, { detail: 'x', code: 'text_invalid' })] });
  await assert.rejects(slice.postJson('/x', {}, 'fallback', context.fetch), error => error.code === 'pattern_invalid' && error.position === 3 && /near character 4/.test(error.message));
  await assert.rejects(slice.postJson('/x', {}, 'fallback', context.fetch), error => error.code === 'pattern_timeout' && /took too long/.test(error.message));
  await assert.rejects(slice.postJson('/x', {}, 'fallback', context.fetch), error => error.message === 'fallback');
});

// ---------------------------------------------------------------- views

test('the strip lists Lines and Find after Text, before UUID', () => {
  const { views } = load();
  const keys = views.VIEWS.map(view => view.key);
  assert.deepEqual(keys.slice(keys.indexOf('text'), keys.indexOf('uuid') + 1).filter(key => key !== 'markdown'), ['text', 'lines', 'find', 'uuid']);
  assert.equal(views.VIEWS.find(view => view.key === 'lines').tool, 'text_lines');
  assert.equal(views.VIEWS.find(view => view.key === 'find').tool, 'text_find');
});

test('Lines runs the operations and shows two buttons: Download .txt and Copy result', async () => {
  const { views, doc, context } = load({ responses: [ok({ result: 'a\nb', lines_in: 3, lines_out: 2, removed_empty: 0, removed_duplicates: 1 })] });
  views.open('dev_lines');
  const panel = doc.getElementById('devlive-dev-lines-panel');
  assert.ok(panel && !panel.hidden);
  assert.deepEqual(countedButtons(panel).map(node => node.textContent), ['Download .txt', 'Copy result']);
  doc.getElementById('devlive-lines-dedupe').checked = true;
  doc.getElementById('devlive-lines-dedupe').dispatch('change');
  doc.getElementById('devlive-lines-sort').value = 'asc';
  doc.getElementById('devlive-lines-sort').dispatch('change');
  const input = doc.getElementById('devlive-lines-input');
  input.value = 'b\na\nb';
  input.dispatch('input');
  await flush();
  const last = context.fetchCalls.at(-1);
  assert.equal(last.url, '/api/developer/line-operations');
  assert.equal(last.body.dedupe, true);
  assert.equal(last.body.sort, 'asc');
  assert.equal(doc.getElementById('devlive-lines-result').textContent, 'a\nb');
  assert.match(doc.getElementById('devlive-lines-applied').textContent, /Applied: remove duplicates → sort A to Z/);
  doc.getElementById('devlive-lines-copy').click();
  await flush();
  assert.deepEqual(context.copied, ['a\nb']);
});

test('the Applied line always lists the steps in the fixed order', () => {
  const { views } = load();
  assert.equal(views.appliedSteps({ trim: true, removeEmpty: true, dedupe: true, ignoreCase: true, sort: 'natural', then: 'shuffle' }), 'Applied: trim → remove empty → remove duplicates (ignore case) → sort naturally → shuffle');
  assert.equal(views.appliedSteps({ sort: 'none', then: 'keep' }), 'Nothing applied yet. Choose an option.');
});

test('Find replaces, highlights matches and shows two buttons; Extract switches the copy label', async () => {
  const { views, doc, context } = load({ responses: [
    ok({ result: 'dog cat', matches: 1, lines_with_matches: 1, spans: [{ start: 0, end: 3 }], spans_truncated: false }),
    ok({ items: ['a@x.io'], total: 2, unique_count: 1, spans: [], spans_truncated: false }),
  ] });
  views.open('dev_find');
  const panel = doc.getElementById('devlive-dev-find-panel');
  assert.deepEqual(countedButtons(panel).map(node => node.textContent), ['Download .txt', 'Copy result']);
  doc.getElementById('devlive-find-input').value = 'cat cat';
  doc.getElementById('devlive-find-query').value = 'cat';
  doc.getElementById('devlive-find-replacement').value = 'dog';
  doc.getElementById('devlive-find-query').dispatch('input');
  await flush();
  assert.equal(context.fetchCalls.at(-1).url, '/api/developer/text-replacements');
  assert.equal(doc.getElementById('devlive-find-result').textContent, 'dog cat');
  assert.equal(doc.getElementById('devlive-find-marks').querySelectorAll('mark').length, 1);
  assert.match(doc.getElementById('devlive-find-count').textContent, /1 match/);
  views.applyPreset({ mode: 'extract', kind: 'emails' });
  await flush();
  assert.equal(context.fetchCalls.at(-1).url, '/api/developer/text-extractions');
  assert.equal(context.fetchCalls.at(-1).body.kind, 'emails');
  assert.equal(doc.getElementById('devlive-find-copy').textContent, 'Copy list');
  assert.equal(doc.getElementById('devlive-find-list').textContent, 'a@x.io');
  assert.deepEqual(countedButtons(panel).length, 2);
});

test('an invalid pattern is explained under the find field without the pattern text', async () => {
  const { views, doc } = load({ responses: [failed(422, { detail: 'The pattern is not valid.', code: 'pattern_invalid', position: 2 })] });
  views.open('dev_find');
  doc.getElementById('devlive-find-input').value = 'abc';
  doc.getElementById('devlive-find-query').value = 'a(b';
  doc.getElementById('devlive-find-pattern-toggle').checked = true;
  doc.getElementById('devlive-find-pattern-toggle').dispatch('change');
  await flush();
  const error = doc.getElementById('devlive-find-error');
  assert.equal(error.hidden, false);
  assert.match(error.textContent, /near character 3/);
  assert.doesNotMatch(error.textContent, /a\(b/);
});

test('a launcher preset opens Find in the right mode', () => {
  const { views, context, doc } = load();
  views.open('dev_find');
  context.dispatchEvent({ type: 'officekit:tool-preset', detail: { toolId: 'text_find_replace', slice: 'developer', converterMode: 'dev_find', preset: { mode: 'replace' } } });
  assert.equal(doc.getElementById('devlive-find-mode-replace').getAttribute('aria-selected'), 'true');
  context.dispatchEvent({ type: 'officekit:tool-preset', detail: { toolId: 'text_extract_phones', slice: 'developer', converterMode: 'dev_find', preset: { mode: 'extract', kind: 'phones' } } });
  assert.equal(doc.getElementById('devlive-find-kind').value, 'phones');
  assert.equal(doc.getElementById('devlive-find-mode-extract').getAttribute('aria-selected'), 'true');
  context.dispatchEvent({ type: 'officekit:tool-preset', detail: { toolId: 'text_find', slice: 'developer', converterMode: 'dev_find', preset: { kind: 'not-a-kind', unknown: true } } });
  assert.equal(doc.getElementById('devlive-find-kind').value, 'phones', 'unknown values are ignored');
});

test('Text keeps one button, adds five transformation rows and the placeholder link', async () => {
  const transforms = { slug: 'hello-world', strip_html: 'Hello World', straight_quotes: 'Hello World', smart_quotes: 'Hello World', single_spaces: 'Hello World' };
  const respond = (url, body) => {
    if (url.endsWith('/text-analyses')) return ok({ graphemes: 11, words: 2, lines: 1, utf8_bytes: 11, code_points: 11, blank_lines: 0 });
    if (url.endsWith('/text-transformations')) return ok({ result: transforms[body.transform], transform: body.transform });
    return ok({ result: 'x' });
  };
  const { views, doc, context } = load({ responses: Array.from({ length: 20 }, () => respond) });
  views.open('dev_text');
  const panel = doc.getElementById('devlive-dev-text-panel');
  assert.deepEqual(countedButtons(panel).map(node => node.textContent), ['Copy counts']);
  assert.equal(doc.getElementById('devlive-text-placeholder').hidden, false);
  doc.getElementById('devlive-text-paragraphs').value = '3';
  doc.getElementById('devlive-text-insert-placeholder').click();
  await flush();
  const area = doc.getElementById('devlive-text-input');
  assert.equal(area.value.split('\n\n').length, 3);
  assert.equal(doc.getElementById('devlive-text-placeholder').hidden, true);
  const transformCalls = context.fetchCalls.filter(call => call.url.endsWith('/text-transformations')).map(call => call.body.transform);
  assert.deepEqual(transformCalls.sort(), ['single_spaces', 'slug', 'smart_quotes', 'straight_quotes', 'strip_html']);
  const rows = doc.getElementById('devlive-text-transform-rows').querySelectorAll('tr');
  assert.deepEqual(rows.map(row => row.children[0].textContent), ['Slug', 'Without HTML tags', 'Straight quotes', 'Smart quotes', 'Single spaces']);
  assert.equal(rows[0].children[1].textContent, 'hello-world');
  context.dispatchEvent({ type: 'officekit:tool-preset', detail: { toolId: 'text_slug', slice: 'developer', converterMode: 'dev_text', preset: { row: 'slug' } } });
  assert.equal(rows[0].dataset.highlight, 'true');
});

test('the placeholder preset focuses the insert link instead of typing for the person', () => {
  const { views, context, doc } = load();
  views.open('dev_text');
  context.dispatchEvent({ type: 'officekit:tool-preset', detail: { toolId: 'text_placeholder', slice: 'developer', converterMode: 'dev_text', preset: { placeholder: true } } });
  assert.equal(doc.getElementById('devlive-text-insert-placeholder').focused, 1);
  assert.equal(doc.getElementById('devlive-text-input').value, '');
  assert.equal(views.PLACEHOLDER_PARAGRAPHS.length, 10);
});

test('every text tool catalogue ID opens its view with the right preset (TB-11)', async () => {
  const { parseSliceDestinations } = await import('../scripts/tool-catalog.mjs');
  const destinations = Object.fromEntries(parseSliceDestinations(sliceSource).map(([, id, tab, rest]) => [id, { tab, rest }]));
  const expected = {
    text_lines: ['dev_lines', null],
    text_find: ['dev_find', null],
    text_find_replace: ['dev_find', "preset: { mode: 'replace' }"],
    text_extract_emails: ['dev_find', "preset: { mode: 'extract', kind: 'emails' }"],
    text_extract_links: ['dev_find', "preset: { mode: 'extract', kind: 'links' }"],
    text_extract_phones: ['dev_find', "preset: { mode: 'extract', kind: 'phones' }"],
    text_slug: ['dev_text', "preset: { row: 'slug' }"],
    text_strip_html: ['dev_text', "preset: { row: 'strip_html' }"],
    text_smart_quotes: ['dev_text', "preset: { row: 'smart_quotes' }"],
    text_placeholder: ['dev_text', 'preset: { placeholder: true }'],
  };
  for (const [id, [mode, preset]] of Object.entries(expected)) {
    const destination = destinations[id];
    assert.ok(destination, `${id} has a destination`);
    assert.equal(destination.tab, 'converter', id);
    assert.match(destination.rest, new RegExp(`converterMode: '${mode}'`), id);
    if (preset) assert.ok(destination.rest.includes(preset), `${id} carries ${preset}`);
    else assert.doesNotMatch(destination.rest, /preset:/, id);
  }
});

test('new view code builds the page without innerHTML', () => {
  const start = viewsSource.indexOf('// ---------------------------------------------------------------- Lines');
  assert.ok(start > 0, 'the Lines section exists');
  assert.doesNotMatch(viewsSource, /innerHTML|insertAdjacentHTML|outerHTML/);
});

// UX-10: choosing an option never moves the other controls.
test('Lines keeps "ignore case" in place, disabled while it does not apply', () => {
  const { views, doc } = load();
  views.open('dev_lines');
  const wrap = doc.getElementById('devlive-lines-ignore-case-wrap');
  const box = doc.getElementById('devlive-lines-ignore-case');
  assert.deepEqual([wrap.hidden, box.disabled], [false, true]);
  const dedupe = doc.getElementById('devlive-lines-dedupe');
  dedupe.checked = true; dedupe.dispatch('change');
  assert.deepEqual([wrap.hidden, box.disabled], [false, false]);
  dedupe.checked = false; dedupe.dispatch('change');
  assert.equal(box.disabled, true);
  const sort = doc.getElementById('devlive-lines-sort');
  sort.value = 'asc'; sort.dispatch('change');
  assert.deepEqual([wrap.hidden, box.disabled], [false, false]);
  assert.deepEqual(countedButtons(doc.getElementById('devlive-dev-lines-panel')).length, 2);
});

test('Find › Extract puts the pattern field at the end of its row, so nothing is pushed along', () => {
  const { views, doc } = load();
  views.open('dev_find');
  const row = doc.getElementById('devlive-find-extract-options');
  assert.equal(row.children.at(-1).id, 'devlive-find-pattern');
  assert.equal(row.children[0].id, 'devlive-find-kind');
  assert.deepEqual(countedButtons(doc.getElementById('devlive-dev-find-panel')).length, 2);
});

test('each line operation search entry opens Lines with its option set, and nothing else changes', () => {
  const cases = [
    [{ dedupe: true }, (doc) => doc.getElementById('devlive-lines-dedupe').checked === true],
    [{ sort: 'asc' }, (doc) => doc.getElementById('devlive-lines-sort').value === 'asc'],
    [{ then: 'reverse' }, (doc) => doc.getElementById('devlive-lines-then').value === 'reverse'],
    [{ then: 'shuffle' }, (doc) => doc.getElementById('devlive-lines-then').value === 'shuffle'],
    [{ trim: true }, (doc) => doc.getElementById('devlive-lines-trim').checked === true],
    [{ removeEmpty: true }, (doc) => doc.getElementById('devlive-lines-empty').checked === true],
  ];
  for (const [preset, isSet] of cases) {
    const { views, context, doc } = load();
    views.open('dev_lines');
    doc.getElementById('devlive-lines-input').value = 'b\n\na\na';
    context.dispatchEvent({ type: 'officekit:tool-preset', detail: { toolId: 'text_lines', slice: 'developer', converterMode: 'dev_lines', preset } });
    assert.equal(isSet(doc), true, JSON.stringify(preset));
    // Each entry does only its own step: the other options are at their defaults.
    assert.equal(doc.getElementById('devlive-lines-dedupe').checked, preset.dedupe === true, 'other checkboxes are at their defaults');
    assert.equal(doc.getElementById('devlive-lines-sort').value, preset.sort || 'none');
    assert.equal(doc.getElementById('devlive-lines-then').value, preset.then || 'keep');
  }
  const { views, context, doc } = load();
  views.open('dev_lines');
  context.dispatchEvent({ type: 'officekit:tool-preset', detail: { toolId: 'text_lines', slice: 'developer', converterMode: 'dev_lines', preset: { sort: 'asc' } } });
  context.dispatchEvent({ type: 'officekit:tool-preset', detail: { toolId: 'text_lines', slice: 'developer', converterMode: 'dev_lines', preset: { then: 'reverse' } } });
  assert.equal(doc.getElementById('devlive-lines-sort').value, 'none', 'a later entry clears the earlier sort');
  context.dispatchEvent({ type: 'officekit:tool-preset', detail: { toolId: 'text_lines', slice: 'developer', converterMode: 'dev_lines', preset: { sort: 'bogus', then: 'sideways' } } });
  assert.equal(doc.getElementById('devlive-lines-sort').value, 'none', 'an unknown sort is ignored');
  assert.equal(doc.getElementById('devlive-lines-then').value, 'keep', 'an unknown order is ignored');
});
