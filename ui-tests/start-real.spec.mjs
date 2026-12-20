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
const PROCESSES = { applications: [{ name: 'Numbers', pid: 4242, memory_bytes: 2.5 * GIB }, { name: 'Pages', pid: 4343, memory_bytes: 1.25 * GIB }] };

async function serve(page, { metrics = METRICS, down = false } = {}) {
  const calls = [];
  await routeAuthenticatedApi(page);
  await page.route('**/api/system/**', route => {
    const { pathname } = new URL(route.request().url());
    calls.push({ path: pathname, method: route.request().method(), body: route.request().postData() });
    if (down) return route.fulfill({ status: 503, contentType: 'application/json', body: '{"detail":"System information is unavailable."}' });
    if (pathname.endsWith('/metrics')) return route.fulfill({ json: metrics });
    if (pathname.endsWith('/info')) return route.fulfill({ json: INFO });
    if (pathname.endsWith('/processes')) return route.fulfill({ json: PROCESSES });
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
