import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { startAppPage } from './helpers/app-page.mjs';

// ui/data/keys.js: the window's action links (anchors with no href) and elements given a control's role are made
// controls for the keyboard and VoiceOver in one place, for the markup that is there and for what is drawn later, and
// the dialog (#sheet) keeps focus while it is open. Here on a small stand-in document; ui-tests/keyboard-real.spec.mjs
// proves the same in WebKit on the real pages.
const read = f => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const source = read('ui/data/keys.js');

// ── a stand-in document: elements, attributes, the few selectors the file asks for, focus, clicks ──
const split = list => { const out = []; let depth = 0, at = 0; [...list].forEach((c, i) => { if (c === '(') depth++; else if (c === ')') depth--; else if (c === ',' && !depth) { out.push(list.slice(at, i)); at = i + 1; } }); out.push(list.slice(at)); return out.map(s => s.trim()); };
function matchOne(el, sel) {
  let rest = sel;
  const tag = /^[a-z][a-z0-9]*/i.exec(rest);
  if (tag) { if (el.tagName.toLowerCase() !== tag[0].toLowerCase()) return false; rest = rest.slice(tag[0].length); }
  while (rest) {
    let m;
    if ((m = /^\[([\w-]+)(?:="((?:[^"\\]|\\.)*)")?\]/.exec(rest))) { if (!el.hasAttribute(m[1]) || (m[2] !== undefined && el.getAttribute(m[1]) !== m[2].replace(/\\(.)/g, '$1'))) return false; rest = rest.slice(m[0].length); }
    else if (rest.startsWith(':not(')) { let depth = 0, end = 4; for (; end < rest.length; end++) { if (rest[end] === '(') depth++; else if (rest[end] === ')' && !--depth) break; } if (el.matches(rest.slice(5, end))) return false; rest = rest.slice(end + 1); }
    else throw new Error(`the stand-in document cannot read the selector “${sel}”`);
  }
  return true;
}
class El {
  constructor(doc, tagName, attrs = {}, children = []) { Object.assign(this, { doc, tagName: tagName.toUpperCase(), nodeType: 1, attrs: new Map(Object.entries(attrs)), children: [], parentElement: null, listeners: {}, inert: false, scans: 0 }); for (const c of children) this.append(c); }
  get id() { return this.attrs.get('id') || ''; }
  get attributes() { return [...this.attrs].map(([name, value]) => ({ name, value })); }
  get disabled() { return this.attrs.has('disabled'); }
  get isConnected() { for (let e = this; e; e = e.parentElement) if (e === this.doc.documentElement) return true; return false; }
  get classList() { return { contains: c => (this.attrs.get('class') || '').split(/\s+/).includes(c) }; }
  getAttribute(n) { return this.attrs.has(n) ? this.attrs.get(n) : null; }
  hasAttribute(n) { return this.attrs.has(n); }
  setAttribute(n, v) { this.attrs.set(n, String(v)); this.doc.writes.push(`${this.id || this.tagName}.${n}`); }
  removeAttribute(n) { this.attrs.delete(n); }
  matches(list) { return split(list).some(sel => matchOne(this, sel)); }
  closest(list) { for (let e = this; e; e = e.parentElement) if (e.matches(list)) return e; return null; }
  all() { return this.children.flatMap(c => [c, ...c.all()]); }
  querySelectorAll(list) { this.scans++; this.doc.visited += this.all().length; return this.all().filter(e => e.matches(list)); }
  contains(e) { for (; e; e = e.parentElement) if (e === this) return true; return false; }
  append(...kids) { for (const k of kids) { if (k.parentElement) k.remove(); k.parentElement = this; this.children.push(k); } }
  remove() { const p = this.parentElement; if (p) p.children.splice(p.children.indexOf(this), 1); this.parentElement = null; if (this.contains(this.doc.activeElement)) this.doc.activeElement = this.doc.body; }
  getClientRects() { return this.closest('[hidden]') ? [] : [{}]; }
  addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
  focus() { if (this.isConnected && !this.closest('[inert]') && ![...this.path()].some(e => e.inert)) this.doc.activeElement = this; }
  *path() { for (let e = this; e; e = e.parentElement) yield e; }
  click() { this.doc.clicks.push(this.id || this.tagName); for (const e of this.path()) for (const fn of e.listeners.click || []) fn({ target: this }); }
}
function standIn() {
  const doc = { writes: [], clicks: [], visited: 0, observers: [], timers: [] };
  const h = (tag, attrs, ...kids) => new El(doc, tag, attrs, kids);
  doc.body = h('body'); doc.documentElement = h('html', {}, doc.body); doc.activeElement = doc.body; doc.readyState = 'complete';
  doc.getElementById = id => doc.documentElement.all().find(e => e.id === id) || null;
  doc.querySelectorAll = list => doc.documentElement.querySelectorAll(list);
  doc.addEventListener = () => {};
  const window = { document: null, setTimeout: fn => { doc.timers.push(fn); return doc.timers.length; },
    MutationObserver: class { constructor(fn) { this.fn = fn; } observe(target, options) { doc.observers.push({ fn: this.fn, target, options }); } } };
  vm.runInNewContext(source, { window, WeakSet, Object, String });
  // What a browser does with a key: the capture listeners on <html>, then (unless one stopped it) the page's own.
  const key = (target, key, more = {}) => { const e = { key, target, prevented: false, stopped: false, preventDefault() { this.prevented = true; }, stopPropagation() { this.stopped = true; }, ...more };
    for (const fn of doc.documentElement.listeners.keydown || []) fn(e); if (!e.stopped) for (const fn of doc.body.listeners.keydown || []) fn(e); return e; };
  const seen = (target, records) => doc.observers.filter(o => o.target === target).forEach(o => o.fn(records));
  const later = () => { for (const fn of doc.timers.splice(0)) fn(); };
  return { doc, h, key, seen, later, keys: window.OfficeKitKeys, start: () => window.OfficeKitKeys.start(doc) };
}
const state = el => [el.getAttribute('role'), el.getAttribute('tabindex'), el.hasAttribute('data-ok-key')];

test('an action link and a control by role become controls; real links, real buttons and what a page made focusable are left as they are', () => {
  const t = standIn(), { h } = t;
  const link = h('a', { class: 'link', 'data-act': 'activate', id: 'link' }), bare = h('a', { id: 'bare' }), named = h('a', { role: 'menuitem', id: 'named' });
  const check = h('span', { role: 'checkbox', 'aria-checked': 'false', id: 'check' }), off = h('a', { 'aria-disabled': 'true', id: 'off' });
  const real = h('a', { href: '#x', id: 'real' }), save = h('a', { download: '', id: 'save' }), own = h('a', { role: 'button', tabindex: '0', 'data-pladd': 'shift', id: 'own' });
  const button = h('button', { role: 'menuitem', id: 'button' }), option = h('div', { role: 'option', id: 'option' }), plain = h('span', { 'data-act': 'x', id: 'plain' });
  t.doc.body.append(h('div', {}, link, bare, named, check, off, real, save, own, button, option, plain));
  assert.equal(t.start(), true);
  assert.deepEqual(state(link), ['button', '0', true]);
  assert.deepEqual(state(bare), ['button', '0', true]);
  assert.deepEqual(state(named), ['menuitem', '0', true]); // a role the page gave is kept
  assert.deepEqual(state(check), ['checkbox', '0', true]);
  assert.deepEqual(state(off), ['button', '-1', true]); // out of the Tab order while it is disabled
  assert.deepEqual(state(real), [null, null, false]);
  assert.deepEqual(state(save), [null, null, false]);
  assert.deepEqual(state(own), ['button', '0', false]); // ui/look/plain.js has its own keys for these
  assert.deepEqual(state(button), ['menuitem', null, false]);
  assert.deepEqual(state(option), ['option', null, false]); // a list's options are moved through with the arrows
  assert.deepEqual(state(plain), [null, null, false]);
  assert.equal(t.start(), false, 'started once');
  assert.equal(t.doc.documentElement.listeners.keydown.length, 1);
  assert.match(read('ui/look/plain.js'), /const plLink=\(attr,label\)=>`<a class="link" role="button" tabindex="0" /);
});

test('Return and Space send one click, Space does not scroll, and the page’s own key listeners do not answer as well', () => {
  const t = standIn(), { h } = t;
  const link = h('a', { id: 'link' }), off = h('a', { id: 'off', disabled: '' }), own = h('a', { id: 'own', tabindex: '0', role: 'button' }), field = h('input', { id: 'field' });
  t.doc.body.append(link, off, own, field);
  const heard = []; t.doc.body.addEventListener('keydown', e => heard.push(`${e.target.id}:${e.key}`));
  t.start();
  for (const k of ['Enter', ' ']) { const e = t.key(link, k); assert.deepEqual([e.prevented, e.stopped], [true, true], k); }
  assert.deepEqual(t.doc.clicks, ['link', 'link']);
  assert.deepEqual(heard, []);
  // A held key, a disabled control: no scroll, no click. ⌘↩, ⌃Space, ⌥↩ and a key being composed are the page's.
  assert.equal(t.key(link, ' ', { repeat: true }).prevented, true);
  assert.equal(t.key(off, 'Enter').prevented, true);
  for (const more of [{ metaKey: true }, { ctrlKey: true }, { altKey: true }, { isComposing: true }]) assert.deepEqual([t.key(link, 'Enter', more).prevented, t.key(link, 'Enter', more).stopped], [false, false]);
  for (const k of ['a', 'Tab', 'Escape', 'ArrowDown']) assert.equal(t.key(link, k).prevented, false, k);
  // What has its own keys, and a field, are not touched.
  assert.deepEqual([t.key(own, 'Enter').prevented, t.key(field, ' ').prevented, t.key(field, 'Enter').stopped], [false, false, false]);
  assert.deepEqual(t.doc.clicks, ['link', 'link']);
  assert.equal(heard.length, 4 * 2 + 4 + 3);
});

test('what is drawn later is found by looking only inside what was added; a disabled control follows its attribute', () => {
  const t = standIn(), { h } = t;
  t.doc.body.append(h('div', {}, ...Array.from({ length: 400 }, (_, i) => h('p', {}, h('a', { id: `old${i}` })))));
  t.start();
  const watch = t.doc.observers.find(o => o.target === t.doc.body);
  assert.equal(JSON.stringify(watch.options), '{"childList":true,"subtree":true,"attributes":true,"attributeFilter":["disabled","aria-disabled"]}');
  // A page of 50 links arrives: each added part is looked through once, the document not at all.
  const page = h('section', {}, ...Array.from({ length: 50 }, (_, i) => h('p', {}, h('a', { id: `new${i}` }), h('b')))), one = h('a', { id: 'one' });
  t.doc.body.append(page, one);
  const before = { body: t.doc.body.scans, html: t.doc.documentElement.scans, visited: t.doc.visited, writes: t.doc.writes.length };
  t.seen(t.doc.body, [{ type: 'childList', target: t.doc.body, addedNodes: [page, { nodeType: 3 }, one], removedNodes: [] }]);
  assert.deepEqual([t.doc.body.scans - before.body, t.doc.documentElement.scans - before.html, page.scans, one.scans], [0, 0, 1, 1]);
  assert.equal(t.doc.visited - before.visited, page.all().length, 'only the added nodes were looked at');
  assert.equal(page.all().filter(e => e.tagName === 'A' && state(e).join() === 'button,0,true').length, 50);
  assert.deepEqual(state(one), ['button', '0', true]);
  assert.equal(t.doc.writes.length - before.writes, 51 * 3, 'three attributes for each link, nothing else written');
  // Seen again (a move, a redraw of the same nodes): nothing is written twice.
  const settled = t.doc.writes.length;
  t.seen(t.doc.body, [{ type: 'childList', target: t.doc.body, addedNodes: [page], removedNodes: [] }]);
  assert.equal(t.doc.writes.length, settled);
  // Disabled and enabled by attribute: in and out of the Tab order; a control that is not this file's is not touched.
  one.setAttribute('aria-disabled', 'true'); t.seen(t.doc.body, [{ type: 'attributes', target: one, attributeName: 'aria-disabled', addedNodes: [] }]);
  assert.equal(one.getAttribute('tabindex'), '-1'); assert.equal(t.key(one, 'Enter').prevented, true); assert.deepEqual(t.doc.clicks, []);
  one.removeAttribute('aria-disabled'); t.seen(t.doc.body, [{ type: 'attributes', target: one, attributeName: 'aria-disabled', addedNodes: [] }]);
  assert.equal(one.getAttribute('tabindex'), '0'); t.key(one, 'Enter'); assert.deepEqual(t.doc.clicks, ['one']);
  const button = h('button', { id: 'b', disabled: '' }); t.doc.body.append(button);
  t.seen(t.doc.body, [{ type: 'attributes', target: button, attributeName: 'disabled', addedNodes: [] }]);
  assert.equal(button.getAttribute('tabindex'), null);
});

test('the dialog: focus goes in, the window behind is inert, Tab goes round inside, and focus returns to what opened it', () => {
  const t = standIn(), { h, doc } = t;
  const opener = h('a', { id: 'opener', 'data-act': 'licence' }), win = h('div', { id: 'win' }, opener), scrim = h('div', { id: 'scrim' }), setup = h('div', { id: 'setup' }), sheet = h('div', { id: 'sheet', class: 'sheet', role: 'dialog' });
  const frozen = h('div', { id: 'frozen' }); frozen.inert = true; // something else's (the intro's) stays its own
  doc.body.append(h('div', { id: 'mac' }, win, scrim, sheet, setup, frozen));
  t.start();
  const watch = doc.observers.find(o => o.target === sheet);
  assert.equal(JSON.stringify(watch.options), '{"attributes":true,"attributeFilter":["class"],"childList":true}');
  const fill = (...kids) => { for (const k of sheet.children.slice()) k.remove(); sheet.append(...kids); };
  const show = on => { sheet.setAttribute('class', on ? 'sheet on' : 'sheet'); t.seen(sheet, [{ type: 'attributes', target: sheet }]); t.later(); };
  const act = h('a', { id: 'act', 'data-act': 'deactivate' }), copy = h('button', { id: 'copy', class: 'btn' }), close = h('button', { id: 'close', class: 'btn primary', 'data-act': 'close' }), gone = h('button', { id: 'gone', hidden: '' }), dim = h('button', { id: 'dim', disabled: '' });
  // Opened from a link: the dialog itself has focus, not a control in it (the first one here deactivates the Mac).
  opener.focus(); fill(act, copy, gone, dim, close); t.seen(doc.body, [{ type: 'childList', addedNodes: [act], removedNodes: [] }]);
  sheet.setAttribute('class', 'sheet on'); t.seen(sheet, [{ type: 'attributes', target: sheet }]);
  assert.notEqual(doc.activeElement, sheet, 'not while the key that opened it is still on its way'); t.later();
  assert.equal(doc.activeElement, sheet); assert.equal(sheet.getAttribute('tabindex'), '-1');
  assert.deepEqual([win.inert, setup.inert, scrim.inert, sheet.inert, frozen.inert], [true, true, false, false, true]);
  const tab = (shift = false) => { const e = t.key(doc.activeElement, 'Tab', { shiftKey: shift }); assert.equal(e.prevented, true); return doc.activeElement.id; };
  assert.deepEqual([tab(), tab(), tab(), tab()], ['act', 'copy', 'close', 'act']); // hidden and disabled ones are passed
  assert.deepEqual([tab(true), tab(true), tab(true)], ['close', 'copy', 'act']);
  doc.activeElement = doc.body; assert.equal(tab(), 'act'); doc.activeElement = doc.body; assert.equal(tab(true), 'close');
  assert.equal(t.key(close, 'Tab', { metaKey: true }).prevented, false);
  // Another sheet takes its place: the control that had focus is gone, so the dialog has it again; no field is entered.
  const field = h('input', { id: 'email' }), go = h('button', { id: 'go' });
  fill(go, field); t.seen(sheet, [{ type: 'childList', target: sheet }]); t.later();
  assert.equal(doc.activeElement, sheet); assert.equal(tab(), 'go');
  // A field the page chose itself is left.
  field.focus(); t.seen(sheet, [{ type: 'childList', target: sheet }]); t.later(); assert.equal(doc.activeElement, field);
  // Nothing to stop on: Tab stays on the dialog.
  fill(h('p')); t.seen(sheet, [{ type: 'childList', target: sheet }]); t.later();
  assert.equal(doc.activeElement, sheet); assert.equal(tab(), 'sheet');
  // Closed: the window answers again, what was inert before still is, and focus is back on the link.
  show(false);
  assert.deepEqual([win.inert, setup.inert, frozen.inert], [false, false, true]);
  assert.equal(doc.activeElement, opener);
  assert.equal(t.key(opener, 'Tab').prevented, false, 'Tab is the browser’s again');
  // The page was drawn anew while the dialog was open: the link that stands where the opener stood.
  opener.focus(); fill(close); show(true);
  const redrawn = h('a', { id: 'opener', 'data-act': 'licence' }); opener.remove(); win.append(redrawn);
  show(false); assert.equal(doc.activeElement, redrawn);
  // Opened with nothing focused, or the opener gone for good: focus is not sent anywhere (the browser lets go of a
  // hidden dialog by itself; this stand-in does not).
  doc.activeElement = doc.body; show(true); assert.equal(doc.activeElement, sheet); show(false); assert.equal(doc.activeElement, sheet);
  redrawn.focus(); show(true); redrawn.remove(); show(false); assert.equal(doc.activeElement, sheet);
  // A page that moved focus itself while closing keeps it.
  const next = h('input', { id: 'next' }); win.append(next, redrawn); redrawn.focus(); show(true);
  sheet.setAttribute('class', 'sheet'); win.inert = false; next.focus(); t.seen(sheet, [{ type: 'attributes', target: sheet }]);
  assert.equal(doc.activeElement, next);
});

test('the shipped bundle carries it once, ahead of the app’s start-up, and starts with it on the stand-in page', () => {
  const js = read('dist-ui/assets/officekit-app.js');
  assert.equal(js.split('window.OfficeKitKeys = Object.freeze(').length, 2);
  assert.ok(js.includes(source), 'npm run build:ui has been run');
  assert.ok(js.indexOf('window.OfficeKitKeys = ') < js.indexOf("document.addEventListener('DOMContentLoaded',()=>{\n"));
  const { page, thrown } = startAppPage(js);
  assert.deepEqual(thrown.map(e => e.message), []);
  assert.equal(typeof page.OfficeKitKeys.start, 'function');
  assert.equal(page.OfficeKitKeys.OWN, 'data-ok-key');
  // The dialog it looks after is the window's #sheet; the could-not-start notice is its own box and stays closed.
  assert.match(read('index.html'), /<div class="sheet" id="sheet" role="dialog" aria-modal="true"><\/div>/);
  assert.match(read('ui/data/wiring.js'), /box\.id = 'ok-closed'/);
  assert.doesNotMatch(source, /ok-closed/);
});
