// Applications, Startup items and Security check (approved mock storage-cleanup, frames 5–7; decisions in DESIGN_SYSTEM.md):
// response validation, the selection and plan rules, the startup switch, the security summary, routing and each
// screen's counted buttons (mock: 1, 0, 0).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { FakeDocument, countedButtons } from './helpers/fake-dom.mjs';

const read = path => fs.readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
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
  const invokes = [], requests = [];
  const invoke = async (command, args) => {
    invokes.push({ command, args: args === undefined ? undefined : plain(args) });
    const handler = native[command];
    if (!handler) throw 'Unknown command';
    return handler(args);
  };
  const context = {
    document, Intl, Date, Set, Map, Promise, JSON, Math, Number, Object, Array, String, console,
    setTimeout: fn => { setImmediate(fn); return 0; },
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
  return { context, document, workspace, invokes, requests, get: expression => vm.runInContext(expression, context) };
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
  const result = { id: 'plan-1', items: [{ id: hex('a'), path: '/Applications/Xcode.app', status: 'moved', sizeBytes: 10, message: 'Moved to Trash.' }], movedBytes: 10 };
  assert.equal(context.officekitAppsValidateOutcome(result, plan), result);
  assert.throws(() => context.officekitAppsValidateOutcome({ ...result, id: 'other' }, plan), /unexpected/);
  assert.throws(() => context.officekitAppsValidateOutcome({ ...result, items: [] }, plan), /unexpected/, 'every planned app has an outcome');
  assert.throws(() => context.officekitAppsValidateOutcome({ ...result, movedBytes: 11 }, plan), /unexpected/);
  assert.throws(() => context.officekitAppsValidateOutcome({ ...result, items: [{ ...result.items[0], status: 'deleted' }] }, plan), /unexpected/);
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

test('Applications: check on open, tick two apps, confirm, move — one counted button throughout', async () => {
  const outcome = { id: 'plan-1', items: [
    { id: hex('a'), path: '/Applications/Xcode.app', status: 'moved', sizeBytes: 11_200_000_000, message: 'Moved to Trash.' },
    { id: hex('b'), path: '/Users/demo/Library/Application Support/com.example.b', status: 'moved', sizeBytes: 1_200_000_000, message: 'Moved to Trash.' },
    { id: hex('d'), path: '/Applications/zoom.us.app', status: 'skipped', sizeBytes: 0, message: 'Quit zoom.us first.' },
    { id: hex('e'), path: '/Users/demo/Library/Caches/com.example.e', status: 'skipped', sizeBytes: 0, message: 'Kept because the app itself was not moved.' }], movedBytes: 12_400_000_000 };
  const ui = load(['applications'], {
    native: { application_scan_start: () => scanStatus({ state: 'running', report: null, checkedAt: null }), application_removal_apply: () => outcome },
    api: {
      [`GET /api/application-scans/${scanStatus().id}`]: () => [200, scanStatus()],
      'POST /api/application-removal-plans': options => {
        const body = JSON.parse(options.body);
        return [201, { id: 'plan-1', expiresAt: Date.now() / 1000 + 300, apps: report().apps.filter(item => body.appIds.includes(item.id)).map(item => ({ id: item.id, name: item.name, sizeBytes: item.sizeBytes })), orphanIds: body.orphanIds, estimatedBytes: 1 }];
      },
    },
  });
  ui.context.officekitApplicationsOpen();
  await settle();
  const page = ui.document.getElementById('applications-system');
  assert.equal(page.hidden, false);
  assert.equal(ui.document.getElementById('direct-file-title').textContent, 'Applications');
  assert.equal(ui.invokes[0].command, 'application_scan_start');
  assert.match(ui.document.getElementById('applications-system-meta').textContent, /^5 apps · .+ · leftovers from removed apps: 3\.4 GB/);
  assert.equal(countedButtons(page).length, 1, 'Applications: 1 counted button (mock frame 5)');
  const primary = ui.document.getElementById('apps-primary');
  assert.equal(primary.disabled, true);
  assert.equal(ui.document.getElementById(`apps-select-${hex('f')}`).disabled, true, 'Safari cannot be ticked');
  assert.equal(ui.document.getElementById(`apps-select-${hex('c')}`).disabled, true, 'an app with its own uninstaller cannot be ticked');
  assert.ok(ui.document.getElementById(`apps-uninstaller-${hex('c')}`), 'it offers Open uninstaller instead');
  for (const seed of ['a', 'd']) { const box = ui.document.getElementById(`apps-select-${hex(seed)}`); box.checked = true; box.dispatch('change'); }
  assert.equal(ui.document.getElementById('apps-primary').textContent, 'Move 2 apps to Trash');
  assert.equal(ui.document.getElementById('applications-system-status').textContent, '2 apps selected · 12.8 GB');
  ui.document.getElementById(`apps-review-${hex('a')}`).click();
  assert.match(ui.document.getElementById('applications-system-body').textContent, /Xcode\.app.*Leftovers.*Application Support · 1 item/s);
  assert.equal(countedButtons(page).length, 1, 'Review rows add row actions only');
  ui.document.getElementById('apps-primary').click();
  const dialog = ui.document.getElementById('apps-confirm');
  assert.equal(dialog.open, true);
  assert.equal(ui.document.getElementById('apps-confirm-title').textContent, 'Move Xcode and zoom.us to the Trash?');
  ui.document.getElementById('apps-confirm-apply').click();
  await settle();
  const plan = ui.requests.find(request => request.path === '/api/application-removal-plans');
  assert.deepEqual(plan.body, { scanId: scanStatus().id, appIds: [hex('a'), hex('d')], orphanIds: [] });
  assert.deepEqual(ui.invokes.at(-1), { command: 'application_removal_apply', args: { planId: 'plan-1' } });
  assert.match(ui.document.getElementById('apps-done').textContent, /12\.4 GB moved to Trash/);
  assert.match(page.textContent, /Quit zoom\.us first\./);
  assert.equal(ui.document.getElementById('apps-primary').hidden, true);
  assert.equal(countedButtons(page).length, 0);
  assert.deepEqual(ui.get('officekitApps').report.apps.map(item => item.name).sort(), ['Adobe Photoshop 2025', 'Safari', 'Slack', 'zoom.us'], 'only what moved leaves the list');
});

test('Applications shows the API’s message when the check fails and needs the desktop app to start', async () => {
  const failing = load(['applications'], { native: { application_scan_start: () => { throw 'Another check is running.'; } } });
  failing.context.officekitApplicationsOpen(); await settle();
  assert.match(failing.document.getElementById('applications-system-body').textContent, /Another check is running\./);
  const browser = load(['applications'], { desktop: false });
  browser.context.officekitApplicationsOpen(); await settle();
  assert.match(browser.document.getElementById('applications-system-body').textContent, /needs the OfficeKit desktop app/);
  assert.equal(countedButtons(browser.document.getElementById('applications-system')).length, 0);
});

/* ---- Startup items ---- */
test('Startup items loads on open, groups by scope and has no counted buttons', async () => {
  const ui = load(['startup'], { api: { 'GET /api/startup-items': () => [200, startupList()] } });
  await ui.context.officekitStartupOpen();
  const page = ui.document.getElementById('startup-system');
  assert.equal(ui.document.getElementById('direct-file-title').textContent, 'Startup items');
  assert.equal(ui.document.getElementById('startup-system-meta').textContent, '5 items · 4 on');
  assert.equal(ui.document.getElementById('startup-user').children.length, 3);
  assert.equal(ui.document.getElementById('startup-all').children.length, 2);
  assert.match(page.textContent, /Your login.*All users · asks for your password/s);
  assert.match(ui.document.getElementById(`startup-row-${hex('c', 32)}`).textContent, /Its program is missing · Broken/);
  assert.equal(ui.document.getElementById('startup-system-status').textContent, 'Switch changes apply at once.');
  assert.equal(countedButtons(page).length, 0, 'Startup items: 0 counted buttons (mock frame 6)');
  assert.deepEqual([...page.querySelectorAll('button')].map(button => button.id), ['startup-open-login-items'], 'no Load or Refresh button; only the in-text Login Items link');
});

test('Startup items links to the Login Items pane in the app (approved frame 6), as an uncounted text link', async () => {
  const ui = load(['startup'], { api: { 'GET /api/startup-items': () => [200, startupList()] }, native: { security_settings_open: () => null } });
  await ui.context.officekitStartupOpen();
  const page = ui.document.getElementById('startup-system');
  const link = ui.document.getElementById('startup-open-login-items');
  assert.equal(link.textContent, 'Open Login Items in System Settings');
  assert.equal(countedButtons(page).length, 0, 'the link is not a counted button');
  await link.onclick();
  assert.deepEqual(ui.invokes.at(-1), { command: 'security_settings_open', args: { pane: 'login-items' } });
});

test('a startup switch moves at once, keeps the answer on success and goes back on failure', async () => {
  let answer = null;
  const ui = load(['startup'], {
    api: { 'GET /api/startup-items': () => [200, startupList()] },
    native: { startup_item_set: args => new Promise((resolve, reject) => { answer = { resolve, reject, args }; }) },
  });
  await ui.context.officekitStartupOpen();
  const id = hex('a', 32);
  let toggle = ui.document.getElementById(`startup-switch-${id}`);
  toggle.checked = false; toggle.dispatch('change');
  toggle = ui.document.getElementById(`startup-switch-${id}`);
  assert.equal(toggle.checked, false, 'optimistic: off straight away');
  assert.equal(toggle.disabled, true, 'locked while macOS answers');
  assert.deepEqual(plain(answer.args), { itemId: id, enabled: false });
  answer.reject('macOS did not allow this change.');
  await settle();
  toggle = ui.document.getElementById(`startup-switch-${id}`);
  assert.equal(toggle.checked, true, 'reverted after the failure');
  assert.equal(toggle.disabled, false);
  assert.equal(ui.document.getElementById('startup-system-status').textContent, 'macOS did not allow this change.');
  assert.equal(ui.document.getElementById('startup-system-status').getAttribute('role'), 'alert');
  toggle.checked = false; toggle.dispatch('change');
  answer.resolve({ ...startupList().items[0], enabled: false, loaded: false });
  await settle();
  assert.equal(ui.get('officekitStartup').items[0].enabled, false);
  assert.equal(ui.get('officekitStartup').items[0].loaded, false, 'the updated item replaces the row');
  assert.equal(ui.document.getElementById('startup-system-meta').textContent, '5 items · 3 on');
  assert.equal(ui.document.getElementById('startup-system-status').textContent, 'Google Updater is off.');
});

test('a startup item that is not switchable, or an answer for another item, never sticks', async () => {
  const list = startupList(); list.items[1].switchable = false;
  const ui = load(['startup'], { api: { 'GET /api/startup-items': () => [200, list] }, native: { startup_item_set: () => ({ ...list.items[0], id: hex('0', 32) }) } });
  await ui.context.officekitStartupOpen();
  assert.equal(ui.document.getElementById(`startup-switch-${hex('b', 32)}`).disabled, true);
  assert.equal(await ui.context.officekitStartupSet(hex('b', 32), false), false);
  assert.equal(ui.invokes.length, 0);
  assert.equal(await ui.context.officekitStartupSet(hex('a', 32), false), false, 'a mismatched answer is rejected');
  assert.equal(ui.get('officekitStartup').items[0].enabled, true, 'and the switch goes back');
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

test('Security check loads on open, offers Open Settings only where something needs attention and has no counted buttons', async () => {
  const items = securityItems(); items[3] = { ...items[3], state: 'off', detail: 'System files aren’t protected.' };
  const ui = load(['security'], { api: { 'GET /api/security-status': () => [200, securityStatus(items)] }, native: { security_settings_open: () => null } });
  await ui.context.officekitSecurityOpen();
  const page = ui.document.getElementById('security-system');
  assert.equal(ui.document.getElementById('direct-file-title').textContent, 'Security check');
  assert.match(ui.document.getElementById('security-summary').textContent, /^4 of 6protections are on\. 2 need attention\.$/);
  assert.match(ui.document.getElementById('security-system-meta').textContent, /^Checked just now · Check again$/);
  assert.equal(ui.document.getElementById('security-system-status').textContent, 'Nothing was changed.');
  const actions = page.querySelectorAll('button').filter(button => button.textContent === 'Open Settings');
  assert.deepEqual(actions.map(button => button.id), ['security-settings-firewall'], 'firewall only: SIP has no Settings pane');
  assert.match(ui.document.getElementById('security-row-sip').textContent, /Can only be turned on from macOS Recovery/);
  assert.equal(countedButtons(page).length, 0, 'Security check: 0 counted buttons (mock frame 7)');
  actions[0].click(); await settle();
  assert.deepEqual(ui.invokes.at(-1), { command: 'security_settings_open', args: { pane: 'firewall' } });
  ui.document.getElementById('security-check-again').click(); await settle();
  assert.equal(ui.requests.filter(request => request.path === '/api/security-status').length, 2, 'Check again reads it once more');
});

test('every item that can need attention maps to its documented Settings pane', () => {
  const { get } = load(['security']);
  assert.deepEqual(plain(get('officekitSecurityPanes')), { firewall: 'firewall', filevault: 'filevault', gatekeeper: 'privacy-security', sip: null, xprotect: 'software-update', 'auto-security-updates': 'software-update' });
});

/* ---- Routing and registration ---- */
test('the Files shell opens each page and hides the others and Storage', async () => {
  const ui = load(['applications', 'startup', 'security'], {
    api: { 'GET /api/startup-items': () => [200, startupList()], 'GET /api/security-status': () => [200, securityStatus()] },
    native: { application_scan_start: () => scanStatus() },
  });
  ui.context.officekitFileTools = { viewFor: () => null, aliases: {}, show() {}, notice() {} };
  vm.runInContext(sources.files, ui.context);
  const storage = ui.document.createElement('section'); storage.id = 'storage-system'; ui.workspace.append(storage);
  assert.equal(ui.context.officekitOpenDirectFileTool('startup_items'), true); await settle();
  assert.equal(ui.document.getElementById('startup-system').hidden, false);
  assert.equal(storage.hidden, true);
  assert.equal(ui.context.officekitOpenDirectFileTool('security_check'), true); await settle();
  assert.equal(ui.document.getElementById('startup-system').hidden, true);
  assert.equal(ui.document.getElementById('security-system').hidden, false);
  assert.equal(ui.context.officekitOpenDirectFileTool('applications'), true); await settle();
  assert.equal(ui.document.getElementById('security-system').hidden, true);
  assert.equal(ui.document.getElementById('applications-system').hidden, false);
  assert.equal(ui.document.getElementById('direct-file-title').textContent, 'Applications');
});

test('the pages ship: script tags, build list, catalogue ids and destinations', () => {
  const html = read('index.html'), build = read('scripts/build-ui-assets.mjs'), comms = read('officekit/engines/engine_comms.py'), slice = read('assets/officekit-slice-files.js');
  for (const name of ['officekit-system-tools.js', 'officekit-applications.js', 'officekit-startup.js', 'officekit-security.js', 'officekit-storage-map.js']) {
    assert.match(html, new RegExp(`<script src="\\./assets/${name.replace('.', '\\.')}"></script>`), name);
    assert.ok(build.includes(`'${name}'`), `${name} is copied by build-ui-assets`);
  }
  assert.match(html, /<link rel="stylesheet" href="\.\/assets\/officekit-system-tools\.css">/);
  assert.ok(html.indexOf('officekit-storage.js') < html.indexOf('officekit-storage-map.js'), 'the Space map module loads right after Storage');
  for (const [id, category] of [['applications', 'Storage & Cleanup'], ['startup_items', 'System'], ['security_check', 'System']]) {
    assert.match(comms, new RegExp(`\\{"id": "${id}", "name": "[^"]+", "category": "${category}"`), id);
    assert.match(slice, new RegExp(`${id}: \\{ tab: 'workspace', sliceView: '${id}' \\}`), `${id} destination (the Restore from Trash pattern)`);
  }
  for (const source of [shared, sources.applications, sources.startup, sources.security]) assert.doesNotMatch(source, /innerHTML|insertAdjacentHTML|window\.confirm|window\.alert|console\.log/);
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
test('opening a file tool from the Files shell hides Applications, Startup items and Security check', async () => {
  const ui = load(['applications', 'startup', 'security'], { native: { application_scan_start: () => scanStatus() } });
  const opened = [];
  ui.context.officekitFileTools = { viewFor: id => id === 'zip' ? ['zip', ''] : null, openView: id => { opened.push(id); return true; }, open: () => false, aliases: { archive: 'zip' }, show() {}, notice() {} };
  vm.runInContext(sources.files, ui.context);
  assert.equal(ui.context.officekitOpenDirectFileTool('applications'), true); await settle();
  assert.equal(ui.document.getElementById('applications-system').hidden, false);
  assert.equal(ui.context.officekitOpenDirectFileTool('zip'), true);
  assert.deepEqual(opened, ['zip']);
  assert.equal(ui.document.getElementById('applications-system').hidden, true, 'the file tool is not drawn under Applications');
  ui.context.officekitOpenDirectFileTool('applications'); await settle();
  assert.equal(ui.context.officekitOpenDirectFileTool('archive'), false, 'a file tool that refuses to open (busy) leaves the page as it was');
  assert.equal(ui.document.getElementById('applications-system').hidden, false);
});

function removalUi(outcome, onApply = () => {}) {
  const ui = load(['applications'], {
    native: { application_scan_start: () => scanStatus(), application_removal_apply: () => { onApply(); return outcome; } },
    api: {
      [`GET /api/application-scans/${scanStatus().id}`]: () => [200, scanStatus()],
      'POST /api/application-removal-plans': options => {
        const body = JSON.parse(options.body);
        return [201, { id: 'plan-1', expiresAt: Date.now() / 1000 + 300, apps: report().apps.filter(item => body.appIds.includes(item.id)).map(item => ({ id: item.id, name: item.name, sizeBytes: item.sizeBytes })), orphanIds: body.orphanIds, estimatedBytes: 1 }];
      },
    },
  });
  ui.context.officekitDirectFilesState = { action: 'storage', busy: false };
  return ui;
}
async function removeXcode(ui) {
  ui.context.officekitApplicationsOpen(); await settle();
  const box = ui.document.getElementById(`apps-select-${hex('a')}`); box.checked = true; box.dispatch('change');
  ui.document.getElementById('apps-primary').click();
  ui.document.getElementById('apps-confirm-apply').click();
  await settle();
}

test('a removal counts as a busy file operation for the quit guard, and clears on success and failure', async () => {
  let during = null;
  const outcome = { id: 'plan-1', items: [{ id: hex('a'), path: '/Applications/Xcode.app', status: 'moved', sizeBytes: 100, message: 'Moved to Trash.' }], movedBytes: 100 };
  const ui = removalUi(outcome, () => { during = ui.context.officekitDirectFilesState.busy; });
  await removeXcode(ui);
  assert.equal(during, true);
  assert.equal(ui.context.officekitDirectFilesState.busy, false);
  const failing = removalUi(null, () => { during = failing.context.officekitDirectFilesState.busy; throw 'This could not be completed. Check again.'; });
  during = null;
  await removeXcode(failing);
  assert.equal(during, true);
  assert.equal(failing.context.officekitDirectFilesState.busy, false);
});

test('the Done row shows what really moved for each app, and items without a restore record are named', async () => {
  const outcome = { id: 'plan-1', items: [
    { id: hex('a'), path: '/Applications/Xcode.app', status: 'moved', sizeBytes: 100, message: 'Moved to Trash. OfficeKit could not keep a restore record for it, so it cannot be put back from Restore from Trash.' },
    { id: hex('b'), path: '/Users/demo/Library/Application Support/com.example.b', status: 'skipped', sizeBytes: 0, message: 'Changed or in use since the check. Check again.' }], movedBytes: 100 };
  const ui = removalUi(outcome);
  await removeXcode(ui);
  const rows = ui.document.getElementById('applications-system-body').textContent;
  assert.match(rows, /Xcode.*Moved to the Trash; 1 leftover stayed where it was/s);
  assert.doesNotMatch(rows, /with its leftovers/);
  assert.match(rows, /Xcode.*100 bytes|Xcode.*100 B/s, 'the row shows the 100 bytes that moved, not the planned 12.4 GB');
  assert.doesNotMatch(rows, /12\.4 GB/);
  assert.match(rows, /1 item has no restore record, so Restore from Trash can’t put it back/);
  assert.equal(countedButtons(ui.document.getElementById('applications-system')).length, 0);
});

test('a full success keeps the existing Done row and adds no restore-record warning', async () => {
  const outcome = { id: 'plan-1', items: [
    { id: hex('a'), path: '/Applications/Xcode.app', status: 'moved', sizeBytes: 11_200_000_000, message: 'Moved to Trash.' },
    { id: hex('b'), path: '/Users/demo/Library/Application Support/com.example.b', status: 'moved', sizeBytes: 1_200_000_000, message: 'Moved to Trash.' }], movedBytes: 12_400_000_000 };
  const ui = removalUi(outcome);
  await removeXcode(ui);
  const rows = ui.document.getElementById('applications-system-body').textContent;
  assert.match(rows, /Xcode.*Moved to the Trash with its leftovers.*12\.4 GB/s);
  assert.doesNotMatch(rows, /restore record/);
});
