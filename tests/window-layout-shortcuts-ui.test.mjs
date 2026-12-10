import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

// Window layout shortcuts: grouped grid with a diagram per layout (approved mock 2026-12-10,
// design/mocks/window-layout-shortcuts.html, review/window-layout-shortcuts/requirements.md).

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const html = readFileSync(path.join(root, 'index.html'), 'utf8');
const source = readFileSync(path.join(root, 'assets', 'officekit-global-desktop.js'), 'utf8');

// Just enough of the DOM for the shortcut grid: elements, SVG nodes, classes and text.
class FakeNode {
  constructor(tag, namespace = null) {
    this.localName = tag;
    this.namespaceURI = namespace;
    this.children = [];
    this.attributes = {};
    this.dataset = {};
    this.listeners = {};
    this.className = '';
    this.ownText = '';
    this.parentNode = null;
    const node = this;
    this.classList = {
      add: (...names) => { node.className = [...new Set([...node.className.split(/\s+/).filter(Boolean), ...names])].join(' '); },
      remove: (...names) => { node.className = node.className.split(/\s+/).filter(name => name && !names.includes(name)).join(' '); },
      contains: name => node.className.split(/\s+/).includes(name),
      toggle: (name, on) => (on ? node.classList.add(name) : node.classList.remove(name)),
    };
  }
  setAttribute(name, value) {
    if (name === 'class') this.className = String(value);
    else this.attributes[name] = String(value);
  }
  getAttribute(name) { return name === 'class' ? this.className : (this.attributes[name] ?? null); }
  append(...nodes) {
    for (const node of nodes) {
      const child = typeof node === 'string' ? Object.assign(new FakeNode('#text'), { ownText: node }) : node;
      child.parentNode = this;
      this.children.push(child);
    }
  }
  replaceChildren(...nodes) { this.children = []; this.append(...nodes); }
  addEventListener(type, handler) { this.listeners[type] = handler; }
  get nextElementSibling() {
    const siblings = this.parentNode?.children || [];
    return siblings[siblings.indexOf(this) + 1] || null;
  }
  set textContent(value) { this.children = []; this.ownText = String(value); }
  get textContent() { return this.ownText + this.children.map(child => child.textContent).join(''); }
  all(predicate, found = []) {
    for (const child of this.children) {
      if (predicate(child)) found.push(child);
      child.all(predicate, found);
    }
    return found;
  }
}

// macOS virtual key codes the labels below use (the app reads them from index.html).
const KEY_CODES = { ArrowLeft: 123, ArrowRight: 124, ArrowUp: 126, Enter: 36, Backspace: 51, KeyU: 32, KeyH: 4, Equal: 24 };

function loadModule() {
  const document = {
    readyState: 'complete',
    getElementById: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener() {},
    createElement: tag => new FakeNode(tag),
    createElementNS: (namespace, tag) => new FakeNode(tag, namespace),
  };
  const window = { addEventListener() {} };
  const context = vm.createContext({ window, document, macDictationKeyCodes: KEY_CODES, console });
  vm.runInContext(source, context, { filename: 'officekit-global-desktop.js' });
  return window.officekitGlobalDesktop;
}

const api = loadModule();
const byClass = name => node => node.classList.contains(name);
// Arrays made inside the vm context have another realm's prototype; compare their plain copies.
const plain = value => JSON.parse(JSON.stringify(value));

test('layouts are grouped Halves, Corners, Thirds, Size, Move, Displays in the approved order', () => {
  assert.deepEqual(plain(api.windowLayoutGroups.map(([title]) => title)), ['Halves', 'Corners', 'Thirds', 'Size', 'Move', 'Displays']);
  assert.deepEqual(plain(api.windowLayoutGroups.map(([, ids]) => ids)), [
    ['left-half', 'right-half', 'top-half', 'bottom-half', 'center-half'],
    ['top-left', 'top-right', 'bottom-left', 'bottom-right'],
    ['first-third', 'center-third', 'last-third', 'first-two-thirds', 'last-two-thirds'],
    ['maximize', 'almost-maximize', 'maximize-height', 'center', 'larger', 'smaller', 'restore'],
    ['move-left', 'move-right', 'move-up', 'move-down'],
    ['next-display', 'previous-display'],
  ]);
});

test('every window layout appears exactly once, in exactly one group', () => {
  const grouped = api.windowLayoutGroups.flatMap(([, ids]) => ids);
  const layouts = api.windowLayouts.map(([id]) => id);
  assert.equal(layouts.length, 27);
  assert.equal(new Set(grouped).size, grouped.length, 'no layout is listed twice');
  assert.deepEqual([...grouped].sort(), [...layouts].sort(), 'grouped layouts match WINDOW_LAYOUTS');
});

test('a shortcut splits into one key per modifier glyph plus the key, joined it is the label', () => {
  const leftHalf = { keyCode: 123, modifierMask: 3 };
  assert.deepEqual([...api.shortcutParts(leftHalf)], ['⌃', '⌥', '←']);
  assert.deepEqual([...api.shortcutParts({ keyCode: 124, modifierMask: 11 })], ['⌃', '⌥', '⌘', '→']);
  assert.deepEqual([...api.shortcutParts({ keyCode: 126, modifierMask: 7 })], ['⌃', '⌥', '⇧', '↑']);
  assert.deepEqual([...api.shortcutParts({ keyCode: 32, modifierMask: 0 })], ['U']);
  assert.equal(api.shortcutLabel(leftHalf), '⌃⌥←');
  assert.equal(api.shortcutLabel({ keyCode: 999, modifierMask: 8 }), '⌘Key 999');
});

test('every layout has a hidden 44 by 30 diagram', () => {
  for (const [id] of api.windowLayouts) {
    const svg = api.layoutDiagram(id);
    assert.equal(svg.localName, 'svg', id);
    assert.equal(svg.namespaceURI, 'http://www.w3.org/2000/svg', id);
    assert.equal(svg.getAttribute('aria-hidden'), 'true', id);
    assert.equal(svg.getAttribute('width'), '44', id);
    assert.equal(svg.getAttribute('height'), '30', id);
    assert.ok(svg.all(node => /ok-wl-window|is-active/.test(node.className)).length >= 1, `${id} shows where the window goes`);
  }
  assert.equal(api.layoutDiagram('left-half').all(byClass('ok-wl-window'))[0].getAttribute('width'), '19', 'left half is half the screen');
  assert.equal(api.layoutDiagram('larger').all(byClass('ok-wl-arrow')).length, 1, 'Larger has arrows');
});

test('the grid shows keys as separate keycaps, Not set, errors, and accessible names', () => {
  const shortcuts = { 'window.left-half': { keyCode: 123, modifierMask: 3 }, 'window.restore': { keyCode: 51, modifierMask: 3 } };
  const groups = api.windowShortcutGroups(shortcuts, ['window.restore']);
  assert.equal(groups.length, 6);
  const heading = groups[0].children[0];
  assert.equal(heading.localName, 'h4');
  assert.equal(heading.textContent, 'Halves');
  assert.equal(groups[0].getAttribute('role'), 'group');
  assert.equal(groups[0].getAttribute('aria-labelledby'), heading.getAttribute('id'));

  const items = groups.flatMap(group => group.all(byClass('ok-wl-item')));
  assert.equal(items.length, 27);
  const record = action => items.flatMap(item => item.all(node => node.dataset.globalAction === action))[0];

  const leftHalf = record('window.left-half');
  assert.equal(leftHalf.localName, 'button');
  assert.ok(leftHalf.classList.contains('ok-row-action'), 'record control is an uncounted row action');
  assert.equal(leftHalf.getAttribute('aria-label'), 'Left half shortcut, press to change');
  assert.deepEqual(leftHalf.all(node => node.localName === 'kbd').map(key => key.textContent), ['⌃', '⌥', '←']);
  assert.equal(leftHalf.textContent, '⌃⌥←');
  const clear = leftHalf.nextElementSibling;
  assert.equal(clear.getAttribute('aria-label'), 'Clear Left half shortcut');
  assert.ok(clear.classList.contains('ok-row-action'), 'clear is an uncounted row action');

  const moveUp = record('window.move-up');
  assert.equal(moveUp.textContent, 'Not set');
  assert.equal(moveUp.all(node => node.localName === 'kbd').length, 0);
  assert.equal(moveUp.nextElementSibling, null, 'no clear control without a shortcut');

  assert.ok(record('window.restore').classList.contains('is-error'), 'a refused shortcut keeps its error style');
  assert.ok(!leftHalf.classList.contains('is-error'));

  const name = items[0].all(byClass('ok-wl-name'))[0];
  assert.equal(name.textContent, 'Left half');
  assert.equal(items[0].children[0].localName, 'svg', 'diagram comes first');
});

test('the shortcuts panel is not scroll-capped and its reset link names no third-party product', () => {
  const panel = html.match(/<div id="global-windows-shortcuts-panel"[\s\S]*?<div id="global-windows-shortcut-rows"[^>]*>/)[0];
  assert.doesNotMatch(panel, /max-h-|overflow-y-auto/);
  assert.match(panel, /Click a shortcut to record a new one/);
  // One help line (approved mock design/mocks/window-layout-shortcuts.html): the row above the panel no longer repeats it.
  const windowsSection = html.slice(html.indexOf('<section id="global-windows-section"'), html.indexOf('id="global-windows-status"'));
  assert.doesNotMatch(windowsSection, /Record, change or reset any layout/);
  assert.equal(windowsSection.match(/Click a shortcut to record a new one/g).length, 1);
  assert.match(panel, /<button type="button" id="global-windows-shortcuts-reset"[^>]*ok-text-link[^>]*>Reset to default shortcuts<\/button>/);
  const section = html.slice(html.indexOf('<section id="global-windows-section"'), html.indexOf('id="global-windows-status"'));
  assert.doesNotMatch(section, /Rectangle/);
});

test('recording restyles the window record control and leaves capture behaviour alone', () => {
  assert.match(source, /Press keys…/);
  assert.match(source, /classList\.add\('is-recording'\)/);
  assert.match(source, /target\.textContent = 'Press shortcut… \(Esc cancels\)'/, 'other shortcut buttons keep their prompt');
});
