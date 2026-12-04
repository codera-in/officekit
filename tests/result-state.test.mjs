// The shared result component (assets/officekit-result-state.js): ready, working and done for every PDF and image tool.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../assets/officekit-result-state.js', import.meta.url), 'utf8');

// A small DOM: enough for the component, which only creates elements, sets text, classes and attributes.
function makeDocument() {
  const doc = {
    createElement(tag) { return makeElement(doc, tag); },
    createTextNode(text) { return { nodeType: 3, textContent: String(text), parentNode: null }; },
  };
  return doc;
}
function makeElement(doc, tag) {
  const attributes = new Map(), listeners = new Map(), classes = new Set();
  const node = {
    nodeType: 1, tagName: tag.toUpperCase(), ownerDocument: doc, children: [], dataset: {}, hidden: false, disabled: false, type: '', title: '', parentNode: null,
    get className() { return [...classes].join(' '); },
    set className(value) { classes.clear(); String(value).split(/\s+/).filter(Boolean).forEach(name => classes.add(name)); },
    classList: { add: (...names) => names.forEach(name => classes.add(name)), remove: (...names) => names.forEach(name => classes.delete(name)), contains: name => classes.has(name) },
    get textContent() { return this._text ?? this.children.map(child => child.textContent).join(''); },
    set textContent(value) { this.children = []; this._text = String(value); },
    setAttribute(name, value) { attributes.set(name, String(value)); },
    getAttribute(name) { return attributes.has(name) ? attributes.get(name) : null; },
    removeAttribute(name) { attributes.delete(name); },
    append(...items) {
      if (this._text !== undefined) { this.children = this._text ? [doc.createTextNode(this._text)] : []; this._text = undefined; }
      for (const item of items) { const child = typeof item === 'string' ? doc.createTextNode(item) : item; child.parentNode = node; this.children.push(child); }
    },
    replaceChildren(...items) { this.children = []; this._text = undefined; this.append(...items); },
    addEventListener(type, handler) { listeners.set(type, [...(listeners.get(type) || []), handler]); },
    click() { for (const handler of listeners.get('click') || []) handler({ preventDefault() {} }); },
  };
  return node;
}
const all = (root, predicate, found = []) => { for (const child of root.children || []) { if (child.nodeType === 1 && predicate(child)) found.push(child); all(child, predicate, found); } return found; };
const byClass = (root, name) => all(root, node => node.classList.contains(name));

function load({ tauri = null, outcome = null } = {}) {
  const timers = [];
  const context = { console, Number, String, Math, Array, Object, Error, WeakMap, Boolean,
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; }, clearTimeout: () => {} };
  if (tauri) context.__TAURI__ = tauri;
  if (outcome) context.officekitOutcome = outcome;
  context.window = context;
  vm.runInNewContext(source, context);
  return { api: context.OfficeKitResultState, timers };
}

test('the module exposes one frozen api with the 2 s saved flash', () => {
  const { api } = load();
  assert.ok(Object.isFrozen(api));
  assert.equal(api.SAVED_FLASH_MS, 2000);
  for (const name of ['show', 'clear', 'working', 'ready', 'flashSaved', 'reveal', 'canReveal', 'size', 'saving', 'batchHeadline', 'downloadLabel']) assert.equal(typeof api[name], 'function', name);
});

test('sizes read like the mock and reject what is not a byte count', () => {
  const { api } = load();
  assert.equal(api.size(0), '0 bytes');
  assert.equal(api.size(1), '1 byte');
  assert.equal(api.size(1023), '1,023 bytes');
  assert.equal(api.size(1024), '1.0 KB');
  assert.equal(api.size(18.2 * 1024 * 1024 | 0), '18.2 MB');
  assert.equal(api.size(3 * 1024 ** 3), '3.00 GB');
  for (const bad of [-1, 1.5, NaN, '12', null, undefined]) assert.equal(api.size(bad), '', String(bad));
});

test('the saving names its direction and never divides by zero', () => {
  const { api } = load();
  assert.equal(api.saving(100 * 1024 * 1024, 34 * 1024 * 1024), '100.0 MB → 34.0 MB, 66% smaller.');
  assert.equal(api.saving(1000, 1500), '1,000 bytes → 1.5 KB, 50% larger.');
  assert.equal(api.saving(2048, 2048), '2.0 KB → 2.0 KB, about the same size.');
  assert.equal(api.saving(0, 10), '');
  assert.equal(api.saving(10, -1), '');
  assert.equal(api.saving('10', 5), '');
});

test('batch headlines count successes and say when none worked', () => {
  const { api } = load();
  assert.equal(api.batchHeadline({ ok: 5, total: 5, noun: 'PDF', verb: 'compressed' }), '5 PDFs compressed');
  assert.equal(api.batchHeadline({ ok: 4, total: 5, noun: 'image', verb: 'resized' }), '4 of 5 images resized');
  assert.equal(api.batchHeadline({ ok: 1, total: 1, noun: 'file', verb: 'converted' }), '1 file converted');
  assert.equal(api.batchHeadline({ ok: 0, total: 3, noun: 'video', verb: 'muted' }), 'No videos muted');
  assert.equal(api.batchHeadline({ ok: 2, total: 1, noun: 'audio file', many: 'audio files', verb: 'normalized' }), '2 audio files normalized');
  assert.equal(api.downloadLabel('PDF', 1), 'Download PDF');
  assert.equal(api.downloadLabel('PDF', 4, 'PDFs'), 'Download 4 PDFs');
  assert.equal(api.downloadLabel('image', 1200), 'Download 1,200 images');
});

test('done shows an announced card with the originals line, file row, batch rows and a Do another link', () => {
  const { api } = load();
  const doc = makeDocument(), host = doc.createElement('div');
  host.hidden = true;
  let again = 0, retried = 0;
  const card = api.show(host, {
    headline: '4 of 5 PDFs compressed', detail: '18.2 MB → 6.1 MB, 66% smaller.', originals: 5,
    file: { name: 'report.pdf', size: 2048 },
    rows: [{ ok: true, name: 'a.pdf', detail: '1 KB → 0.5 KB' }, { ok: false, name: 'b.pdf', error: 'Too large to process here.', fix: { label: 'Try this file again', onClick: () => { retried += 1; } } }],
    again: { label: 'Compress more PDFs', onClick: () => { again += 1; } },
  });
  assert.equal(host.hidden, false);
  assert.equal(host.dataset.okResult, 'done');
  assert.equal(card.getAttribute('role'), 'status');
  assert.equal(card.getAttribute('aria-live'), 'polite');
  assert.equal(byClass(card, 'ok-result-done__headline')[0].textContent, '4 of 5 PDFs compressed');
  assert.equal(byClass(card, 'ok-result-done__detail')[0].textContent, '18.2 MB → 6.1 MB, 66% smaller. Your originals are unchanged.');
  assert.match(byClass(card, 'ok-result-file')[0].textContent, /report\.pdf2\.0 KB/);
  const rows = byClass(host, 'ok-result-row');
  assert.deepEqual(rows.map(row => row.dataset.ok), ['true', 'false']);
  assert.match(byClass(rows[1], 'ok-result-row__error')[0].textContent, /^Too large to process here\. Try this file again$/);
  // Fix and Do another are text links, so they never count against the 3-button limit.
  const links = byClass(host, 'ok-text-link');
  assert.deepEqual(links.map(node => node.textContent), ['Try this file again', 'Compress more PDFs']);
  links[0].click(); links[1].click();
  assert.deepEqual([retried, again], [1, 1]);
});

test('done keeps a single original singular, clips long text and caps the rows', () => {
  const { api } = load();
  const doc = makeDocument(), host = doc.createElement('div');
  api.show(host, { headline: 'x'.repeat(1000), originals: 1, rows: Array.from({ length: 205 }, (_, index) => ({ ok: true, name: `f${index}` })) });
  assert.equal(byClass(host, 'ok-result-done__headline')[0].textContent.length, 300);
  assert.equal(byClass(host, 'ok-result-done__detail')[0].textContent, 'Your original is unchanged.');
  assert.equal(byClass(host, 'ok-result-row').length, 201);
  assert.equal(byClass(host, 'ok-result-row--more')[0].textContent, '5 more files');
  // A failed row without a reason still says something; a fix without a handler is not offered.
  api.show(host, { headline: 'Done', rows: [{ ok: false, name: 'c.png', fix: { label: 'Fix' } }] });
  assert.equal(byClass(host, 'ok-result-row__error')[0].textContent, 'This file could not be processed.');
  assert.equal(byClass(host, 'ok-text-link').length, 0);
});

test('clear empties and hides the host, and a missing host is ignored', () => {
  const { api } = load();
  const doc = makeDocument(), host = doc.createElement('div');
  api.show(host, { headline: 'PDF unlocked' });
  api.clear(host);
  assert.equal(host.hidden, true);
  assert.equal(host.children.length, 0);
  assert.equal(host.dataset.okResult, undefined);
  assert.equal(api.show(null, { headline: 'x' }), null);
  assert.doesNotThrow(() => api.clear(null));
});

test('working disables the action with a spinner and progress label; ready restores it', () => {
  const { api } = load();
  const doc = makeDocument(), button = doc.createElement('button');
  button.textContent = 'Unlock PDF';
  api.working(button, 'Unlocking…');
  assert.equal(button.disabled, true);
  assert.equal(button.getAttribute('aria-busy'), 'true');
  assert.equal(byClass(button, 'ok-result-spinner').length, 1);
  assert.equal(button.textContent, 'Unlocking…');
  api.working(button, 'Still unlocking…');
  api.ready(button);
  assert.equal(button.textContent, 'Unlock PDF', 'a second working() keeps the first ready label');
  assert.equal(button.getAttribute('aria-busy'), null);
  api.working(button, '');
  assert.equal(button.textContent, 'Working…');
  api.ready(button, 'Unlock another');
  assert.equal(button.textContent, 'Unlock another');
  assert.doesNotThrow(() => { api.working(null, 'x'); api.ready(null); });
});

test('flashSaved shows "Saved ✓" as info (no toast) and clears it after 2 s', () => {
  const shown = [];
  const outcome = { show: (slot, value) => { shown.push(value); slot.textContent = value.text; }, clear: slot => { slot.textContent = ''; } };
  const { api, timers } = load({ outcome });
  const doc = makeDocument(), slot = doc.createElement('p');
  api.flashSaved(slot);
  assert.equal(JSON.stringify(shown), JSON.stringify([{ state: 'info', text: 'Saved ✓' }]));
  assert.equal(slot.dataset.okSaved, 'true');
  assert.equal(timers.at(-1).ms, 2000);
  timers.at(-1).fn();
  assert.equal(slot.textContent, '');
  // A newer message is never wiped by an old timer.
  api.flashSaved(slot);
  slot.textContent = 'Save cancelled.';
  timers.at(-1).fn();
  assert.equal(slot.textContent, 'Save cancelled.');
  assert.doesNotThrow(() => api.flashSaved(null));
});

test('Show in Finder needs the desktop app and never sends a path', async () => {
  const browser = load().api;
  assert.equal(browser.canReveal(), false);
  await assert.rejects(browser.reveal(), /desktop app/);
  const calls = [];
  const desktop = load({ tauri: { core: { invoke: async (...args) => { calls.push(args); } } } }).api;
  assert.equal(desktop.canReveal(), true);
  assert.equal((await desktop.reveal()).state, 'revealed');
  assert.deepEqual(calls, [['result_reveal']]);
  const failing = load({ tauri: { core: { invoke: async () => { throw Error('/Users/someone/secret.pdf'); } } } }).api;
  await assert.rejects(failing.reveal(), error => error.message === 'Finder could not show the saved file.');
});
