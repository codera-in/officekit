import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

// The shared settings list (⌘K, the tool catalogue and the launcher), item 4 of the 2026-12-04 UI plan.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const indexSource = fs.readFileSync(path.join(root, 'assets/officekit-settings-index.js'), 'utf8');
const searchSource = fs.readFileSync(path.join(root, 'assets/officekit-settings-search.js'), 'utf8');
const settingsSource = fs.readFileSync(path.join(root, 'assets/officekit-settings.js'), 'utf8');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const build = fs.readFileSync(path.join(root, 'scripts/build-ui-assets.mjs'), 'utf8');

// Rust reads the object between the first "= {" and the last "}", so that slice must be plain JSON.
function indexJson() {
  const start = indexSource.indexOf('= {');
  const end = indexSource.lastIndexOf('}');
  return JSON.parse(indexSource.slice(start + 2, end + 1));
}

function loadSearch(extra = {}) {
  const window = { ...extra };
  vm.runInNewContext(indexSource, { window });
  vm.runInNewContext(searchSource, { window, globalThis: window });
  return window;
}

test('the list file assigns one plain-JSON object that Rust can parse', () => {
  assert.match(indexSource, /\nwindow\.OFFICEKIT_SETTINGS_INDEX = \{\n/);
  assert.equal(indexSource.indexOf('= {'), indexSource.indexOf('window.OFFICEKIT_SETTINGS_INDEX = {') + 'window.OFFICEKIT_SETTINGS_INDEX '.length);
  assert.match(indexSource.trimEnd(), /\};$/);
  const index = indexJson();
  assert.equal(index.version, 1);
  assert.ok(index.settings.length > 40);
});

test('every entry has a unique id, a known category, a label, help, keywords and a selector', () => {
  const index = indexJson();
  const categoryIds = [...settingsSource.matchAll(/\{ id: '([a-z]+)', group:/g)].map(match => match[1]);
  assert.deepEqual(Object.keys(index.categories), categoryIds, 'the list names the same categories as Settings');
  const ids = new Set();
  for (const entry of index.settings) {
    assert.match(entry.id, /^[a-z0-9.-]{1,80}$/, entry.id);
    assert.ok(!ids.has(entry.id), `duplicate ${entry.id}`);
    ids.add(entry.id);
    assert.ok(categoryIds.includes(entry.category), `${entry.id} category`);
    assert.ok(entry.label && entry.help, `${entry.id} text`);
    assert.ok(Array.isArray(entry.keywords) && entry.keywords.length > 0, `${entry.id} keywords`);
    assert.ok(typeof entry.selector === 'string' && entry.selector.length > 0, `${entry.id} selector`);
  }
  for (const feature of index.features) assert.ok(categoryIds.includes(feature.id), feature.id);
});

test('settings found by id point at an element the page or its scripts define', () => {
  const index = indexJson();
  const ergonomics = fs.readFileSync(path.join(root, 'assets/officekit-ergonomics.js'), 'utf8');
  const storageSettings = fs.readFileSync(path.join(root, 'assets/officekit-storage-settings.js'), 'utf8');
  for (const entry of index.settings) {
    const id = /^#([a-z0-9-]+)$/.exec(entry.selector)?.[1];
    if (!id) continue;
    // Settings › Ergonomics is rendered by its script; its rows are row('<name>', …) → id="ergonomics-row-<name>".
    const rowName = /^ergonomics-row-([a-z]+)$/.exec(id)?.[1];
    const rendered = id.startsWith('ergonomics-') && (ergonomics.includes(`id="${id}"`) || (!!rowName && ergonomics.includes(`row('${rowName}',`)));
    // Settings › Storage rows are rendered by their script: row('storage-frequency', …) or `.id = 'storage-…'`.
    const storage = id.startsWith('storage-') && (storageSettings.includes(`'${id}'`) || storageSettings.includes(`row('${id.replace(/-row$/, '')}'`));
    assert.ok(html.includes(`id="${id}"`) || rendered || storage, `${entry.id} → #${id}`);
  }
});

test('the list and the search load on the page and ship in the build', () => {
  assert.ok(html.indexOf('officekit-settings-index.js') < html.indexOf('officekit-settings-search.js'));
  assert.match(build, /'officekit-settings-index\.js', 'officekit-settings-search\.js'/);
});

test('search finds a setting by its label, its extra words and its help text', () => {
  const { officekitSettingsSearch: search } = loadSearch();
  assert.equal(search.search('trim').settings[0].id, 'clipboard.trim');
  assert.equal(search.search('whitespace').settings[0].id, 'clipboard.trim');
  assert.equal(search.search('dark mode').settings[0].id, 'general.theme');
  assert.equal(search.search('crash').settings[0].id, 'general.crash-restart');
  // Every typed word must match.
  assert.equal(search.search('trim zebra').settings.length, 0);
  assert.equal(search.search('   ').settings.length, 0);
  assert.equal(search.search('').features.length, 0);
});

test('Mac features match their own names and are listed apart from settings', () => {
  const { officekitSettingsSearch: search } = loadSearch();
  const results = search.search('clipboard');
  assert.equal(results.features[0].id, 'clipboard');
  assert.ok(results.settings.length > 4);
  assert.equal(search.search('window').features[0].id, 'windows');
});

test('the groups show Mac features, then at most four settings and "Show all N"', () => {
  const { officekitSettingsSearch: search } = loadSearch();
  const results = search.search('clipboard');
  const markup = search.groupsHtml(results);
  assert.ok(markup.indexOf('Mac features') < markup.indexOf('>Settings<'));
  assert.equal((markup.match(/data-search-setting=/g) || []).length, 4);
  assert.match(markup, new RegExp(`Show all ${results.settings.length} settings`));
  assert.match(markup, /class="ok-text-link ok-search-group__more"/, 'Show all is a text link, not a counted button');
  const all = search.groupsHtml(results, { all: true });
  assert.equal((all.match(/data-search-setting=/g) || []).length, results.settings.length);
  assert.doesNotMatch(all, /Show all/);
  assert.equal(search.groupsHtml({ features: [], settings: [] }), '');
});

test('rows escape their text and name the category a setting is in', () => {
  const { officekitSettingsSearch: search } = loadSearch();
  search.useIndex({
    categories: { general: 'General' }, features: [],
    settings: [{ id: 'general.x', category: 'general', label: '<b>x</b>', help: 'a "quoted" help', keywords: ['x'], selector: '#x' }],
  });
  const markup = search.groupsHtml(search.search('x'));
  assert.match(markup, /&lt;b&gt;x&lt;\/b&gt;/);
  assert.match(markup, /a &quot;quoted&quot; help · General/);
  assert.doesNotMatch(markup, /<b>x<\/b>/);
});

test('a missing or broken list leaves search on tools only', () => {
  const window = {};
  vm.runInNewContext(searchSource, { window, globalThis: window });
  const results = window.officekitSettingsSearch.search('trim');
  assert.equal(results.features.length + results.settings.length, 0);
  assert.equal(window.officekitSettingsSearch.useIndex({ settings: 'nope' }), null);
  assert.equal(window.officekitSettingsSearch.groupsHtml(window.officekitSettingsSearch.search('trim')), '');
});

test('opening a setting goes to its category and row through officekitOpenSettings', () => {
  const calls = [];
  const { officekitSettingsSearch: search } = loadSearch({ officekitOpenSettings: (...args) => { calls.push(args); return true; } });
  assert.equal(search.open(search.find('clipboard.trim')), true);
  assert.deepEqual(calls[0], ['clipboard', '#clipboard-trim-row input[type="checkbox"]']);
  assert.equal(search.openFeature({ id: 'launcher' }), true);
  assert.deepEqual(calls[1], ['launcher']);
  assert.equal(search.open(null), false);
});

test('the launcher opens a setting only for an id the list knows', () => {
  const desktop = fs.readFileSync(path.join(root, 'assets/officekit-global-desktop.js'), 'utf8');
  assert.match(desktop, /listen\?\.\('launcher-open-setting'/);
  assert.match(desktop, /\/\^\[a-z0-9\.-\]\{1,80\}\$\/\.test\(settingId\)/);
  assert.match(desktop, /officekitSettingsSearch\?\.find\(settingId\)/);
});

test('Mac feature cards say they open in Settings', () => {
  assert.match(html, /const macFeature = officekitToolDestination\(tool\.id\)\?\.tab === 'settings';/);
  assert.match(html, /'Mac feature · opens in Settings'/);
  assert.doesNotMatch(html, /Open Tool →|Open in Settings →/, 'the marketing links are gone; the whole tile opens the tool');
});
