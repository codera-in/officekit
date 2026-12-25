import { expect, test } from '@playwright/test';
import { buttonCount } from './catalogue-real.mjs';
import { calls, openSettings, pane, startSettings } from './settings-stub.mjs';

// Settings › Menu bar on a stubbed shell: the switches are the shell's own, the looks go out with the drawers, and the
// preview shows this Mac's readings.
const GB = 1024 ** 3;
const METRICS = { cpu_percent: 37.2, cpu_cores_percent: [20, 60, 90, 10], memory_percent: 86.9, storage_percent: 33.1, upload_bytes_per_second: 40 * 1024, download_bytes_per_second: 512 * 1024,
  captured_at: '2026-12-21T09:00:00.000Z', memory: { total_bytes: 32 * GB, used_bytes: 27 * GB }, disk: { used_bytes: 300 * GB, total_bytes: 900 * GB }, battery: { percent: 80, state: 'charging', power_source: 'ac' } };
const NATIVE = {
  menu_stats_status: 'fn:(a,w)=>(w.__ms ||= { cpu: true, ram: false, network: true, configured: true })',
  quick_controls_set_tool: `fn:async(a,w)=>{ if (a.tool === 'menuStorage') throw 'Could not save menu bar stats';
    const key = { menuCpu: 'cpu', menuRam: 'ram', menuNetwork: 'network', menuBattery: 'battery' }[a.tool]; w.__ms = { ...w.__ms, [key]: a.enabled };
    for (const f of w.__listeners['menu-stats-changed'] || []) f({ payload: w.__ms }); return {}; }`,
};
async function start(page, { metrics = METRICS, ...extra } = {}) {
  const problems = await startSettings(page, { native: NATIVE, ...extra, api: {
    '/api/system/metrics': route => route.fulfill({ json: metrics }), '/api/system/processes*': route => route.fulfill({ json: { applications: [] } }) } });
  await openSettings(page, 'menubar');
  return problems;
}
const drawers = async page => { const all = await calls(page, 'menu_drawers_update'); return all.length ? JSON.parse(all.at(-1).payload).drawers : []; };
const sw = (page, k) => pane(page).locator(`[data-mbw-on="${k}"]`);
const row = (page, k) => pane(page).locator(`[data-mbw-toggle="${k}"]`);

test('the switches are what the shell has on, and the preview shows this Mac', async ({ page }) => {
  const problems = await start(page);
  await expect(sw(page, 'cpu')).toHaveAttribute('aria-checked', 'true');
  await expect(sw(page, 'net')).toHaveAttribute('aria-checked', 'true');
  await expect(sw(page, 'ram')).toHaveAttribute('aria-checked', 'false');
  await expect(page.locator('#mbw-prev')).toHaveText(/37%\s*512K/);
  await expect(page.locator('#mbw-prev svg.mface')).toHaveCount(2); // a new Mac starts with the faces
  await sw(page, 'ram').click();
  await expect.poll(() => calls(page, 'quick_controls_set_tool')).toEqual([{ tool: 'menuRam', enabled: true }]);
  await expect(page.locator('#mbw-prev')).toContainText('87%');
  await expect.poll(async () => (await drawers(page)).map(d => d.id)).toEqual(['cpu', 'ram', 'net']);
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  expect(problems).toEqual([]);
});

test('style, label, color and order reach the menu bar and are kept after a restart', async ({ page }) => {
  await start(page);
  await expect(page.locator('#mbw-prev')).toContainText('37%');
  await row(page, 'cpu').click();
  await pane(page).locator('[data-mbw="style"][data-k="cpu"][data-v="ring"]').click();
  await pane(page).locator('[data-mbw="color"][data-k="cpu"][data-v="load"]').click();
  await pane(page).locator('[data-mbw="label"][data-k="cpu"][data-v="false"]').click();
  await expect.poll(async () => (await drawers(page)).find(d => d.id === 'cpu')?.look).toEqual({ style: 'ring', icon: false, color: 'load', value: 37, text: '37%' });
  await row(page, 'net').focus();
  for (let i = 0; i < 5; i++) await page.keyboard.press('Alt+ArrowUp');
  await expect.poll(async () => (await drawers(page)).map(d => d.id)).toEqual(['net', 'cpu']);
  expect(await calls(page, 'quick_controls_set_tool')).toEqual([]);
  await page.reload();
  await openSettings(page, 'menubar');
  await expect(page.locator('#mbw-prev .mbw').first()).toHaveClass(/mbs-pal/);
  await expect(page.locator('#mbw-prev .mbw').nth(1)).toHaveClass(/mbs-ring/);
});

test('a face goes to the menu bar as a picture, in its own colors or in one', async ({ page }) => {
  await start(page);
  await row(page, 'cpu').click();
  const pick = v => pane(page).locator(`[data-mbw="style"][data-k="cpu"][data-v="${v}"]`), look = async () => (await drawers(page)).find(d => d.id === 'cpu')?.look;
  await pane(page).locator('[data-mbw="color"][data-k="cpu"][data-v="mono"]').click();
  await expect.poll(async () => { const l = await look(); return [l?.style, l?.color, /#[0-9a-f]{6}/.test(l?.face)]; }).toEqual(['pal', 'mono', false]);
  await expect(pane(page).locator('[data-mbw="label"][data-k="cpu"]')).toHaveCount(0); // the face is the label
  await pick('text').click();
  await expect.poll(async () => (await look())?.face).toBeUndefined();
  await pick('pal').click();
  await expect.poll(async () => /#4f8cff/.test((await look())?.face)).toBe(true);
});

test('a switch the shell refuses goes back and says why', async ({ page }) => {
  await start(page);
  await sw(page, 'ssd').click();
  await expect(page.locator('#toast, .toast').filter({ hasText: 'Could not save menu bar stats' }).first()).toBeVisible();
  await expect(sw(page, 'ssd')).toHaveAttribute('aria-checked', 'false');
  await expect(sw(page, 'cpu')).toHaveAttribute('aria-checked', 'true');
});

test('a change made in Quick controls shows here at once', async ({ page }) => {
  await start(page);
  await expect(sw(page, 'battery')).toHaveAttribute('aria-checked', 'false');
  await page.evaluate(() => { for (const f of window.__listeners['menu-stats-changed']) f({ payload: { cpu: false, battery: true, configured: true } }); });
  await expect(sw(page, 'battery')).toHaveAttribute('aria-checked', 'true');
  await expect(sw(page, 'cpu')).toHaveAttribute('aria-checked', 'false');
  expect(await calls(page, 'quick_controls_set_tool')).toEqual([]);
});

test('a Mac without a battery has no Battery row', async ({ page }) => {
  await start(page, { metrics: { ...METRICS, battery: null } });
  await expect(page.locator('#mbw-prev')).toContainText('37%');
  await expect(row(page, 'battery')).toBeHidden();
  await expect(row(page, 'bluetooth')).toBeVisible();
});

test('a Mac that is not activated can look, and nothing is sent', async ({ page }) => {
  await start(page, { lic: 'locked' });
  await expect(pane(page).locator('.ro-line')).toBeVisible();
  await sw(page, 'ram').click();
  expect(await calls(page, 'quick_controls_set_tool')).toEqual([]);
});
