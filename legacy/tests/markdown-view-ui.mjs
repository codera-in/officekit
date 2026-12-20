// Tools batch 1 (TB-9): the Markdown view of Developer utilities (assets/officekit-markdown-view.js).
import strictAssert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { FakeDocument, allElements, countedButtons } from './helpers/fake-dom.mjs';
import { loadToolCatalog } from '../scripts/tool-catalog.mjs';

const assert = { ...strictAssert, deepEqual: (actual, expected, message) => strictAssert.deepStrictEqual(JSON.parse(JSON.stringify(actual)), expected, message) };
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const sliceSource = read('assets/officekit-slice-developer.js');
const viewsSource = read('assets/officekit-dev-views.js');
const markdownSource = read('assets/officekit-markdown-view.js');
const pdfSliceSource = read('assets/officekit-slice-pdf-tools.js');

class FakeFormData {
  constructor() { this.entries = []; }
  append(key, value) { this.entries.push([key, value]); }
  get(key) { return this.entries.find(([name]) => name === key)?.[1] ?? null; }
}

const ok = body => ({ ok: true, status: 200, json: async () => body, blob: async () => new Blob(['%PDF']) });
const failed = (status, body) => ({ ok: false, status, json: async () => body });
// A PDF the PDF slice accepts: its content type and the %PDF- signature.
const pdfOk = (contentType = 'application/pdf', bytes = '%PDF-1.7\n') => ({ ok: true, status: 200, headers: { get: name => (name === 'content-type' ? contentType : null) }, blob: async () => new Blob([bytes]) });
const flush = () => new Promise(resolve => setImmediate(resolve));

const RENDERED = {
  blocks: [
    { type: 'heading', level: 1, spans: [{ type: 'text', text: 'Title' }], anchor: 'title', line: 1 },
    { type: 'paragraph', spans: [{ type: 'text', text: 'See ' }, { type: 'link', href: 'https://x.test', children: [{ type: 'strong', children: [{ type: 'text', text: 'site' }] }] }, { type: 'text', text: ' and ' }, { type: 'link', href: null, children: [{ type: 'text', text: 'bad' }] }, { type: 'em', children: [{ type: 'code', text: '<b>' }] }] },
    { type: 'list', ordered: true, start: 3, items: [{ checked: true, blocks: [{ type: 'paragraph', spans: [{ type: 'text', text: 'done' }] }] }, { checked: null, blocks: [] }] },
    { type: 'code', language: 'js', text: '<script>alert(1)</script>' },
    { type: 'quote', blocks: [{ type: 'paragraph', spans: [{ type: 'text', text: 'q' }] }] },
    { type: 'rule' },
    { type: 'image', alt: 'cat', src: 'cat.png' },
    { type: 'image', alt: '', src: 'x.png' },
    { type: 'plain', text: '| a |' },
    { type: 'heading', level: 2, spans: [{ type: 'text', text: 'Part' }], anchor: 'part', line: 4 },
  ],
  outline: [{ level: 1, text: 'Title', anchor: 'title', line: 1 }, { level: 2, text: 'Part', anchor: 'part', line: 4 }],
  html: '<h1 id="title">Title</h1>',
  words: 1,
  reading_minutes: 1,
};

function load({ responses = [] } = {}) {
  const doc = new FakeDocument();
  const host = doc.createElement('section');
  host.id = 'tab-converter';
  doc.body.append(host);
  const windowListeners = {};
  const context = {
    console, TextEncoder, TextDecoder, JSON, Date, Math, Number, Array, Object, String, Set, Map, Promise, Error, Intl, URL, Blob, RegExp,
    document: doc,
    FormData: FakeFormData,
    setTimeout: fn => { fn(); return 1; },
    clearTimeout: () => {},
    officekitApiUrl: value => value,
    OfficeKitExtensions: { register() {} },
    copied: [],
    saved: [],
    fetchCalls: [],
    invoked: [],
    confirms: [],
    confirm: async message => { context.confirms.push(message); return false; },
    __TAURI__: { core: { invoke: async (command, args) => { context.invoked.push([command, args]); } } },
    officekitCopyResultText: async text => { context.copied.push(text); },
    officekitDownloadResultBlob: async (blob, name) => { context.saved.push(name); },
    addEventListener: (type, handler) => { (windowListeners[type] ||= []).push(handler); },
    dispatchEvent: event => { for (const handler of windowListeners[event.type] || []) handler(event); return true; },
    fetch: async (url, init) => {
      const body = typeof init.body === 'string' ? JSON.parse(init.body) : init.body;
      context.fetchCalls.push({ url, body });
      const next = responses.shift();
      if (typeof next === 'function') return next(url, body);
      return next || ok(RENDERED);
    },
  };
  context.window = context;
  context.setConverterMode = mode => context.OfficeKitDevViews.open(mode);
  vm.createContext(context);
  vm.runInContext(sliceSource, context, { filename: 'officekit-slice-developer.js' });
  vm.runInContext(viewsSource, context, { filename: 'officekit-dev-views.js' });
    vm.runInContext(markdownSource, context, { filename: 'officekit-markdown-view.js' });
  vm.runInContext(pdfSliceSource, context, { filename: 'officekit-slice-pdf-tools.js' });
  const fire = (type, init = {}) => { const event = { type, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, ...init }; for (const handler of windowListeners[type] || []) handler(event); return event; };
  return { context, doc, view: context.OfficeKitMarkdownView, views: context.OfficeKitDevViews, fire };
}

async function openView(options) {
  const loaded = load(options);
  loaded.context.setConverterMode('dev_markdown');
  const byId = id => loaded.doc.getElementById(id);
  const type = async text => { byId('devlive-md-input').value = text; byId('devlive-md-input').dispatch('input'); await flush(); };
  return { ...loaded, byId, type, panel: byId('devlive-dev-markdown-panel') };
}

// ---------------------------------------------------------------- pure helpers

test('requests and helpers follow the contract', () => {
  const { view } = load();
  assert.deepEqual(view.renderRequest('# A'), { path: '/api/developer/markdown-renderings', body: { markdown: '# A' } });
  assert.deepEqual(view.renderRequest('# A', true, 'Doc'), { path: '/api/developer/markdown-renderings', body: { markdown: '# A', full_page: true, title: 'Doc' } });
  assert.deepEqual(view.renderRequest('# A', true, ''), { path: '/api/developer/markdown-renderings', body: { markdown: '# A', full_page: true } });
  assert.deepEqual(view.convertRequest('<p>x</p>'), { path: '/api/developer/markdown-conversions', body: { html: '<p>x</p>' } });
  assert.deepEqual(view.tocRequest('x', 1, '2-3'), { path: '/api/developer/markdown-tocs', body: { markdown: 'x', cursor: 1, levels: '2-3' } });
  assert.deepEqual(view.pdfOptions({ page: 'letter', marginMm: '30', pageNumbers: false, toc: true, title: 'T' }), { page: 'letter', marginMm: 30, fontSize: 11, pageNumbers: false, toc: true, title: 'T' });
  assert.deepEqual(view.pdfOptions(), { page: 'a4', marginMm: 20, fontSize: 11, pageNumbers: true, toc: false });
  assert.equal(view.lineOffset('a\nbb\nc', 3), 5);
  assert.equal(view.lineOffset('a', 9), 1);
  assert.equal(view.codePointOffset('😀ab', 3), 2);
  assert.equal(view.readingTime(1, 1), '1 word · 1 min read');
  assert.equal(view.readingTime(0, 0), '0 words');
  assert.equal(view.safeLink('https://x.test'), 'https://x.test');
  assert.equal(view.safeLink('mailto:a@x.io'), 'mailto:a@x.io');
  assert.equal(view.safeLink('javascript:alert(1)'), null);
  assert.equal(view.safeLink('#top'), null);
  assert.equal(view.safeLink('not a url'), null);
  assert.equal(view.baseName('Notes.md'), 'Notes');
  assert.equal(view.baseName('a/b:c?.markdown'), 'abc');
  assert.equal(view.baseName('  '), 'Untitled');
});

test('the render response is checked before it reaches the page', () => {
  const { view } = load();
  assert.equal(view.expectRender(RENDERED), RENDERED);
  for (const bad of [null, { ...RENDERED, html: 1 }, { ...RENDERED, blocks: [{ type: 'script' }] }, { ...RENDERED, blocks: [{ type: 'paragraph', spans: [{ type: 'html' }] }] },
    { ...RENDERED, blocks: [{ type: 'paragraph', spans: [{ type: 'text', text: 1 }] }] }, { ...RENDERED, blocks: [{ type: 'list', items: 1 }] }, { ...RENDERED, blocks: [{ type: 'quote', blocks: 'x' }] }]) {
    assert.throws(() => view.expectRender(bad), /Markdown input is invalid/);
  }
  let deep = [{ type: 'paragraph', spans: [] }];
  for (let i = 0; i < 50; i += 1) deep = [{ type: 'quote', blocks: deep }];
  assert.throws(() => view.checkBlocks(deep), /Markdown input is invalid/);
});

test('no Markdown view code writes HTML into the page', () => {
  assert.doesNotMatch(markdownSource, /innerHTML|outerHTML|insertAdjacentHTML|document\.write/);
});

// ---------------------------------------------------------------- the view

test('blocks become DOM with text only: links are spans with a tooltip, images are labels', async () => {
  const { byId, type } = await openView();
  await type('# Title');
  const preview = byId('devlive-md-preview');
  const tags = preview.children.map(node => node.localName);
  assert.deepEqual(tags, ['h1', 'p', 'ol', 'pre', 'blockquote', 'hr', 'p', 'p', 'pre', 'h2']);
  const link = preview.querySelector('.ok-md-link');
  assert.equal(link.localName, 'span');
  assert.equal(link.getAttribute('title'), 'https://x.test');
  assert.equal(link.getAttribute('href'), null);
  assert.equal(link.textContent, 'site');
  assert.equal(preview.querySelectorAll('.ok-md-link').length, 1);
  assert.equal(preview.children[2].getAttribute('start'), '3');
  assert.equal(preview.children[2].querySelector('input').checked, true);
  assert.equal(preview.children[3].textContent, '<script>alert(1)</script>');
  assert.equal(preview.children[6].textContent, '[Image: cat]');
  assert.equal(preview.children[7].textContent, '[Image]');
  assert.equal(preview.querySelectorAll('img').length, 0);
  assert.equal(preview.querySelectorAll('a').length, 0);
  assert.equal(byId('devlive-md-html').textContent, '<h1 id="title">Title</h1>');
  assert.equal(byId('devlive-md-words').textContent, '1 word · 1 min read');
  assert.ok(allElements(preview).every(node => !['script', 'iframe', 'img', 'a', 'style'].includes(node.localName)));
});

test('the bar has exactly three buttons and the Download dialog two', async () => {
  const { panel, byId, type, context } = await openView();
  assert.deepEqual(countedButtons(panel).map(node => node.textContent), ['Copy', 'Download…', 'Save .md']);
  byId('devlive-md-download').click();
  assert.equal(Boolean(byId('devlive-md-dialog').open), false, 'an empty draft does not open the dialog');
  assert.match(byId('devlive-md-status').textContent, /Write or open/);
  await type('# Title');
  byId('devlive-md-download').click();
  const dialog = byId('devlive-md-dialog');
  assert.equal(dialog.open, true);
  assert.deepEqual(countedButtons(dialog).map(node => node.textContent), ['Cancel', 'Download']);
  assert.equal(byId('devlive-md-download-name').value, 'Untitled');
  byId('devlive-md-dialog-cancel').click();
  assert.equal(dialog.open, false);
  assert.equal(context.saved.length, 0);
});

// UX-1: a native <dialog> traps focus and handles Escape; every way of closing it returns focus to Download….
test('the Download dialog is a native modal dialog and returns focus to Download… however it closes', async () => {
  const { byId, type, doc } = await openView();
  await type('# Title');
  const opener = byId('devlive-md-download');
  const dialog = byId('devlive-md-dialog');
  assert.equal(dialog.localName, 'dialog');
  assert.equal(dialog.getAttribute('aria-labelledby'), 'devlive-md-dialog-title');
  assert.equal(dialog.getAttribute('aria-modal'), null, 'showModal() makes it modal, not an attribute');
  assert.equal(dialog.parentNode, doc.body, 'a hidden view can never leave an invisible modal behind');
  // Cancel, Escape (which natively closes the dialog) and Download.
  for (const closeIt of [() => byId('devlive-md-dialog-cancel').click(), () => dialog.close(), () => byId('devlive-md-dialog-download').click()]) {
    opener.click();
    assert.equal(dialog.open, true);
    byId('devlive-md-download-name').focus();
    closeIt();
    await flush();
    assert.equal(dialog.open, false);
    assert.equal(doc.activeElement, opener);
  }
  assert.equal(dialog.modalOpens, 3, 'opened with showModal()');
});

test('Download writes an HTML page or a PDF with the chosen options', async () => {
  const { byId, type, context } = await openView({ responses: [ok(RENDERED), ok({ ...RENDERED, html: '<!doctype html>' }), pdfOk(), failed(422, { code: 'unsupported_script', detail: 'The document uses characters the bundled font can\'t draw.' }), failed(403, { detail: 'Needs a licence.' }), failed(500, {}), pdfOk('text/html'), pdfOk('application/pdf', '<html>')] });
  await type('# Title');
  byId('devlive-md-download').click();
  byId('devlive-md-download-name').value = 'My notes';
  byId('devlive-md-dialog-download').click();
  await flush();
  assert.deepEqual(context.fetchCalls.at(-1).body, { markdown: '# Title', full_page: true, title: 'My notes' });
  assert.deepEqual(context.saved, ['My notes.html']);
  byId('devlive-md-download').click();
  byId('devlive-md-format-pdf').click();
  assert.equal(byId('devlive-md-pdf-options').hidden, false);
  assert.equal(byId('devlive-md-format-pdf').getAttribute('aria-pressed'), 'true');
  byId('devlive-md-page').value = 'letter';
  byId('devlive-md-pdf-toc').checked = true;
  byId('devlive-md-dialog-download').click();
  await flush();
  const form = context.fetchCalls.at(-1);
  assert.equal(form.url, '/api/pdf/document-pdfs');
  assert.equal(form.body.get('text'), '# Title');
  assert.equal(form.body.get('source_format'), 'markdown');
  assert.deepEqual(JSON.parse(form.body.get('options')), { page: 'letter', margin_mm: 20, font_size: 11, page_numbers: true, toc: true });
  assert.deepEqual(context.saved, ['My notes.html', 'Untitled.pdf']);
  // Refusals show the route's fixed message; a server failure, the wrong content type or bytes that are not a PDF are never saved.
  for (const message of [/characters the bundled font/, /Needs a licence/, /could not be made/, /did not return a valid file/, /did not return a valid file/]) {
    byId('devlive-md-download').click();
    byId('devlive-md-dialog-download').click();
    await flush();
    assert.match(byId('devlive-md-status').textContent, message);
  }
  assert.deepEqual(context.saved, ['My notes.html', 'Untitled.pdf'], 'nothing else was saved');
});

test('⌘-click opens a link through the native command only with the modifier and a safe address', async () => {
  const { byId, type, context } = await openView();
  await type('# Title');
  const preview = byId('devlive-md-preview');
  const link = preview.querySelector('.ok-md-link');
  preview.dispatch('click', { target: link });
  assert.deepEqual(context.invoked, []);
  preview.dispatch('click', { target: link, metaKey: true });
  await flush();
  assert.deepEqual(context.invoked, [['external_link_open', { url: 'https://x.test' }]]);
  link.dataset.href = 'javascript:alert(1)';
  preview.dispatch('click', { target: link, metaKey: true });
  preview.dispatch('click', { target: preview.children[0], metaKey: true });
  assert.equal(context.invoked.length, 1);
});

test('the unsaved guard asks only while the draft differs from what was saved', async () => {
  const { byId, type, fire, context, view } = await openView();
  assert.equal(fire('beforeunload').defaultPrevented, false);
  await type('# Title');
  assert.equal(byId('devlive-md-dirty').hidden, false);
  assert.equal(view.hasUnsavedChanges(), true);
  const event = fire('beforeunload');
  assert.equal(event.defaultPrevented, true);
  assert.match(event.returnValue, /not saved/);
  byId('devlive-md-save').click();
  await flush();
  assert.deepEqual(context.saved, ['Untitled.md']);
  assert.equal(byId('devlive-md-dirty').hidden, true);
  assert.equal(fire('beforeunload').defaultPrevented, false);
});

test('Copy copies the Markdown, or the HTML on the HTML tab', async () => {
  const { byId, type, context } = await openView();
  byId('devlive-md-copy').click();
  await flush();
  assert.deepEqual(context.copied, []);
  await type('# Title');
  byId('devlive-md-copy').click();
  byId('devlive-md-tab-html').click();
  assert.equal(byId('devlive-md-pane-html').hidden, false);
  assert.equal(byId('devlive-md-pane-preview').hidden, true);
  byId('devlive-md-copy').click();
  await flush();
  assert.deepEqual(context.copied, ['# Title', '<h1 id="title">Title</h1>']);
});

// UX-4: Full page lives on the HTML tab, and Copy copies what that tab shows.
test('Full page on the HTML tab re-renders the whole page and Copy copies what is shown', async () => {
  const page = { ...RENDERED, html: '<!doctype html><title>x</title>' };
  const { byId, type, context, panel } = await openView({ responses: [ok(RENDERED), ok(page), ok(RENDERED)] });
  await type('# Title');
  byId('devlive-md-tab-html').click();
  const box = byId('devlive-md-full-page');
  assert.equal(byId('devlive-md-pane-html').contains(box), true);
  assert.equal(box.checked, false);
  box.checked = true; box.dispatch('change'); await flush();
  assert.deepEqual(context.fetchCalls.at(-1).body, { markdown: '# Title', full_page: true });
  assert.equal(byId('devlive-md-html').textContent, page.html);
  byId('devlive-md-copy').click(); await flush();
  assert.deepEqual(context.copied, [page.html]);
  assert.deepEqual(countedButtons(panel).map(node => node.textContent), ['Copy', 'Download…', 'Save .md']);
  box.checked = false; box.dispatch('change'); await flush();
  assert.deepEqual(context.fetchCalls.at(-1).body, { markdown: '# Title' });
  byId('devlive-md-copy').click(); await flush();
  assert.equal(context.copied.at(-1), RENDERED.html);
});

// UX-5: explanations sit behind the ⓘ, not as permanent lines.
test('shortcuts, the file limit and the link and image notes are in the ⓘ popover only', async () => {
  const { panel } = await openView();
  const pop = panel.querySelector('.ok-devlive-pop');
  for (const text of [/⌘B bold, ⌘I italic, ⌘K link, ⌘⇧7 numbered list, ⌘⇧8 bulleted list/, /Files up to 4 MiB/, /⌘-click a link to open it in your browser/, /Images are not loaded/]) {
    assert.match(pop.textContent, text);
    assert.doesNotMatch(panel.querySelector('.ok-devlive-body').textContent, text);
  }
});

test('shortcuts wrap the selection or prefix the lines', async () => {
  const { byId, type } = await openView();
  await type('hello world');
  const area = byId('devlive-md-input');
  area.setSelectionRange(0, 5);
  const bold = area.dispatch('keydown', { key: 'b', metaKey: true });
  assert.equal(bold.defaultPrevented, true);
  assert.equal(area.value, '**hello** world');
  area.setSelectionRange(0, 0);
  area.dispatch('keydown', { key: 'i', metaKey: true });
  assert.equal(area.value, '*italic***hello** world');
  area.value = 'site'; area.setSelectionRange(0, 4);
  area.dispatch('keydown', { key: 'k', metaKey: true });
  assert.equal(area.value, '[site](https://)');
  area.value = 'a\nb'; area.setSelectionRange(0, 3);
  area.dispatch('keydown', { key: '&', code: 'Digit7', metaKey: true, shiftKey: true });
  assert.equal(area.value, '1. a\n2. b');
  area.value = 'a'; area.setSelectionRange(0, 0);
  area.dispatch('keydown', { key: '*', code: 'Digit8', metaKey: true, shiftKey: true });
  assert.equal(area.value, '- a');
  assert.equal(area.dispatch('keydown', { key: 'b' }).defaultPrevented, false);
  assert.equal(area.dispatch('keydown', { key: 'x', metaKey: true }).defaultPrevented, false);
  assert.equal(area.dispatch('keydown', { key: 'B', code: 'KeyB', metaKey: true, shiftKey: true }).defaultPrevented, false);
});

test('outline rows move the cursor and Insert table of contents sends a code-point cursor', async () => {
  const { byId, type, context } = await openView({ responses: [ok(RENDERED), ok({ markdown: '😀\n<!-- toc -->\n<!-- /toc -->', action: 'inserted' }), ok(RENDERED), ok({ markdown: 'x', action: 'updated' }), ok(RENDERED), failed(422, {})] });
  await type('# Title\n\nx\n## Part');
  byId('devlive-md-tab-outline').click();
  const rows = byId('devlive-md-outline').querySelectorAll('.ok-row-action');
  assert.deepEqual(rows.map(row => row.textContent), ['Title', 'Part']);
  rows[1].click();
  assert.equal(byId('devlive-md-input').selectionStart, '# Title\n\nx\n'.length);
  const area = byId('devlive-md-input');
  area.value = '😀\nrest'; area.setSelectionRange(3, 3);
  byId('devlive-md-insert-toc').click();
  await flush();
  assert.deepEqual(context.fetchCalls[1].body, { markdown: '😀\nrest', cursor: 2, levels: '2-3' });
  assert.equal(area.value, '😀\n<!-- toc -->\n<!-- /toc -->');
  assert.match(byId('devlive-md-status').textContent, /inserted/);
  byId('devlive-md-insert-toc').click();
  await flush();
  assert.match(byId('devlive-md-status').textContent, /updated/);
  byId('devlive-md-insert-toc').click();
  await flush();
  assert.match(byId('devlive-md-status').textContent, /invalid/);
  area.value = ' ';
  byId('devlive-md-insert-toc').click();
  assert.match(byId('devlive-md-status').textContent, /Write or open/);
});

test('an outline with no headings says so and an empty draft clears the output', async () => {
  const { byId, type } = await openView({ responses: [ok({ ...RENDERED, outline: [] })] });
  await type('text');
  assert.equal(byId('devlive-md-outline').textContent, 'No headings yet.');
  await type('   ');
  assert.equal(byId('devlive-md-preview').children.length, 0);
  assert.equal(byId('devlive-md-words').textContent, '');
});

test('render errors and over-size drafts show a message instead of a preview', async () => {
  const { byId, type, context } = await openView({ responses: [failed(422, {})] });
  await type('# x');
  assert.match(byId('devlive-md-error').textContent, /Markdown input is invalid/);
  const calls = context.fetchCalls.length;
  await type('é'.repeat(600000));
  assert.match(byId('devlive-md-error').textContent, /1 MiB/);
  assert.equal(context.fetchCalls.length, calls);
});

// UX-3: the approved empty state and the Write Markdown / Paste HTML toggle.
test('an empty draft shows the approved line with its two links', async () => {
  const { byId, type } = await openView();
  const empty = byId('devlive-md-empty');
  assert.equal(empty.hidden, false);
  assert.match(empty.textContent, /^Start typing, or drop a \.md or \.txt file/);
  assert.deepEqual(empty.querySelectorAll('.ok-text-link').map(node => node.textContent), ['Open file…', 'Paste HTML to convert']);
  assert.equal(byId('devlive-md-input').getAttribute('placeholder') || byId('devlive-md-input').placeholder || '', '', 'the line is not said twice');
  let picked = 0;
  byId('devlive-md-file').addEventListener('click', () => { picked += 1; });
  byId('devlive-md-empty-open').click();
  assert.equal(picked, 1);
  await type('x');
  assert.equal(empty.hidden, true);
  await type('');
  assert.equal(empty.hidden, false);
  byId('devlive-md-empty-paste').click();
  assert.equal(byId('devlive-md-paste').hidden, false);
  assert.equal(byId('devlive-md-drop').hidden, true);
});

test('Write Markdown / Paste HTML is a segmented toggle and the file bar has no checkbox', async () => {
  const { byId, panel } = await openView();
  const write = byId('devlive-md-mode-write');
  const paste = byId('devlive-md-mode-paste');
  assert.deepEqual([write.textContent, paste.textContent], ['Write Markdown', 'Paste HTML']);
  assert.deepEqual([write.getAttribute('aria-pressed'), paste.getAttribute('aria-pressed')], ['true', 'false']);
  assert.ok(write.classList.contains('ok-segment') && paste.classList.contains('ok-segment'));
  const fileBar = panel.querySelector('.ok-md-filebar');
  assert.deepEqual(fileBar.querySelectorAll('input').filter(node => node.type === 'checkbox'), []);
  assert.equal(byId('devlive-md-paste-toggle'), null);
  assert.deepEqual(fileBar.querySelectorAll('button').map(node => node.textContent), ['Open file…']);
  paste.click();
  assert.deepEqual([write.getAttribute('aria-pressed'), paste.getAttribute('aria-pressed')], ['false', 'true']);
  assert.equal(byId('devlive-md-drop').hidden, true);
  assert.equal(byId('devlive-md-paste').hidden, false);
  assert.deepEqual(countedButtons(panel).map(node => node.textContent), ['Copy', 'Download…', 'Save .md']);
  write.click();
  assert.equal(byId('devlive-md-drop').hidden, false);
  assert.equal(byId('devlive-md-paste').hidden, true);
});

test('Paste HTML converts into the editor and reports what was removed', async () => {
  const { byId, context } = await openView({ responses: [ok({ markdown: '## A\n', removed: { scripts: 2, styles: 0, forms: 1, comments: 0 } }), ok(RENDERED), ok({})] });
  byId('devlive-md-mode-paste').click();
  assert.equal(byId('devlive-md-paste').hidden, false);
  byId('devlive-md-use-html').click();
  assert.equal(context.fetchCalls.length, 0, 'empty HTML is not sent');
  byId('devlive-md-html-input').value = '<h2>A</h2><script></script>';
  byId('devlive-md-use-html').click();
  await flush();
  assert.equal(byId('devlive-md-input').value, '## A\n');
  assert.match(byId('devlive-md-status').textContent, /Removed 2 scripts, 1 form\./);
  assert.equal(byId('devlive-md-paste').hidden, true);
  assert.equal(byId('devlive-md-drop').hidden, false);
  assert.equal(byId('devlive-md-empty').hidden, true, 'converted text hides the empty state');
  byId('devlive-md-html-input').value = '<p>x</p>';
  byId('devlive-md-use-html').click();
  await flush();
  byId('devlive-md-replace-open').click(); // the converted text is not saved yet
  await flush();
  assert.match(byId('devlive-md-status').textContent, /invalid/);
});

test('opening a file checks its type, size and encoding, and asks before replacing unsaved work', async () => {
  const { byId, type, context } = await openView();
  const picker = byId('devlive-md-file');
  const file = (name, text, size) => ({ name, size: size ?? text.length, arrayBuffer: async () => new TextEncoder().encode(text).buffer });
  picker.files = [file('a.pdf', 'x')]; picker.dispatch('change'); await flush();
  assert.match(byId('devlive-md-status').textContent, /Choose a \.md/);
  picker.files = [file('a.md', 'x', 5 * 1024 * 1024)]; picker.dispatch('change'); await flush();
  assert.match(byId('devlive-md-status').textContent, /4 MiB/);
  picker.files = [{ name: 'bad.md', size: 2, arrayBuffer: async () => new Uint8Array([0xff, 0xfe]).buffer }]; picker.dispatch('change'); await flush();
  assert.match(byId('devlive-md-status').textContent, /UTF-8/);
  picker.files = [file('Notes.MD', '﻿# Notes')]; picker.dispatch('change'); await flush();
  assert.equal(byId('devlive-md-input').value, '# Notes');
  assert.equal(byId('devlive-md-name').textContent, 'Notes.MD');
  assert.equal(byId('devlive-md-dirty').hidden, true);
  await type('# Changed');
  const drop = byId('devlive-md-drop');
  drop.dispatch('dragover');
  assert.equal(drop.dataset.dragging, 'true');
  drop.dispatch('dragleave');
  assert.equal(drop.dataset.dragging, undefined);
  drop.dispatch('drop', { dataTransfer: { files: [file('other.md', '# Other')] } });
  await flush();
  const ask = byId('devlive-md-replace');
  assert.equal(ask.open, true, 'asks in an in-app dialog');
  assert.match(ask.textContent, /not saved.*other\.md/);
  assert.equal(countedButtons(ask).length, 2);
  byId('devlive-md-replace-cancel').click();
  await flush();
  assert.equal(byId('devlive-md-input').value, '# Changed', 'Cancel keeps the draft');
  drop.dispatch('drop', { dataTransfer: { files: [file('other.md', '# Other')] } });
  await flush();
  byId('devlive-md-replace').close(); // Escape
  await flush();
  assert.equal(byId('devlive-md-input').value, '# Changed', 'Escape keeps the draft');
  drop.dispatch('drop', { dataTransfer: { files: [file('other.md', '# Other')] } });
  await flush();
  byId('devlive-md-replace-open').click();
  await flush();
  assert.equal(byId('devlive-md-input').value, '# Other', 'Open replaces it');
  assert.equal(context.confirms.length, 0, 'window.confirm is not used');
  await type('# Changed');
  byId('devlive-md-open').click();
  byId('devlive-md-save').click();
  await flush();
  assert.deepEqual(context.saved, ['other.md']);
  picker.files = []; picker.dispatch('change'); await flush();
});

test('Use in editor asks before it replaces an unsaved draft', async () => {
  const { byId, type, context } = await openView();
  await type('# Draft');
  byId('devlive-md-html-input').value = '<p>x</p>';
  const before = context.fetchCalls.length;
  byId('devlive-md-use-html').click();
  await flush();
  assert.equal(byId('devlive-md-replace').open, true);
  byId('devlive-md-replace-cancel').click();
  await flush();
  assert.equal(byId('devlive-md-input').value, '# Draft');
  assert.equal(context.fetchCalls.length, before, 'nothing is converted after Cancel');
});

test('presets open the HTML tab, Paste HTML or the outline', async () => {
  const { byId, views, context } = await openView();
  context.dispatchEvent({ type: 'officekit:tool-preset', detail: { toolId: 'markdown_to_html', slice: 'developer', converterMode: 'dev_markdown', preset: { view: 'html' } } });
  assert.equal(byId('devlive-md-tab-html').getAttribute('aria-selected'), 'true');
  views.applyPreset({ paste: true });
  assert.equal(byId('devlive-md-paste').hidden, false);
  assert.equal(byId('devlive-md-mode-paste').getAttribute('aria-pressed'), 'true');
  views.applyPreset({ view: 'outline' });
  assert.equal(byId('devlive-md-pane-outline').hidden, false);
  assert.ok(byId('devlive-md-insert-toc').focused > 0);
  views.applyPreset({ view: 'nope' });
  views.applyPreset(null);
  context.OfficeKitMarkdownView.applyPreset('x');
  assert.equal(byId('devlive-md-pane-outline').hidden, false);
});

test('the Markdown view sits after Find in the strip and every catalogue entry has a destination', () => {
  const { views } = load();
  const keys = views.VIEWS.map(item => item.key);
  assert.equal(keys.indexOf('markdown'), keys.indexOf('find') + 1);
  assert.deepEqual(views.VIEWS.find(item => item.key === 'markdown'), { key: 'markdown', label: 'Markdown', mode: 'dev_markdown', tool: 'markdown_editor' });
  const destinations = {
    markdown_editor: "markdown_editor: { tab: 'converter', converterMode: 'dev_markdown', focusId: 'devlive-md-input' },",
    markdown_to_html: "markdown_to_html: { tab: 'converter', converterMode: 'dev_markdown', preset: { view: 'html' } },",
    html_to_markdown: "html_to_markdown: { tab: 'converter', converterMode: 'dev_markdown', preset: { paste: true } },",
    markdown_toc: "markdown_toc: { tab: 'converter', converterMode: 'dev_markdown', preset: { view: 'outline' } },",
  };
  for (const [id, line] of Object.entries(destinations)) {
    assert.equal(sliceSource.split('\n').filter(text => text.trim().startsWith(`${id}:`)).length, 1, id);
    assert.ok(sliceSource.includes(line), id);
  }
  const html = read('index.html');
  assert.match(html, /<script src="\.\/assets\/officekit-markdown-view\.js"><\/script>/);
  // The converter accepts the view's mode because setConverterMode reads the dev views' VIEWS list.
  assert.match(html, /const batchOneDevModes = \(window\.OfficeKitDevViews\?\.VIEWS \|\| \[\]\)\.filter\(view => view\.tool/);
  const searchOnly = loadToolCatalog().tools.filter(tool => tool.search_only).map(tool => tool.id);
  for (const id of ['markdown_to_html', 'html_to_markdown', 'markdown_toc']) assert.ok(searchOnly.includes(id), `${id} is search-only`);
  assert.equal(searchOnly.includes('markdown_editor'), false, 'the Markdown editor is browsed');
});

// DEVOPS-2: every shell().open caller treats the deprecation the same way.
test('every shell open call carries the same deprecation allowance', () => {
  for (const file of ['src-tauri/src/lib.rs', 'src-tauri/src/external_link.rs']) {
    const source = read(file);
    const calls = [...source.matchAll(/\.shell\(\)\s*\.open\(/g)];
    assert.ok(calls.length > 0, file);
    for (const call of calls) {
      // The attributes of the function the call sits in.
      const attributes = source.slice(0, call.index).split(/\n(?=(?:pub )?fn )/).at(-2).split(/\n\s*\n/).at(-1);
      assert.match(attributes, /#\[allow\(deprecated\)\]/, `${file} at ${call.index}`);
    }
  }
});
