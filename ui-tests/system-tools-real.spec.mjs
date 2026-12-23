import { goTool } from './go-tool.mjs';
import { expect, test } from '@playwright/test';
import { buttonCount, openApp, rec, serveCatalogue } from './catalogue-real.mjs';

// System on a stubbed API (plan 2026-12-20-redesign-phase-d5-files-storage-privacy, D5-2): System overview reads this
// Mac like Start does (no sample apps or numbers), Startup items and Security check load on open with 1.0.190's checks,
// switches go through the shell, and a locked Mac reads none of their paid routes.
const TOOLS = [rec('system_resources', 'CPU & Memory Overview', 'System'), rec('system_info', 'System Information', 'System'), rec('startup_items', 'Startup items', 'System'),
  rec('security_check', 'Security check', 'System'), rec('loan_emi', 'Loan EMI', 'Calculators')];
const GIB = 1024 ** 3;
const METRICS = { cpu_percent: 37.4, load_average: [2.1, 1.9, 1.7], memory: { total_bytes: 16 * GIB, used_bytes: 9.5 * GIB }, memory_pressure: 'normal', swap: { used_bytes: 0.4 * GIB },
  disk: { total_bytes: 500e9, used_bytes: 300e9 }, uptime_seconds: 90061, cpu_topology: { model: 'Apple M2', performance_cores: 4, efficiency_cores: 4 } };
const INFO = { model_name: 'MacBook Air', os_version: '15.2', architecture: 'arm64', memory_total_gb: 16 };
const APPS = { applications: [{ name: 'Northwind Editor', pid: 4242, cpu_percent: 12.5, memory_bytes: 5 * GIB, process_count: 3, is_killable: true }, { name: 'Finder', pid: 300, cpu_percent: 0.4, memory_bytes: 0.2 * GIB, is_killable: false }] };
const HEX = c => c.repeat(32);
const ITEM = (c, name, extra = {}) => ({ id: HEX(c), label: `com.example.${name.toLowerCase().replace(/\W/g, '')}`, name, publisher: 'Example Ltd', scope: 'user', enabled: true, loaded: true, broken: false, switchable: true, program: '/Applications/X.app', ...extra });
const STARTUP = { checkedAt: 1766200000, items: [ITEM('a', 'Sync helper'), ITEM('b', 'Old Tool', { broken: true, switchable: false, enabled: false }), ITEM('c', 'Updater', { scope: 'all', switchable: false })] };
const SEC_ITEMS = [['firewall', 'off', 'Incoming connections aren’t filtered.'], ['filevault', 'on', 'The startup disk is encrypted.'], ['gatekeeper', 'on', 'Only trusted apps.'],
  ['sip', 'off', 'Protected system files can be changed.'], ['xprotect', 'current', 'Definitions 5287.'], ['auto-security-updates', 'unknown', 'Could not be read.']].map(([id, state, detail]) => ({ id, state, detail, version: null }));
const SECURITY = { checkedAt: Date.now() / 1000, items: SEC_ITEMS, onCount: 3, attentionCount: 2 };

async function start(page, { lic = 'active', routes = {}, native = {} } = {}) {
  await page.addInitScript(([lic, native]) => {
    Object.assign(window, { __lic: lic, __calls: [], __native: native });
    const invoke = async (cmd, args) => {
      window.__calls.push({ command: cmd, args: args === undefined ? null : JSON.parse(JSON.stringify(args)) });
      if (cmd === 'license_state') return window.__lic;
      if (cmd === 'license_status') return { device_slots_used: 1, device_slots_allowed: 3 };
      if (cmd === 'file_intake_pending') return [];
      if (cmd in window.__native) { const a = window.__native[cmd]; if (a && a.throw) throw a.throw; return typeof a === 'string' && a.startsWith('echo:') ? { ...JSON.parse(a.slice(5)), enabled: args.enabled } : a; }
      return null;
    };
    window.__TAURI__ = { core: { invoke }, event: { listen: async () => () => {} } };
  }, [lic, native]);
  await serveCatalogue(page, { tools: TOOLS });
  const hits = [];
  const all = { '/api/system/metrics': { json: METRICS }, '/api/system/info': { json: INFO }, '/api/system/processes': { json: APPS }, '/api/system/resources': { json: { optimal_workers: 4 } }, ...routes };
  for (const [path, answer] of Object.entries(all)) {
    await page.route(`**${path}**`, async route => {
      const req = route.request(); hits.push({ path, url: req.url(), method: req.method(), body: req.postData() || '' });
      const a = typeof answer === 'function' ? await answer(req) : answer;
      return route.fulfill(a);
    });
  }
  const problems = await openApp(page);
  return { hits, problems };
}
const open = async (page, id) => {
  await goTool(page, id);
  await expect(page.locator('#v-tool')).toBeVisible();
};
const calls = (page, cmd) => page.evaluate(c => window.__calls.filter(x => x.command === c).map(x => x.args), cmd);

test('System overview reads this Mac with 1.0.190’s tiles, apps, suggestions and summary, and no sample data', async ({ page }) => {
  const { hits, problems } = await start(page, { routes: { '/api/system/processes/terminate': { json: { pid: 4242, terminated: true } } } });
  await open(page, 'system_resources');
  const v = page.locator('#v-tool');
  await expect(v.locator('#sm-cpu')).toHaveText('37');
  await expect(v).toContainText('of 16 GB');
  await expect(v).toContainText('Enough memory');
  for (const shorthand of ['load ', 'swap', 'pressure']) await expect(v).not.toContainText(shorthand);
  await expect(v).toContainText('200GB free');
  await expect(v).toContainText('60% full');
  await expect(v).toContainText('Northwind Editor');
  await expect(v).toContainText('5.0 GB');
  await expect(v).toContainText('Northwind Editor is using 5.0 GB of memory');
  await expect(v).toContainText('Apple M2 · 8 CPU');
  await expect(v).toContainText('1 day 1 h');
  // No battery on this Mac: the tile is hidden; none of the prototype's sample apps or numbers show.
  await expect(v.locator('.tile', { hasText: 'Battery' })).toHaveCount(0);
  for (const sample of ['Safari', 'Xcode', 'Slack', '18 GB', '152', '214 cycles']) await expect(v).not.toContainText(sample);
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  await v.locator('[data-ss="memory"]').click();
  await expect.poll(() => hits.some(h => /sort_by=memory&?/.test(h.url) && /limit=8/.test(h.url))).toBe(true);
  await page.locator('#b-act').click();
  await expect(page.locator('#abar')).toContainText('Summary copied.');
  const copied = (await calls(page, 'result_copy_text'))[0].text;
  expect(copied).toContain('This Mac\nModel: MacBook Air');
  expect(copied).not.toContain('Northwind');
  // Quit asks first, then posts the pid.
  await v.locator('[data-quit="4242"]').click();
  await expect(page.locator('#sheet')).toContainText('Quit Northwind Editor?');
  await page.locator('#so-quit').click();
  await expect(page.locator('#abar')).toContainText('Northwind Editor quit.');
  expect(JSON.parse(hits.find(h => h.path === '/api/system/processes/terminate').body)).toEqual({ pid: 4242, force: false });
  // It stops reading when the page leaves the screen.
  await page.locator('.ni[data-nav="tools"]').click();
  const before = hits.filter(h => h.path === '/api/system/metrics').length;
  await page.waitForTimeout(2600);
  expect(hits.filter(h => h.path === '/api/system/metrics').length).toBe(before);
  expect(problems).toEqual([]);
});

test('System overview shows 1.0.190’s message when the Mac cannot be read', async ({ page }) => {
  await start(page, { routes: { '/api/system/metrics': { status: 503, json: { detail: 'System readings are unavailable.' } } } });
  await open(page, 'system_info');
  await expect(page.locator('#abar')).toContainText('System readings are unavailable.');
  await expect(page.locator('#b-act')).toBeDisabled();
  await expect(page.locator('#v-tool #sm-cpu')).toHaveText('—');
});

test('Startup items load on open, switch through startup_item_set and go back when macOS refuses', async ({ page }) => {
  const { problems } = await start(page, { routes: { '/api/startup-items': { json: STARTUP } }, native: { startup_item_set: `echo:${JSON.stringify(ITEM('a', 'Sync helper'))}` } });
  await open(page, 'startup_items');
  const v = page.locator('#v-tool');
  await expect(v).toContainText('3 items · 2 on');
  await expect(v).toContainText('Your login');
  await expect(v).toContainText('All users · asks for your password');
  await expect(v).toContainText('Its program is missing');
  await expect(v).toContainText('can’t be switched here');
  await expect(v.locator('[data-su]')).toHaveCount(1);
  expect(await buttonCount(page)).toBe(0);
  await v.locator(`[data-su="${HEX('a')}"]`).click();
  await expect(page.locator('#abar')).toContainText('Sync helper is off.');
  expect(await calls(page, 'startup_item_set')).toEqual([{ itemId: HEX('a'), enabled: false }]);
  await expect(v.locator(`[data-su="${HEX('a')}"]`)).toHaveAttribute('aria-checked', 'false');
  await page.evaluate(() => { window.__native.startup_item_set = { throw: 'macOS did not allow this change.' }; });
  await v.locator(`[data-su="${HEX('a')}"]`).click();
  await expect(page.locator('#abar')).toContainText('macOS did not allow this change.');
  await expect(v.locator(`[data-su="${HEX('a')}"]`)).toHaveAttribute('aria-checked', 'false');
  await v.locator('[data-mfli]').click();
  expect(await calls(page, 'security_settings_open')).toEqual([{ pane: 'login-items' }]);
  expect(problems).toEqual([]);
});

test('Startup items shows 1.0.190’s message for an answer that fails its check', async ({ page }) => {
  await start(page, { routes: { '/api/startup-items': { json: { ...STARTUP, items: [{ ...STARTUP.items[0], id: 'nope' }] } } } });
  await open(page, 'startup_items');
  await expect(page.locator('#v-tool')).toContainText('OfficeKit returned an unexpected answer. Try again.');
  await expect(page.locator('#abar')).toContainText('Nothing was changed.');
});

test('Security check reads on open, counts as 1.0.190 did and opens only the panes it may', async ({ page }) => {
  const { hits, problems } = await start(page, { routes: { '/api/security-status': { json: SECURITY } } });
  await open(page, 'security_check');
  const v = page.locator('#v-tool');
  await expect(v).toContainText('3 of 6');
  await expect(v).toContainText('protections are on. 2 need attention. 1 couldn’t be read.');
  await expect(v).toContainText('Can only be turned on from macOS Recovery');
  await expect(v.locator('[data-mfset]')).toHaveCount(1);
  await v.locator('[data-mfset="firewall"]').click();
  expect(await calls(page, 'security_settings_open')).toEqual([{ pane: 'firewall' }]);
  await v.locator('[data-mfagain]').click();
  await expect.poll(() => hits.filter(h => h.path === '/api/security-status').length).toBe(2);
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  expect(problems).toEqual([]);
});

test('a locked Mac reads no paid System route and asks to activate before copying', async ({ page }) => {
  const { hits } = await start(page, { lic: 'locked', routes: { '/api/startup-items': { json: STARTUP }, '/api/security-status': { json: SECURITY } } });
  for (const id of ['startup_items', 'security_check', 'system_resources']) {
    await open(page, id);
    await expect(page.locator('#v-tool .freeline')).toContainText('is part of the full version');
  }
  await expect(page.locator('#v-tool #sm-cpu')).toHaveText('37');
  await page.locator('#b-act').click();
  await expect(page.locator('#v-activate')).toBeVisible();
  expect(hits.filter(h => ['/api/startup-items', '/api/security-status', '/api/system/resources', '/api/system/processes/terminate'].includes(h.path))).toEqual([]);
  expect(await calls(page, 'result_copy_text')).toEqual([]);
});

test('About this Mac is one tool: both old names find it once, and it does not send you to itself', async ({ page }) => {
  await start(page);
  await page.keyboard.press('Meta+k');
  for (const words of ['about this mac', 'system information', 'cpu']) {
    await page.locator('#pin').fill(words);
    await expect(page.locator('#presults .res b').filter({ hasText: 'About this Mac' })).toHaveCount(1);
    await expect(page.locator('#presults .res b').filter({ hasText: /System Information|CPU & Memory/ })).toHaveCount(0);
  }
  await page.keyboard.press('Escape');
  await open(page, 'system_info');
  await expect(page.locator('#toolhead h1')).toHaveText('About this Mac');
  await expect(page.locator('#v-tool .related')).not.toContainText('About this Mac');
});
