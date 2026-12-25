// The 1.0.190 Markdown view model (assets/officekit-markdown-view.js). It runs whole in the app bundle
// (scripts/build-app-ui.mjs, OfficeKitEditorCode.markdown) and the Markdown editor page (ui/wire/editors.js) builds its
// requests with it, checks the render answer with it and draws the preview with its blockNodes(). These are the cases
// of the 1.0.190 suite for the parts the new page calls; its page (the devlive panel) was replaced by ui/wire/editors.js.
import strictAssert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { FakeDocument, allElements } from './helpers/fake-dom.mjs';
import { loadToolCatalog } from '../scripts/tool-catalog.mjs';

const assert = { ...strictAssert, deepEqual: (actual, expected) => strictAssert.deepStrictEqual(JSON.parse(JSON.stringify(actual)), expected) };
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const markdownSource = read('assets/officekit-markdown-view.js');
const wireSource = read('ui/wire/editors.js');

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

// Loaded the way the bundle loads it: a window with no 1.0.190 page on it, and a document that only makes elements.
function load() {
  const doc = new FakeDocument();
  const document = { createElement: tag => doc.createElement(tag), createTextNode: text => doc.createTextNode(text), getElementById: () => null, addEventListener() {} };
  const window = { URL, Blob, FormData, setTimeout, clearTimeout, OfficeKitExtensions: { register() {} }, document };
  vm.runInNewContext(`(function(window){${markdownSource}\n})(window);`, { window, document, TextEncoder, TextDecoder, URL, console });
  return { doc, view: window.OfficeKitMarkdownView };
}

test('the Markdown editor page calls only what this suite checks', () => {
  const used = [...new Set([...wireSource.matchAll(/\bMV\.([A-Za-z0-9_]+)/g)].map(match => match[1]))].sort();
  assert.deepEqual(used, ['MAX_TEXT_BYTES', 'MESSAGES', 'baseName', 'blockNodes', 'codePointOffset', 'convertRequest', 'expectRender', 'lineOffset', 'pdfOptions',
    'readingTime', 'renderRequest', 'safeLink', 'tocRequest', 'utf8Length']);
  const { view } = load();
  for (const name of used) assert.ok(view[name] !== undefined, `${name} is exported`);
});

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

test('the draft limit and the messages the page shows are 1.0.190\'s', () => {
  const { view } = load();
  assert.equal(view.MAX_TEXT_BYTES, 1024 * 1024);
  assert.equal(view.utf8Length('é'.repeat(600000)), 1200000);
  assert.deepEqual(view.MESSAGES, {
    invalid: 'Markdown input is invalid or exceeds supported limits.',
    fileType: 'Choose a .md, .markdown or .txt file.',
    fileSize: 'Choose a file up to 4 MB.',
    fileRead: 'The file could not be read as UTF-8 text.',
    pdf: 'The PDF could not be made. Try again.',
    unsaved: 'The Markdown draft has changes that are not saved.',
    nothing: 'Write or open some Markdown first.',
    tooLong: 'The preview stops at 1 MB of text. Shorten the document to see it.',
  });
});

test('no Markdown view code writes HTML into the page', () => {
  assert.doesNotMatch(markdownSource, /innerHTML|outerHTML|insertAdjacentHTML|document\.write/);
});

test('blocks become DOM with text only: links are spans that keep their address aside, images are labels', () => {
  const { doc, view } = load();
  const preview = doc.createElement('div');
  preview.append(...view.blockNodes(RENDERED.blocks));
  assert.deepEqual(preview.children.map(node => node.localName), ['h1', 'p', 'ol', 'pre', 'blockquote', 'hr', 'p', 'p', 'pre', 'h2']);
  const link = preview.querySelector('.ok-md-link');
  assert.equal(link.localName, 'span');
  assert.equal(link.dataset.href, 'https://x.test');
  assert.equal(link.getAttribute('href'), null);
  assert.equal(link.textContent, 'site');
  assert.equal(preview.querySelectorAll('.ok-md-link').length, 1, 'a link with no safe address is plain text');
  assert.equal(preview.children[2].getAttribute('start'), '3');
  assert.equal(preview.children[2].querySelector('input').checked, true);
  assert.equal(preview.children[3].textContent, '<script>alert(1)</script>');
  assert.equal(preview.children[6].textContent, '[Image: cat]');
  assert.equal(preview.children[7].textContent, '[Image]');
  assert.equal(preview.querySelectorAll('img').length, 0);
  assert.equal(preview.querySelectorAll('a').length, 0);
  assert.ok(allElements(preview).every(node => !['script', 'iframe', 'img', 'a', 'style'].includes(node.localName)));
});

test('the Markdown tools are one browsed editor and three search entries, each with a page in the new UI', () => {
  const searchOnly = loadToolCatalog().tools.filter(tool => tool.search_only).map(tool => tool.id);
  for (const id of ['markdown_to_html', 'html_to_markdown', 'markdown_toc']) assert.ok(searchOnly.includes(id), `${id} is search-only`);
  assert.equal(searchOnly.includes('markdown_editor'), false, 'the Markdown editor is browsed');
  const specs = {};
  for (const file of fs.readdirSync(path.join(root, 'ui/specs'))) vm.runInNewContext(read(`ui/specs/${file}`), { SPECS: specs, SPEC: spec => { specs[spec.id] = spec; } });
  for (const id of ['markdown_editor', 'markdown_to_html', 'html_to_markdown', 'markdown_toc']) assert.equal(specs[id]?.custom, 'markdown', id);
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
