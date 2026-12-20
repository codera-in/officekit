import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from './helpers/vm.mjs';
import { FakeDocument } from './helpers/fake-dom.mjs';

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

// Mounted on the repo's small DOM (tests/helpers/fake-dom.mjs), like the other view modules.
function mounted(state = {}, actions = {}) {
  const sidebar = load();
  const doc = new FakeDocument();
  const nav = doc.createElement('nav');
  doc.body.append(nav);
  sidebar.update({ ...base, ...state });
  sidebar.mount(nav, actions);
  const item = id => nav.querySelector(`[data-sidebar-item="${id}"]`);
  return { sidebar, doc, nav, item };
}

test('mount builds the items in order, Settings at the bottom, with the old tab names kept for routing', () => {
  const { nav, item } = mounted();
  assert.deepEqual(plain(nav.querySelectorAll('[data-sidebar-item]').map(b => b.getAttribute('data-sidebar-item'))),
    ['start', 'allTools', 'activity', 'favorites', 'settings']);
  // switchTab, the lock chips and the tour find these by their tab: Start opens the Tools page.
  assert.equal(item('start').getAttribute('data-sidebar-tab'), 'tools');
  assert.equal(item('activity').getAttribute('data-sidebar-tab'), 'activity');
  assert.equal(item('settings').getAttribute('data-sidebar-tab'), 'settings');
  assert.equal(item('allTools').getAttribute('data-sidebar-tab'), null);
  assert.equal(item('start').getAttribute('aria-current'), 'page');
  assert.equal(item('start').getAttribute('type'), 'button');
  assert.equal(item('settings').querySelector('kbd').textContent, '⌘,');
  assert.ok(nav.querySelector('.ok-side__bottom').contains(item('settings')));
});

test('mount builds the Tools group from the categories, as text', () => {
  const { nav } = mounted({ categories: ['PDF', 'A "b" <c>'] });
  assert.equal(nav.querySelector('.ok-side__group').textContent, 'Tools');
  const names = nav.querySelectorAll('[data-sidebar-category]').map(b => b.getAttribute('data-sidebar-category'));
  assert.deepEqual(plain(names), ['PDF', 'A "b" <c>']);
  assert.equal(nav.querySelectorAll('[data-sidebar-category]')[1].textContent, 'A "b" <c>');
});

test('no categories, no Tools group', () => {
  const { nav } = mounted({ categories: [] });
  assert.equal(nav.querySelector('.ok-side__group'), null);
});

test('the footer is a keyboard button that names the licence state', () => {
  const { nav } = mounted({ licence: 'active' });
  const sig = nav.querySelector('[data-sidebar-licence]');
  assert.equal(sig.getAttribute('role'), 'button');
  assert.equal(sig.getAttribute('tabindex'), '0');
  assert.match(sig.className, /ok-side__sig--active/);
  assert.equal(sig.textContent, 'ActivatedFiles stay on this Mac');
});

test('update patches the same buttons in place, so focus and lock chips survive', () => {
  const { sidebar, nav, item } = mounted({ favoritesCount: 0 });
  const settings = item('settings');
  const chip = nav.ownerDocument.createElement('span');
  chip.setAttribute('data-license-chip', '');
  settings.append(chip);
  sidebar.update({ route: 'settings', favoritesCount: 4, licence: 'expired' });
  assert.equal(item('settings'), settings, 'same element');
  assert.ok(settings.querySelector('[data-license-chip]'), 'the lock chip stays');
  assert.equal(settings.getAttribute('aria-current'), 'page');
  assert.equal(item('start').getAttribute('aria-current'), null);
  assert.equal(item('favorites').querySelector('.ok-side__count').textContent, '4');
  sidebar.update({ favoritesCount: 0 });
  assert.equal(item('favorites').querySelector('.ok-side__count'), null);
  const sig = nav.querySelector('[data-sidebar-licence]');
  assert.match(sig.className, /ok-side__sig--attention/);
});

test('a category chosen on the Tools page is marked current', () => {
  const { sidebar, nav } = mounted();
  sidebar.update({ chip: 'Images' });
  const current = nav.querySelectorAll('[data-sidebar-category]').filter(b => b.getAttribute('aria-current') === 'page');
  assert.deepEqual(plain(current.map(b => b.getAttribute('data-sidebar-category'))), ['Images']);
});

test('clicks and Enter or Space on the footer call the matching action once', () => {
  const calls = [];
  const actions = Object.fromEntries(['start', 'allTools', 'activity', 'favorites', 'settings', 'licence']
    .map(name => [name, () => calls.push(name)]));
  actions.category = name => calls.push(`category:${name}`);
  const { sidebar, nav, item } = mounted({}, actions);
  sidebar.mount(nav, actions);
  item('allTools').click();
  item('favorites').click();
  nav.querySelector('[data-sidebar-category="PDF"]').click();
  const sig = nav.querySelector('[data-sidebar-licence]');
  sig.dispatch('click');
  sig.dispatch('keydown', { key: 'Enter' });
  sig.dispatch('keydown', { key: ' ' });
  sig.dispatch('keydown', { key: 'a' });
  assert.deepEqual(calls, ['allTools', 'favorites', 'category:PDF', 'licence', 'licence', 'licence']);
});

test('a missing action is ignored, not thrown', () => {
  const { item } = mounted({}, {});
  assert.doesNotThrow(() => item('activity').click());
});

test('Activity carries the running-tasks badge that officekit-activity.js fills', () => {
  const { item, nav } = mounted();
  const badge = item('activity').querySelector('[data-officekit-activity-count]');
  assert.ok(badge, 'the badge is inside the Activity item');
  assert.equal(badge.hidden, true);
  assert.equal(nav.querySelectorAll('[data-officekit-activity-count]').length, 1);
});

test('the Favorites chip is the one the Tools page uses', () => {
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const chip = /const OFFICEKIT_TOOLS_FAVORITES_CHIP = '([^']+)';/.exec(html)?.[1];
  assert.equal(load().FAVORITES_CHIP, chip);
});

test('the title names the screen: Start, All tools, Favorites, a category, Activity or Settings; tool pages name themselves', () => {
  const title = state => load().model({ ...base, ...state }).title;
  assert.equal(title({}), 'Start');
  assert.equal(title({ view: 'all' }), 'All tools');
  assert.equal(title({ chip: FAV }), 'Favorites');
  assert.equal(title({ chip: 'Images' }), 'Images');
  assert.equal(title({ route: 'activity' }), 'Activity');
  assert.equal(title({ route: 'settings' }), 'Settings');
  // A tool page keeps Tools' item (route 'tools', as switchTab maps it); its own header row names it, so the title
  // bar stays empty rather than show a name that may belong to the tool opened before.
  assert.equal(title({ tab: 'pdf' }), '');
  assert.equal(title({ tab: 'screenshot', toolTitle: 'Voice Transcription' }), '');
});

// The app wiring: the boot block mounts on the page and follows the page's events.
function booted(page = {}) {
  const doc = new FakeDocument();
  const items = doc.createElement('div'); items.id = 'officekit-sidebar-items';
  const heading = doc.createElement('h1'); heading.id = 'officekit-title';
  doc.body.append(items, heading);
  doc.readyState = 'complete';
  const window = { document: doc, ...page };
  vm.runInNewContext(script, { window, document: doc, officekitLicenseState: page.licence ?? 'none' });
  const fire = (type, detail) => (doc.listeners[type] || []).forEach(fn => fn({ type, detail }));
  return { doc, items, heading, fire, sidebar: window.OfficeKitSidebar };
}

test('in the app it mounts, titles the screen and reads the licence state it starts with', () => {
  const { items, heading } = booted({ licence: 'active' });
  assert.ok(items.querySelector('[data-sidebar-item="start"]'));
  assert.equal(heading.textContent, 'Start');
  assert.equal(items.querySelector('[data-sidebar-licence]').textContent, 'ActivatedFiles stay on this Mac');
});

test('it follows licence and favourites changes', () => {
  let favorites = ['a', 'b'];
  const { items, fire } = booted({ officekitToolsFavoriteIds: () => favorites });
  fire('officekit:license-changed', { state: 'expired' });
  assert.match(items.querySelector('[data-sidebar-licence]').className, /--attention/);
  fire('officekit:license-changed', { state: 'active' });
  assert.match(items.querySelector('[data-sidebar-licence]').className, /--active/);
  favorites = ['a', 'b', 'c'];
  fire('officekit:favorites-changed');
  assert.equal(items.querySelector('[data-sidebar-item="favorites"]').querySelector('.ok-side__count').textContent, '3');
});

test('a screen change from the page moves the current item and the title', () => {
  const { sidebar, items, heading } = booted();
  sidebar.update({ route: 'activity', tab: 'activity' });
  assert.equal(items.querySelector('[data-sidebar-item="activity"]').getAttribute('aria-current'), 'page');
  assert.equal(heading.textContent, 'Activity');
});

test('the sidebar styles use tokens only, so dark mode and glass follow them', () => {
  const css = fs.readFileSync(new URL('../assets/officekit-shell.css', import.meta.url), 'utf8');
  assert.doesNotMatch(css.replace(/\/\*[\s\S]*?\*\//g, ''), /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|oklch)\(/i);
});
