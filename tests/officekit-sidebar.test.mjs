import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from './helpers/vm.mjs';

// The redesigned sidebar (owner-approved prototype, 2026-12-19; plan 2026-12-19-redesign-phase-1-shell, Task 2).
const script = fs.readFileSync(new URL('../assets/officekit-sidebar.js', import.meta.url), 'utf8');
const load = () => { const window = {}; vm.runInNewContext(script, { window }); return window.OfficeKitSidebar; };
// Values made inside the sandbox have its prototypes; compare them as plain JSON.
const plain = value => JSON.parse(JSON.stringify(value));
const FAV = '★ Favorites';
const base = { route: 'tools', view: 'start', chip: '', favoritesCount: 0, categories: ['PDF', 'Images'], licence: 'active' };
const current = state => plain(load().model({ ...base, ...state }).items.filter(item => item.current).map(item => item.id));

test('Start is current on the Tools page opened from Start', () => {
  assert.deepEqual(current({}), ['start']);
});

test('All tools is current on the Tools page opened from All tools', () => {
  assert.deepEqual(current({ view: 'all' }), ['allTools']);
});

test('Activity and Settings are current on their own tabs', () => {
  assert.deepEqual(current({ route: 'activity' }), ['activity']);
  assert.deepEqual(current({ route: 'settings' }), ['settings']);
});

test('Favorites is current when its chip is chosen, and no other item is', () => {
  assert.deepEqual(current({ chip: FAV }), ['favorites']);
  assert.deepEqual(current({ chip: FAV, view: 'all' }), ['favorites']);
});

test('a category is current when its chip is chosen; no item is', () => {
  const model = load().model({ ...base, chip: 'Images' });
  assert.deepEqual(plain(model.items.filter(item => item.current)), []);
  assert.deepEqual(plain(model.categories.map(c => [c.name, c.current])), [['PDF', false], ['Images', true]]);
});

test('another tab clears the Tools page items', () => {
  assert.deepEqual(current({ route: 'activity', chip: 'Images' }), ['activity']);
});

test('the Favorites count shows 1 to 99, then 99+, and nothing at 0', () => {
  const count = favoritesCount => load().model({ ...base, favoritesCount }).items.find(item => item.id === 'favorites').count;
  assert.equal(count(0), undefined);
  assert.equal(count(7), 7);
  assert.equal(count(99), 99);
  assert.equal(count(120), '99+');
});

test('the footer says what the licence means for this Mac', () => {
  const footer = licence => load().model({ ...base, licence }).footer;
  assert.deepEqual(plain((footer('active'))), { tone: 'active', title: 'Activated', detail: 'Files stay on this Mac' });
  assert.equal(footer('checking').tone, 'checking');
  assert.equal(footer('checking').title, 'Checking your license…');
  assert.deepEqual(plain((footer('expired'))), { tone: 'attention', title: 'Check now', detail: 'Connect to the internet to keep using OfficeKit' });
  assert.deepEqual(plain((footer('revoked'))), { tone: 'attention', title: 'Activate', detail: 'This license is no longer active' });
  assert.deepEqual(plain((footer('removed'))), { tone: 'attention', title: 'Activate', detail: 'This Mac was removed from your license' });
  for (const licence of ['locked', 'none', undefined]) {
    assert.deepEqual(plain((footer(licence))), { tone: 'free', title: 'Free tools', detail: 'Calculators, converters and developer tools.' });
  }
});

test('no categories yields an empty list, not a crash', () => {
  assert.deepEqual(plain(load().model({ ...base, categories: [] }).categories), []);
  assert.deepEqual(plain(load().model({ ...base, categories: undefined }).categories), []);
});

// A <nav> stand-in: records the markup and the listeners; a fake target answers closest() like the button it names.
function stubNav() {
  const listeners = {};
  return {
    innerHTML: '', listeners,
    addEventListener(type, fn) { (listeners[type] ||= []).push(fn); },
    contains: () => true,
  };
}
const target = attrs => ({
  closest: () => target(attrs), hasAttribute: name => name in attrs, getAttribute: name => attrs[name],
});

test('mount renders the items, the count, the categories and the footer', () => {
  const sidebar = load();
  const nav = stubNav();
  sidebar.update({ ...base, favoritesCount: 3 });
  sidebar.mount(nav, {});
  assert.match(nav.innerHTML, /data-sidebar-tab="start" aria-current="page"/);
  assert.match(nav.innerHTML, /<span class="ok-side__count">3<\/span>/);
  assert.match(nav.innerHTML, /<p class="ok-side__group">Tools<\/p>/);
  assert.match(nav.innerHTML, /data-sidebar-category="Images"/);
  assert.match(nav.innerHTML, /data-sidebar-tab="settings"><i [^>]+><\/i><span class="ok-side__label">Settings<\/span><kbd class="ok-side__key">⌘,<\/kbd>/);
  assert.match(nav.innerHTML, /class="ok-side__sig ok-side__sig--active" role="button" tabindex="0"/);
});

test('update re-renders with the merged state', () => {
  const sidebar = load();
  const nav = stubNav();
  sidebar.mount(nav, {});
  sidebar.update({ ...base });
  sidebar.update({ route: 'activity' });
  assert.match(nav.innerHTML, /data-sidebar-tab="activity" aria-current="page"/);
  assert.doesNotMatch(nav.innerHTML, /data-sidebar-tab="start" aria-current/);
});

test('category names are escaped in the markup', () => {
  const sidebar = load();
  const nav = stubNav();
  sidebar.update({ ...base, categories: ['A "b" <c>'] });
  sidebar.mount(nav, {});
  assert.match(nav.innerHTML, /data-sidebar-category="A &quot;b&quot; &lt;c&gt;"/);
  assert.doesNotMatch(nav.innerHTML, /<c>/);
});

test('clicks call the matching action, once, and mounting again binds no second listener', () => {
  const sidebar = load();
  const nav = stubNav();
  const calls = [];
  const actions = Object.fromEntries(['start', 'allTools', 'activity', 'favorites', 'settings', 'licence']
    .map(name => [name, () => calls.push(name)]));
  actions.category = name => calls.push(`category:${name}`);
  sidebar.mount(nav, actions);
  sidebar.mount(nav, actions);
  assert.equal(nav.listeners.click.length, 1);
  const click = attrs => nav.listeners.click[0]({ target: target(attrs) });
  click({ 'data-sidebar-tab': 'allTools' });
  click({ 'data-sidebar-tab': 'favorites' });
  click({ 'data-sidebar-category': 'PDF' });
  click({ 'data-sidebar-licence': '' });
  nav.listeners.keydown[0]({ key: 'Enter', target: target({ 'data-sidebar-licence': '' }), preventDefault() {} });
  nav.listeners.keydown[0]({ key: 'a', target: target({ 'data-sidebar-licence': '' }), preventDefault() {} });
  nav.listeners.click[0]({ target: { closest: () => null } });
  assert.deepEqual(calls, ['allTools', 'favorites', 'category:PDF', 'licence', 'licence']);
});
