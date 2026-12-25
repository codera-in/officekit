// Applications, Startup items and Security check (approved mock storage-cleanup, frames 5–7; decisions in DESIGN_SYSTEM.md):
// response validation, the selection and plan rules, the removal flow and the security summary, on the 1.0.190 files
// the redesigned app still runs whole (OfficeKitAppsCode, OfficeKitSysCode in scripts/build-app-ui.mjs). Their pages are
// drawn by ui/wire/storage.js and ui/wire/system-tools.js now: what those draw, the startup switch and each screen's
// counted buttons are in tests/app-storage-parity.test.mjs and tests/app-system-parity.test.mjs.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { FakeDocument } from './helpers/fake-dom.mjs';

const read = path => fs.readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const bundle = read('dist-ui/assets/officekit-app.js');
const shared = read('assets/officekit-system-tools.js');
const sources = {
  applications: read('assets/officekit-applications.js'),
  startup: read('assets/officekit-startup.js'),
  security: read('assets/officekit-security.js'),
  files: read('assets/officekit-files.js'),
};
const plain = value => JSON.parse(JSON.stringify(value));
const clone = value => structuredClone(value);
const settle = async (rounds = 20) => { for (let index = 0; index < rounds; index += 1) await new Promise(resolve => setImmediate(resolve)); };

function load(modules, { native = {}, api = {}, desktop = true } = {}) {
  const document = new FakeDocument();
  const workspace = document.createElement('section'); workspace.id = 'tab-workspace';
  const title = document.createElement('h1'); title.id = 'direct-file-title';
  const description = document.createElement('p'); description.id = 'direct-file-description';
  workspace.append(title, description); document.body.append(workspace);
  const invokes = [], requests = [], statuses = [];
  const invoke = async (command, args) => {
    invokes.push({ command, args: args === undefined ? undefined : plain(args) });
    const handler = native[command];
    if (!handler) throw 'Unknown command';
    return handler(args);
  };
  const context = {
    document, Intl, Date, Set, Map, Promise, JSON, Math, Number, Object, Array, String, console,
    setTimeout: fn => { setImmediate(fn); return 0; }, clearTimeout() {},
    officekitApiUrl: path => path,
    tauriInvoke: () => invoke,
    fetch: async (path, options = {}) => {
      requests.push({ path, method: options.method || 'GET', body: options.body ? JSON.parse(options.body) : null });
      const handler = api[`${options.method || 'GET'} ${path}`];
      const [status, body] = handler ? await handler(options) : [404, { detail: 'Not found.' }];
      return { ok: status < 400, status, json: async () => body };
    },
  };
  context.window = context;
  if (desktop) context.__TAURI__ = { core: { invoke } };
  vm.createContext(context);
  vm.runInContext(shared, context);
  for (const name of modules) vm.runInContext(sources[name], context);
  // As in the bundle (OfficeKitAppsCode): the page drawing and the status line go to the new window, the flows stay.
  if (modules.includes('applications')) {
    context.__status = (text, error) => statuses.push([text, error === true]);
    vm.runInContext('officekitAppsRender=()=>{};officekitAppsProgress=()=>{};officekitSysStatus=(node,text,error=false)=>__status(text,error);', context);
  }
  return { context, document, workspace, invokes, requests, statuses, get: expression => vm.runInContext(expression, context) };
}

/* ---- Fixtures ---- */
const hex = (seed, length = 24) => seed.repeat(length).slice(0, length);
const leftover = (seed, size, kind = 'Caches') => ({ id: hex(seed), path: `/Users/demo/Library/${kind}/com.example.${seed}`, kind, sizeBytes: size });
function app(seed, name, extra = {}) {
  const leftovers = extra.leftovers ?? [];
  const appBytes = extra.appBytes ?? 1000;
  const leftoverBytes = leftovers.reduce((sum, item) => sum + item.sizeBytes, 0);
  const reason = extra.reason ?? '';
  return { id: hex(seed), name, bundleId: `com.example.${name.toLowerCase().replace(/\W/g, '')}`, version: '1.0', path: `/Applications/${name}.app`,
    sizeBytes: appBytes + leftoverBytes, appBytes, leftoverBytes, lastUsedAt: extra.lastUsedAt ?? Date.now() / 1000 - 86400 * 200,
    source: extra.source ?? 'other', apple: extra.apple ?? false, running: extra.running ?? false, removable: reason === '', reason,
    uninstaller: extra.uninstaller ?? false, leftovers };
}
function report() {
  const apps = [
    app('a', 'Xcode', { appBytes: 11_200_000_000, source: 'app-store', leftovers: [leftover('b', 1_200_000_000, 'Application Support')] }),
    app('c', 'Adobe Photoshop 2025', { appBytes: 5_100_000_000, uninstaller: true, reason: 'Use its own uninstaller', lastUsedAt: Date.now() / 1000 - 86400 * 3 }),
    app('d', 'zoom.us', { appBytes: 400_000_000, leftovers: [leftover('e', 10_000_000)], lastUsedAt: Date.now() / 1000 - 86400 * 400 }),
    app('f', 'Safari', { apple: true, reason: 'Part of macOS', appBytes: 0 }),
    app('9', 'Slack', { running: true, reason: 'Quit it first', appBytes: 300_000_000 }),
  ];
  const orphans = [{ id: hex('8'), bundleId: 'com.bohemiancoding.sketch3', sizeBytes: 3_000_000_000, items: [leftover('7', 3_000_000_000)] },
    { id: hex('6'), bundleId: 'com.docker.docker', sizeBytes: 400_000_000, items: [leftover('5', 400_000_000, 'Containers')] }];
  return { apps, orphans, totalBytes: apps.reduce((sum, item) => sum + item.sizeBytes, 0), orphanBytes: orphans.reduce((sum, item) => sum + item.sizeBytes, 0), spotlight: true };
}
const scanStatus = (extra = {}) => ({ id: '3f2b6c1e-1111-4222-8333-944455556666', state: 'ready', report: report(), error: null, startedAt: Date.now() / 1000 - 5, checkedAt: Date.now() / 1000, ...extra });
const startupItem = (seed, name, extra = {}) => ({ id: hex(seed, 32), label: `com.example.${seed}`, name, publisher: 'Example Inc.', scope: 'user', enabled: true, loaded: true, broken: false, switchable: true, program: `/Applications/${name}.app/Contents/MacOS/helper`, ...extra });
const startupList = () => ({ items: [startupItem('a', 'Google Updater'), startupItem('b', 'Zoom updater'), startupItem('c', 'com.example.helper', { broken: true, publisher: null, program: null }),
  startupItem('d', 'Adobe Creative Cloud', { scope: 'all' }), startupItem('e', 'Microsoft AutoUpdate', { scope: 'all', enabled: false, publisher: null })], checkedAt: Date.now() / 1000 });
const securityItems = () => [
  { id: 'firewall', state: 'off', detail: 'Incoming connections aren’t filtered.', version: null },
  { id: 'filevault', state: 'on', detail: 'The startup disk is encrypted.', version: null },
  { id: 'gatekeeper', state: 'on', detail: 'Only apps from trusted developers open without a warning.', version: null },
  { id: 'sip', state: 'on', detail: 'Protected system files can’t be changed.', version: null },
  { id: 'xprotect', state: 'current', detail: 'Malware definitions 5293, updated 3 days ago.', version: '5293' },
  { id: 'auto-security-updates', state: 'on', detail: 'Security responses and system files install automatically.', version: null },
];
const securityStatus = (items = securityItems()) => ({ checkedAt: Date.now() / 1000, items, onCount: items.filter(item => ['on', 'current'].includes(item.state)).length, attentionCount: items.filter(item => ['off', 'outdated'].includes(item.state)).length });

/* ---- Validation ---- */
test('Applications accepts the scan status and rejects extra or missing keys, wrong types and inconsistent sizes', () => {
  const { context } = load(['applications']);
  assert.equal(context.officekitAppsValidateStatus(scanStatus()).state, 'ready');
  assert.equal(context.officekitAppsValidateStatus(scanStatus({ state: 'running', report: null, checkedAt: null })).report, null);
  const bad = [];
  let value = scanStatus(); value.path = '/Users/demo'; bad.push(value);
  value = scanStatus(); delete value.error; bad.push(value);
  value = scanStatus(); value.report.apps[0].command = ['rm', '-rf']; bad.push(value);
  value = scanStatus(); delete value.report.apps[0].reason; bad.push(value);
  value = scanStatus(); value.report.apps[0].sizeBytes = '12'; bad.push(value);
  value = scanStatus(); value.report.apps[0].sizeBytes += 1; bad.push(value);
  value = scanStatus(); value.report.apps[3].removable = true; bad.push(value);
  value = scanStatus(); value.report.apps[1].removable = true; value.report.apps[1].reason = ''; bad.push(value);
  value = scanStatus(); value.report.apps[0].leftovers[0].id = 'not-hex'; bad.push(value);
  value = scanStatus(); value.report.apps[0].source = 'web'; bad.push(value);
  value = scanStatus(); value.report.totalBytes += 1; bad.push(value);
  value = scanStatus(); value.report.apps.push(clone(value.report.apps[0])); bad.push(value);
  value = scanStatus(); value.report.spotlight = false; bad.push(value);
  value = scanStatus(); value.report.orphans[0].sizeBytes = 1; bad.push(value);
  value = scanStatus({ report: null }); bad.push(value);
  value = scanStatus({ state: 'done' }); bad.push(value);
  for (const entry of bad) assert.throws(() => context.officekitAppsValidateStatus(entry), /unexpected answer/);
});

test('the removal plan and its outcome must match the selection exactly', () => {
  const { context } = load(['applications']);
  const plan = { id: 'plan-1', expiresAt: Date.now() / 1000 + 300, apps: [{ id: hex('a'), name: 'Xcode', sizeBytes: 10 }], orphanIds: [hex('8')], estimatedBytes: 20 };
  assert.equal(context.officekitAppsValidatePlan(plan, [hex('a')], [hex('8')]), plan);
  assert.throws(() => context.officekitAppsValidatePlan(plan, [hex('d')], [hex('8')]), /unexpected/);
  assert.throws(() => context.officekitAppsValidatePlan(plan, [hex('a')], []), /unexpected/);
  assert.throws(() => context.officekitAppsValidatePlan({ ...plan, expiresAt: 1 }, [hex('a')], [hex('8')]), /unexpected/);
  assert.throws(() => context.officekitAppsValidatePlan({ ...plan, extra: true }, [hex('a')], [hex('8')]), /unexpected/);
  const result = { id: 'plan-1', items: [{ id: hex('a'), path: '/Applications/Xcode.app', status: 'moved', sizeBytes: 10, message: 'Moved to Trash.', reason: '' }], movedBytes: 10 };
  assert.equal(context.officekitAppsValidateOutcome(result, plan), result);
  assert.throws(() => context.officekitAppsValidateOutcome({ ...result, id: 'other' }, plan), /unexpected/);
  assert.throws(() => context.officekitAppsValidateOutcome({ ...result, items: [] }, plan), /unexpected/, 'every planned app has an outcome');
  assert.throws(() => context.officekitAppsValidateOutcome({ ...result, movedBytes: 11 }, plan), /unexpected/);
  assert.throws(() => context.officekitAppsValidateOutcome({ ...result, items: [{ ...result.items[0], status: 'deleted' }] }, plan), /unexpected/);
  // Every item says why it stayed, from the engine's fixed list; one that moved has no reason.
  const stayed = { ...result, items: [{ ...result.items[0], status: 'skipped', sizeBytes: 0, reason: 'running' }], movedBytes: 0 };
  assert.equal(context.officekitAppsValidateOutcome(stayed, plan), stayed);
  assert.throws(() => context.officekitAppsValidateOutcome({ ...result, items: [{ ...result.items[0], reason: 'running' }] }, plan), /unexpected/, 'moved, yet a reason to stay');
  assert.throws(() => context.officekitAppsValidateOutcome({ ...stayed, items: [{ ...stayed.items[0], reason: '' }] }, plan), /unexpected/, 'stayed with no reason');
  assert.throws(() => context.officekitAppsValidateOutcome({ ...stayed, items: [{ ...stayed.items[0], reason: 'rm -rf' }] }, plan), /unexpected/);
  const { reason, ...old } = result.items[0];
  assert.throws(() => context.officekitAppsValidateOutcome({ ...result, items: [old] }, plan), /unexpected/, 'an item without its reason is refused');
});

test('Startup items accepts the list and rejects extra keys, bad ids, wrong types and duplicates', () => {
  const { context } = load(['startup']);
  assert.equal(context.officekitStartupValidateList(startupList()).items.length, 5);
  const bad = [];
  let value = startupList(); value.items[0].command = 'launchctl'; bad.push(value);
  value = startupList(); delete value.items[0].program; bad.push(value);
  value = startupList(); value.items[0].id = 'abc'; bad.push(value);
  value = startupList(); value.items[0].enabled = 'yes'; bad.push(value);
  value = startupList(); value.items[0].scope = 'system'; bad.push(value);
  value = startupList(); value.items[1].id = value.items[0].id; bad.push(value);
  value = startupList(); delete value.checkedAt; bad.push(value);
  value = startupList(); value.extra = 1; bad.push(value);
  for (const entry of bad) assert.throws(() => context.officekitStartupValidateList(entry), /unexpected answer/);
});

test('Security check accepts six readings in order and rejects extra keys, wrong order and counts that do not add up', () => {
  const { context } = load(['security']);
  assert.equal(context.officekitSecurityValidate(securityStatus()).onCount, 5);
  const bad = [];
  let value = securityStatus(); value.items[0].pane = 'x'; bad.push(value);
  value = securityStatus(); delete value.items[0].version; bad.push(value);
  value = securityStatus(); value.items.reverse(); bad.push(value);
  value = securityStatus(); value.items.pop(); bad.push(value);
  value = securityStatus(); value.items[0].state = 'disabled'; bad.push(value);
  value = securityStatus(); value.onCount = 6; bad.push(value);
  value = securityStatus(); value.attentionCount = 0; bad.push(value);
  value = securityStatus(); value.items[1].detail = 'x'.repeat(201); bad.push(value);
  value = securityStatus(); value.extra = true; bad.push(value);
  for (const entry of bad) assert.throws(() => context.officekitSecurityValidate(entry), /unexpected answer/);
});

test('API errors show the route’s fixed message, or fixed copy when it has none', async () => {
  const { context } = load([], { api: { 'GET /api/startup-items': () => [409, { detail: 'macOS did not allow this change.' }], 'GET /api/security-status': () => [500, { detail: [{ loc: 'x' }] }] } });
  await assert.rejects(context.officekitSysRequest('/api/startup-items'), /macOS did not allow this change\./);
  await assert.rejects(context.officekitSysRequest('/api/security-status'), /The request failed\. Try again\./);
  assert.equal(context.officekitSysMessage('Choose the items again.', 'fallback'), 'Choose the items again.');
  assert.equal(context.officekitSysMessage({}, 'fallback'), 'fallback');
});

/* ---- Applications rules ---- */
test('apps that are Apple’s, running, not writable or have their own uninstaller cannot be selected', () => {
  const { context, get } = load(['applications']);
  const state = get('officekitApps');
  state.report = report(); state.selected = new Set();
  const [xcode, photoshop, zoom, safari, slack] = state.report.apps;
  assert.equal(context.officekitAppsSelectable(xcode), true);
  for (const blocked of [photoshop, safari, slack]) {
    assert.equal(context.officekitAppsSelectable(blocked), false, blocked.name);
    assert.equal(context.officekitAppsToggle(blocked, true), false, blocked.name);
  }
  assert.equal(context.officekitAppsToggle(xcode, true), true);
  assert.equal(context.officekitAppsToggle(zoom, true), true);
  assert.deepEqual([...state.selected].sort(), [xcode.id, zoom.id].sort());
});

test('the primary label is “Move N apps to Trash” and the plan body carries opaque ids only', () => {
  const { context, get } = load(['applications']);
  const state = get('officekitApps');
  state.report = report(); state.selected = new Set(); state.orphans = new Set();
  const [xcode, , zoom] = state.report.apps;
  assert.equal(context.officekitAppsPrimaryLabel(context.officekitAppsSelection()), 'Move to Trash');
  assert.equal(context.officekitAppsStatusText(context.officekitAppsSelection()), 'Nothing selected');
  state.selected.add(xcode.id);
  assert.equal(context.officekitAppsPrimaryLabel(context.officekitAppsSelection()), 'Move 1 app to Trash');
  state.selected.add(zoom.id);
  const selection = context.officekitAppsSelection();
  assert.equal(context.officekitAppsPrimaryLabel(selection), 'Move 2 apps to Trash');
  assert.equal(context.officekitAppsStatusText(selection), `2 apps selected · ${context.officekitSysBytes(xcode.sizeBytes + zoom.sizeBytes)}`);
  assert.equal(context.officekitAppsStatusText(selection), '2 apps selected · 12.8 GB', 'the mock’s numbers');
  assert.deepEqual(plain(context.officekitAppsConfirmCopy(selection)), { title: 'Move Xcode and zoom.us to the Trash?', text: 'Their settings go too. You can put them back from Restore from Trash.' });
  assert.deepEqual(plain(context.officekitAppsConfirmCopy({ apps: [xcode], orphans: [] })), { title: 'Move Xcode to the Trash?', text: 'Its settings go too. You can put it back from Restore from Trash.' });
  state.orphans.add(state.report.orphans[0].id);
  const body = plain(context.officekitAppsPlanBody('scan-1', context.officekitAppsSelection()));
  assert.deepEqual(body, { scanId: 'scan-1', appIds: [xcode.id, zoom.id], orphanIds: [hex('8')] });
  assert.doesNotMatch(JSON.stringify(body), /\//, 'no path is ever sent');
  state.selected = new Set();
  assert.equal(context.officekitAppsPrimaryLabel(context.officekitAppsSelection()), 'Move leftovers to Trash');
});

test('Size, Last used and Name order the list', () => {
  const { context } = load(['applications']);
  const apps = report().apps;
  assert.deepEqual(context.officekitAppsSorted(apps, 'size').map(item => item.name).slice(0, 2), ['Xcode', 'Adobe Photoshop 2025']);
  assert.equal(context.officekitAppsSorted(apps, 'used')[0].name, 'zoom.us', 'the longest unused first');
  assert.deepEqual(context.officekitAppsSorted(apps, 'name').map(item => item.name), ['Adobe Photoshop 2025', 'Safari', 'Slack', 'Xcode', 'zoom.us']);
});

const planAnswer = options => {
  const body = JSON.parse(options.body);
  return [201, { id: 'plan-1', expiresAt: Date.now() / 1000 + 300, apps: report().apps.filter(item => body.appIds.includes(item.id)).map(item => ({ id: item.id, name: item.name, sizeBytes: item.sizeBytes })), orphanIds: body.orphanIds, estimatedBytes: 1 }];
};
const moved = (seed, path, sizeBytes, message = 'Moved to Trash.') => ({ id: hex(seed), path, status: 'moved', sizeBytes, message, reason: '' });
const stayed = (seed, path, reason, message) => ({ id: hex(seed), path, status: 'skipped', sizeBytes: 0, message, reason });

test('Applications: a check, two apps ticked, one plan of opaque ids, one apply, and only what moved leaves the list', async () => {
  const outcome = { id: 'plan-1', items: [
    moved('a', '/Applications/Xcode.app', 11_200_000_000), moved('b', '/Users/demo/Library/Application Support/com.example.b', 1_200_000_000),
    stayed('d', '/Applications/zoom.us.app', 'running', 'Quit zoom.us first.'), stayed('e', '/Users/demo/Library/Caches/com.example.e', 'kept', 'Kept because the app itself was not moved.')], movedBytes: 12_400_000_000 };
  const ui = load(['applications'], {
    native: { application_scan_start: () => scanStatus({ state: 'running', report: null, checkedAt: null }), application_removal_apply: () => outcome },
    api: { [`GET /api/application-scans/${scanStatus().id}`]: () => [200, scanStatus()], 'POST /api/application-removal-plans': planAnswer },
  });
  const state = ui.get('officekitApps');
  await ui.context.officekitAppsCheck(); await settle();
  assert.equal(ui.invokes[0].command, 'application_scan_start');
  assert.equal(state.view, 'results');
  assert.equal(state.report.apps.length, 5);
  assert.equal(state.selected.size, 0, 'nothing is ticked for you');
  const [xcode, photoshop, zoom, safari] = state.report.apps;
  for (const blocked of [photoshop, safari]) assert.equal(ui.context.officekitAppsToggle(blocked, true), false, blocked.name);
  ui.context.officekitAppsToggle(xcode, true); ui.context.officekitAppsToggle(zoom, true);
  assert.equal(ui.context.officekitAppsPrimaryLabel(ui.context.officekitAppsSelection()), 'Move 2 apps to Trash');
  assert.equal(ui.context.officekitAppsStatusText(ui.context.officekitAppsSelection()), '2 apps selected · 12.8 GB');
  await ui.context.officekitAppsMove(); await settle();
  const plans = ui.requests.filter(request => request.path === '/api/application-removal-plans');
  assert.equal(plans.length, 1);
  assert.deepEqual(plans[0].body, { scanId: scanStatus().id, appIds: [hex('a'), hex('d')], orphanIds: [] });
  assert.deepEqual(ui.invokes.filter(call => call.command === 'application_removal_apply'), [{ command: 'application_removal_apply', args: { planId: 'plan-1' } }]);
  assert.equal(state.view, 'done');
  assert.deepEqual(plain(ui.context.officekitAppsDoneTitle(state.done)), { tone: 'part', title: '1 of 2 apps moved to the Trash · 12.4 GB' });
  assert.deepEqual(plain(state.done.apps.map(row => [row.name, row.moved, row.text])), [['Xcode', true, 'Moved to the Trash with its leftovers'], ['zoom.us', false, 'Quit zoom.us first.']]);
  assert.deepEqual(state.report.apps.map(item => item.name).sort(), ['Adobe Photoshop 2025', 'Safari', 'Slack', 'zoom.us'], 'only what moved leaves the list');
});

test('Applications says why when the check cannot start, and needs the desktop app', async () => {
  const failing = load(['applications'], { native: { application_scan_start: () => { throw 'Another check is running.'; } } });
  await failing.context.officekitAppsCheck(); await settle();
  assert.deepEqual([failing.get('officekitApps').view, failing.get('officekitApps').message], ['message', 'Another check is running.']);
  const browser = load(['applications'], { desktop: false });
  await browser.context.officekitAppsCheck(); await settle();
  assert.deepEqual([browser.get('officekitApps').view, browser.get('officekitApps').message], ['message', 'Applications needs the OfficeKit desktop app.']);
  assert.equal(browser.invokes.length, 0);
});

/* ---- Security check ---- */
test('the security summary reads “5 of 6 protections are on. 1 needs attention.”', () => {
  const { context } = load(['security']);
  assert.deepEqual(plain(context.officekitSecuritySummary(securityItems())), { figure: '5 of 6', lead: 'protections are on.', note: '1 needs attention.', text: 'protections are on. 1 needs attention.', attention: 1 });
  const items = securityItems(); items[0].state = 'on'; items[4].state = 'outdated'; items[3].state = 'off'; items[5].state = 'unknown';
  assert.equal(context.officekitSecuritySummary(items).text, 'protections are on. 2 need attention. 1 couldn’t be read.');
  assert.equal(context.officekitSecuritySummary(items).figure, '3 of 6');
  const all = securityItems(); all[0].state = 'on';
  assert.equal(context.officekitSecuritySummary(all).text, 'protections are on.');
});

test('every item that can need attention maps to its documented Settings pane', () => {
  const { get } = load(['security']);
  assert.deepEqual(plain(get('officekitSecurityPanes')), { firewall: 'firewall', filevault: 'filevault', gatekeeper: 'privacy-security', sip: null, xprotect: 'software-update', 'auto-security-updates': 'software-update' });
});

/* ---- Shipping ---- */
test('the four files run whole in the shipped bundle and write no HTML, ask no browser dialog and log nothing', () => {
  for (const [name, source] of [['officekit-system-tools.js', shared], ['officekit-applications.js', sources.applications], ['officekit-startup.js', sources.startup], ['officekit-security.js', sources.security]]) {
    assert.ok(bundle.includes(source), `assets/${name} is in dist-ui/assets/officekit-app.js whole`);
    assert.doesNotMatch(source, /innerHTML|insertAdjacentHTML|window\.confirm|window\.alert|console\.log/, name);
  }
  const comms = read('officekit/engines/engine_comms.py');
  for (const [id, category] of [['applications', 'Storage & Cleanup'], ['startup_items', 'System'], ['security_check', 'System']]) assert.match(comms, new RegExp(`\\{"id": "${id}", "name": "[^"]+", "category": "${category}"`), id);
});

test('UX-9: leftovers of removed apps are named like apps, not bundle-id fragments', () => {
  const ui = load(['applications'], {});
  const name = ui.context.officekitAppsOrphanName;
  assert.equal(name('com.bohemiancoding.sketch3'), 'Sketch');
  assert.equal(name('com.docker.docker'), 'Docker');
  assert.equal(name('us.zoom.xos'), 'Xos');
  assert.equal(name('com.example.app-2'), 'App');
  assert.equal(name('org.example.42'), '42', 'an all-digit name is kept');
});

/* ---- Review round 2 ---- */
function removalUi(outcome, onApply = () => {}) {
  const ui = load(['applications'], {
    native: { application_scan_start: () => scanStatus(), application_removal_apply: () => { onApply(); return outcome; } },
    api: { [`GET /api/application-scans/${scanStatus().id}`]: () => [200, scanStatus()], 'POST /api/application-removal-plans': planAnswer },
  });
  // The flag 1.0.190's quit guard reads; in the bundle it is OfficeKitAppsCode.filesState (ui/wire/files.js folds it in).
  ui.context.officekitDirectFilesState = { action: 'storage', busy: false };
  return ui;
}
async function removeXcode(ui) {
  await ui.context.officekitAppsCheck(); await settle();
  const state = ui.get('officekitApps');
  ui.context.officekitAppsToggle(state.report.apps[0], true);
  await ui.context.officekitAppsMove(); await settle();
  return state;
}

test('a removal counts as a busy file operation for the quit guard, and clears on success and failure', async () => {
  let during = null;
  const outcome = { id: 'plan-1', items: [moved('a', '/Applications/Xcode.app', 100), stayed('b', '/Users/demo/Library/Application Support/com.example.b', 'kept', 'Kept.')], movedBytes: 100 };
  const ui = removalUi(outcome, () => { during = ui.context.officekitDirectFilesState.busy; });
  await removeXcode(ui);
  assert.equal(during, true);
  assert.equal(ui.context.officekitDirectFilesState.busy, false);
  const failing = removalUi(null, () => { during = failing.context.officekitDirectFilesState.busy; throw 'This could not be completed. Check again.'; });
  during = null;
  const state = await removeXcode(failing);
  assert.equal(during, true);
  assert.equal(failing.context.officekitDirectFilesState.busy, false);
  assert.equal(state.busy, false);
  assert.deepEqual(failing.statuses.at(-1), ['This could not be completed. Check again.', true]);
  assert.equal(state.report.apps.length, 5, 'nothing left the list');
});

test('an answer that does not match the plan moves nothing off the list and is said as a failure', async () => {
  const other = { id: 'plan-2', items: [moved('a', '/Applications/Xcode.app', 100), moved('b', '/Users/demo/Library/Application Support/com.example.b', 5)], movedBytes: 105 };
  const ui = removalUi(other);
  const state = await removeXcode(ui);
  assert.notEqual(state.view, 'done');
  assert.deepEqual(ui.statuses.at(-1), ['OfficeKit returned an unexpected answer. Try again.', true]);
  assert.equal(state.report.apps.length, 5);
  assert.equal(ui.context.officekitDirectFilesState.busy, false);
});

test('the Done row shows what really moved for each app, and items without a restore record are counted', async () => {
  const outcome = { id: 'plan-1', items: [
    moved('a', '/Applications/Xcode.app', 100, 'Moved to Trash. OfficeKit could not keep a restore record for it, so it cannot be put back from Restore from Trash.'),
    stayed('b', '/Users/demo/Library/Application Support/com.example.b', 'changed', 'Changed or in use since the check. Check again.')], movedBytes: 100 };
  const state = await removeXcode(removalUi(outcome));
  const [row] = state.done.apps;
  assert.deepEqual([row.name, row.moved, row.movedBytes, row.text], ['Xcode', true, 100, 'Moved to the Trash; 1 leftover stayed where it was']);
  assert.equal(state.done.movedBytes, 100, 'the 100 bytes that moved, not the planned 12.4 GB');
  assert.equal(state.done.unrecorded, 1, 'the page warns that Restore from Trash cannot put it back');
  assert.equal(state.done.skipped, 1);
});

test('a full success says the leftovers went too and counts no missing restore record', async () => {
  const outcome = { id: 'plan-1', items: [moved('a', '/Applications/Xcode.app', 11_200_000_000), moved('b', '/Users/demo/Library/Application Support/com.example.b', 1_200_000_000)], movedBytes: 12_400_000_000 };
  const ui = removalUi(outcome);
  const state = await removeXcode(ui);
  const [row] = state.done.apps;
  assert.deepEqual([row.name, row.text, ui.context.officekitSysBytes(row.movedBytes)], ['Xcode', 'Moved to the Trash with its leftovers', '12.4 GB']);
  assert.deepEqual(plain(ui.context.officekitAppsDoneTitle(state.done)), { tone: 'ok', title: '12.4 GB moved to Trash' });
  assert.equal(state.done.unrecorded, 0);
  assert.equal(state.done.skipped, 0);
});
