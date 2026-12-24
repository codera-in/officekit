import { goTool } from './go-tool.mjs';
import { expect, test } from '@playwright/test';
import { buttonCount, openApp, rec, serveCatalogue } from './catalogue-real.mjs';

// What the parked system specs held that the live ones do not (legacy/ui-tests/network-diagnostics, system-overview,
// new-system-tools, storage-cleaner .spec.mjs). The API and the shell are stubbed; every request and command is logged.
const GIB = 1024 ** 3;
const TOOLS = [rec('network_diagnostics', 'Network diagnostics', 'Developer & network'), rec('system_resources', 'CPU & Memory Overview', 'System'),
  rec('storage_analyzer', 'Storage', 'System'), rec('applications', 'Applications', 'Storage & Cleanup'), rec('trash_restore', 'Restore from Trash', 'Storage & Cleanup'), rec('loan_emi', 'Loan EMI', 'Calculators')];

async function start(page, routes = {}, native = {}) {
  await page.addInitScript(native => {
    window.__calls = [];
    const invoke = async (command, args) => {
      window.__calls.push({ command, args: args === undefined ? null : JSON.parse(JSON.stringify(args)) });
      if (command === 'license_state') return 'active';
      if (command === 'license_status') return { device_slots_used: 1, device_slots_allowed: 3 };
      if (command === 'file_intake_pending') return [];
      return command in native ? native[command] : null;
    };
    window.__TAURI__ = { core: { invoke }, event: { listen: async () => () => {} } };
  }, native);
  await serveCatalogue(page, { tools: TOOLS });
  const hits = [];
  for (const [path, answer] of Object.entries(routes)) {
    await page.route(`**${path}**`, async route => {
      const req = route.request(), url = new URL(req.url());
      let body = null; try { body = req.postDataJSON(); } catch (_) { /* a GET */ }
      hits.push({ path: url.pathname, query: url.search, body });
      return route.fulfill({ json: typeof answer === 'function' ? answer(body, url) : answer });
    });
  }
  const problems = await openApp(page);
  return { hits, problems };
}
const open = async (page, id) => { await goTool(page, id); await expect(page.locator('#v-tool')).toBeVisible(); };
const copied = page => page.evaluate(() => window.__calls.filter(c => c.command === 'result_copy_text').map(c => c.args.text));

const dns = (b, records) => ({ hostname: b.hostname, record_type: b.record_type, status: records.length ? 'success' : 'no_records', records, truncated: false, nameserver: null, duration_ms: 12 });
const ping = b => ({ target: b.target, status: 'reachable', packets_sent: 4, packets_received: 4, packet_loss_percent: 0, latency_ms: { min: 10.5, avg: 12.25, max: 15, stddev: 1.5 } });
const interfaces = b => ({ include_addresses: b.include_addresses, privacy_notice: 'Contains local IP addresses.', truncated: false,
  interfaces: [{ name: 'en0', is_up: true, address_count: 1, addresses_hidden: false, addresses: [{ family: 'IPv4', address: '192.168.1.20', netmask: '255.255.255.0', broadcast: '192.168.1.255' }] },
    { name: 'en1', is_up: false, address_count: 0, addresses_hidden: false, addresses: [] }],
  active: { interface: 'en0', link_type: 'wifi', router: '192.168.1.1', dns_servers: ['192.168.1.1'] } });

test('Network: a DNS record is shown as text, and a host that is not a host name is refused with nothing sent', async ({ page }) => {
  const { hits, problems } = await start(page, { '/api/network/dns': b => dns(b, b.record_type === 'TXT' ? ['<img src=x onerror=alert(1)>'] : []), '/api/network/ping': ping, '/api/network/interfaces': interfaces });
  await open(page, 'network_diagnostics');
  const v = page.locator('#v-tool'), host = page.locator('#nw-host');
  await host.fill('not a host!');
  await host.press('Enter');
  await expect(v.locator('.errline')).toBeVisible();
  expect(hits.filter(h => /dns|ping/.test(h.path))).toEqual([]);
  await host.fill('example.org');
  await host.press('Enter');
  await expect(v).toContainText('Reachable');
  await expect(v).toContainText('<img src=x onerror=alert(1)>');
  expect(await v.locator('img').count()).toBe(0);
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  expect(problems).toEqual([]);
});

test('Network › This Mac: the connection in use first with its address and router, the others closed until asked, and only this Mac is read', async ({ page }) => {
  const { hits } = await start(page, { '/api/network/dns': b => dns(b, []), '/api/network/ping': ping, '/api/network/interfaces': interfaces });
  await open(page, 'network_diagnostics');
  await page.locator('[data-nw-tab="This Mac"]').click();
  const v = page.locator('#v-tool'), cards = v.locator('.tool > .card');
  await expect(cards.first().locator('h2')).toHaveText('Online via Wi-Fi · en0');
  await expect(cards.first()).toContainText('192.168.1.20');
  await expect(cards.first().locator('.row', { hasText: 'Router' })).toContainText('192.168.1.1');
  await expect(page.locator('#status')).toContainText('nothing sent');
  await expect(page.locator('#abar button:not([hidden])')).toHaveText(['Copy all']);
  await expect(page.locator('#b-act')).toBeEnabled();
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  expect(hits).toEqual([{ path: '/api/network/interfaces', query: '', body: { include_addresses: true } }]);
  // The inactive ones are named, and listed only when asked.
  await expect(cards.nth(1)).toContainText('1 inactive (en1)');
  await expect(cards.nth(1).locator('table')).toHaveCount(0);
  await cards.nth(1).locator('[data-nw="others"]').click();
  await expect(cards.nth(1).locator('table')).toContainText('en1');
  await page.locator('[data-nw-tab="Check a host"]').click();
  await expect(page.locator('#nw-host')).toBeVisible();
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
});

const metrics = (battery, diskPercent) => ({ cpu_percent: 31.2, memory_percent: 85.3, storage_percent: diskPercent, volume_label: 'Macintosh HD',
  memory: { total_bytes: 32 * GIB, used_bytes: Math.round(27.3 * GIB) }, memory_pressure: 'normal', swap: { used_bytes: Math.round(1.4 * GIB), total_bytes: 2 * GIB },
  load_average: [35.31, 30.2, 28.4], uptime_seconds: 3 * 86400 + 4 * 3600 + 120, disk: { used_bytes: Math.round(494e9 * diskPercent / 100), total_bytes: 494e9 },
  cpu_topology: { model: 'Apple M1 Max', performance_cores: 8, efficiency_cores: 2 }, gpu: { model: 'Apple M1 Max', core_count: 24 },
  battery: battery ? { percent: 84, power_source: 'ac', state: 'charged', cycle_count: 312, health_percent: 92 } : null });
const app = (pid, name, cpu, bytes, count = 1) => ({ name, pid, process_count: count, cpu_percent: cpu, memory_bytes: bytes, is_killable: true });
const APPS = [app(4101, 'Northwind Studio', 54, Math.round(4.7 * GIB), 57), app(4102, 'Tailspin', 17, 982 * 1024 ** 2, 15), app(4104, 'Contoso Browser', 11, Math.round(8.3 * GIB), 91)];
const system = (battery, diskPercent) => ({
  '/api/system/metrics': metrics(battery, diskPercent), '/api/system/info': { model_name: 'MacBook Pro', os_version: '15.2', architecture: 'arm64', memory_total_gb: 32 },
  '/api/system/resources': { optimal_workers: 4 },
  '/api/system/processes': (b, url) => ({ applications: url.searchParams.get('sort_by') === 'memory' ? [...APPS].sort((x, y) => y.memory_bytes - x.memory_bytes) : APPS }) });

test('System overview on a laptop with a nearly full disk: the battery tile, two suggestions with the way to Storage, Energy order, and a summary with the four readings', async ({ page }) => {
  const { hits, problems } = await start(page, system(true, 91));
  await open(page, 'system_resources');
  const v = page.locator('#v-tool'), tips = v.locator('.so-tips .li');
  await expect(v.locator('.tile', { hasText: 'Battery' })).toContainText('84%');
  await expect(v.locator('.tile', { hasText: 'Battery' })).toContainText('On power · Health 92%');
  await expect(v.locator('.tile', { hasText: 'Disk' })).toContainText('91% full');
  await expect(v).toContainText('For this Mac · 2 suggestions');
  await expect(tips.nth(0)).toContainText('Disk is 91% full');
  await expect(tips.nth(1)).toContainText('Contoso Browser is using 8.3 GB of memory');
  await expect(tips.nth(1)).toContainText('91 processes.');
  await expect(tips.nth(2)).toContainText('✓');
  await expect(v).toContainText('Apple M1 Max · 10 CPU · 24 GPU cores');
  await expect(v).toContainText('3 days 4 h');
  await expect(v).toContainText('No serial number');
  await expect(page.locator('#abar button:not([hidden])')).toHaveText(['Copy summary']);
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  await v.locator('[data-ss="energy"]').click();
  await expect(v.locator('[data-ss="energy"]')).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => hits.some(h => h.query === '?limit=8&sort_by=energy')).toBe(true);
  await page.locator('#b-act').click();
  await expect.poll(async () => (await copied(page)).length).toBe(1);
  const text = (await copied(page))[0];
  for (const line of ['This Mac\n', 'Chip: Apple M1 Max · 10 CPU · 24 GPU cores', 'CPU: 31%', 'Memory: 27.3 of 32 GB', 'Disk: 44 GB free · 91% full', 'Battery: 84% · On power · Health 92%']) expect(text).toContain(line);
  for (const a of APPS) expect(text).not.toContain(a.name);
  // The disk suggestion leads to Storage.
  await tips.nth(0).locator('[data-tool="storage_analyzer"]').click();
  await expect(page.locator('#crumbs')).toContainText('Storage');
  expect(problems).toEqual([]);
});

test('System overview on a Mac with room on its disk: the disk check passes with a tick and is not counted as a suggestion', async ({ page }) => {
  await start(page, system(false, 40));
  await open(page, 'system_resources');
  const v = page.locator('#v-tool');
  await expect(v.locator('.so-tips .li', { hasText: 'Disk' })).toContainText('✓');
  await expect(v).toContainText('For this Mac · 1 suggestion');
  await expect(v.locator('.tile', { hasText: 'Battery' })).toHaveCount(0);
});

// Applications: what application_scan_start answers, with fictional apps.
const GB = 1e9, MB = 1e6, NOW = Date.now() / 1000, DAY = 86400;
const hex = (seed, length = 24) => seed.repeat(length).slice(0, length);
const leftover = (seed, kind, sizeBytes) => ({ id: hex(seed), path: `/Users/demo/Library/${kind}/com.example.${seed}`, kind, sizeBytes });
function installed(seed, name, appBytes, extra = {}) {
  const leftovers = extra.leftovers ?? [], reason = extra.reason ?? '', leftoverBytes = leftovers.reduce((sum, item) => sum + item.sizeBytes, 0);
  return { id: hex(seed), name, bundleId: extra.bundleId ?? `com.example.${seed}`, version: '1.0', path: `/Applications/${name}.app`, sizeBytes: appBytes + leftoverBytes, appBytes, leftoverBytes,
    lastUsedAt: extra.lastUsedAt ?? NOW - 200 * DAY, source: extra.source ?? 'other', apple: extra.apple ?? false, running: false, removable: reason === '', reason, uninstaller: extra.uninstaller ?? false, leftovers };
}
const INSTALLED = [
  installed('a', 'Northwind Builder', 11.2 * GB, { source: 'app-store', lastUsedAt: NOW - 210 * DAY, leftovers: [leftover('b', 'Application Support', 0.7 * GB), leftover('c', 'Caches', 0.5 * GB)] }),
  installed('d', 'Aurora Photo Suite', 5.1 * GB, { uninstaller: true, reason: 'Use its own uninstaller', lastUsedAt: NOW - 3 * DAY }),
  installed('e', 'Tailspin Meet', 400 * MB, { lastUsedAt: NOW - 400 * DAY, leftovers: [leftover('f', 'Caches', 10 * MB)] }),
  installed('1', 'Safari', 0, { apple: true, reason: 'Part of macOS', bundleId: 'com.apple.Safari' }),
];
const ORPHANS = [{ id: hex('2'), bundleId: 'com.example.sketchpad', sizeBytes: 3 * GB, items: [leftover('3', 'Application Support', 3 * GB)] },
  { id: hex('4'), bundleId: 'com.example.harbor', sizeBytes: 400 * MB, items: [leftover('5', 'Containers', 400 * MB)] }];
const APP_SCAN = { id: '3f2b6c1e-1111-4222-8333-944455556666', state: 'ready', error: null, startedAt: NOW - 5, checkedAt: NOW,
  report: { apps: INSTALLED, orphans: ORPHANS, totalBytes: INSTALLED.reduce((s, a) => s + a.sizeBytes, 0), orphanBytes: 3.4 * GB, spotlight: true } };
const command = (page, name) => page.evaluate(n => window.__calls.filter(c => c.command === n).map(c => c.args), name);

test('Applications: sizes, last use and leftovers on open; an app with its own uninstaller opens it; two apps are named once and moved by id', async ({ page }) => {
  const moved = [INSTALLED[0], INSTALLED[2]].flatMap(a => [{ id: a.id, path: a.path, status: 'moved', sizeBytes: a.appBytes, message: 'Moved to Trash.', reason: '' }, ...a.leftovers.map(l => ({ id: l.id, path: l.path, status: 'moved', sizeBytes: l.sizeBytes, message: 'Moved to Trash.', reason: '' }))]);
  const { hits, problems } = await start(page, { '/api/application-removal-plans': b => ({ id: 'plan-1', expiresAt: NOW + 300, apps: INSTALLED.filter(a => b.appIds.includes(a.id)).map(a => ({ id: a.id, name: a.name, sizeBytes: a.sizeBytes })), orphanIds: b.orphanIds, estimatedBytes: 12.8 * GB }) },
    { application_scan_start: APP_SCAN, application_removal_apply: { id: 'plan-1', items: moved, movedBytes: moved.reduce((s, i) => s + i.sizeBytes, 0) }, application_reveal: null, application_uninstaller_open: null });
  await open(page, 'applications');
  const v = page.locator('#v-tool'), row = seed => v.locator(`#apps-row-${hex(seed)}`);
  await expect(v).toContainText('4 apps ·');
  await expect(v).toContainText('leftovers from removed apps: 3.4 GB');
  await expect(v.locator('#apps-sort-size')).toHaveAttribute('aria-pressed', 'true');
  await expect(row('a')).toContainText('App Store');
  await expect(row('1')).toContainText('Part of macOS · can’t be removed');
  await expect(row('1')).not.toHaveAttribute('role', 'checkbox');
  await expect(row('d')).not.toHaveAttribute('role', 'checkbox');
  await expect(row('d')).toContainText('Use its uninstaller');
  await expect(v.locator('#apps-row-orphans')).toContainText('Sketchpad, Harbor · app no longer installed');
  await expect(page.locator('#abar button:not([hidden])')).toHaveText(['Move to Trash']);
  await expect(page.locator('#b-act')).toBeDisabled();
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  await v.locator('#apps-sort-name').click();
  await expect(v.locator('#apps-rows > .checkrow').first()).toContainText('Aurora Photo Suite');
  await v.locator(`#apps-uninstaller-${hex('d')}`).click();
  await expect.poll(() => command(page, 'application_uninstaller_open')).toEqual([{ scanId: APP_SCAN.id, appId: hex('d') }]);

  await row('a').click();
  await row('e').click();
  await expect(page.locator('#b-act')).toHaveText('Move 2 apps to Trash');
  await expect(page.locator('#status')).toHaveText('2 apps selected · 12.8 GB');
  await v.locator(`#apps-review-${hex('a')}`).click();
  await expect(v.locator(`#apps-review-${hex('a')}`)).toHaveText('Hide');
  await expect(v.locator('#apps-rows')).toContainText('Application Support, Caches · 2 items');
  await v.locator('#apps-rows').getByText('Show in Finder').first().click();
  await expect.poll(() => command(page, 'application_reveal')).toEqual([{ scanId: APP_SCAN.id, itemId: hex('b') }]);
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);

  await page.locator('#b-act').click();
  await expect(page.locator('#sheet.on h2')).toHaveText('Move Northwind Builder and Tailspin Meet to the Trash?');
  await expect(page.locator('#sheet.on')).toContainText('Their settings go too. You can put them back from Restore from Trash.');
  await page.locator('#apps-go').click();
  await expect(v.locator('#apps-done')).toContainText('moved to Trash');
  expect(hits.filter(h => h.path === '/api/application-removal-plans').map(h => h.body)).toEqual([{ scanId: APP_SCAN.id, appIds: [hex('a'), hex('e')], orphanIds: [] }]);
  expect(await command(page, 'application_removal_apply')).toEqual([{ planId: 'plan-1' }]);
  await expect(v.locator('#apps-restore [data-tool="trash_restore"]')).toHaveText('Put items back (Restore from Trash)');
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  expect(problems).toEqual([]);
});
