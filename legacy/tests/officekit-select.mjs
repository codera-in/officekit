import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = fs.readFileSync(path.join(root, 'assets/officekit-select.js'), 'utf8');
const styles = fs.readFileSync(path.join(root, 'assets/officekit-select.css'), 'utf8');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const appCss = fs.readFileSync(path.join(root, 'assets/officekit.input.css'), 'utf8');
const buildAssets = fs.readFileSync(path.join(root, 'scripts/build-ui-assets.mjs'), 'utf8');

// Loads the component with no document, so only the pure logic and the observer run, against fakes.
function load(extra = {}) {
  const context = { ...extra };
  context.globalThis = context;
  vm.runInNewContext(source, context);
  return { api: context.OfficeKitSelect, context };
}

const { api } = load();
// Values made in the vm realm have other prototypes; compare them as plain data.
const same = (actual, expected, message) => assert.deepEqual(JSON.parse(JSON.stringify(actual)), expected, message);

// Minimal stand-ins for <select>, <optgroup> and <option>.
function option(value, label, { disabled = false, selected = false } = {}) {
  return { tagName: 'OPTION', value, label, textContent: label, disabled, selected, parentNode: null };
}
function group(label, options, disabled = false) {
  const node = { tagName: 'OPTGROUP', label, disabled, children: options };
  options.forEach(item => { item.parentNode = node; });
  return node;
}
function fakeSelect(children, attributes = {}) {
  const options = children.flatMap(child => (child.tagName === 'OPTGROUP' ? child.children : [child]));
  const select = {
    tagName: 'SELECT', children, options, multiple: false, size: 0, disabled: false, events: [], dataset: {},
    attributes: { ...attributes },
    getAttribute(name) { return name in this.attributes ? this.attributes[name] : null; },
    setAttribute(name, value) { this.attributes[name] = String(value); },
    closest(selector) { return selector === '[data-native-select]' && this.attributes['data-native-select-parent'] ? {} : null; },
    dispatchEvent(event) { this.events.push(event.type); return true; },
    get selectedIndex() { return options.findIndex(item => item.selected); },
    set selectedIndex(index) { options.forEach((item, position) => { item.selected = position === index; }); },
    get value() { return options.find(item => item.selected)?.value ?? ''; },
  };
  children.filter(child => child.tagName === 'OPTION').forEach(child => { child.parentNode = select; });
  return select;
}
class FakeEvent { constructor(type, init) { this.type = type; this.bubbles = init?.bubbles; } }

const timeSelect = () => fakeSelect([
  option('6', '6 seconds', { selected: true }), option('3', '3 seconds'), option('10', '10 seconds'), option('0', 'Never — until dismissed'),
]);
const languageSelect = () => fakeSelect([
  option('auto', 'Auto-detect', { selected: true }),
  group('Common', [option('en', 'English'), option('hi', 'Hindi'), option('ta', 'Tamil')]),
  group('All languages', [option('ar', 'Arabic'), option('bn', 'Bengali', { disabled: true }), option('cs', 'Czech')]),
  group('Retired', [option('xx', 'Old one')], true),
]);

test('readItems flattens options and optgroup headings and keeps each option index, disabled and selected state', () => {
  const items = api.readItems(languageSelect());
  same(items.map(item => (item.type === 'group' ? `#${item.label}` : `${item.index}:${item.label}${item.disabled ? '!' : ''}${item.selected ? '*' : ''}`)), [
    '0:Auto-detect*', '#Common', '1:English', '2:Hindi', '3:Tamil', '#All languages', '4:Arabic', '5:Bengali!', '6:Czech', '#Retired', '7:Old one!',
  ]);
  assert.equal(items[2].group, 'Common');
  assert.equal(api.readItems(fakeSelect([])).length, 0);
});

test('filterItems matches every word case-insensitively and keeps only the headings of groups with a match', () => {
  const items = api.readItems(languageSelect());
  same(api.filterItems(items, 'TAM').map(item => item.label), ['Common', 'Tamil']);
  same(api.filterItems(items, 'a').map(item => item.label), ['Auto-detect', 'Common', 'Tamil', 'All languages', 'Arabic', 'Bengali']);
  same(api.filterItems(items, 'auto detect').map(item => item.label), ['Auto-detect']);
  same(api.filterItems(items, 'zzz'), []);
  assert.equal(api.filterItems(items, '   ').length, items.length, 'a blank query shows everything');
});

test('moveActive and edgeActive skip headings and disabled options and clamp at the ends', () => {
  const items = api.readItems(languageSelect());
  const label = position => items[position]?.label;
  assert.equal(label(api.moveActive(items, 0, 1)), 'English');
  assert.equal(label(api.moveActive(items, 4, 1)), 'Arabic', 'jumps over the next group heading');
  assert.equal(label(api.moveActive(items, 6, 1)), 'Czech', 'skips the disabled Bengali');
  assert.equal(label(api.moveActive(items, 8, 1)), 'Czech', 'clamps at the last enabled option');
  assert.equal(label(api.moveActive(items, 0, -1)), 'Auto-detect', 'clamps at the first');
  assert.equal(label(api.moveActive(items, 0, 3)), 'Tamil', 'page step');
  assert.equal(label(api.moveActive(items, 8, -10)), 'Auto-detect');
  assert.equal(label(api.moveActive(items, -1, 1)), 'Auto-detect', 'no active row: down starts at the top');
  assert.equal(label(api.moveActive(items, -1, -1)), 'Czech', 'no active row: up starts at the bottom');
  assert.equal(label(api.edgeActive(items, 'start')), 'Auto-detect');
  assert.equal(label(api.edgeActive(items, 'end')), 'Czech');
  const none = api.readItems(fakeSelect([option('a', 'A', { disabled: true })]));
  assert.equal(api.moveActive(none, -1, 1), -1);
  assert.equal(api.edgeActive(none, 'end'), -1);
});

test('typeahead finds the next match after the active row, wraps, cycles on a repeated letter and skips disabled options', () => {
  const items = api.readItems(timeSelect());
  assert.equal(items[api.typeahead(items, '1', 0)].label, '10 seconds');
  assert.equal(items[api.typeahead(items, 'n', 0)].label, 'Never — until dismissed');
  assert.equal(items[api.typeahead(items, '6', 3)].label, '6 seconds', 'wraps past the end');
  assert.equal(api.typeahead(items, 'x', 0), -1);
  assert.equal(api.typeahead(items, '', 0), -1);
  const languages = api.readItems(languageSelect());
  assert.equal(languages[api.typeahead(languages, 'b', 0)]?.label, undefined, 'Bengali is disabled');
  assert.equal(languages[api.typeahead(languages, 'a', 0)].label, 'Arabic', 'one letter moves on from the active row');
  assert.equal(languages[api.typeahead(languages, 'au', 0)].label, 'Auto-detect', 'a longer prefix keeps the active row when it still matches');
  assert.equal(languages[api.typeahead(languages, 'hi', 2)].label, 'Hindi');
  const repeated = api.readItems(fakeSelect([option('1', 'Tamil'), option('2', 'Telugu'), option('3', 'Thai')]));
  assert.equal(repeated[api.typeahead(repeated, 'tt', 0)].label, 'Telugu', 'tt cycles to the next T');
  assert.equal(repeated[api.typeahead(repeated, 'ttt', 1)].label, 'Thai');
});

test('placeMenu opens below at least the field width, flips above near the bottom and is never clipped', () => {
  const viewport = { width: 1000, height: 800 };
  const below = api.placeMenu({ top: 100, bottom: 136, left: 600, width: 200 }, { width: 150, height: 140 }, viewport);
  same(below, { top: 140, left: 600, width: 200, maxHeight: 320, flipped: false });
  const wide = api.placeMenu({ top: 100, bottom: 136, left: 900, width: 80 }, { width: 300, height: 140 }, viewport);
  assert.equal(wide.width, 300);
  assert.equal(wide.left, 1000 - 8 - 300, 'pulled back inside the right edge');
  const flipped = api.placeMenu({ top: 700, bottom: 736, left: 20, width: 200 }, { width: 200, height: 400 }, viewport);
  assert.equal(flipped.flipped, true);
  assert.equal(flipped.maxHeight, 320);
  assert.equal(flipped.top, 700 - 4 - 320);
  const tight = api.placeMenu({ top: 60, bottom: 96, left: 4, width: 2000 }, { width: 100, height: 900 }, { width: 600, height: 300 });
  assert.equal(tight.flipped, false, 'more room below stays below');
  assert.equal(tight.width, 584);
  assert.equal(tight.left, 8);
  assert.equal(tight.maxHeight, 300 - 96 - 4 - 8);
});

test('isEnhanceable covers popup selects only and leaves hidden backing selects and list boxes alone', () => {
  assert.equal(api.isEnhanceable(timeSelect()), true);
  assert.equal(api.isEnhanceable(fakeSelect([], { 'aria-hidden': 'true' })), false);
  assert.equal(api.isEnhanceable(Object.assign(timeSelect(), { multiple: true })), false);
  assert.equal(api.isEnhanceable(Object.assign(timeSelect(), { size: 5 })), false);
  assert.equal(api.isEnhanceable(fakeSelect([], { 'data-native-select-parent': '1' })), false);
  assert.equal(api.isEnhanceable({ tagName: 'INPUT' }), false);
  assert.equal(api.isEnhanceable(null), false);
});

test('commit writes the real select and fires input then change only when the value changes', () => {
  const select = timeSelect();
  assert.equal(api.commit(select, 2, FakeEvent), true);
  assert.equal(select.value, '10');
  assert.deepEqual(select.events, ['input', 'change']);
  assert.equal(api.commit(select, 2, FakeEvent), false, 'picking the current value is not a change');
  assert.deepEqual(select.events, ['input', 'change']);
  assert.equal(api.commit(select, 9, FakeEvent), false, 'out of range');
  assert.equal(api.commit(select, -1, FakeEvent), false);
  const languages = languageSelect();
  assert.equal(api.commit(languages, 5, FakeEvent), false, 'a disabled option cannot be picked');
  assert.equal(api.commit(languages, 7, FakeEvent), false, 'an option in a disabled group cannot be picked');
  assert.equal(languages.value, 'auto');
  assert.deepEqual(languages.events, []);
});

test('the MutationObserver enhances selects added after load, including a select that is itself the added node', () => {
  let callback = null;
  let observed = null;
  class FakeObserver {
    constructor(fn) { callback = fn; }
    observe(target, options) { observed = { target, options }; }
  }
  const { api: observedApi } = load({ MutationObserver: FakeObserver });
  const prepared = [];
  const makeSelect = () => {
    const select = timeSelect();
    select.nodeType = 1;
    select.querySelectorAll = () => [];
    select.setAttribute = (name, value) => { prepared.push([name, value]); select.attributes[name] = String(value); };
    return select;
  };
  const documentElement = {};
  observedApi.observe({ documentElement });
  assert.equal(observed.target, documentElement);
  assert.deepEqual({ ...observed.options }, { childList: true, subtree: true });
  const direct = makeSelect();
  const nested = makeSelect();
  const hidden = makeSelect();
  hidden.attributes['aria-hidden'] = 'true';
  const wrapper = { nodeType: 1, querySelectorAll: selector => (selector === 'select' ? [nested, hidden] : []) };
  callback([{ addedNodes: [direct, wrapper, { nodeType: 3 }], removedNodes: [] }]);
  assert.equal(direct.dataset.okSelect, 'on');
  assert.equal(nested.dataset.okSelect, 'on');
  assert.equal(hidden.dataset.okSelect, undefined, 'the speech picker backing select stays as it is');
  assert.equal(direct.attributes['aria-haspopup'], 'listbox');
  assert.equal(direct.attributes['aria-expanded'], 'false');
  callback([{ addedNodes: [direct], removedNodes: [] }]);
  assert.equal(prepared.filter(([name]) => name === 'aria-haspopup').length, 2, 'each select is prepared once');
});

test('the component ships in the app shell and the build, and its menu is opaque in both themes', () => {
  assert.match(html, /<link rel="stylesheet" href="\.\/assets\/officekit-select\.css">\n<script src="\.\/assets\/officekit-select\.js"><\/script>/);
  assert.match(buildAssets, /'officekit-select\.js', 'officekit-select\.css'/);
  assert.equal(api.FILTER_THRESHOLD, 12);
  assert.match(styles, /\.ok-select-menu\{position:fixed;[^}]*background-color:var\(--ok-surface-opaque,#ffffff\)/);
  assert.match(styles, /\.ok-select-menu__list\{[^}]*background-color:var\(--ok-surface-opaque,#ffffff\)/);
  assert.match(styles, /backdrop-filter:none/);
  assert.doesNotMatch(styles, /--ok-surface\)/, 'never the translucent surface token');
  assert.match(appCss, /:root\[data-theme="dark"\] \.ok-app :is\(\[role="listbox"\], \[role="menu"\]\) \{[^}]*background-color: var\(--ok-surface-opaque\)/);
  // The menu is built from divs and an input only, so it never adds a counted button to a screen.
  assert.doesNotMatch(source, /createElement\('button'\)/);
  for (const role of ["'listbox'", "'option'", "'group'", "'combobox'"]) assert.ok(source.includes(`setAttribute('role', ${role})`), role);
  assert.match(source, /aria-activedescendant/);
  assert.match(source, /aria-expanded', 'true'/);
});
