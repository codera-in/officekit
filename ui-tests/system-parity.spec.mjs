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
      hits.push({ method: req.method(), path: url.pathname, query: url.search, body });
      const a = typeof answer === 'function' ? answer(body, url, req) : answer;
      return a && a.__status ? route.fulfill(a.json ? { status: a.__status, json: a.json } : { status: a.__status, body: '' }) : route.fulfill({ json: a });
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
  expect(hits).toEqual([{ method: 'POST', path: '/api/network/interfaces', query: '', body: { include_addresses: true } }]);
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

// Storage: the last check as /api/storage-scans/latest answers it, with fictional folders and apps.
const T = Math.floor(NOW);
const baseCand = { modifiedAt: T - 200 * DAY, createdAt: null, method: 'trash', eligible: true, reason: 'Rebuilt automatically when needed.', impact: 'Moves to Trash.', setId: null, keep: false, best: false, fileCount: 0, freshCount: 0 };
const safeCand = (id, group, unit, sizeBytes, extra = {}) => ({ ...baseCand, id, name: unit, path: `/Users/demo/Library/${group}/${unit}`, category: group === 'app-caches' ? 'caches' : 'developer', group, safe: true, unit, sizeBytes: Math.round(sizeBytes), ...extra });
const cacheCand = (id, group, unit, sizeBytes, extra = {}) => safeCand(id, group, unit, sizeBytes, { method: 'delete', fileCount: 1200, reason: 'Cache folder.', impact: 'Deleted for good. The app rebuilds it.', ...extra });
const mine = (id, group, path, sizeBytes, extra = {}) => ({ ...baseCand, id, name: path.split('/').pop(), path, category: group, group, safe: false, unit: path.split('/').pop(), sizeBytes: Math.round(sizeBytes), reason: 'Your file.', impact: 'Review before removing.', ...extra });
const device = (id, group, unit, sizeBytes, extra = {}) => mine(id, group, `/Users/demo/.android/avd/${unit}`, sizeBytes, { category: 'developer', unit, modifiedAt: T - 90 * DAY, ...extra });
const CANDS = [
  cacheCand('a1', 'app-caches', 'Northwind Draw', 4.2 * GB), cacheCand('p1', 'package-caches', 'Homebrew', 2.6 * GB),
  { ...safeCand('p3', 'package-caches', 'docker', 0), name: 'docker tool-managed cache', method: 'tool', path: '/Users/demo/Library/Containers/com.docker.docker', reason: 'Size not measured.', impact: 'Docker prunes its build cache; this cannot be put back.' },
  mine('o1', 'downloads', '/Users/demo/Downloads/old-installer.dmg', 7.4 * GB),
];
const DEVICES = [
  device('e1', 'android-emulators', 'probe_phone', 6.1 * GB), device('i1', 'android-images', 'android-30 · google_apis · arm64-v8a', 3.1 * GB, { reason: 'Used by no emulator' }),
  device('r1', 'ios-runtimes', 'iOS 18.5 (22F77)', 8.2 * GB, { method: 'tool', path: '/Library/Developer/CoreSimulator/Images/iOS_22F77.dmg', reason: 'iOS simulator runtime', impact: 'Removed by Xcode for good.' }),
  device('h1', 'claude-history', 'Work/site', 4.1 * GB, { path: '/Users/demo/.claude/projects/-Users-demo-Work-site' }),
];
const SYSTEM_DATA = [
  { id: 'swap', label: 'Swap', sizeBytes: Math.round(23.6 * GB), note: 'Memory macOS moved to disk · a restart frees it', partial: false },
  { id: 'macos', label: 'Managed by macOS', sizeBytes: Math.round(15.2 * GB), note: 'Downloaded assets · needs admin · could not be measured in full', partial: true },
  { id: 'snapshots', label: 'Time Machine local snapshots', sizeBytes: null, note: '2 snapshots · macOS removes them when space is needed', partial: false },
];
const USED = [['applications', 108], ['documents', 69], ['media', 89], ['developer', 79], ['caches', 44], ['system', 40], ['other', 22]].map(([id, size]) => ({ id, sizeBytes: size * GB }));
const VOLUME = { path: '/System/Volumes/Data', capacityBytes: 494 * GB, usedBytes: 451 * GB, availableBytes: 43 * GB, logicalBytes: 451 * GB, categories: [...USED, { id: 'unclassified', sizeBytes: 0 }, { id: 'available', sizeBytes: 43 * GB }], logicalCategories: USED, unclassifiedUsedBytes: 0, categoryBasis: 'allocated-estimate' };
const folder = (name, path, size, cleanable, category, children = []) => ({ name, path, sizeBytes: Math.round(size * GB), cleanableBytes: Math.round(cleanable * GB), category, children });
const TREE = [folder('/', '/', 451, 38, 'system', [
  folder('Users', '/Users', 286, 38, 'documents', [folder('demo', '/Users/demo', 286, 38, 'documents', [
    folder('Library', '/Users/demo/Library', 98, 29, 'caches', [folder('Caches', '/Users/demo/Library/Caches', 40, 20, 'caches'), folder('Developer', '/Users/demo/Library/Developer', 30, 9, 'developer')]),
    folder('Movies', '/Users/demo/Movies', 71, 0, 'media'), folder('Downloads', '/Users/demo/Downloads', 22, 6.7, 'documents'),
    { name: '12 more', path: null, sizeBytes: 3 * GB, cleanableBytes: 0, category: 'other', children: [] }])]),
  folder('Applications', '/Applications', 108, 0, 'applications'), folder('System', '/System', 40, 0, 'system')])];
const storageReport = (candidates, systemData = []) => ({ scope: 'system', volumes: [VOLUME], categories: USED, logicalBytes: 451 * GB, candidates, coverage: [{ path: '/', state: 'complete', reason: '', inaccessibleCount: null }],
  complete: true, entriesScanned: 812345, tools: [], mutationSupported: true, limitations: [], largestFiles: [], largestFolders: [], tree: TREE, systemData });
const storageScan = (candidates, systemData, over = {}) => ({ id: 'scan-1', state: 'ready', progress: 100, entriesScanned: 812345, candidateCount: candidates.length, candidateBytes: 0, report: storageReport(candidates, systemData), error: null,
  startedAt: T - 7300, checkedAt: T - 7200, groups: [], safeReady: true, phase: 'done', safeCandidates: [], ...over });
const STORAGE_NATIVE = { storage_settings_get: { version: 1, autoCheck: true, frequencyDays: 7, freePercent: 10, safeGb: 10, scope: 'system', olderThanDays: 90, skipFolders: [] }, storage_reveal: null, storage_auto_badge_clear: null };

test('Storage: developer devices and Claude session history start unticked and warn when ticked; other system data is closed and cannot be ticked', async ({ page }) => {
  const { problems } = await start(page, { '/api/storage-scans/latest': storageScan([...CANDS, ...DEVICES], SYSTEM_DATA) }, STORAGE_NATIVE);
  await open(page, 'storage_analyzer');
  const v = page.locator('#v-tool'), group = id => v.locator(`#storage-group-${id}`);
  await expect(v.locator('#storage-sec-devices')).toContainText('Android emulators');
  await expect(v.locator('#storage-sec-devices')).toContainText('iOS simulator runtimes');
  await expect(v.locator('#storage-sec-yours')).toContainText('Claude session history');
  for (const id of ['android-emulators', 'android-images', 'ios-runtimes', 'claude-history', 'downloads']) await expect(group(id)).toHaveAttribute('aria-checked', 'false');
  // The headline and the button count the safe caches only.
  await expect(v.locator('#storage-headline')).toContainText('6.8 GB');
  await expect(page.locator('#b-act')).toHaveText('Free 6.8 GB');
  await expect(v.locator('#storage-warning-claude-history')).toHaveCount(0);
  await group('claude-history').click();
  await expect(v.locator('#storage-warning-claude-history')).toContainText('Memory notes stay');
  await group('claude-history').click();
  await expect(v.locator('#storage-warning-claude-history')).toHaveCount(0);
  await group('ios-runtimes').click();
  await expect(v.locator('#storage-warning-ios-runtimes')).toContainText('iOS 18.5 (22F77) is 8.2 GB to download again to get back');
  const other = v.locator('#storage-system-data');
  await expect(other.locator('[role="checkbox"]')).toHaveCount(0);
  await expect(v.locator('#storage-system-swap')).toHaveCount(0);
  await v.locator('#storage-system-toggle').click();
  await expect(v.locator('#storage-system-swap')).toContainText('23.6 GB');
  await expect(v.locator('#storage-system-macos')).toContainText('≥ 15.2 GB');
  await expect(v.locator('#storage-system-snapshots')).toContainText('Could not be measured');
  await expect(other.locator('[role="checkbox"]')).toHaveCount(0);
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  expect(problems).toEqual([]);
});

test('Storage › Space map: a folder opens, the path and Backspace go back, and Show in Finder names the folder of that check', async ({ page }) => {
  await start(page, { '/api/storage-scans/latest': storageScan(CANDS) }, STORAGE_NATIVE);
  await open(page, 'storage_analyzer');
  const v = page.locator('#v-tool'), map = v.locator('#storage-map'), crumbs = v.locator('.mf-crumbs'), block = name => map.locator('[data-stoblk]', { hasText: name });
  await v.locator('#storage-mode-map').click();
  await expect(v.locator('#storage-mode-map')).toHaveAttribute('aria-pressed', 'true');
  await expect(crumbs).toContainText('Macintosh HD · 451 GB · hatched = can be freed');
  await expect(map.locator('[data-stoblk]')).toHaveCount(3);
  await block('Users').click();
  await block('demo').click();
  await expect(crumbs).toContainText('Macintosh HD › Users › demo · 286 GB');
  // The rest of a level is one "N more" block.
  await expect(map.locator('[data-stoblk]')).toHaveCount(4);
  await expect(map).toContainText('12 more');
  // The block under the pointer or the keyboard is the one described below the map.
  await block('Library').hover();
  await expect(v.locator('#storage-map-detail')).toContainText('98 GB · 29 GB can be freed');
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  await v.locator('#storage-map-open').click();
  await expect(crumbs).toContainText('› Library · 98 GB');
  await block('Developer').focus();
  await expect(v.locator('#storage-map-detail')).toContainText('Developer');
  await block('Caches').focus();
  await expect(v.locator('#storage-map-detail')).toContainText('40 GB · 20 GB can be freed');
  await v.locator('#storage-map-reveal').click();
  await expect.poll(() => command(page, 'storage_reveal')).toEqual([{ scanId: 'scan-1', nodePath: '/Users/demo/Library/Caches' }]);
  await map.locator('[data-stoblk]').first().focus();
  await page.keyboard.press('Backspace');
  await expect(crumbs).toContainText('Macintosh HD › Users › demo · 286 GB');
  await crumbs.getByText('Macintosh HD', { exact: true }).click();
  await expect(map.locator('[data-stoblk]')).toHaveCount(3);
  await v.locator('#storage-mode-clean').click();
  await expect(v.locator('#storage-headline')).toBeVisible();
});

test('Storage: Stop ends a running check, says nothing was changed, and asks the engine to stop that check', async ({ page }) => {
  let stopped = false;
  const running = storageScan([], [], { id: 'scan-2', state: 'running', progress: 0, entriesScanned: 120000, report: null, startedAt: T - 83, checkedAt: null, safeReady: false, phase: 'caches' });
  const { hits } = await start(page, {
    '/api/storage-scans/latest': () => ({ __status: 404, json: { detail: 'No storage check yet.' } }),
    '/api/storage-scans/scan-2': (b, url, req) => { if (req.method() === 'DELETE') { stopped = true; return { __status: 204 }; } return { ...running, state: stopped ? 'cancelled' : 'running' }; },
  }, { ...STORAGE_NATIVE, storage_scan_start: running });
  await open(page, 'storage_analyzer');
  const v = page.locator('#v-tool');
  await expect(v.locator('#storage-check-now')).toHaveText('Stop');
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  await v.locator('#storage-check-now').click();
  await expect(v).toContainText('Check stopped. Nothing was changed.');
  expect(hits.filter(h => h.method === 'DELETE').map(h => h.path)).toEqual(['/api/storage-scans/scan-2']);
  expect(await command(page, 'storage_cleanup_apply')).toEqual([]);
});

test('Storage: Docker clears its own cache: asked first, sent by id, and its row says it cannot be put back', async ({ page }) => {
  const docker = CANDS.find(c => c.id === 'p3');
  const { hits } = await start(page, { '/api/storage-scans/latest': storageScan(CANDS),
    '/api/storage-cleanup-plans': b => ({ id: 'plan-1', expiresAt: NOW + 300, items: CANDS.filter(c => b.candidateIds.includes(c.id)), estimatedBytes: 0, impact: 'x' }) },
  { ...STORAGE_NATIVE, storage_cleanup_apply: { id: 'plan-1', items: [{ id: 'p3', status: 'cleaned', sizeBytes: 0, message: '' }], movedBytes: 0, measuredFreeSpaceChangeBytes: 0, trashOccupancyIncreaseBytes: 0, reclaimedBytes: 0 } });
  await open(page, 'storage_analyzer');
  const v = page.locator('#v-tool'), group = id => v.locator(`#storage-group-${id}`);
  await group('app-caches').click();
  // Package caches start mixed, Docker unticked: tick the group, clear it, then tick Docker alone.
  await expect(group('package-caches')).toHaveAttribute('aria-checked', 'mixed');
  await group('package-caches').click();
  await expect(group('package-caches')).toHaveAttribute('aria-checked', 'true');
  await group('package-caches').click();
  await expect(group('package-caches')).toHaveAttribute('aria-checked', 'false');
  await v.locator('#storage-review-package-caches').click();
  await expect(v.locator('#storage-sec-safe .mf-unit', { hasText: 'Docker cache' })).toContainText('Docker clears its own cache; this can’t be put back');
  await v.locator('#storage-sec-safe [data-stocb][aria-label="docker"]').click();
  await expect(page.locator('#b-act')).toHaveText('Clean up');
  await page.locator('#b-act').click();
  await expect(page.locator('#sheet.on h2')).toHaveText('Delete caches?');
  await expect(page.locator('#sheet.on')).toContainText('Docker clears its own cache.');
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  await page.locator('#sto-go').click();
  await expect(v).toContainText('Cleared by its own tool; this can’t be put back');
  expect(hits.filter(h => h.path === '/api/storage-cleanup-plans').map(h => h.body)).toEqual([{ scanId: 'scan-1', candidateIds: [docker.id] }]);
  expect(await command(page, 'storage_cleanup_apply')).toEqual([{ planId: 'plan-1' }]);
});

test('Storage: Review opens a group in place: a folder in use cannot be ticked, Show in Finder names the item, and the button follows what is ticked', async ({ page }) => {
  const cands = [cacheCand('x1', 'xcode', 'DerivedData · Northwind', 9.1 * GB), cacheCand('x2', 'xcode', 'DerivedData · Tailspin', 5.1 * GB),
    cacheCand('x3', 'xcode', 'DerivedData · Widget', 0.4 * GB, { eligible: false, modifiedAt: T - 2 * DAY, reason: 'In use — kept.' })];
  await start(page, { '/api/storage-scans/latest': storageScan(cands) }, STORAGE_NATIVE);
  await open(page, 'storage_analyzer');
  const v = page.locator('#v-tool'), unit = name => v.locator('#storage-sec-safe .mf-unit', { hasText: name });
  await expect(page.locator('#b-act')).toHaveText('Free 14.2 GB');
  await v.locator('#storage-review-xcode').click();
  await expect(v.locator('#storage-review-xcode')).toHaveText('Hide');
  await expect(unit('DerivedData · Northwind').locator('[role="checkbox"]')).toHaveAttribute('aria-checked', 'true');
  await expect(unit('DerivedData · Northwind')).toContainText('1,200 files · last changed');
  await expect(unit('DerivedData · Widget').locator('[role="checkbox"]')).toHaveAttribute('aria-checked', 'false');
  await expect(unit('DerivedData · Widget').locator('[role="checkbox"]')).toHaveAttribute('aria-disabled', 'true');
  await expect(unit('DerivedData · Widget')).toContainText('In use — kept');
  await expect(v.locator('#storage-sec-safe')).toContainText('Each folder is emptied for good.');
  await unit('DerivedData · Northwind').getByText('Show in Finder').click();
  await expect.poll(() => command(page, 'storage_reveal')).toEqual([{ scanId: 'scan-1', candidateId: 'x1' }]);
  await unit('DerivedData · Northwind').locator('[role="checkbox"]').click();
  await expect(v.locator('#storage-group-xcode')).toHaveAttribute('aria-checked', 'mixed');
  await expect(page.locator('#b-act')).toHaveText('Free 5.1 GB');
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
});

test('menu-bar meters with every stat on: one drawer each, in order, with this Mac\'s readings and nothing dictated', async ({ page }) => {
  const reading = { cpu_percent: 67.3, memory_percent: 78.9, storage_percent: 3.4, volume_label: 'System volume', upload_bytes_per_second: 40 * 1024, download_bytes_per_second: 512 * 1024,
    captured_at: '2026-10-14T00:00:00+00:00', sample_age_ms: 0, reasons: {}, cpu_cores_percent: [10, 50, 90],
    gpu: { utilization_percent: 12.4, renderer_percent: 9, tiler_percent: 6, model: 'Apple M1 Max', core_count: 24 },
    network: { interface: 'en0', local_address: '192.168.1.20', sent_total_bytes: 2048, received_total_bytes: 4096 },
    battery: { percent: 76, power_source: 'battery', state: 'discharging', time_remaining_seconds: 7200, cycle_count: 324, designed_capacity_mah: 5000, full_charge_capacity_mah: 4600, health_percent: 92, condition: 'Normal' },
    sensors: [{ name: 'CPU Package', current_c: 58.5, high_c: 100 }] };
  await start(page, { '/api/system/metrics': reading, '/api/system/processes': { applications: [] }, '/api/network/health': () => ({ __status: 503, json: { detail: 'Network check is unavailable.' } }) },
    { menu_stats_status: { configured: true, cpu: true, gpu: true, temperature: true, ram: true, storage: true, network: true, battery: true } });
  await expect.poll(async () => (await command(page, 'menu_drawers_update')).length).toBeGreaterThan(0);
  const drawers = JSON.parse((await command(page, 'menu_drawers_update')).at(-1).payload).drawers;
  const by = id => drawers.find(d => d.id === id), labels = d => d.details.map(l => l.label ?? l.heading);
  expect(drawers.map(d => d.id)).toEqual(['cpu', 'gpu', 'sensors', 'ram', 'ssd', 'net', 'battery']);
  // The disk is a whole per cent, as the shipped 1.0.190 code rounds it (the parked spec still expected 3.4%).
  expect(drawers.map(d => d.bar)).toEqual(['CPU 67%', 'GPU 12%', '59°', 'RAM 79%', 'SSD 3%', '↑40K ↓512K', 'Battery 76%']);
  expect(JSON.stringify(drawers)).not.toMatch(/dictat/i);
  expect(by('net').rings.map(r => r.label)).toEqual(['512K', '40K']);
  expect(labels(by('net'))).toEqual(['Interface', 'Local address', 'Since start-up', 'Received', 'Sent']);
  expect(by('net').rows).toBeUndefined();
  expect(by('net').history.length).toBeGreaterThan(0);
  expect(by('net').history.every(x => x >= 0 && x <= 100)).toBe(true);
  expect(by('gpu').rings.map(r => r.label)).toEqual(['12%', '9%']);
  expect(by('battery').battery).toBe(true);
  expect(labels(by('battery'))).toEqual(['Power source', 'Time remaining', 'Cycle count', 'Condition']);
  expect(by('ram').rings.map(r => r.label)).toEqual(['79%']);
  expect(by('ram').history.every(x => x === 78.9)).toBe(true);
});
