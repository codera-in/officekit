import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { settingsRows, startRendered, tick as renderedTick } from './helpers/app-rendered-page.mjs';
import { buildBundle, startParityPage } from './helpers/parity-page.mjs';

// The keyboard, focus and settings behaviours of the released 1.0.190 page that the redesigned window had lost (the
// "Gaps" of docs/parity/test-migration/browser-shell-settings-system.md, "Keyboard and screen reader" and "Behaviour"),
// restored. The whole bundle is started on a stand-in page with a native shell and an API the test answers, as in
// app-gaps-licence. Nothing is laid out here: what a person sees, focuses and hears is ui-tests/gaps-keyboard.spec.mjs.
const root = new URL('..', import.meta.url).pathname;
const js = await buildBundle();
const source = file => fs.readFileSync(path.join(root, file), 'utf8');

const CATALOGUE = { tools: [
  { id: 'loan_emi', name: 'Loan EMI', category: 'Calculators', desc: 'Monthly payment' },
  { id: 'pdf_merge', name: 'Merge PDFs', category: 'PDF & Documents', desc: 'Combine' },
] };
const RECORDS = 'officekit.records.v1';

async function open({ native = {}, routes = {}, stored = {} } = {}) {
  const answers = { license_state: 'active', license_status: { device_slots_used: 1, device_slots_allowed: 3 }, ...native };
  const invoke = async (cmd, args) => {
    const a = typeof answers[cmd] === 'function' ? await answers[cmd](args) : answers[cmd];
    if (a && a.__throw !== undefined) throw a.__throw;
    return a === undefined ? null : a;
  };
  const app = startParityPage(js, { invoke, routes: { '/api/release': { profile: 'development', tool_ids: [] }, '/api/tools/search': CATALOGUE, ...routes }, stored });
  assert.deepEqual(app.thrown, []);
  app.answers = answers;
  app.settle = async () => { for (let i = 0; i < 3; i++) { app.runTimers(0); await app.tick(); } };
  app.sent = cmd => app.calls.filter(c => c.cmd === cmd);
  await app.settle();
  return app;
}
// An event on an element, as the browser hands it out: the window's capture listeners, the document's, then the
// document's own and the window's. stopPropagation ends it after the listeners of the place it is at; the immediate
// kind ends it there and then.
function send(app, type, target, init) {
  const event = { type, target, stopped: false, ended: false, defaultPrevented: false,
    preventDefault() { this.defaultPrevented = true; }, stopPropagation() { this.stopped = true; }, stopImmediatePropagation() { this.stopped = this.ended = true; }, ...init };
  const of = (where, capture) => (app.listeners[where][type] || []).filter(l => l.capture === capture);
  for (const place of [of('window', true), of('document', true), of('document', false), of('window', false)]) {
    if (event.stopped) break;
    for (const l of place) { if (event.ended) break; l.fn(event); }
  }
  return event;
}
// A key pressed on the element that has the focus.
function press(app, target, init) {
  if (!target.tagName) target.tagName = ((target.p && target.p.tag) || 'div').toUpperCase();
  app.page.document.activeElement = target;
  return send(app, 'keydown', target, { key: '', code: '', metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, repeat: false, isComposing: false, ...init });
}
const favorites = app => (JSON.parse(app.stored.get(RECORDS) || '{"favorites":[]}')).favorites;

/* ── Return and Space press a tool's star (legacy tools-page.spec "hover shows the star and clicking it toggles the
   favourite; the keyboard does the same") ── */

test('Return and Space on a tool’s star do what a click does, once; a held key, a chord and another key do nothing', async () => {
  const app = await open();
  const star = app.target('span.ok-star[data-ok-star="loan_emi"]', '#wall');
  let clicks = 0; star.click = () => { clicks++; send(app, 'click', star); };
  assert.deepEqual(favorites(app), []);
  const enter = press(app, star, { key: 'Enter' });
  assert.equal(clicks, 1);
  assert.deepEqual(favorites(app), ['loan_emi'], 'Return adds the favourite');
  assert.equal(enter.defaultPrevented, true);
  const space = press(app, star, { key: ' ' });
  assert.deepEqual(favorites(app), [], 'Space removes it');
  assert.equal(space.defaultPrevented, true, 'and the page does not scroll');
  for (const init of [{ key: 'Enter', repeat: true }, { key: 'Enter', metaKey: true }, { key: ' ', ctrlKey: true }, { key: ' ', altKey: true }, { key: 'a' }, { key: 'Tab' }]) press(app, star, init);
  assert.equal(clicks, 2, 'nothing else presses it');
  // A key on the tile beside the star is the tile's own.
  press(app, app.target('button.tl[data-tool="loan_emi"]', '#wall'), { key: 'Enter' });
  assert.equal(clicks, 2);
  assert.deepEqual(favorites(app), []);
});

/* ── the ? button says whether its menu is open (legacy app-chrome.spec, the ? menu test: aria-expanded) ── */

test('the ? button is marked as opening a menu, closed, in the window’s markup', () => {
  const button = (/<button[^>]*\sid="helpbtn"[^>]*>/.exec(source('index.html')) || [''])[0];
  assert.match(button, /\saria-haspopup="menu"/);
  assert.match(button, /\saria-expanded="false"/);
  assert.match(button, /\saria-controls="helpmenu"/);
  assert.match(source('index.html'), /<div class="helpmenu" id="helpmenu" role="menu">/);
});

/* ── the action bar's status line is a live region, written only when it changes (legacy action-dock-placement.spec:
   the dock's status was role="status" aria-live="polite") ── */

test('the action bar’s status line is a polite live region in the window’s markup', () => {
  assert.match(source('index.html'), /<span class="status" id="status" role="status" aria-live="polite"><\/span>/);
});

// ui/data/keys.js on a page of its own, and an element whose content is kept by its class, as a real one's is.
function keysOn() {
  const window = { document: {} };
  vm.runInNewContext(source('ui/data/keys.js'), { window });
  class Node {
    #html = ''; writes = [];
    get innerHTML() { return this.#html; }
    set innerHTML(v) { this.#html = String(v); this.writes.push(['html', this.#html]); }
    get textContent() { return this.#html.replace(/<[^>]*>/g, ''); }
    set textContent(v) { this.#html = String(v); this.writes.push(['text', this.#html]); }
    get firstElementChild() { return /<\w/.test(this.#html) ? {} : null; }
  }
  return { keys: window.OfficeKitKeys, Node };
}

test('a write to the status line that changes nothing is dropped; a change, and words that come back, are written', () => {
  const { keys, Node } = keysOn();
  const line = new Node();
  assert.equal(keys.quiet(line), true);
  line.innerHTML = '<svg></svg>Merged 2 files';
  line.innerHTML = '<svg></svg>Merged 2 files';
  line.innerHTML = '<svg></svg>Merged 2 files';
  assert.deepEqual(line.writes, [['html', '<svg></svg>Merged 2 files']], 'the same markup is written once');
  assert.equal(line.innerHTML, '<svg></svg>Merged 2 files', 'and still read back');
  line.textContent = 'Checking…';
  line.textContent = 'Checking…';
  assert.deepEqual(line.writes.slice(1), [['text', 'Checking…']], 'the same words are written once');
  assert.equal(line.textContent, 'Checking…');
  // The markup written before the words is written again when it comes back.
  line.innerHTML = '<svg></svg>Merged 2 files';
  assert.equal(line.writes.length, 3);
  // Plain words over markup that reads the same are still a change (the mark goes).
  line.textContent = 'Merged 2 files';
  assert.equal(line.writes.length, 4);
  // Emptied, then the same words: said again.
  line.textContent = '';
  line.textContent = '';
  line.textContent = 'Merged 2 files';
  assert.deepEqual(line.writes.slice(4), [['text', ''], ['text', 'Merged 2 files']]);
  line.innerHTML = '';
  line.innerHTML = '';
  assert.equal(line.writes.length, 7);
  assert.equal(keys.quiet(line), false, 'taken on once');
  // An element that keeps its content some other way is left alone.
  assert.equal(keys.quiet({ innerHTML: '' }), false);
});

test('the window’s own status line is the one taken on when the keys start', () => {
  const { keys, Node } = keysOn();
  const line = new Node(), asked = [];
  const document = { body: { querySelectorAll: () => [], matches: () => false }, documentElement: { addEventListener() {} },
    getElementById: id => { asked.push(id); return id === 'status' ? line : null; } };
  const window = { MutationObserver: class { observe() {} } };
  vm.runInNewContext(source('ui/data/keys.js'), { window: Object.assign(window, { document: {} }) });
  assert.equal(window.OfficeKitKeys.start(document), true);
  assert.ok(asked.includes('status'));
  line.textContent = 'Checking…'; line.textContent = 'Checking…';
  assert.deepEqual(line.writes, [['text', 'Checking…']]);
  assert.equal(typeof keys.quiet, 'function');
});

/* ── closing ⌘K never leaves the focus in its hidden field (seen while porting the shortcuts test: the window's keys
   stopped answering after Esc) ── */

test('⌘K closed before its field took the focus does not take it afterwards; left open, it does', async () => {
  const app = await open();
  const at = () => app.focused.filter(k => k === '#pin').length;
  app.run('openPal()');
  assert.equal(app.el('#pal').classList.contains('on'), true);
  assert.equal(at(), 0, 'the field is focused a moment after the panel opens');
  app.run('closePal()'); // Esc, at once
  app.runTimers(100); await app.tick();
  assert.equal(at(), 0, 'the closed panel’s field is not given the focus');
  app.run('openPal()');
  app.runTimers(100); await app.tick();
  assert.equal(at(), 1, 'an open panel’s field is');
  // Opened twice running (⌘K, then a key typed on Tools): one focus, not two.
  app.run('closePal()'); app.run('openPal()'); app.run('openPal()');
  app.runTimers(100); await app.tick();
  assert.equal(at(), 2);
});

test('closing ⌘K gives the focus back to what had it, or lets go of the field when that is gone', async () => {
  const app = await open();
  const doc = app.page.document, pin = app.el('#pin');
  let blurred = 0; pin.__state.blur = () => { blurred++; doc.activeElement = doc.body; }; // the stand-in's own blur does nothing
  const opener = { id: 'search', isConnected: true, focused: 0, getClientRects: () => [{}], focus() { this.focused++; doc.activeElement = this; } };
  doc.activeElement = opener;
  app.run('openPal()'); app.runTimers(100); await app.tick();
  doc.activeElement = pin; // the field has the focus while the panel is open
  app.run('closePal()');
  assert.equal(opener.focused, 1, 'back to the control that had the focus');
  assert.equal(blurred, 0);
  // What had the focus is no longer on the page (the page was drawn again, or another page opened).
  doc.activeElement = opener;
  app.run('openPal()'); app.runTimers(100); await app.tick();
  doc.activeElement = pin; opener.isConnected = false;
  app.run('closePal()');
  assert.equal(opener.focused, 1);
  assert.equal(blurred, 1, 'the hidden field lets go of the focus');
  // Nothing had the focus: the same.
  doc.activeElement = doc.body;
  app.run('openPal()'); app.runTimers(100); await app.tick();
  doc.activeElement = pin;
  app.run('closePal()');
  assert.equal(blurred, 2);
  // A close while the focus is elsewhere (a tool opening closes the panel as a matter of course) moves nothing.
  doc.activeElement = opener; opener.isConnected = true;
  app.run('closePal()');
  assert.equal(opener.focused, 1);
  assert.equal(blurred, 2);
});

/* ── the ⌘K field shows it has the focus (legacy focus-consistency.spec "search fields focus their single outer
   border without an inner ring or layout shift") ── */

test('the stylesheet colors the edge of the ⌘K field’s box while the field has the focus, and gives the field no ring', () => {
  const css = source('ui/proto/base.css');
  assert.match(css, /\.pal \.in\{[^}]*border-bottom:1px solid var\(--line\)/, 'the box has one edge');
  assert.match(css, /\.pal \.in:focus-within\{border-bottom-color:var\(--accent\)\}/, 'which takes the focus color');
  assert.match(css, /\.pal input\{[^}]*outline:0/, 'and the field keeps no ring of its own');
  // Nothing later in the look takes the edge away.
  assert.doesNotMatch(source('ui/look/look.css'), /\.pal \.in[^{]*\{[^}]*border(-bottom)?:(0|none)/);
});

/* ── a setting opened from search takes the keyboard focus (legacy general-settings.spec "opening Settings at a row
   scrolls to it, highlights it and focuses its control"). Which control takes it is ui-tests/gaps-keyboard.spec.mjs. ── */

test('a setting opened by its id is given the focus: with no control of its own to press, the row takes it and stays out of the Tab order', async () => {
  const { page, app, el } = startRendered(js, ['st', 'setLic', 'renderSettings', 'OfficeKitSettingsIndex']);
  await renderedTick();
  let drawn = [];
  page.document.querySelectorAll = sel => {
    if (/\.srow/.test(sel)) { drawn = settingsRows(el('#v-settings').innerHTML); return drawn.filter(r => r.kind === 'row'); }
    return /\.scard > h2/.test(sel) ? drawn.filter(r => r.kind === 'head') : [];
  };
  app.setLic('active', true);
  for (const id of ['permissions.microphone', 'storage.frequency', 'launcher.shortcut']) {
    const entry = app.OfficeKitSettingsIndex.settings.find(e => e.id === id);
    app.renderSettings(entry.category); app.st.view = 'settings';
    await renderedTick();
    drawn = [];
    assert.equal(page.OfficeKitSettingsOpen(id), true, id);
    await renderedTick(); await renderedTick();
    const hit = drawn.filter(r => r.scrolled);
    assert.equal(hit.length, 1, id);
    // The stand-in's rows hold no controls, so each is the row "with nothing to press".
    assert.equal(hit[0].focused, 1, `${id}: the row is focused`);
    assert.equal(hit[0].attrs.tabindex, '-1', `${id}: focusable by the app, not a Tab stop`);
    assert.equal(drawn.filter(r => r.focused).length, 1, 'and no other row');
  }
});

/* ── the arrow keys move between the app tabs of Settings › AI agents (legacy agent-settings.spec "MCP tabs show a
   copy-ready config…": ArrowRight on a tab chose the next one) ── */

test('Right and Left arrow on an app tab of AI agents choose the tab beside it; other keys and chords leave the choice alone', async () => {
  const app = await open({ native: { agent_helper_status: { available: true, path: '/Applications/OfficeKit.app/x' }, agent_skill_status: { targets: [] },
    agent_settings_read: { settings: { version: 1, tools: ['pdf'] }, defaults: { allowed_dirs: ['/d'], output_dir: '/o' } } } });
  app.run("st.sset='agents'; navTo('settings')"); await app.settle(); await app.settle();
  assert.match(app.el('#v-settings').innerHTML, /<button role="tab" aria-selected="true" data-mcp="Claude Code">/);
  const tab = name => app.target(`button[data-mcp="${name}"]`, '#v-settings');
  // The stand-in finds a tab by a name without a space; a click on the one found is a click on that tab.
  for (const name of ['Cursor', 'Codex']) app.el(`#v-settings [data-mcp="${name}"]`).__state.click = () => send(app, 'click', tab(name));
  app.run("AGENTS.tab='Cursor'");
  const right = press(app, tab('Cursor'), { key: 'ArrowRight' });
  assert.equal(app.run('AGENTS.tab'), 'Codex', 'Right: the next tab');
  assert.equal(right.defaultPrevented, true);
  assert.ok(app.focused.includes('#v-settings [data-mcp="Codex"]'), 'which takes the focus');
  press(app, tab('Codex'), { key: 'ArrowLeft' });
  assert.equal(app.run('AGENTS.tab'), 'Cursor', 'Left: the one before');
  for (const init of [{ key: 'ArrowRight', metaKey: true }, { key: 'ArrowRight', altKey: true }, { key: 'ArrowLeft', ctrlKey: true }, { key: 'ArrowDown' }, { key: 'a' }]) press(app, tab('Cursor'), init);
  assert.equal(app.run('AGENTS.tab'), 'Cursor');
  // The same keys anywhere else in Settings are not taken.
  const elsewhere = press(app, app.target('div.srow[data-sk="ag.group"]', '#v-settings'), { key: 'ArrowRight' });
  assert.equal(elsewhere.defaultPrevented, false);
  assert.equal(app.run('AGENTS.tab'), 'Cursor');
});

/* ── Tools remembers Grid or List and the open group over a restart (legacy tools-page.spec "… and the choice is
   remembered", twice; 1.0.190 kept them in officekit.tools.view and officekit.tools.chip) ── */

const VIEW = 'officekit.tools.view', GROUP = 'officekit.tools.chip';
test('choosing List or a group on Tools is kept on this Mac; Grid, the default, keeps nothing', async () => {
  const app = await open();
  app.run("navTo('tools')"); await app.settle();
  assert.equal(app.stored.has(VIEW), false, 'nothing is kept before a choice');
  assert.equal(app.stored.has(GROUP), false);
  send(app, 'click', app.target('button[data-ok-view="List"]', '#wall'));
  assert.equal(app.run('st.tview'), 'List');
  assert.equal(app.stored.get(VIEW), 'list');
  app.run("openCat('Money & numbers')");
  assert.equal(app.stored.get(GROUP), 'Money & numbers');
  app.run("openCat('PDF')");
  assert.equal(app.stored.get(GROUP), 'PDF');
  send(app, 'click', app.target('button[data-ok-view="Grid"]', '#wall'));
  assert.equal(app.stored.has(VIEW), false, 'Grid is the default: the key goes, as 1.0.190 removed it');
  assert.equal(app.stored.get(GROUP), 'PDF', 'the group stays');
});

test('after a restart Tools opens in the layout and on the group that were kept; an unknown layout or group is not followed', async () => {
  const app = await open({ stored: { [VIEW]: 'list', [GROUP]: 'Money & numbers' } });
  assert.equal(app.run('st.tview'), 'List');
  assert.equal(app.run('st.cat'), 'Money & numbers');
  app.run("navTo('tools')"); await app.settle();
  const wall = app.el('#wall').innerHTML;
  assert.match(wall, /<h1>Money &amp; numbers<\/h1>/);
  assert.match(wall, /data-ok-view="List" aria-pressed="true"/);
  assert.match(wall, /class="nl-jobs list"/);
  assert.match(wall, /data-tool="loan_emi"/);
  assert.doesNotMatch(wall, /data-tool="pdf_merge"/);
  // What 1.0.190 may have left: one of its own category names, its Favorites chip, or a value nobody wrote.
  for (const [view, group] of [['gallery', 'Calculators'], ['<b>', '★ Favorites'], ['LIST', '']]) {
    const old = await open({ stored: { [VIEW]: view, [GROUP]: group } });
    assert.notEqual(old.run('st.tview'), 'List', view);
    old.run("navTo('tools')"); await old.settle();
    const drawn = old.el('#wall').innerHTML;
    assert.match(drawn, /data-ok-view="Grid" aria-pressed="true"/, view);
    assert.match(drawn, /<h1>(PDF|Money &amp; numbers)<\/h1>/, `${group}: a group this build has`);
    assert.doesNotMatch(drawn, /★ Favorites|<h1>Calculators/);
    assert.deepEqual(old.thrown, []);
  }
});

/* ── first-run setup is updated in place while it is polled (legacy first-run-setup.spec "the model list keeps its
   scroll position and focus while the download is polled"). The focus and the scroll are ui-tests/gaps-keyboard.spec.mjs;
   here: which writes a poll makes. ── */

test('setup drawn again at the step that is up writes nothing when nothing changed, and only the progress while a model downloads', async () => {
  const app = await open();
  app.run("PG.model.state='downloading'; PG.model.pct=10; setup(3)");
  const dialog = app.el('#setup');
  const whole = dialog.innerHTML;
  assert.match(whole, /^<div class="body">[\s\S]*<div class="foot">[\s\S]*Finish<\/button><\/div>$/);
  assert.match(whole, /aria-valuenow="10"/);
  // The dialog's two halves and the nodes a download paints into, as the page would find them.
  const writes = [], part = name => { const el = app.el(`#setup .${name}`); let html = ''; Object.defineProperty(el.__state, 'innerHTML', { get: () => html, set: v => { html = v; writes.push(name); }, configurable: true }); return el; };
  const body = part('body'); part('foot');
  let all = 0; Object.defineProperty(dialog.__state, 'innerHTML', { get: () => whole, set: () => { all++; }, configurable: true });
  app.run('setup(3)');
  app.run("PG.model.pct=35; setup(3)");
  assert.equal(all, 0, 'the dialog is not written again as a whole');
  assert.deepEqual(writes, [], 'and neither half is: progress alone is painted into the nodes that are there');
  // A change of state is drawn: the download ends, so the bar goes and the half that held it is written. The other
  // half (Finish, as before) is left alone.
  app.run("PG.model.state='ready'; setup(3)");
  assert.deepEqual(writes, ['body']);
  assert.doesNotMatch(body.innerHTML, /progressbar/);
  assert.match(body.innerHTML, /Model ready/);
  // Another step, or the dialog opened again, is drawn whole.
  app.run('setup(2)');
  assert.equal(all, 1);
});

/* ── Clipboard › Skip these apps lists the installed apps to tick (legacy global-desktop-settings.spec "skipped apps
   save as they are chosen and the bundle-id box stays in step"; 1.0.190 renderSkipApps/toggleSkipApp) ── */

const SKIP_API = '/api/clipboard/global-settings';
async function clipboardPane(skip, apps) {
  const state = { skip };
  const app = await open({ native: { list_installed_apps: apps, global_desktop_status: { available: true, settings: { enabled: true, shortcuts: {} }, registrationFailures: [] } },
    routes: { [SKIP_API]: () => ({ settings: { capture_enabled: true, capture_pause: 'off', panel_default_filter: 'text', skip_bundle_ids: state.skip, retention_clips: 500, retention_days: 30 } }),
      '/api/clipboard/history': { clips: [], total: 0 }, '/api/clipboard/snippets': { snippets: [] } } });
  app.run("st.sset='clipboard'; PS.open.apps=true; navTo('settings')");
  for (let i = 0; i < 4; i++) await app.settle();
  const html = () => app.el('#v-settings').innerHTML;
  const rows = () => [...html().matchAll(/<div class="checkrow" role="checkbox" tabindex="0" data-sk="py\.skip\.app" data-v="([^"]*)" aria-checked="(true|false)" aria-label="([^"]*)"( hidden)?>/g)].map(m => ({ id: m[1], on: m[2] === 'true', label: m[3], hidden: !!m[4] }));
  return { app, state, html, rows, saves: () => app.requests.filter(p => p === SKIP_API).length };
}

test('Skip these apps draws the installed apps to tick: the skipped ones first, then by name; a bad bundle id is not offered and a name is text', async () => {
  const { html, rows } = await clipboardPane(['COM.Apple.Safari'], [{ name: 'Terminal', bundleId: 'com.apple.Terminal' }, { name: 'Safari', bundleId: 'com.apple.Safari' },
    { name: 'Broken', bundleId: 'not a bundle id' }, { name: 'Nameless' }, null, { name: '<b onclick="x()">Odd</b> & "co"', bundleId: 'com.example.odd' }]);
  assert.deepEqual(rows(), [
    { id: 'com.apple.Safari', on: true, label: 'Skip Safari', hidden: false }, // skipped under another case of its id, as the store may hold it
    { id: 'com.example.odd', on: false, label: 'Skip &lt;b onclick=&quot;x()&quot;&gt;Odd&lt;/b&gt; &amp; &quot;co&quot;', hidden: false },
    { id: 'com.apple.Terminal', on: false, label: 'Skip Terminal', hidden: false }]);
  assert.doesNotMatch(html(), /<b onclick|Broken|Nameless/);
  assert.match(html(), /<input class="ptext" type="search" maxlength="64" placeholder="Search installed apps" aria-label="Search installed apps" data-skq value=""/);
  assert.match(html(), /<p class="snote" data-skn hidden>No installed app matches\.<\/p>/);
  // The bundle-id way stays under it, showing the same list.
  assert.match(html(), /data-sk="py\.skip\.rm" data-v="COM\.Apple\.Safari"/);
  assert.match(html(), /data-sk="py\.skip\.open">Add an app…<\/a>/);
});

test('a tick on an installed app saves the list at once and is drawn from what the store answers; the 65th app is refused before anything is sent', async () => {
  const { app, state, rows, saves } = await clipboardPane(['com.apple.Safari'], [{ name: 'Terminal', bundleId: 'com.apple.Terminal' }, { name: 'Safari', bundleId: 'com.apple.Safari' }]);
  const before = saves();
  state.skip = ['com.apple.Safari', 'com.apple.Terminal']; // what the store holds after the save
  send(app, 'click', app.target('div.checkrow[data-sk="py.skip.app"][data-v="com.apple.Terminal"][aria-checked="false"]', '#v-settings'));
  for (let i = 0; i < 3; i++) await app.settle();
  assert.equal(saves(), before + 1, 'one save');
  assert.deepEqual(rows().map(r => [r.id, r.on]), [['com.apple.Safari', true], ['com.apple.Terminal', true]]);

  const full = await clipboardPane(Array.from({ length: 64 }, (_, i) => `com.example.app${i}`), [{ name: 'Terminal', bundleId: 'com.apple.Terminal' }]);
  const sent = full.saves();
  send(full.app, 'click', full.app.target('div.checkrow[data-sk="py.skip.app"][data-v="com.apple.Terminal"][aria-checked="false"]', '#v-settings'));
  for (let i = 0; i < 3; i++) await full.app.settle();
  assert.equal(full.saves(), sent, 'nothing is sent');
  assert.equal(full.rows()[0].on, false, 'and the row stays unticked (the words shown are ui-tests/gaps-keyboard.spec.mjs)');
});

test('when the installed apps cannot be listed the pane says so, offers no search and keeps the bundle-id way', async () => {
  const failed = await clipboardPane([], { __throw: 'no' });
  assert.match(failed.html(), /<p class="snote" data-skn>Installed apps could not be listed\. Use “Add an app…” below\.<\/p>/);
  assert.doesNotMatch(failed.html(), /data-skq|py\.skip\.app/);
  assert.match(failed.html(), /data-sk="py\.skip\.open"/);
});

/* ── a Tools tile that opens Settings says so (legacy general-settings.spec "the tool catalogue labels Mac
   features…": "Mac feature · opens in Settings") ── */

test('the tile of a tool that opens a Settings page reads "Mac feature · opens in Settings"; a tool with a page of its own keeps its description', async () => {
  const app = await open({ routes: { '/api/tools/search': { tools: [...CATALOGUE.tools, { id: 'global_launcher', name: 'Launcher', category: 'Developer Tools', desc: 'Find apps and tools' }] } } });
  app.run("navTo('tools')"); await app.settle();
  // The line under the tile's name, in whichever group of Tools the tile stands.
  const tile = id => { for (const group of app.run('catGroups()')) { app.run(`openCat(${JSON.stringify(group)})`);
    const m = new RegExp(`<button class="tl nl-tc" data-tool="${id}">[\\s\\S]*?<span class="nm"><b>[\\s\\S]*?</b><span>([^<]*)</span>`).exec(app.el('#wall').innerHTML); if (m) return m[1]; } return null; };
  assert.equal(tile('global_launcher'), 'Mac feature · opens in Settings');
  assert.notEqual(tile('loan_emi'), 'Mac feature · opens in Settings');
  assert.ok(tile('loan_emi'));
  // It is said of exactly the tools whose press goes to Settings.
  const says = app.run("Object.keys(BYID).filter(id=>toolCard(id).includes('opens in Settings'))");
  const goes = app.run("Object.keys(BYID).filter(id=>{ const s=SPECS[id]; if(!s||!s.custom||!BESPOKE[s.custom]) return false; const was=renderSettings; let went=false; renderSettings=()=>{ went=true; }; try{ if(BESPOKE[s.custom].length===0) BESPOKE[s.custom](); }catch(_){ } renderSettings=was; return went; })");
  assert.deepEqual([...says], [...goes]);
  assert.deepEqual([...says], ['global_launcher']);
});

/* ── date and time fields show the keyboard focus (legacy focus-consistency.spec) ── */

test('the stylesheet gives a focused date or time field the ring of the fields beside it, without waiting for :focus-visible', () => {
  const css = source('ui/look/look.css');
  const ring = /\.pl-in:focus-visible\{([^}]*)\}/.exec(css), dated = /\.pl-in:is\(\[type=date\],\[type=time\]\):focus\{([^}]*)\}/.exec(css);
  assert.ok(ring && dated, 'both rules are there');
  assert.equal(dated[1], ring[1], 'the same ring');
  assert.match(dated[1], /outline:2px solid var\(--accent\)/);
});
