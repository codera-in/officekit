import { expect, test } from '@playwright/test';
import { CATALOGUE, buttonCount, openApp, rec, serveCatalogue } from './catalogue-real.mjs';

// The native bridge (plan 2026-12-20-redesign-phase-n-native-bridge): events the shell sends the main window land
// where the new window keeps them, Quit asks only when work would be lost, and the menu-bar meters get real readings.
const GIB = 1024 ** 3;
const TOOLS = [...CATALOGUE, rec('meeting_notes', 'Meeting Notes', 'Audio & Dictation'), rec('media_toolkit', 'Media Toolkit', 'Video & audio')];
const METRICS = {
  cpu_percent: 14.4, memory_percent: 63.3, storage_percent: 69, volume_label: 'Macintosh HD', captured_at: '2026-12-20T09:30:00.000Z',
  cpu_cores_percent: [20, 18, 9, 7], load_average: [2.1, 2.4, 2.6], memory: { total_bytes: 18 * GIB, used_bytes: 11.4 * GIB, app_bytes: 6.9 * GIB, wired_bytes: 2.6 * GIB, compressed_bytes: 1.9 * GIB, free_bytes: 6.6 * GIB },
  memory_pressure: 'normal', download_bytes_per_second: 420_000, upload_bytes_per_second: 36_000,
  disk: { total_bytes: 494_400_000_000, used_bytes: 341_000_000_000, read_bytes_per_second: 1000, write_bytes_per_second: 2000 },
};
const PROCS = { applications: [{ pid: 4242, name: 'Numbers', cpu_percent: 31, memory_bytes: 2.5 * GIB, memory_mb: 2560, is_killable: true }] };
const FEED = JSON.stringify({ schema: 1, versions: [
  { version: '9.0.1', date: '2026-12-19', new: ['Copy text in screenshots'], improved: [], fixed: ['PDF previews <b>open</b>'] },
  { version: '1.0.1', date: '2025-01-01', new: ['Old news'], improved: [], fixed: [] },
] });

// A native shell: window.__lic, __stats (menu-bar switches), __shot (screenshot_capture's image), __feed; every invoke
// and emit is logged, listeners are kept in __listeners so a test can fire an event.
async function shell(page, { lic = 'active', stats = null, shot = null, feed = FEED } = {}) {
  await page.addInitScript(([lic, stats, shot, feed]) => {
    Object.assign(window, { __lic: lic, __stats: stats, __shot: shot, __feed: feed, __calls: [], __emits: [], __listeners: {} });
    const exempt = new Set(['license_state', 'license_status', 'officekit_quit', 'system_sensor_metrics', 'system_hardware_metrics', 'app_version']);
    window.__TAURI__ = {
      core: { invoke: async (cmd, args) => {
        window.__calls.push([cmd, args === undefined ? null : JSON.parse(JSON.stringify(args))]);
        if (cmd === 'license_state') return window.__lic;
        if (cmd === 'license_status') return { device_slots_used: 1, device_slots_allowed: 3 };
        if (!exempt.has(cmd) && window.__lic !== 'active') throw 'license_required';
        if (cmd === 'menu_stats_status') return window.__stats || { configured: true };
        if (cmd === 'menu_stats_adopt_legacy') return { configured: true };
        if (cmd === 'screenshot_capture') return window.__shot;
        if (cmd === 'quick_access_transcribe') return { recording: true };
        if (cmd === 'release_feed_fetch') { if (window.__feed === null) throw 'What’s new could not be loaded.'; return window.__feed; }
        if (cmd === 'system_sensor_metrics') return [{ name: 'PMU tdie1', current_c: 51 }];
        return null;
      } },
      event: {
        listen: async (name, fn) => { window.__listeners[name] = fn; return () => {}; },
        emit: async name => { window.__emits.push(name); },
      },
    };
  }, [lic, stats, shot, feed]);
}
async function serve(page) {
  const calls = await serveCatalogue(page, { tools: TOOLS });
  const api = [];
  await page.route('**/api/system/**', route => {
    const url = new URL(route.request().url());
    api.push({ path: url.pathname + url.search, body: route.request().postData() });
    if (url.pathname.endsWith('/metrics')) return route.fulfill({ json: METRICS });
    if (url.pathname.endsWith('/processes/terminate')) return route.fulfill({ json: { success: true } });
    if (url.pathname.endsWith('/processes')) return route.fulfill({ json: PROCS });
    return route.fulfill({ status: 404, json: {} });
  });
  await page.route('**/api/network/health', route => { api.push({ path: '/api/network/health', body: route.request().postData() }); return route.fulfill({ status: 503, json: { detail: 'Network check is unavailable.' } }); });
  return { calls, api };
}
const fire = (page, name, payload) => page.evaluate(([n, p]) => window.__listeners[n]({ payload: p }), [name, payload]);
const calls = (page, cmd) => page.evaluate(c => window.__calls.filter(x => x[0] === c).map(x => x[1]), cmd);
const crumb = page => page.locator('#crumbs b');
async function start(page, opts) {
  await shell(page, opts);
  const net = await serve(page);
  const problems = await openApp(page);
  await expect.poll(() => page.evaluate(() => window.__emits.includes('officekit-quit-guard-ready'))).toBe(true);
  return { problems, ...net };
}

test('the window listens for every native event, then tells the shell it answers Quit', async ({ page }) => {
  const { problems } = await start(page);
  const names = await page.evaluate(() => Object.keys(window.__listeners));
  for (const name of ['quick-access', 'quick-access-recording', 'menu-stats-changed', 'screenshot-requested', 'capture-bar-edit', 'capture-bar-settings',
    'launcher-open-tool', 'launcher-open-setting', 'global-desktop-notice', 'meeting-result-action', 'release-feed-open',
    'officekit-media-file-drop', 'officekit-media-file-drop-error', 'officekit-media-clipboard-hotkey']) expect(names).toContain(name);
  expect(problems).toEqual([]);
});

test('Quit with nothing running quits at once; a recording asks first, and Cancel keeps OfficeKit open', async ({ page }) => {
  const { problems } = await start(page);
  await fire(page, 'quick-access', { action: 'quit' });
  await expect.poll(() => calls(page, 'officekit_quit').then(c => c.length)).toBe(1);
  await page.evaluate(() => { window.__calls.length = 0; });
  await fire(page, 'quick-access-recording', { recording: true });
  await fire(page, 'quick-access', { action: 'quit' });
  const sheet = page.locator('#sheet.on');
  await expect(sheet).toContainText('Quit OfficeKit?');
  await expect(sheet).toContainText('Quitting stops the active recording or file operations.');
  expect(await page.evaluate(() => window.__emits)).toContain('officekit-quit-guard-asking');
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  // A second Quit while asking does not stack a second question.
  await fire(page, 'quick-access', { action: 'quit' });
  await sheet.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.locator('#sheet')).not.toHaveClass(/\bon\b/);
  expect(await calls(page, 'officekit_quit')).toEqual([]);
  // ⌘Q in the window goes through the same question.
  await page.keyboard.press('Meta+q');
  await page.locator('#sheet.on [data-nb-quit]').click();
  await expect.poll(() => calls(page, 'officekit_quit').then(c => c.length)).toBe(1);
  expect(problems).toEqual([]);
});

test('the menu-bar menu: System stats, Open, Settings, Disk › Storage and Desktops › Report it', async ({ page }) => {
  const { problems } = await start(page);
  await page.locator('.ni[data-nav="tools"]').click();
  await fire(page, 'quick-access', { action: 'system-stats' });
  await expect(page.locator('#v-start')).toBeVisible();
  await fire(page, 'quick-access', { action: 'open' });
  await expect(page.locator('#v-tools')).toBeVisible();
  await fire(page, 'quick-access', { action: 'settings' });
  await expect(page.locator('#v-settings h1')).toHaveText(/General/);
  await fire(page, 'quick-access', { action: 'drawer-open', tool: 'storage' });
  await expect(crumb(page)).toHaveText('Clean up storage');
  await fire(page, 'quick-access', { action: 'report-desktops', osVersion: '26.1' });
  await expect(page.locator('#sheet.on #fb-title')).toHaveValue('Desktops unavailable on macOS 26.1');
  await expect(page.locator('#sheet.on #fb-desc')).toHaveValue(/could not read this Mac’s desktop list\. macOS 26\.1\./);
  await fire(page, 'quick-access', { action: 'nonsense' });
  expect(problems).toEqual([]);
});

test('Transcribe starts the recording through the shell and the quit guard knows about it', async ({ page }) => {
  await start(page);
  await fire(page, 'quick-access', { action: 'transcribe' });
  await expect.poll(() => calls(page, 'quick_access_recording')).toEqual([{ recording: true }]);
  await fire(page, 'quick-access', { action: 'quit' });
  await expect(page.locator('#sheet.on')).toContainText('Quit OfficeKit?');
});

test('the screenshot shortcut takes the capture and opens the Screenshot editor without a sample image', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('officekit.screenshot-shortcut', '2'));
  const { problems } = await start(page, { shot: 'iVBORw0KGgo=' });
  expect((await calls(page, 'screenshot_shortcut_configure'))[0]).toEqual({ choice: 2 });
  await fire(page, 'screenshot-requested', null);
  await expect(crumb(page)).toHaveText('Edit an image');
  expect(await calls(page, 'screenshot_capture')).toHaveLength(1);
  await expect(page.locator('#v-tool')).toContainText('Drop an image or screenshot');
  // Cancelled in macOS's picker: nothing changes.
  await page.locator('.ni[data-nav="tools"]').click();
  await page.evaluate(() => { window.__shot = null; });
  await fire(page, 'quick-access', { action: 'screenshot' });
  await expect.poll(() => calls(page, 'screenshot_capture').then(c => c.length)).toBe(2);
  await expect(page.locator('#v-tools')).toBeVisible();
  expect(problems).toEqual([]);
});

test('locked: the screenshot asks to activate; checking then active configures the shortcut again', async ({ page }) => {
  await start(page, { lic: 'locked' });
  await fire(page, 'screenshot-requested', null);
  await expect(page.locator('#v-activate')).toBeVisible();
  expect(await calls(page, 'screenshot_capture')).toEqual([]);
  const before = (await calls(page, 'screenshot_shortcut_configure')).length;
  await page.evaluate(() => { window.__lic = 'active'; window.__listeners['license-state-changed']({ payload: 'active' }); });
  await expect.poll(() => calls(page, 'screenshot_shortcut_configure').then(c => c.length)).toBe(before + 1);
  expect((await calls(page, 'window_snap_set_edge_enabled')).at(-1)).toEqual({ enabled: true });
});

test('capture bar, launcher, notices, meeting card and media hand-offs open their page', async ({ page }) => {
  const { problems } = await start(page);
  await fire(page, 'capture-bar-settings', null);
  await expect(page.locator('#v-settings h1')).toHaveText(/Screenshots/);
  await fire(page, 'capture-bar-edit', { image: 'iVBORw0KGgo=', name: 'Shot.png', mime: 'image/png', tool: 'crop' });
  await expect(crumb(page)).toHaveText('Edit an image');
  await fire(page, 'launcher-open-tool', { toolId: 'pdf_merge' });
  await expect(crumb(page)).toHaveText('Merge');
  await fire(page, 'launcher-open-tool', { toolId: 'not_a_tool' });
  await expect(page.locator('#toastt')).toHaveText('That tool is not available in this build.');
  await fire(page, 'launcher-open-setting', { settingId: 'windows.edge-drag' });
  await expect(page.locator('#v-settings h1')).toHaveText(/Windows/);
  await fire(page, 'launcher-open-setting', { settingId: 'constructor' });
  await expect(page.locator('#toastt')).toHaveText('That setting is not available in this build.');
  await fire(page, 'global-desktop-notice', { message: 'The snippet could not be pasted.' });
  await expect(page.locator('#toastt')).toHaveText('The snippet could not be pasted.');
  // A meeting card this window did not make is ignored, as in 1.0.190 (the card round trip is in audio-real.spec.mjs).
  await fire(page, 'meeting-result-action', { id: 'm1', action: 'open-notes' });
  await expect(crumb(page)).toHaveText('Settings');
  await fire(page, 'officekit-media-file-drop', { id: 'sel-9', files: [] });
  await expect(crumb(page)).toHaveText('Shrink or convert media');
  await fire(page, 'officekit-media-file-drop-error', { message: 'Drop at most 30 files at a time' });
  await expect(page.locator('#toastt')).toHaveText('Drop at most 30 files at a time');
  await page.locator('.ni[data-nav="tools"]').click();
  // ⌃⇧C prepares the clipboard image where you are, as 1.0.190 did (Phase H; ui-tests/screenshot-real.spec.mjs covers a
  // prepared copy); with no readable image here it says so and opens nothing.
  await fire(page, 'officekit-media-clipboard-hotkey', null);
  await expect(page.locator('#toastt')).toHaveText(/clipboard/i);
  await expect(crumb(page)).toHaveText('Tools');
  expect(problems).toEqual([]);
});

test('menu-bar meters: only the switched-on drawers get real readings, every 5 s, every 2 s on Start', async ({ page }) => {
  const { api, problems } = await start(page, { stats: { configured: true, cpu: true } });
  await expect.poll(() => calls(page, 'menu_drawers_update').then(c => c.length)).toBeGreaterThan(0);
  const model = JSON.parse((await calls(page, 'menu_drawers_update')).at(-1).payload);
  expect(model.drawers.map(d => d.id)).toEqual(['cpu']);
  expect(model.drawers[0].bar).toBe('CPU 14%');
  expect(model.drawers[0].rows[0]).toMatchObject({ pid: 4242, name: 'Numbers', killable: true });
  expect(model.drawers[0].foot).toBe('Updates every 2 s');
  expect(await calls(page, 'tray_stats_update')).toContainEqual({ text: '' });
  expect(api.some(c => c.path === '/api/system/processes?limit=100&sort_by=cpu')).toBe(true);
  // Away from Start the cadence is 5 s.
  await page.locator('.ni[data-nav="tools"]').click();
  await expect.poll(async () => JSON.parse((await calls(page, 'menu_drawers_update')).at(-1).payload).drawers[0].foot, { timeout: 8000 }).toBe('Updates every 5 s');
  // The cable went in or out: the shell asks, and a new reading is taken at once, not at the next turn.
  const asked = () => api.filter(c => c.path === '/api/system/metrics').length, before = asked();
  await fire(page, 'menu-stats-tick', { power: true });
  await expect.poll(asked, { timeout: 1500 }).toBeGreaterThan(before);
  // A switch turned on in Quick controls applies at once; turning all off removes the drawers.
  await fire(page, 'menu-stats-changed', { cpu: true, ram: true });
  await expect.poll(async () => JSON.parse((await calls(page, 'menu_drawers_update')).at(-1).payload).drawers.map(d => d.id)).toEqual(['cpu', 'ram']);
  await fire(page, 'menu-stats-changed', {});
  await expect.poll(() => calls(page, 'menu_drawers_remove').then(c => c.length)).toBeGreaterThan(0);
  expect(problems).toEqual([]);
});

test('menu-bar drawers: Quit an app and Check now go to the local API', async ({ page }) => {
  const { api } = await start(page, { stats: { configured: true, cpu: true, network: true } });
  await expect.poll(() => calls(page, 'menu_drawers_update').then(c => c.length)).toBeGreaterThan(0);
  await fire(page, 'quick-access', { action: 'drawer-quit', pid: 4242 });
  await expect.poll(() => api.filter(c => c.path === '/api/system/processes/terminate').map(c => JSON.parse(c.body))).toEqual([{ pid: 4242, force: false }]);
  await fire(page, 'quick-access', { action: 'network-check' });
  await expect.poll(() => api.some(c => c.path === '/api/network/health')).toBe(true);
  await expect.poll(async () => JSON.parse((await calls(page, 'menu_drawers_update')).at(-1).payload).drawers.find(d => d.id === 'net').networkHealth.headline).toBe('Network check unavailable');
});

test('nothing in the menu bar: no drawer payload, the tray text is cleared and the drawers removed', async ({ page }) => {
  await start(page, { stats: { configured: true } });
  await expect.poll(() => calls(page, 'menu_drawers_remove').then(c => c.length)).toBeGreaterThan(0);
  expect(await calls(page, 'tray_stats_update')).toContainEqual({ text: '' });
  await page.waitForTimeout(2500);
  expect(await calls(page, 'menu_drawers_update')).toEqual([]);
});

test('What’s new lists the newer versions from the release feed, as text', async ({ page }) => {
  const { problems } = await start(page);
  await fire(page, 'release-feed-open', {});
  const sheet = page.locator('#sheet.on');
  await expect(sheet).toContainText('9.0.1');
  await expect(sheet).toContainText('19 Dec 2026');
  await expect(sheet).toContainText('Copy text in screenshots');
  await expect(sheet).toContainText('PDF previews <b>open</b>');
  await expect(sheet).not.toContainText('Old news');
  await expect(sheet).not.toContainText('CAGR');
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  expect(problems).toEqual([]);
});

test('What’s new says so when the feed cannot be read or loaded', async ({ page }) => {
  await start(page, { feed: '{"schema":2}' });
  await fire(page, 'release-feed-open', {});
  await expect(page.locator('#sheet.on')).toContainText('What’s new could not be read.');
  await page.evaluate(() => { window.__feed = null; });
  await fire(page, 'release-feed-open', {});
  await expect(page.locator('#sheet.on')).toContainText('What’s new could not be loaded.');
});
