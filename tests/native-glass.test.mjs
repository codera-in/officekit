// Liquid Glass behind the floating overlays (approved 2026-12-11, DESIGN_SYSTEM.md "Native glass overlays"):
// the web script that places glass behind Quick Access and the Speech Coach workspace, the pages that use it, and
// Settings › General › Appearance › Glass. The native drawing is covered by tests/macos-glass-logic-tests.swift.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { GENERAL_SCENARIOS, renderGeneralPanes } from './helpers/settings-render.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = name => fs.readFileSync(path.join(root, name), 'utf8');
const require = createRequire(import.meta.url);
const glass = require('../assets/officekit-native-glass.js');

function fakeRoot(attributes = {}, dataset = {}) {
  return { dataset: { ...dataset }, getAttribute: name => attributes[name] ?? null };
}

function fakeCard(box, radius) {
  const card = { box: { ...box }, radius: `${radius}px` };
  card.getBoundingClientRect = () => ({ left: card.box.x, top: card.box.y, width: card.box.width, height: card.box.height });
  return card;
}

function fakeView({ dark = false } = {}) {
  return {
    getComputedStyle: card => ({ borderTopLeftRadius: card.radius }),
    matchMedia: () => ({ matches: dark }),
    requestAnimationFrame: run => { run(); return 1; },
  };
}

test('the card frame is the rounded box from the window top-left and its corner radius', () => {
  const card = fakeCard({ x: 8.4, y: 7.6, width: 300.2, height: 419.5 }, 12);
  assert.deepEqual(glass.cardFrame(card, fakeView()), { x: 8, y: 8, width: 300, height: 420, radius: 12 });
  const square = fakeCard({ x: 0, y: 0, width: 10, height: 10 }, 'x');
  square.radius = '';
  assert.equal(glass.cardFrame(square, fakeView()).radius, 0, 'no radius reads as 0');
});

test('only clear, tinted and solid turn the glass styling on', () => {
  for (const level of ['clear', 'tinted', 'solid']) assert.equal(glass.levelFrom(level), level);
  for (const answer of ['none', 'Clear', '', null, undefined, 2, { level: 'clear' }]) assert.equal(glass.levelFrom(answer), 'none');
});

test('placing sends the card frame to glass_place and styles for the level that comes back', async () => {
  const calls = [];
  const root = fakeRoot();
  const card = fakeCard({ x: 8, y: 8, width: 300, height: 400 }, 18);
  const placer = glass.create({ root, card, view: fakeView(), invoke: async (command, args) => { calls.push([command, args]); return 'tinted'; } });
  assert.equal(await placer.place(), 'tinted');
  assert.equal(root.dataset.nativeGlass, 'tinted');
  assert.deepEqual(calls, [['glass_place', { frame: { x: 8, y: 8, width: 300, height: 400, radius: 18 } }]]);
  await placer.place();
  assert.equal(calls.length, 1, 'an unchanged frame is not sent again');
  await placer.refresh();
  assert.equal(calls.length, 2, 'a refresh after the setting changes always asks again');
});

test('a failed call, no shell or no card keeps the opaque card', async () => {
  const card = fakeCard({ x: 0, y: 0, width: 300, height: 400 }, 12);
  const failing = fakeRoot();
  await glass.create({ root: failing, card, view: fakeView(), invoke: async () => { throw new Error('denied'); } }).place();
  assert.equal(failing.dataset.nativeGlass, 'none');
  const browser = fakeRoot();
  await glass.create({ root: browser, card, view: fakeView(), invoke: undefined }).place();
  assert.equal(browser.dataset.nativeGlass, 'none');
  const empty = fakeRoot();
  await glass.create({ root: empty, card: null, view: fakeView(), invoke: async () => 'clear' }).place();
  assert.equal(empty.dataset.nativeGlass, 'none');
  const odd = fakeRoot();
  await glass.create({ root: odd, card, view: fakeView(), invoke: async () => 'frosted' }).place();
  assert.equal(odd.dataset.nativeGlass, 'none', 'an unknown answer is not trusted');
});

test('a hidden card (zero size) is not sent to the shell', async () => {
  let called = false;
  const root = fakeRoot();
  await glass.create({ root, card: fakeCard({ x: 0, y: 0, width: 0, height: 0 }, 12), view: fakeView(), invoke: async () => { called = true; return 'clear'; } }).place();
  assert.equal(called, false);
});

test('when the glass styling changes the corner radius, the glass is placed again to match', async () => {
  const frames = [];
  const root = fakeRoot();
  const card = fakeCard({ x: 8, y: 8, width: 300, height: 400 }, 12);
  const invoke = async (command, { frame }) => {
    frames.push(frame.radius);
    card.radius = '18px'; // the glass CSS rounds the card once data-native-glass is set
    return 'clear';
  };
  await glass.create({ root, card, view: fakeView(), invoke }).place();
  assert.deepEqual(frames, [12, 18]);
});

test('Quick Access follows the system theme only while it has glass', async () => {
  const card = fakeCard({ x: 8, y: 8, width: 300, height: 400 }, 18);
  const light = fakeRoot({ 'data-native-glass-theme': 'system' }, { theme: 'dark' });
  await glass.create({ root: light, card, view: fakeView({ dark: false }), invoke: async () => 'clear' }).place();
  assert.equal(light.dataset.theme, 'light');
  const without = fakeRoot({ 'data-native-glass-theme': 'system' }, { theme: 'dark' });
  await glass.create({ root: without, card, view: fakeView({ dark: false }), invoke: async () => 'none' }).place();
  assert.equal(without.dataset.theme, 'dark', 'no glass keeps the page theme');
  const coach = fakeRoot({}, {});
  await glass.create({ root: coach, card, view: fakeView({ dark: false }), invoke: async () => 'clear' }).place();
  assert.equal(coach.dataset.theme, undefined, 'a page without the attribute keeps its own styling');
});

test('Quick Access and the Speech Coach workspace load the glass script and mark their card', () => {
  const quick = read('quick-controls.html');
  assert.match(quick, /<html[^>]*data-native-glass-theme="system"/);
  assert.match(quick, /<main id="quick-controls"[^>]*data-native-glass-card/);
  assert.ok(quick.indexOf('assets/officekit-native-glass.js') > 0 && quick.indexOf('assets/officekit-native-glass.js') < quick.indexOf('assets/quick-controls.js'));
  assert.match(quick, /html\[data-native-glass\]:not\(\[data-native-glass="none"\]\) #quick-controls \{[^}]*background: transparent/);
  const coach = read('assets/coach-workspace.html');
  assert.match(coach, /<main id="coach-workspace"[^>]*data-native-glass-card/);
  assert.match(coach, /<script defer src="officekit-native-glass\.js"><\/script>/);
  const css = read('assets/coach-workspace.css');
  assert.match(css, /html\[data-native-glass\]:not\(\[data-native-glass="none"\]\) \.ws \{[^}]*background:transparent/);
  assert.match(css, /@media \(prefers-color-scheme: light\)/, 'light glass gets the darker text colours');
  assert.match(css, /\.box \{[^}]*background:var\(--ws-sheet\)/, 'the transcript keeps a near-opaque sheet');
  assert.match(read('scripts/build-ui-assets.mjs'), /'officekit-native-glass\.js'/, 'the script ships in the packaged UI');
});

test('glass does not add a counted button to either window (AGENTS.md button limit)', () => {
  const coach = read('assets/coach-workspace.html');
  const counted = [...coach.matchAll(/<button\b([^>]*)>/g)].filter(([, attributes]) => !/role="menuitem"|class="row-act"/.test(attributes));
  assert.equal(counted.length, 2, 'Done and Copy corrected');
  assert.equal([...read('quick-controls.html').matchAll(/<button\b/g)].length, 1, 'only the What\'s new link-button');
});

test('the shell refreshes the glass windows with a fixed script and only they may place glass', () => {
  const rust = read('src-tauri/src/native_glass.rs');
  assert.match(rust, /window\.officekitNativeGlass && window\.officekitNativeGlass\.refresh\(\)/);
  const script = read('assets/officekit-native-glass.js');
  assert.match(script, /window\.officekitNativeGlass = \{ refresh: glass\.refresh \}/);
  const access = read('src-tauri/src/ergonomics_access.rs');
  assert.match(access, /command == "glass_place"[\s\S]*?native_glass::GLASS_WINDOWS\.contains/);
  assert.match(read('src-tauri/src/license_gate.rs'), /\("glass_place", Exempt\)/);
});

const withGlass = level => ({ ...GENERAL_SCENARIOS['all allowed, set up, model ready, dark'], saved: { ...GENERAL_SCENARIOS['all allowed, set up, model ready, dark'].saved, glass: level } });

test('Settings shows the Glass row under Theme with three levels and the current one pressed', async () => {
  const html = (await renderGeneralPanes(withGlass('tinted')))['general-settings'];
  assert.ok(html.indexOf('data-gs-row="theme"') < html.indexOf('data-gs-row="glass"'), 'Glass sits after Theme');
  const row = html.slice(html.indexOf('data-gs-row="glass"'));
  for (const [level, pressed] of [['clear', 'false'], ['tinted', 'true'], ['solid', 'false']]) {
    assert.match(row, new RegExp(`data-gs-glass="${level}" aria-pressed="${pressed}"`));
  }
  assert.match(row, /Reduce Transparency in macOS settings always wins\./);
  assert.match(row, /class="ok-gs-glass-previews" aria-hidden="true"/, 'previews are decoration, not controls');
  assert.match(row, /data-glass-preview="tinted" data-selected="true"/);
  assert.doesNotMatch(row.slice(0, row.indexOf('data-gs-row="finder"') > 0 ? row.indexOf('data-gs-row="finder"') : undefined), /class="btn/, 'no counted button');
});

test('Settings hides the Glass row when the shell does not send a level (not macOS, or an older file)', async () => {
  for (const scenario of Object.values(GENERAL_SCENARIOS)) {
    const html = (await renderGeneralPanes(scenario))['general-settings'];
    assert.doesNotMatch(html, /data-gs-row="glass"/);
  }
  const odd = (await renderGeneralPanes(withGlass('frosted')))['general-settings'];
  assert.doesNotMatch(odd, /data-gs-row="glass"/);
});

test('choosing a level saves it through app_settings_save and presses it', async () => {
  const scenario = withGlass('clear');
  const saves = [];
  let onClick = null;
  const panes = Object.fromEntries(['general-settings', 'permissions-settings', 'launcher-general-settings', 'dictation-settings', 'windows-settings'].map(id => [id, { id, innerHTML: '', contains: () => false }]));
  panes['tab-settings'] = { addEventListener: (type, handler) => { if (type === 'click') onClick = handler; }, classList: { contains: () => false } };
  const document = { readyState: 'complete', hidden: false, activeElement: null, documentElement: { dataset: { themePreference: 'dark' } }, getElementById: id => panes[id] || null, addEventListener() {}, dispatchEvent() {} };
  const saved = { ...scenario.saved };
  const context = {
    document,
    officekitSetup: { MODELS: [{ id: 'parakeet_v3', label: 'Parakeet v3', size: '460 MB', note: 'Recommended' }], PERMISSIONS: [], readSaved: async () => saved, saveSettings: update => context.__TAURI__.core.invoke('app_settings_save', { update }), readTools: async () => scenario.tools, refreshAccess: async () => {}, accessState: () => scenario.access, accessAction: () => null, modelSummary: () => ({ ready: true, busy: false, fraction: null, text: '' }) },
    __TAURI__: { core: { invoke: async (command, args) => {
      if (command === 'app_settings_save') { saves.push(args); Object.assign(saved, args.update); return { ...saved }; }
      return command === 'dictation_model_status' ? scenario.model : (scenario.native[command] ?? null);
    } } },
    CustomEvent: class {}, Date, Number, String, Promise, Object, Array, Boolean, Math, console, setTimeout, clearTimeout,
    setInterval: () => 0, clearInterval() {}, addEventListener() {},
  };
  context.window = context;
  vm.createContext(context);
  vm.runInContext(read('assets/officekit-settings-row.js'), context);
  vm.runInContext(read('assets/officekit-general-settings.js'), context);
  await context.officekitGeneralSettings.load();
  const target = level => ({ target: { closest: selector => (selector === '[data-gs-glass]' ? { dataset: { gsGlass: level } } : null) } });
  onClick(target('solid'));
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(JSON.stringify(saves), JSON.stringify([{ update: { glass: 'solid' } }]));
  assert.match(panes['general-settings'].innerHTML, /data-gs-glass="solid" aria-pressed="true"/);
  onClick(target('solid'));
  onClick(target('frosted'));
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(saves.length, 1, 'the current level and unknown levels are not saved');
});

test('the Glass setting is findable in Settings search', () => {
  const index = read('assets/officekit-settings-index.js');
  assert.match(index, /"id": "general\.glass"[^}]*"selector": "\[data-gs-row=\\"glass\\"\]"/);
  assert.match(index, /"id": "general\.glass"[^}]*"transparency"/);
});
