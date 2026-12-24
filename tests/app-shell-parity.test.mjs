import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { buildBundle, startRendered, tick } from './helpers/app-rendered-page.mjs';

// What the 1.0.190 shell tests held that the new window still has to do (legacy header-no-decorative-dots,
// officekit-sidebar, ui-api-routing, window-layout-shortcuts-ui, tools-landing-basics): the real bundle is started and
// its own code draws the ? menu and the group list and lists the window layouts.
// Ledger: docs/parity/test-migration/node-shell-settings-security.md.
const read = file => fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
const js = await buildBundle();
const index = read('index.html');
const NAMES = ['st', 'setLic', 'helpMenu', 'navHTML', 'catApply', 'catGroups', 'OfficeKitSettingsCode', 'OfficeKitCatalogue'];
async function shell() { const page = startRendered(js, NAMES); await tick(); return page; }
const buttons = html => (html.match(/<button\b/g) || []).length;

test('the top bar holds the five tabs, Get a key, search and ?, with Back on the line below, and nothing that was removed', () => {
  const bar = index.slice(index.indexOf('class="tbar"'), index.indexOf('id="scroll"'));
  assert.ok(bar.length > 200, 'the top bar is in the page');
  assert.deepEqual([...bar.matchAll(/data-nav="([a-z]+)"/g)].map(m => m[1]), ['start', 'files', 'tools', 'activity', 'settings']);
  for (const id of ['getkey', 'search', 'helpbtn']) assert.match(bar, new RegExp(`id="${id}"`), id);
  assert.equal((index.match(/id="backbtn"/g) || []).length, 1);
  assert.ok(index.indexOf('id="backbtn"') > index.indexOf('id="helpbtn"'), 'Back sits with the crumbs, under the bar');
  assert.doesNotMatch(bar, /privacy-badge|tour-trigger|microphone|dictate/i, 'nothing the slim bar removed came back');
});

test('the ? menu holds the tour, shortcuts, report a problem, appearance, the version with the licence state, and the privacy line', async () => {
  const { app, el } = await shell();
  app.helpMenu();
  const menu = el('#helpmenu').innerHTML;
  const rows = [...menu.matchAll(/<button class="mrow[^"]*" role="menuitem"[^>]*>([^<]*)/g)].map(m => m[1]);
  assert.deepEqual(rows.slice(0, 3), ['Take the tour', 'Keyboard shortcuts', 'Report a problem…']);
  assert.match(rows[3], /^Version [\d.]* · Not activated$/);
  assert.match(menu, /Appearance<div class="seg"[^>]*id="helptheme">(<button aria-pressed="(true|false)" data-ht="(light|dark|auto)">(Light|Dark|Auto)<\/button>){3}<\/div>/);
  assert.match(menu, /Files stay on this Mac<\/div>$/);
  assert.equal(el('#helpmenu').getAttribute('role'), 'menu');
  assert.doesNotMatch(menu, /data-act="update"/, 'no update entry without a licence');
});

test('the Tools group list is built from the catalogue’s categories as text, and no categories is an empty list', async () => {
  const { app } = await shell();
  const fill = tools => app.catApply(app.OfficeKitCatalogue.toCatalogue({ tools }));
  fill([]);
  assert.equal(app.navHTML(), '');
  assert.deepEqual([...app.catGroups()], []);
  fill([{ id: 'loan_emi', name: 'Loan EMI', category: 'Calculators', desc: 'x' }, { id: 'odd_one', name: 'Odd', category: 'A <b>new</b> group', desc: 'x' }]);
  const nav = app.navHTML();
  assert.equal((nav.match(/<button class="ni" data-cat="/g) || []).length, [...app.catGroups()].length);
  assert.match(nav, /data-cat="A &lt;b&gt;new&lt;\/b&gt; group">[\s\S]*?A &lt;b&gt;new&lt;\/b&gt; group<\/button>/);
  assert.doesNotMatch(nav, /<b>new<\/b>/);
  assert.doesNotMatch(nav, /\d+ tools?\b/, 'no tool count beside a group');
});

test('no page source asks the local API by a bare path: every request goes through the API client', () => {
  // In the app the page is not served by the API, so a bare /api/… fetch would go nowhere (1.0.190: officekitApiUrl).
  const bare = /\bfetch\(\s*['"`]\/api\//g;
  assert.deepEqual(js.match(bare) || [], []);
  const helpers = [...js.matchAll(/officekitApiUrl\s*=(?!=)\s*([^;\n]{0,60})/g)].map(m => m[1].trim());
  assert.ok(helpers.length >= 1);
  for (const body of helpers) assert.match(body, /^\(?(\w+)\)?\s*=>\s*(window|globalThis)\.OfficeKitApi\.url\(\1\)/, 'the 1.0.190 code in the bundle is routed by the same client');
  // The check itself can fail.
  assert.equal(('x=fetch(`/api/tools`)'.match(bare) || []).length, 1);
});

test('every window layout is listed once, in one group, in the approved group order', async () => {
  // Settings › Windows draws its shortcut list from this (ui/look/settings.js wnGD().windowLayoutGroups).
  const { app } = await shell();
  const desk = app.OfficeKitSettingsCode.desktop;
  const groups = JSON.parse(JSON.stringify(desk.windowLayoutGroups)), layouts = JSON.parse(JSON.stringify(desk.windowLayouts));
  assert.deepEqual(groups.map(([name]) => name), ['Halves', 'Corners', 'Thirds', 'Fourths', 'Sixths', 'Size', 'Move', 'Displays']);
  const grouped = groups.flatMap(([, ids]) => ids);
  assert.equal(new Set(grouped).size, grouped.length, 'no layout in two groups');
  assert.deepEqual([...grouped].sort(), layouts.map(([id]) => id).sort(), 'and none left out');
  assert.equal(layouts.length, 41);
  for (const [id, label] of layouts) assert.ok(typeof label === 'string' && label.length > 2 && label.length <= 30, id);
  assert.match(read('ui/look/settings.js'), /wnGD\(\)\.windowLayoutGroups\.map\(\(\[g,ids\]\)=>`<section><h3>\$\{g\}<\/h3>/);
});

test('a shortcut splits into one key per modifier glyph plus the key; joined it is the label', async () => {
  const { app } = await shell();
  const desk = app.OfficeKitSettingsCode.desktop;
  const parts = shortcut => JSON.parse(JSON.stringify(desk.shortcutParts(shortcut)));
  assert.deepEqual(parts({ keyCode: 9, modifierMask: 10 }), ['⌥', '⌘', 'V']);
  assert.deepEqual(parts({ keyCode: 49, modifierMask: 3 }), ['⌃', '⌥', 'Space']);
  for (const shortcut of [{ keyCode: 9, modifierMask: 10 }, { keyCode: 49, modifierMask: 3 }, { keyCode: 123, modifierMask: 11 }]) {
    assert.equal(desk.shortcutParts(shortcut).join(''), desk.shortcutLabel(shortcut));
  }
});

test('the ? menu and the group list show no counted button', async () => {
  const { app, el } = await shell();
  app.helpMenu();
  const menu = el('#helpmenu').innerHTML;
  assert.equal(buttons(menu.replace(/<button class="mrow[\s\S]*?<\/button>/g, '').replace(/<div class="seg"[\s\S]*?<\/div>/, '')), 0, 'menu rows and the Appearance segment are not counted buttons');
});
