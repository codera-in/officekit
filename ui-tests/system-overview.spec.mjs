import { expect, test } from '@playwright/test';
import { routeAuthenticatedApi, waitForAppReady } from './authenticated-app.mjs';

// Item 12 (approved mock system-overview, 2026-12-04): System overview loads fully on open, with one button.
const GIB = 1024 ** 3;
const SHOTS = process.env.OFFICEKIT_UI_SHOTS_DIR;

const metrics = ({ battery = true, diskPercent = 91 } = {}) => ({
  cpu_percent: 31.2, memory_percent: 85.3, storage_percent: diskPercent, volume_label: 'Macintosh HD',
  upload_bytes_per_second: 0, download_bytes_per_second: 0, captured_at: new Date().toISOString(), sample_age_ms: 0, reasons: {},
  memory: { total_bytes: 32 * GIB, used_bytes: Math.round(27.3 * GIB), app_bytes: 20 * GIB, wired_bytes: 4 * GIB, compressed_bytes: 3 * GIB, free_bytes: 5 * GIB },
  memory_pressure: 'normal', swap: { used_bytes: Math.round(1.4 * GIB), total_bytes: 2 * GIB, percent: 70 },
  load_average: [35.31, 30.2, 28.4], uptime_seconds: 3 * 86400 + 4 * 3600 + 120,
  disk: { used_bytes: Math.round(494e9 * diskPercent / 100), total_bytes: 494e9 },
  cpu_topology: { model: 'Apple M1 Max', performance_cores: 8, efficiency_cores: 2 },
  gpu: { model: 'Apple M1 Max', core_count: 24 },
  battery: battery ? { percent: 84, power_source: 'ac', state: 'charged', cycle_count: 312, health_percent: 92 } : null,
});
const app = (pid, name, cpu, memoryBytes, processCount = 1) => ({
  name, pid, process_count: processCount, process_names: [name], cpu_percent: cpu, gpu_percent: null,
  memory_bytes: memoryBytes, memory_mb: memoryBytes / 1024 ** 2, memory_percent: memoryBytes / (32 * GIB) * 100, status: 'running', is_killable: true,
});
const applications = [
  app(4101, 'Superset', 54, Math.round(4.7 * GIB), 57), app(4102, 'Antigravity', 17, 982 * 1024 ** 2, 15),
  app(4103, 'MenuBarAgent', 16, 120 * 1024 ** 2), app(4104, 'Google Chrome', 11, Math.round(8.3 * GIB), 91),
];

async function stubSystem(page, options = {}) {
  const sorts = [];
  await page.route(url => url.pathname === '/api/system/metrics', route => route.fulfill({ json: metrics(options) }));
  await page.route(url => url.pathname === '/api/system/processes', route => {
    const sort = new URL(route.request().url()).searchParams.get('sort_by');
    sorts.push(sort);
    const list = sort === 'memory' ? [...applications].sort((a, b) => b.memory_bytes - a.memory_bytes) : applications;
    return route.fulfill({ json: { processes: [], applications: list, total_applications: list.length, total_count: 200, captured_at: new Date().toISOString() } });
  });
  return sorts;
}

async function openSystem(page, options) {
  await routeAuthenticatedApi(page);
  const sorts = options === false ? [] : await stubSystem(page, options);
  await page.goto('/');
  await waitForAppReady(page);
  await page.evaluate(() => switchTab('system'));
  await expect(page.locator('#tab-system')).toHaveAttribute('data-loaded', 'true', { timeout: 8000 });
  return sorts;
}

// AGENTS.md Button Limit: tabs and segmented toggles, in-text links and row actions are not counted.
const countedButtons = page => page.locator('#tab-system').evaluate(root => [...root.querySelectorAll('button')]
  .filter(button => button.getClientRects().length && getComputedStyle(button).visibility !== 'hidden')
  .filter(button => !button.matches('.ok-text-link, .ok-segment, .ok-row-action, [role="tab"]'))
  .map(button => button.textContent.trim()));

test('opens fully loaded from the real local API with one button and no Load, Show or Refresh', async ({ page }) => {
  await openSystem(page, false);
  await expect(page.locator('#system-cpu-value')).toHaveText(/^\d+%$/);
  await expect(page.locator('#system-memory-unit')).toContainText(/of \d+(\.\d)? GB/);
  await expect(page.locator('#system-disk-unit')).toContainText('free');
  await expect(page.locator('#system-this-mac dt')).toContainText(['Chip', 'Memory', 'Storage', 'macOS']);
  await expect(page.locator('#system-suggestions .ok-sysov-rec').first()).toBeVisible();
  await expect(page.locator('#system-copy-summary')).toBeEnabled();
  await expect(page.locator('#tab-system details, #tab-system summary')).toHaveCount(0);
  expect(await countedButtons(page)).toEqual(['Copy summary']);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/system-overview-live.png`, fullPage: false });
});

test('tiles, table, suggestions and This Mac match the approved mock', async ({ page }) => {
  await openSystem(page);
  await expect(page.locator('#system-cpu-value')).toHaveText('31%');
  await expect(page.locator('#system-cpu-detail')).toHaveText('load 35.3');
  await expect(page.locator('#system-memory-value')).toHaveText('27.3');
  await expect(page.locator('#system-memory-unit')).toHaveText(' of 32 GB');
  await expect(page.locator('#system-memory-pressure')).toHaveText('Normal pressure');
  await expect(page.locator('#system-memory-swap')).toHaveText(' · swap 1.4 GB');
  await expect(page.locator('#system-disk-value')).toHaveText('44');
  await expect(page.locator('#system-disk-detail')).toHaveText('91% full');
  await expect(page.locator('#system-battery-value')).toHaveText('84%');
  await expect(page.locator('#system-battery-detail')).toHaveText('On power · health 92% · 312 cycles');
  await expect(page.locator('#system-apps-body tr')).toHaveCount(4);
  await expect(page.locator('#system-apps-body tr').first()).toContainText('Superset57');
  await expect(page.locator('#system-this-mac')).toContainText('Apple M1 Max · 10 CPU · 24 GPU cores');
  await expect(page.locator('#system-this-mac')).toContainText('3 days 4 h');
  await expect(page.locator('#system-this-mac')).not.toContainText(/serial/i);
  // Suggestion rules: disk over 90% links to Storage; Chrome holds more than a quarter of 32 GB.
  const warnings = page.locator('#system-suggestions [data-tone="warn"]');
  await expect(warnings).toHaveCount(2);
  await expect(warnings.nth(0)).toContainText('Disk is 91% full');
  await expect(warnings.nth(0).getByRole('button', { name: 'Review in Storage' })).toBeVisible();
  await expect(warnings.nth(1)).toContainText('Google Chrome is using 8.3 GB of memory');
  await expect(warnings.nth(1)).toContainText('91 processes.');
  await expect(page.locator('#system-suggestion-count')).toHaveText('· 2 suggestions');
  await expect(page.locator('#system-suggestions [data-tone="ok"]').last()).toBeVisible();
  expect(await countedButtons(page)).toEqual(['Copy summary']);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/system-overview.png`, fullPage: false });
});

test('the battery tile is hidden on a Mac without a battery, and passing checks show ticks', async ({ page }) => {
  await openSystem(page, { battery: false, diskPercent: 40 });
  await expect(page.locator('#system-tile-battery')).toBeHidden();
  await expect(page.locator('#system-tiles')).toHaveAttribute('data-count', '3');
  await expect(page.locator('[data-suggestion="disk"]')).toHaveAttribute('data-tone', 'ok');
  await expect(page.locator('[data-suggestion="disk"]')).toContainText('Disk has room');
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/system-overview-no-battery.png`, fullPage: false });
});

test('sorting by Memory and Energy asks the API for that order; Quit shows on hover and asks first', async ({ page }) => {
  const sorts = await openSystem(page);
  await page.getByRole('tab', { name: 'Energy' }).click();
  await expect(page.getByRole('tab', { name: 'Energy' })).toHaveAttribute('aria-selected', 'true');
  await expect.poll(() => sorts.includes('energy')).toBe(true);
  await page.getByRole('tab', { name: 'Memory' }).click();
  await expect.poll(() => sorts.includes('memory')).toBe(true);
  const row = page.locator('#system-apps-body tr').nth(1);
  const quit = row.getByRole('button', { name: /^Quit / });
  await expect(quit).toHaveCSS('opacity', '0');
  await row.hover();
  await expect(quit).toHaveCSS('opacity', '1');
  let terminate = null;
  await page.route(url => url.pathname === '/api/system/processes/terminate', route => { terminate = route.request().postDataJSON(); return route.fulfill({ json: { success: true, pid: 4101, name: 'Superset', message: 'ok' } }); });
  page.once('dialog', dialog => dialog.dismiss());
  await quit.click();
  expect(terminate).toBeNull();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/system-overview-quit-hover.png`, fullPage: false });
});

test('Copy summary copies This Mac and the four tile values, never app names', async ({ page }) => {
  await openSystem(page);
  await page.evaluate(() => { window.__copied = []; window.officekitCopyResultText = async text => { window.__copied.push(text); }; });
  await page.locator('#system-copy-summary').click();
  const [text] = await page.evaluate(() => window.__copied);
  expect(text).toContain('This Mac\n');
  expect(text).toContain('Chip: Apple M1 Max · 10 CPU · 24 GPU cores');
  expect(text).toContain('CPU: 31% · load 35.3');
  expect(text).toContain('Memory: 27.3 of 32 GB · Normal pressure · swap 1.4 GB');
  expect(text).toContain('Disk: 44 GB free · 91% full');
  expect(text).toContain('Battery: 84% · On power · health 92% · 312 cycles');
  for (const name of applications.map(item => item.name)) expect(text).not.toContain(name);
});

test('System Information and CPU & Memory Overview both open the System overview', async ({ page }) => {
  await openSystem(page);
  for (const id of ['system_info', 'system_resources']) {
    await page.evaluate(() => switchTab('tools'));
    await page.evaluate(toolId => selectSearchTool(toolId), id);
    await expect(page.locator('#tab-system')).toBeVisible();
    await expect(page.locator('#system-heading')).toHaveText('System overview');
  }
});
