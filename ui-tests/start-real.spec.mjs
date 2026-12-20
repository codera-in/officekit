import { expect, test } from '@playwright/test';
import { routeAuthenticatedApi } from './authenticated-app.mjs';
import { stubNativeLicense } from './license-state.mjs';

// Start reads this Mac (plan 2026-12-19-redesign-phase-b-start, Task B3). The local API answers with fixed samples.
const GIB = 1024 ** 3;
const METRICS = {
  cpu_percent: 14.4, cpu_cores_percent: [20, 18, 9, 7, 5, 4, 3, 2], load_average: [2.1, 2.4, 2.6], volume_label: 'Macintosh HD',
  memory: { total_bytes: 18 * GIB, used_bytes: 11.4 * GIB, app_bytes: 6.9 * GIB, wired_bytes: 2.6 * GIB, compressed_bytes: 1.9 * GIB, free_bytes: 6.6 * GIB },
  memory_pressure: 'normal', swap: { used_bytes: 0.4 * GIB, total_bytes: 2 * GIB, percent: 20 },
  download_bytes_per_second: 420_000, upload_bytes_per_second: 36_000,
  disk: { total_bytes: 494_400_000_000, used_bytes: 341_000_000_000 },
  battery: { percent: 82, power_source: 'battery', state: 'discharging', time_remaining_seconds: 312 * 60, cycle_count: 212, health_percent: 88 },
  sensors: [{ name: 'PMU tdie1', current_c: 51 }], gpu: { utilization_percent: 9 }, uptime_seconds: 2 * 86400 + 3 * 3600 + 5 * 60,
  cpu_topology: { model: 'Apple M4' }, bluetooth: [{ name: 'Trackpad', percent: 15 }],
};
const INFO = { os_version: '26.1', model_name: 'Mac Studio', memory_total_gb: 18 };
const ENERGY = { applications: [{ name: 'Keynote', pid: 77, memory_bytes: GIB }, { name: 'Music', pid: 78, memory_bytes: GIB }] };
const PROCESSES = { applications: [{ name: 'Numbers', pid: 4242, memory_bytes: 2.5 * GIB, is_killable: true }, { name: 'Pages', pid: 4343, memory_bytes: 1.25 * GIB, is_killable: true }] };

async function serve(page, { metrics = METRICS, down = false } = {}) {
  const calls = [];
  await routeAuthenticatedApi(page);
  await page.route('**/api/system/**', route => {
    const { pathname } = new URL(route.request().url());
    calls.push({ path: pathname, method: route.request().method(), body: route.request().postData() });
    if (down) return route.fulfill({ status: 503, contentType: 'application/json', body: '{"detail":"System information is unavailable."}' });
    if (pathname.endsWith('/metrics')) return route.fulfill({ json: metrics });
    if (pathname.endsWith('/info')) return route.fulfill({ json: INFO });
    if (pathname.endsWith('/processes')) return route.fulfill({ json: new URL(route.request().url()).searchParams.get('sort_by') === 'energy' ? ENERGY : PROCESSES });
    if (pathname.endsWith('/processes/terminate')) return route.fulfill({ json: { success: true, pid: 4242, name: 'Numbers', message: 'Process terminated.' } });
    return route.fulfill({ status: 404, json: {} });
  });
  await page.route('**/api/storage-scans/latest', route => route.fulfill({ status: 404, json: { detail: 'No storage check yet.' } }));
  return calls;
}

async function open(page) {
  const problems = [];
  page.on('pageerror', e => problems.push(e.message));
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) problems.push(m.text()); });
  await page.goto('/');
  await expect(page.locator('#v-start')).toBeVisible();
  return problems;
}

const start = page => page.locator('#v-start');
// The memory list sits in the panel of the strip's "Using the most memory" item (owner, 2026-12-20).
const memory = async page => { await page.locator('[data-fact="apps"]').click(); await expect(page.locator('#factpop #d-procs')).toBeVisible(); };

test('Start puts Work on files and Your tools first, with This Mac as a strip below them', async ({ page }) => {
  await serve(page);
  await open(page);
  await expect(page.locator('#v-start .sechead h2')).toHaveText(['Work on files', 'Your tools', 'This Mac']);
  // The strip keeps every reading: the four tiles and one row of facts, the memory list among them.
  await expect(page.locator('#v-start .dash .tile')).toHaveCount(4);
  await expect(page.locator('#v-start .mfacts [data-fact]')).toHaveCount(5);
  await expect(page.locator('#d-top')).toHaveText('Numbers');
  await expect(page.locator('#d-tops')).toHaveText('2.50 GB');
});

test('Start shows this Mac\'s readings, not the prototype\'s', async ({ page }) => {
  await serve(page);
  await open(page);
  await expect(page.locator('#d-cpu')).toHaveText('14%');
  await expect(page.locator('#d-mem')).toHaveText('11.4of 18 GB');
  await expect(page.locator('#d-mems')).toHaveText('Pressure Normal · swap 0.4 GB');
  await expect(start(page)).toContainText('153.4GB free of 494');
  await expect(page.locator('#d-net')).toHaveText('420 KB/sdown');
  await expect(page.locator('#d-nets')).toHaveText('36 KB/s up');
  await expect(page.locator('#d-batt')).toHaveText('82%');
  await expect(page.locator('#d-batts')).toHaveText('5 h 12 min left · health 88%');
  await expect(page.locator('#d-temp')).toHaveText('51°C');
  await expect(page.locator('#d-up')).toHaveText('2 d 3 h 5 min');
  await expect(start(page)).toContainText('Mac Studio');
  await expect(start(page)).toContainText('Apple M4 · 18 GB');
  await memory(page);
  await expect(page.locator('#d-procs .prow').first()).toContainText('Numbers2.50 GB');
  // The prototype's samples and the label the API cannot know (owner ruling 6) are gone.
  const shown = await start(page).innerText();
  for (const sample of ['MacBook Pro', 'Safari', 'Xcode', 'Wi-Fi', 'Apple M3 Pro', 'AirPods']) expect(shown).not.toContain(sample);
});

test('a desktop Mac with no Bluetooth devices hides Battery and Bluetooth', async ({ page }) => {
  await serve(page, { metrics: { ...METRICS, battery: null, bluetooth: null } });
  await open(page);
  await expect(page.locator('#d-cpu')).toHaveText('14%');
  await expect(page.locator('[data-fact="batt"]')).toBeHidden();
  await expect(page.locator('[data-fact="bt"]')).toBeHidden();
  await expect(page.locator('[data-fact="temp"]')).toBeVisible();
});

test('with the API down every reading is a dash, with no sample numbers and no errors', async ({ page }) => {
  await serve(page, { down: true });
  const problems = await open(page);
  await page.waitForTimeout(2500);
  for (const id of ['#d-cpu', '#d-mem', '#d-net', '#d-up']) await expect(page.locator(id)).toHaveText('—');
  await expect(page.locator('[data-fact="apps"]')).toBeHidden();
  await expect(page.locator('#d-procs .prow')).toHaveCount(0);
  const shown = await start(page).innerText();
  for (const sample of ['MacBook Pro', 'Safari', 'Wi-Fi', '82%']) expect(shown).not.toContain(sample);
  expect(problems).toEqual([]);
});

test('no requests while the window is hidden; one fresh read on return', async ({ page }) => {
  const calls = await serve(page);
  await open(page);
  await expect(page.locator('#d-cpu')).toHaveText('14%');
  await page.evaluate(() => { Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' }); document.dispatchEvent(new Event('visibilitychange')); });
  const before = calls.length;
  await page.waitForTimeout(4500);
  expect(calls.length).toBe(before);
  await page.evaluate(() => { Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' }); document.dispatchEvent(new Event('visibilitychange')); });
  await expect.poll(() => calls.filter((c, i) => i >= before && c.path.endsWith('/metrics')).length).toBeGreaterThan(0);
});

test('Quit asks first, then quits that app by its process id', async ({ page }) => {
  const calls = await serve(page);
  await open(page);
  await memory(page);
  await page.locator('#d-procs [data-paid="quit"]').first().click();
  await expect(page.locator('#sheet')).toContainText('Quit Numbers?');
  await page.locator('#sheet [data-act="doquit"]').click();
  await expect.poll(() => calls.find(c => c.path.endsWith('/terminate'))).toBeTruthy();
  const quit = calls.find(c => c.path.endsWith('/terminate'));
  expect(quit.method).toBe('POST');
  expect(JSON.parse(quit.body)).toEqual({ pid: 4242, force: false });
});

test('Quit on a locked Mac opens Activate and quits nothing', async ({ page }) => {
  await stubNativeLicense(page, 'locked');
  // The local API's token and origin, which the stub's locked state would otherwise refuse.
  await page.addInitScript(() => {
    const invoke = window.__TAURI__.core.invoke;
    window.__TAURI__.core.invoke = (command, args) => command === 'officekit_api_token' ? Promise.resolve('0123456789abcdef0123456789abcdef')
      : command === 'officekit_api_origin' ? Promise.resolve('http://127.0.0.1:8000') : invoke(command, args);
  });
  const calls = await serve(page);
  await open(page);
  await memory(page);
  await page.locator('#d-procs [data-paid="quit"]').first().click();
  await expect(page.locator('#v-activate')).toBeVisible();
  expect(calls.some(c => c.path.endsWith('/terminate'))).toBe(false);
});

// System overview reads the same readings; it is wired in its own phase but must open meanwhile.
test('System overview still opens while this Mac\'s readings are empty', async ({ page }) => {
  await serve(page, { down: true });
  const problems = await open(page);
  await page.locator('[data-nav="tools"]').click();
  await page.locator('[data-tool="system_resources"]:visible').first().click();
  await expect(page.locator('#v-tool')).toContainText('What’s using your Mac');
  await page.waitForTimeout(1500);
  expect(problems).toEqual([]);
});

// The four facts open panels with what is behind them (Task B4), from this Mac only.
const fact = async (page, k) => { await page.locator(`[data-fact="${k}"]`).click(); const p = page.locator('#factpop'); await expect(p).toBeVisible(); return p; };

test('Battery panel: this Mac\'s charge, health and cycles, and the apps using the most energy by name only', async ({ page }) => {
  await serve(page, { metrics: { ...METRICS, battery: { ...METRICS.battery, designed_capacity_mah: 6000, full_charge_capacity_mah: 5280, temperature_c: 29.5, power_w: 7.2, voltage_v: 12.3, current_a: -0.6 } } });
  await open(page);
  await expect(page.locator('#d-batt')).toHaveText('82%');
  const p = await fact(page, 'batt');
  await expect(p).toContainText('On battery · 5 h 12 min left');
  await expect(p).toContainText('Health88%');
  await expect(p).toContainText('Cycles212');
  await expect(p).toContainText('29.5 °C');
  await expect(p.locator('.fp-en')).toHaveText(['Keynote', 'Music']);
  await expect(p.locator('.fp-en b')).toHaveCount(0);
  for (const sample of ['Safari', '6.8 W']) expect(await p.innerText()).not.toContain(sample);
});

test('Temperature panel: only the sensors this Mac has; no thermal state or fans without the native reading', async ({ page }) => {
  await serve(page);
  await open(page);
  await expect(page.locator('#d-temp')).toHaveText('51°C');
  const p = await fact(page, 'temp');
  await expect(p.locator('.fp-row')).toHaveCount(1);
  await expect(p).toContainText('51 °C');
  const text = await p.innerText();
  for (const gone of ['GPU', 'SSD', 'Thermal state', 'Fans', 'too cool']) expect(text).not.toContain(gone);
});

test('Temperature panel: thermal state and fans from the native shell', async ({ page }) => {
  await stubNativeLicense(page, 'active');
  await page.addInitScript(() => {
    const invoke = window.__TAURI__.core.invoke;
    window.__TAURI__.core.invoke = (command, args) => command === 'officekit_api_token' ? Promise.resolve('0123456789abcdef0123456789abcdef')
      : command === 'officekit_api_origin' ? Promise.resolve('http://127.0.0.1:8000')
      : command === 'system_hardware_metrics' ? Promise.resolve({ thermal_state: 'fair', fans: [{ name: 'Left fan', rpm: 2100 }] }) : invoke(command, args);
  });
  await serve(page);
  await open(page);
  await expect(page.locator('#d-temp')).toHaveText('51°C');
  const p = await fact(page, 'temp');
  await expect(p).toContainText('Thermal stateFair');
  await expect(p).toContainText('FansLeft fan 2,100 RPM');
});

test('Up for panel: when this Mac started and its macOS, with no made-up update date', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-18T10:40:00'));
  await serve(page);
  await open(page);
  await expect(page.locator('#d-up')).toHaveText('2 d 3 h 5 min');
  const p = await fact(page, 'up');
  await expect(p).toContainText('StartedWed 16 Dec, 07:35');
  await expect(p).toContainText('macOS26.1');
  expect(await p.innerText()).not.toContain('Last update');
});

test('Bluetooth panel: each device with the one level macOS gives', async ({ page }) => {
  await serve(page, { metrics: { ...METRICS, bluetooth: [{ name: 'AirPods Pro', percent: 70 }, { name: 'Trackpad', percent: 15 }] } });
  await open(page);
  const p = await fact(page, 'bt');
  await expect(p.locator('.fp-dev')).toHaveCount(2);
  await expect(p.locator('.fp-dev').first()).toContainText('AirPods Pro');
  await expect(p.locator('.fp-dev').first()).toContainText('70%');
  await expect(p.locator('.fp-dev').nth(1)).toContainText('Charge soon');
  for (const part of ['Left', 'Right', 'Case']) expect(await p.innerText()).not.toContain(part);
});

// Final review (Phase B).
test('charging: the tile and panel say time to full, and health matches in both', async ({ page }) => {
  await serve(page, { metrics: { ...METRICS, battery: { ...METRICS.battery, power_source: 'ac', state: 'charging', time_remaining_seconds: 83 * 60, health_percent: 100, designed_capacity_mah: 6000, full_charge_capacity_mah: 5580 } } });
  await open(page);
  await expect(page.locator('#d-batts')).toHaveText('1 h 23 min to full · health 100%');
  const p = await fact(page, 'batt');
  await expect(p).toContainText('Charging · 1 h 23 min to full');
  await expect(p).toContainText('Health100%');
  expect(await p.innerText()).not.toContain('left');
});

test('the CPU tile names its cores once the first reading arrives', async ({ page }) => {
  await serve(page);
  await open(page);
  await expect(page.locator('#v-start .tile').first()).toContainText('8 cores');
});

test('Quit shows only on apps macOS lets OfficeKit quit', async ({ page }) => {
  await routeAuthenticatedApi(page);
  await serve(page);
  await page.route('**/api/system/processes**', route => route.fulfill({ json: { applications: [
    { name: 'Finder', pid: 1, memory_bytes: 3 * GIB, is_killable: false }, { name: 'Notes', pid: 2, memory_bytes: GIB, is_killable: true }] } }));
  await open(page);
  await memory(page);
  await expect(page.locator('#d-procs .prow')).toHaveCount(2);
  await expect(page.locator('#d-procs .prow').first().locator('[data-paid="quit"]')).toHaveCount(0);
  await expect(page.locator('#d-procs .prow').nth(1).locator('[data-paid="quit"]')).toHaveCount(1);
});

test('System overview never prints null, undefined or a made-up zero uptime', async ({ page }) => {
  await serve(page, { down: true });
  await open(page);
  await page.locator('[data-nav="tools"]').click();
  await page.locator('[data-tool="system_resources"]:visible').first().click();
  await expect(page.locator('#v-tool')).toContainText('What’s using your Mac');
  const text = await page.locator('#v-tool').innerText();
  for (const junk of ['null', 'undefined', 'NaN', '0 h 0 min']) expect(text).not.toContain(junk);
});
