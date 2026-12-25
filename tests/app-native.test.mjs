import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

// The native bridge (plan 2026-12-20-redesign-phase-n-native-bridge): every event the shell sends the main window
// reaches one handler, with its payload checked as the 1.0.190 page checked it.
const source = fs.readFileSync(new URL('../ui/data/native.js', import.meta.url), 'utf8');

function load() {
  const window = {};
  vm.runInNewContext(source, { window, Promise, Number, Object, String, RegExp });
  return window.OfficeKitNative;
}

// A fake Tauri event API and a handler set that records each call.
async function bridge({ failListen = [] } = {}) {
  const listeners = {}, log = [];
  const listen = async (name, fn) => { if (failListen.includes(name)) throw new Error('no'); listeners[name] = fn; log.push(`listen ${name}`); };
  const emit = async name => { log.push(`emit ${name}`); };
  const calls = [];
  const handlers = new Proxy({}, { get: (_, name) => (...args) => { calls.push([name, ...JSON.parse(JSON.stringify(args))]); } });
  await load().bind({ listen, emit }, handlers);
  const fire = (name, payload) => { calls.length = 0; listeners[name]({ payload }); return calls.slice(); };
  return { fire, log, listeners };
}

test('the window says it answers Quit only after it listens for the menu-bar menu', async () => {
  const { log } = await bridge();
  assert.ok(log.indexOf('emit officekit-quit-guard-ready') > log.indexOf('listen quick-access'));
  assert.equal(log.at(-1), 'emit officekit-quit-guard-ready');
});

test('one listener that cannot be registered does not stop the others or the quit guard', async () => {
  const { log, listeners } = await bridge({ failListen: ['release-feed-open'] });
  assert.ok(listeners['screenshot-requested'] && listeners['quick-access']);
  assert.ok(log.includes('emit officekit-quit-guard-ready'));
});

test('the menu-bar menu: each action reaches its destination', async () => {
  const { fire } = await bridge();
  const qa = payload => fire('quick-access', payload);
  assert.deepEqual(qa({ action: 'transcribe' }), [['transcribe']]);
  assert.deepEqual(qa({ action: 'screenshot' }), [['capture']]);
  assert.deepEqual(qa({ action: 'system-stats' }), [['view', 'start']]);
  assert.deepEqual(qa({ action: 'open' }), [['view', 'tools']]);
  assert.deepEqual(qa({ action: 'settings' }), [['settings', 'general']]);
  assert.deepEqual(qa({ action: 'quit' }), [['quit']]);
  assert.deepEqual(qa({ action: 'drawer-quit', pid: 812 }), [['drawerQuit', 812]]);
  assert.deepEqual(qa({ action: 'drawer-quit-cancel', pid: 812 }), [['drawerQuitCancel', 812]]);
  assert.deepEqual(qa({ action: 'drawer-open', tool: 'storage' }), [['tool', 'storage_analyzer']]);
  assert.deepEqual(qa({ action: 'network-check' }), [['networkCheck']]);
  assert.deepEqual(qa({ action: 'report-desktops', osVersion: '26.1' }), [['reportDesktops', '26.1']]);
});

test('the menu-bar menu ignores what it does not know or cannot trust', async () => {
  const { fire } = await bridge();
  const qa = payload => fire('quick-access', payload);
  for (const payload of [undefined, null, {}, { action: 'toString' }, { action: '__proto__' }, { action: 'rm -rf' },
    { action: 'drawer-quit', pid: '812' }, { action: 'drawer-quit', pid: 1.5 }, { action: 'drawer-quit-cancel' },
    { action: 'drawer-open', tool: 'pdf' }]) assert.deepEqual(qa(payload), [], JSON.stringify(payload));
  // Only a plain version number reaches the report; anything else reads "unknown" (no desktop names, no paths).
  assert.deepEqual(qa({ action: 'report-desktops', osVersion: '26.1; rm' }), [['reportDesktops', 'unknown']]);
  assert.deepEqual(qa({ action: 'report-desktops' }), [['reportDesktops', 'unknown']]);
});

test('recording state, meter switches, the screenshot shortcut and the capture bar', async () => {
  const { fire } = await bridge();
  assert.deepEqual(fire('quick-access-recording', { recording: true }), [['recording', true]]);
  assert.deepEqual(fire('quick-access-recording', { recording: 'yes' }), [['recording', false]]);
  assert.deepEqual(fire('menu-stats-changed', { cpu: true, ram: false }), [['menuStats', { cpu: true, ram: false }]]);
  assert.deepEqual(fire('menu-stats-changed', null), [['menuStats', {}]]);
  assert.deepEqual(fire('menu-stats-tick', { power: false }), [['menuTick', false]]);
  assert.deepEqual(fire('menu-stats-tick', { power: true }), [['menuTick', true]]);
  assert.deepEqual(fire('screenshot-requested', null), [['capture']]);
  assert.deepEqual(fire('capture-bar-settings', null), [['settings', 'screenshots']]);
  assert.deepEqual(fire('capture-bar-edit', { image: 'iVBOR', name: 'Shot.png', mime: 'image/png', tool: 'crop' }),
    [['editImage', { image: 'iVBOR', name: 'Shot.png', mime: 'image/png', tool: 'crop' }]]);
  assert.deepEqual(fire('capture-bar-edit', { image: 'iVBOR', mime: 'text/html', tool: 'x' }),
    [['editImage', { image: 'iVBOR', name: 'Screenshot.png', mime: 'image/png', tool: 'edit' }]]);
  assert.deepEqual(fire('capture-bar-edit', { name: 'x.png' }), []);
  assert.deepEqual(fire('capture-bar-edit', { image: '' }), []);
});

test('the launcher opens tools and settings by checked id; notices are shown as text', async () => {
  const { fire } = await bridge();
  assert.deepEqual(fire('launcher-open-tool', { toolId: 'pdf_merge' }), [['tool', 'pdf_merge']]);
  for (const toolId of [undefined, '', 'a b', '../x', 'x'.repeat(129), 7]) assert.deepEqual(fire('launcher-open-tool', { toolId }), [], String(toolId));
  assert.deepEqual(fire('launcher-open-setting', { settingId: 'windows.edge-drag' }), [['setting', 'windows.edge-drag']]);
  for (const settingId of [undefined, 'Windows', 'a_b', 'x'.repeat(81)]) assert.deepEqual(fire('launcher-open-setting', { settingId }), [], String(settingId));
  assert.deepEqual(fire('global-desktop-notice', { message: 'Snippet could not be pasted.' }), [['notice', 'Snippet could not be pasted.']]);
  assert.deepEqual(fire('global-desktop-notice', {}), [['notice', 'OfficeKit could not finish that.']]);
  assert.equal(fire('global-desktop-notice', { message: 'x'.repeat(500) })[0][1].length, 200);
});

test('meeting card, What\'s new and the Media Toolkit', async () => {
  const { fire } = await bridge();
  // Every press on the card goes to the card that made it (1.0.190 officekitMeetingCard().act), with its id.
  for (const action of ['open-notes', 'open-transcript', 'open-coaching', 'open-recorder', 'copy', 'retry', 'close', 'stop-recording', 'keep-recording']) {
    assert.deepEqual(fire('meeting-result-action', { id: 'm1', action }), [['meeting', { id: 'm1', action }]], action);
  }
  for (const bad of [{ id: 'm1', action: 'open-everything' }, { action: 'copy' }, { id: 7, action: 'copy' }, { id: 'x'.repeat(200), action: 'copy' }]) {
    assert.deepEqual(fire('meeting-result-action', bad), [], JSON.stringify(bad).slice(0, 40));
  }
  assert.deepEqual(fire('release-feed-open', {}), [['whatsNew']]);
  assert.deepEqual(fire('officekit-media-file-drop', { id: 'sel-1', files: [] }), [['mediaDrop', { id: 'sel-1', files: [] }]]);
  assert.deepEqual(fire('officekit-media-file-drop', {}), []);
  assert.deepEqual(fire('officekit-media-file-drop-error', { message: 'Drop at most 30 files at a time' }), [['notice', 'Drop at most 30 files at a time']]);
  assert.deepEqual(fire('officekit-media-file-drop-error', null), [['notice', 'The dropped files could not be authorized.']]);
  assert.deepEqual(fire('officekit-media-clipboard-hotkey', null), [['mediaClipboard']]);
});

test('the bundle feeds the menu bar with the 1.0.190 drawer builder, unchanged', async () => {
  const { writeAppBundle } = await import('../scripts/build-app-ui.mjs');
  const os = await import('node:os');
  const out = fs.mkdtempSync(`${os.tmpdir()}/officekit-native-`);
  try {
    await writeAppBundle({ root: new URL('..', import.meta.url).pathname, outDir: out });
    const js = fs.readFileSync(`${out}/officekit-app.js`, 'utf8');
    const window = { location: { protocol: 'http:', hostname: '127.0.0.1', search: '' }, fetch: async () => ({}) };
    const sandbox = { window, document: { addEventListener() {} }, URL, URLSearchParams, Headers, Request };
    vm.runInNewContext(`${js}; this.feed = OfficeKitMenuFeed;`, sandbox);
    const legacy = vm.runInNewContext(`${fs.readFileSync(new URL('../assets/officekit-workspace.js', import.meta.url), 'utf8')}; officekitBuildDrawers`, { window: {} });
    const GB = 1024 ** 3;
    const data = { cpu_percent: 37.2, memory_percent: 86.9, storage_percent: 33.1, volume_label: 'Macintosh HD', captured_at: '2026-10-22T16:50:27.000Z',
      upload_bytes_per_second: 40 * 1024, download_bytes_per_second: 512 * 1024, memory: { total_bytes: 32 * GB, used_bytes: 26.89 * GB, app_bytes: 9.56 * GB, wired_bytes: 3.67 * GB, compressed_bytes: 13.66 * GB, free_bytes: 5.11 * GB },
      disk: { used_bytes: 326.3 * GB, total_bytes: 994.7 * GB, read_bytes_per_second: 9, write_bytes_per_second: 2 }, battery: { percent: 80, state: 'charging', power_source: 'ac' } };
    const apps = { cpu: [{ pid: 812, name: 'Chrome', cpu_percent: 18, memory_bytes: GB, memory_mb: 1024, is_killable: true }], memory: [], gpu: [] };
    const plain = v => JSON.parse(JSON.stringify(v));
    assert.deepEqual(plain(sandbox.feed.build(data, apps, { groupApplications: true })), plain(legacy(data, apps, { groupApplications: true })));
    assert.equal(sandbox.feed.any(), false, 'nothing is in the menu bar until the shell says so');
    for (const name of ['load', 'apply', 'update', 'quit', 'cancelQuit', 'networkCheck', 'quitWarning', 'record', 'setLatest', 'setCadence']) assert.equal(typeof sandbox.feed[name], 'function', name);
    assert.equal(typeof sandbox.window.OfficeKitReleaseFeed.parseFeed, 'function', 'the release feed reader is bundled');
  } finally { fs.rmSync(out, { recursive: true, force: true }); }
});
