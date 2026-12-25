// The Markdown editor page of the new UI (ui/wire/editors.js), for the 1.0.190 behaviours no other live test asserts:
// the unsaved guard, the editing keys, the table of contents cursor, "Use in editor", the Download failures, the empty
// states, the entry pages, ⌘-click and Full page. The page code is cut out of ui/wire/editors.js and run here on a
// stand-in page with the real 1.0.190 model (assets/officekit-markdown-view.js) and the prototype's own state and
// buttons (ui/proto/parity-fix-dev.js). Parked suite: legacy/tests/markdown-view-ui.mjs.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { FakeDocument } from './helpers/fake-dom.mjs';

const read = file => fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
const wire = read('ui/wire/editors.js');
const proto = read('ui/proto/parity-fix-dev.js');
const between = (source, from, to) => {
  const a = source.indexOf(from), b = source.indexOf(to, a);
  assert.ok(a >= 0 && b > a, `${from.trim().slice(0, 40)} … ${to.trim().slice(0, 40)} is in the source`);
  return source.slice(a, b);
};
const lineOf = start => { const line = proto.split('\n').find(text => text.startsWith(start)); assert.ok(line, start); return line; };
const PAGE = between(wire, '  const MV=OfficeKitEditorCode.markdown', '  /* ── Spreadsheet & Data Converter');
const PROTO = [lineOf('const DVM={'), lineOf('const dvCk='), lineOf('const dvSel='), between(proto, 'const dvTocFit=', '\nBESPOKE.markdown=')].join('\n');

const RENDERED = { blocks: [{ type: 'heading', level: 1, spans: [{ type: 'text', text: 'Title' }], anchor: 'title', line: 1 }],
  outline: [{ level: 1, text: 'Title', anchor: 'title', line: 1 }], html: '<h1 id="title">Title</h1>', words: 1, reading_minutes: 1 };
const flush = () => new Promise(resolve => setImmediate(resolve));

// One page: the elements the code looks up by id, what it posted, copied, saved, opened and said.
function page({ answers = [], save = async (_, name) => ({ state: 'saved', name }), pdf = async () => ({ blob: new Blob(['%PDF-1.7']) }) } = {}) {
  const doc = new FakeDocument();
  const element = () => ({ innerHTML: '', textContent: '', value: '', dataset: {}, style: {}, attributes: {}, selectionStart: 0, selectionEnd: 0,
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    setAttribute(key, value) { this.attributes[key] = String(value); }, focus() { this.focused = true; },
    setSelectionRange(start, end) { this.selectionStart = start; this.selectionEnd = end; }, replaceChildren(...nodes) { this.nodes = nodes; this.innerHTML = ''; } });
  const nodes = Object.fromEntries(['#status', '#sheet', '#dvm-out', '#dvm-fbar', '#dvm-in', '#dvm-html', '#dvm-md', '#dvm-yes', '#dvdl-name', '#dvdl-go', '#dvm-html-out'].map(id => [id, element()]));
  const seen = { posts: [], copied: [], saved: [], opened: [], sheets: [], observers: [], listeners: {}, bar: null, sheetOn: false };
  nodes['#sheet'].classList.contains = () => seen.sheetOn;
  const maker = { createElement: tag => doc.createElement(tag), createTextNode: text => doc.createTextNode(text), getElementById: () => null, addEventListener() {} };
  const markdownWindow = { URL, Blob, FormData, setTimeout, clearTimeout, OfficeKitExtensions: { register() {} }, document: maker };
  vm.runInNewContext(`(function(window){${read('assets/officekit-markdown-view.js')}\n})(window);`, { window: markdownWindow, document: maker, TextEncoder, TextDecoder, URL });
  const MV = markdownWindow.OfficeKitMarkdownView;
  const DSL = { MESSAGES: { network: 'OfficeKit could not reach its local service.' },
    postJson: async (path, body, fallback) => { seen.posts.push({ path, body }); const next = answers.shift(); if (next instanceof Error) throw next; if (next === 'refused') throw Error(fallback); return next || RENDERED; } };
  const st = { view: 'tool', spec: null, tool: {}, intake: null };
  const context = {
    OfficeKitEditorCode: { markdown: MV, pdf: { buildRequest: (kind, files, options) => ({ kind, options }), send: request => pdf(request) }, data: {} },
    OfficeKitDevCode: { slice: DSL, core: {} }, OfficeKitApi: { url: path => path }, st, BESPOKE: {}, DV: {},
    window: { addEventListener: (type, fn) => { (seen.listeners[type] ||= []).push(fn); }, fetch() {}, __TAURI__: { core: { invoke: async (command, args) => { seen.opened.push([command, args]); } } } },
    document: maker, $: selector => nodes[selector] || null, esc: text => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'),
    ico: () => '', hydrate() {}, toast() {}, dvStrip: () => '', dvTip() {}, dvClick: () => false, gate: () => true, openTool() {},
    resultCopy: async text => { seen.copied.push(text); }, resultSave: async (blob, name) => { const out = await save(blob, name); if (out.state !== 'cancelled') seen.saved.push(name); return out; },
    sheet: html => { seen.sheets.push(html); seen.sheetOn = true; }, closeSheet: () => { seen.sheetOn = false; },
    ownBar: (status, buttons, tone) => { seen.bar = { status, buttons, tone }; },
    MutationObserver: class { constructor(fn) { this.fn = fn; } observe() { seen.observers.push(this.fn); } disconnect() {} },
    setTimeout: fn => { fn(); return 1; }, clearTimeout() {}, TextDecoder, Blob, Error, Promise, Number, String, Object, Math, JSON,
  };
  const code = vm.runInNewContext(`${PROTO}\n${PAGE}\n({MX,S:DVM,dirty,mdRender,mdToc,mdUseHtml,mdSave,mdDownload,mdKeys})`, context);
  const open = (id = 'markdown_editor') => { const spec = { id, custom: 'markdown' }, view = element(); st.spec = spec; nodes['#v-tool'] = view; context.BESPOKE.markdown(spec, view, {}); return view; };
  const status = () => nodes['#status'].innerHTML;
  // Closing the question without its button, as Cancel and Esc do.
  const dismiss = () => { seen.sheetOn = false; seen.observers.at(-1)(); };
  const paths = name => seen.posts.filter(post => post.path.endsWith(name));
  return { ...code, MV, DV: context.DV, nodes, seen, open, status, dismiss, paths, context };
}

test('a reload asks only while the draft differs from what was saved, and a cancelled save keeps it unsaved', async () => {
  let cancel = true;
  const p = page({ save: async (_, name) => (cancel ? { state: 'cancelled' } : { state: 'saved', name }) });
  const unload = () => { const event = { defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } }; p.seen.listeners.beforeunload[0](event); return event; };
  assert.equal(unload().defaultPrevented, false);
  assert.equal(p.context.window.OfficeKitMarkdownView.hasUnsavedChanges(), false);
  p.S.text = '# Title';
  const asked = unload();
  assert.equal(asked.defaultPrevented, true);
  assert.equal(asked.returnValue, 'The Markdown draft has changes that are not saved.');
  assert.equal(p.context.window.OfficeKitMarkdownView.hasUnsavedChanges(), true);
  await p.mdSave();
  assert.deepEqual(p.seen.saved, []);
  assert.equal(unload().defaultPrevented, true, 'a cancelled save is not a save');
  cancel = false;
  await p.mdSave();
  assert.deepEqual(p.seen.saved, ['Untitled.md']);
  assert.equal(unload().defaultPrevented, false);
  assert.equal(p.context.window.OfficeKitMarkdownView.hasUnsavedChanges(), false);
});

test('⌘B, ⌘I and ⌘K wrap the selection; ⌘⇧7 and ⌘⇧8 prefix the lines; other keys are left alone', async () => {
  const p = page();
  const area = p.nodes['#dvm-in'];
  const key = init => { const event = { defaultPrevented: false, target: area, preventDefault() { this.defaultPrevented = true; }, stopImmediatePropagation() {}, ...init }; p.mdKeys(event); return event; };
  area.value = 'hello world'; area.setSelectionRange(0, 5);
  assert.equal(key({ key: 'b', metaKey: true }).defaultPrevented, true);
  assert.equal(area.value, '**hello** world');
  assert.equal(p.S.text, '**hello** world', 'the draft follows the editor');
  area.setSelectionRange(0, 0);
  key({ key: 'i', metaKey: true });
  assert.equal(area.value, '*italic***hello** world');
  area.value = 'site'; area.setSelectionRange(0, 4);
  key({ key: 'k', metaKey: true });
  assert.equal(area.value, '[site](https://)');
  area.value = 'a\nb'; area.setSelectionRange(0, 3);
  key({ key: '&', code: 'Digit7', metaKey: true, shiftKey: true });
  assert.equal(area.value, '1. a\n2. b');
  area.value = 'a'; area.setSelectionRange(0, 0);
  key({ key: '*', code: 'Digit8', metaKey: true, shiftKey: true });
  assert.equal(area.value, '- a');
  assert.equal(key({ key: 'b' }).defaultPrevented, false);
  assert.equal(key({ key: 'x', metaKey: true }).defaultPrevented, false);
  assert.equal(key({ key: 'B', code: 'KeyB', metaKey: true, shiftKey: true }).defaultPrevented, false);
  assert.equal(area.value, '- a');
  await flush();
});

test('Insert table of contents sends a code-point cursor, says inserted or updated, and refuses an empty draft', async () => {
  const p = page({ answers: [{ markdown: '😀\n<!-- toc -->\n<!-- /toc -->', action: 'inserted' }, RENDERED, { markdown: 'x', action: 'updated' }, RENDERED, 'refused'] });
  p.open();
  p.S.text = '😀\nrest'; p.nodes['#dvm-in'].setSelectionRange(3, 3);
  await p.mdToc();
  assert.deepEqual(JSON.parse(JSON.stringify(p.paths('tocs')[0].body)), { markdown: '😀\nrest', cursor: 2, levels: '2-3' });
  assert.equal(p.S.text, '😀\n<!-- toc -->\n<!-- /toc -->');
  assert.equal(p.nodes['#dvm-in'].value, p.S.text);
  assert.equal(p.status(), 'Table of contents inserted.');
  await p.mdToc();
  assert.equal(p.status(), 'Table of contents updated.');
  await p.mdToc();
  assert.equal(p.status(), 'Markdown input is invalid or exceeds supported limits.');
  assert.equal(p.S.text, 'x', 'a refused request leaves the draft');
  p.S.text = ' ';
  const before = p.paths('tocs').length;
  await p.mdToc();
  assert.equal(p.status(), 'Write or open some Markdown first.');
  assert.equal(p.paths('tocs').length, before);
  await flush();
});

test('Use in editor sends nothing for empty HTML, asks before it replaces an unsaved draft, and reports what was removed', async () => {
  const p = page({ answers: [{ markdown: '## A\n', removed: { scripts: 2, styles: 0, forms: 1, comments: 0 } }, RENDERED, {}] });
  p.open();
  await p.mdUseHtml();
  assert.equal(p.seen.posts.length, 0, 'empty HTML is not sent');
  p.S.text = '# Draft'; p.S.html = '<p>x</p>';
  const pending = p.mdUseHtml();
  assert.match(p.seen.sheets.at(-1), /Replace the draft\?[\s\S]*not saved\. Use the converted HTML anyway\?/);
  assert.equal((p.seen.sheets.at(-1).match(/<button/g) || []).length, 2);
  p.dismiss();
  await pending;
  assert.equal(p.S.text, '# Draft', 'Cancel keeps the draft');
  assert.equal(p.paths('conversions').length, 0, 'nothing is converted after Cancel');
  p.S.text = ''; p.S.html = '<h2>A</h2><script></script>'; p.S.mode = 'Paste HTML';
  await p.mdUseHtml();
  assert.deepEqual(JSON.parse(JSON.stringify(p.paths('conversions')[0].body)), { html: '<h2>A</h2><script></script>' });
  assert.equal(p.S.text, '## A\n');
  assert.equal(p.S.mode, 'Write Markdown');
  assert.equal(p.seen.bar.status, 'Converted. Removed 2 scripts, 1 form.');
  // The converted text is not saved yet, so the next conversion asks; its malformed answer is refused.
  p.S.html = '<p>x</p>';
  const again = p.mdUseHtml();
  p.nodes['#dvm-yes'].onclick();
  p.seen.observers.at(-1)();
  await again;
  assert.equal(p.status(), 'Markdown input is invalid or exceeds supported limits.');
  assert.equal(p.S.text, '## A\n');
});

test('Download does not open for an empty draft, and a PDF that fails is explained and never saved', async () => {
  const failures = [
    Object.assign(Error("The document uses characters the bundled font can't draw."), { name: 'PdfSliceError', status: 422 }),
    Object.assign(Error('Needs a licence.'), { name: 'PdfSliceError', status: 403 }),
    Object.assign(Error('Internal Server Error'), { name: 'PdfSliceError', status: 500 }),
    Object.assign(Error('The server did not return a valid file.'), { name: 'PdfSliceError' }),
    new TypeError('Failed to fetch'),
  ];
  const requests = [];
  const p = page({ pdf: async request => { requests.push(request); const next = failures.shift(); if (next) throw next; return { blob: new Blob(['%PDF-1.7']) }; } });
  p.open();
  p.mdDownload();
  assert.equal(p.seen.sheets.length, 0, 'an empty draft does not open the dialog');
  assert.equal(p.status(), 'Write or open some Markdown first.');
  p.S.text = '# Title'; p.S.dl.fmt = 'PDF'; p.S.dl.page = 'US Letter'; p.S.dl.toc = true;
  for (const message of ["The document uses characters the bundled font can&#39;t draw.", 'Needs a licence.', 'The PDF could not be made. Try again.', 'The server did not return a valid file.', 'OfficeKit could not reach its local service.']) {
    p.mdDownload();
    assert.match(p.seen.sheets.at(-1), /id="dvdl-name" maxlength="200" value="Untitled"/);
    await p.nodes['#dvdl-go'].onclick();
    assert.equal(p.status().replace(/'/g, '&#39;'), message);
  }
  assert.deepEqual(p.seen.saved, [], 'nothing was saved');
  p.mdDownload();
  await p.nodes['#dvdl-go'].onclick();
  assert.deepEqual(p.seen.saved, ['Untitled.pdf']);
  assert.deepEqual(JSON.parse(JSON.stringify(requests.at(-1))), { kind: 'documents', options: { page: 'letter', marginMm: 20, fontSize: 11, pageNumbers: true, toc: true, text: '# Title', sourceFormat: 'markdown' } });
});

test('an outline with no headings says so, and an empty draft clears the preview and the reading time', async () => {
  const p = page({ answers: [{ ...RENDERED, outline: [] }] });
  p.open();
  p.S.text = 'text'; p.S.pane = 'Outline';
  await p.mdRender();
  assert.match(p.nodes['#dvm-out'].innerHTML, /<p class="faint">No headings yet\.<\/p>/);
  assert.match(p.nodes['#dvm-fbar'].innerHTML, /1 word · 1 min read/);
  p.S.text = '   '; p.S.pane = 'Preview';
  const posts = p.seen.posts.length;
  await p.mdRender();
  assert.equal(p.seen.posts.length, posts, 'an empty draft is not sent');
  assert.equal(p.nodes['#dvm-out'].innerHTML, '<p class="faint">The preview appears here.</p>');
  assert.doesNotMatch(p.nodes['#dvm-fbar'].innerHTML, /min read|word/);
});

test('each Markdown entry opens on its own part of the editor', () => {
  const p = page();
  const at = id => { p.open(id); return [p.S.mode, p.S.pane]; };
  assert.deepEqual(at('markdown_to_html'), ['Write Markdown', 'HTML']);
  assert.deepEqual(at('html_to_markdown'), ['Paste HTML', 'Preview']);
  assert.deepEqual(at('markdown_toc'), ['Write Markdown', 'Outline']);
  assert.deepEqual(at('markdown_editor'), ['Write Markdown', 'Preview']);
});

test('a link opens in the browser only on ⌘-click and only with a safe address', async () => {
  const p = page();
  const view = p.open();
  const link = { dataset: { href: 'https://x.test' } };
  const click = (target, init = {}) => view.onclick({ target: { closest: selector => (selector === '.ok-md-link' ? target : null) }, preventDefault() {}, ...init });
  click(link);
  assert.deepEqual(p.seen.opened, []);
  click(link, { metaKey: true });
  await flush();
  assert.deepEqual(JSON.parse(JSON.stringify(p.seen.opened)), [['external_link_open', { url: 'https://x.test' }]]);
  click({ dataset: { href: 'javascript:alert(1)' } }, { metaKey: true });
  click({ dataset: { href: '#top' } }, { metaKey: true });
  click({ dataset: {} }, { metaKey: true });
  await flush();
  assert.equal(p.seen.opened.length, 1);
});

test('an empty draft shows the start line with its two links, and Write Markdown / Paste HTML is a two-way switch', () => {
  const p = page();
  const view = p.open();
  assert.match(view.innerHTML, /<b>Start typing, or drop a \.md or \.txt file<\/b><span><a class="link" data-dvm="open">Open file…<\/a> · <a class="link" data-dvm="paste">Paste HTML to convert<\/a><\/span>/);
  assert.doesNotMatch(view.innerHTML, /placeholder="Start typing/, 'the line is not said twice');
  const pressed = () => [...view.innerHTML.matchAll(/<button aria-pressed="(true|false)" data-dvm-mode="([^"]+)">/g)].map(match => [match[2], match[1]]);
  assert.deepEqual(pressed(), [['Write Markdown', 'true'], ['Paste HTML', 'false']]);
  const click = (selector, target) => view.onclick({ target: { closest: s => (s === selector ? target : null) } });
  click('[data-dvm]', { dataset: { dvm: 'paste' } });
  assert.deepEqual(pressed(), [['Write Markdown', 'false'], ['Paste HTML', 'true']]);
  assert.match(view.innerHTML, /id="dvm-html" placeholder="Paste HTML here"/);
  assert.doesNotMatch(view.innerHTML, /id="dvm-in"|Start typing/);
  assert.equal(p.nodes['#dvm-html'].focused, true);
  assert.deepEqual(Array.from(p.seen.bar.buttons, button => button.l), ['Copy Markdown', 'Save .md']);
  click('[data-dvm-mode]', { dataset: { dvmMode: 'Write Markdown' } });
  assert.deepEqual(pressed(), [['Write Markdown', 'true'], ['Paste HTML', 'false']]);
  assert.deepEqual(Array.from(p.seen.bar.buttons, button => button.l), ['Copy', 'Export HTML or PDF…', 'Save .md']);
  p.S.text = 'x';
  click('[data-dvm-pane]', { dataset: { dvmPane: 'Preview' } });
  assert.doesNotMatch(view.innerHTML, /Start typing/, 'a draft hides the start line');
});

test('an outline row puts the cursor at the start of its heading\'s line', () => {
  const p = page();
  const view = p.open();
  p.S.mode = 'Paste HTML';
  const area = p.nodes['#dvm-in'];
  area.value = '# Title\n\nx\n## Part';
  view.onclick({ target: { closest: selector => (selector === '[data-dvm-line]' ? { dataset: { dvmLine: '4' } } : null) } });
  assert.equal(p.S.mode, 'Write Markdown', 'the editor comes back');
  assert.equal(area.focused, true);
  assert.deepEqual([area.selectionStart, area.selectionEnd], ['# Title\n\nx\n'.length, '# Title\n\nx\n'.length]);
});

test('Full page re-renders the whole page, and Copy on the HTML tab copies what is shown', async () => {
  const whole = { ...RENDERED, html: '<!doctype html><title>x</title>' };
  const p = page({ answers: [RENDERED, whole, RENDERED] });
  const view = p.open();
  p.S.text = '# Title'; p.S.pane = 'HTML';
  await p.mdRender();
  const box = { setAttribute() {} };
  const toggle = () => view.onclick({ target: { closest: selector => (selector === '[data-dvck="full"]' ? box : null) } });
  toggle(); await flush();
  assert.deepEqual(JSON.parse(JSON.stringify(p.seen.posts.at(-1).body)), { markdown: '# Title', full_page: true });
  assert.equal(p.nodes['#dvm-html-out'].textContent, whole.html);
  p.DV.copy(); await flush();
  assert.deepEqual(p.seen.copied, [whole.html]);
  toggle(); await flush();
  assert.deepEqual(JSON.parse(JSON.stringify(p.seen.posts.at(-1).body)), { markdown: '# Title' });
  p.DV.copy(); await flush();
  assert.equal(p.seen.copied.at(-1), RENDERED.html);
});

test('Copy with nothing written copies nothing and says so', async () => {
  const p = page();
  p.open();
  p.DV.copy(); await flush();
  assert.deepEqual(p.seen.copied, []);
  assert.equal(p.status(), 'Write or open some Markdown first.');
});
