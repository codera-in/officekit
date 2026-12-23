import { test, expect } from '@playwright/test';
import fs from 'node:fs';

// UI/UX item 9 (approved mocks design/mocks/storage-auto-check.html and storage-cleanup.html): the storage analyser opens on the last result,
// safe groups are pre-selected, "Your files" never are, one button follows the selection, and Settings › Storage
// holds the automatic-check options. Native commands and the storage routes are stubbed; everything else is the real API.
const API = `http://127.0.0.1:${process.env.OFFICEKIT_UI_TEST_API_PORT || '19873'}`;
const SHOTS = process.env.OFFICEKIT_STORAGE_SHOTS || '';
const GB = 1e9, now = Math.floor(Date.now() / 1000), day = 86400;
const base = { modifiedAt: now - 200 * day, createdAt: null, method: 'trash', eligible: true, reason: 'Rebuilt automatically when needed.', impact: 'Moves to Trash.', setId: null, keep: false, best: false, fileCount: 0, freshCount: 0 };
const safe = (id, group, unit, sizeBytes, extra = {}) => ({ ...base, id, name: unit, path: `/Users/demo/Library/${group}/${unit}`, category: group === 'app-caches' ? 'caches' : 'developer', group, safe: true, unit, sizeBytes, ...extra });
const cache = (id, group, unit, sizeBytes, extra = {}) => safe(id, group, unit, sizeBytes, { method: 'delete', fileCount: 1200, reason: 'Cache folder.', impact: 'Deleted for good. The app rebuilds it.', ...extra });
const personal = (id, group, path, sizeBytes, extra = {}) => ({ ...base, id, name: path.split('/').pop(), path, category: group, group, safe: false, unit: path.split('/').pop(), sizeBytes, reason: 'Your file.', impact: 'Review before removing.', ...extra });
const candidates = [
  cache('x1', 'xcode', 'DerivedData · OfficeKit', 9.1 * GB),
  cache('x2', 'xcode', 'DerivedData · Paystub', 5.1 * GB),
  cache('x3', 'xcode', 'DerivedData · Widget', 0.4 * GB, { eligible: false, modifiedAt: now - 2 * day, reason: 'In use — kept.' }),
  cache('b1', 'browser', 'Chrome', 3.2 * GB, { freshCount: 4 }), cache('b2', 'browser', 'Safari', 1.4 * GB),
  cache('a1', 'app-caches', 'Figma', 4.2 * GB), cache('a2', 'app-caches', 'Slack', 3.1 * GB), cache('a3', 'app-caches', 'Spotify', 2.5 * GB),
  cache('p1', 'package-caches', 'Homebrew', 2.6 * GB), cache('p2', 'package-caches', 'pip', 1.5 * GB),
  { ...safe('p3', 'package-caches', 'docker', 0), name: 'docker tool-managed cache', method: 'tool', path: '/Users/demo/Library/Containers/com.docker.docker', reason: 'Size not measured.', impact: 'Docker prunes its build cache; this cannot be put back.' },
  cache('l1', 'logs', 'Logs', 1.7 * GB, { category: 'system' }),
  cache('c1', 'assistant', 'Cursor', 2.1 * GB), cache('c2', 'assistant', 'Gemini', 1.4 * GB),
  personal('o1', 'downloads', '/Users/demo/Downloads/Xcode_15.xip', 7.4 * GB), personal('o2', 'downloads', '/Users/demo/Downloads/holiday-raw.zip', 4.0 * GB),
  personal('d1', 'duplicates', '/Users/demo/Movies/Trip.mov', 2.1 * GB, { setId: 'aa11', keep: true, createdAt: now - 400 * day, unit: 'Trip.mov' }),
  personal('d2', 'duplicates', '/Users/demo/Desktop/Trip.mov', 2.1 * GB, { setId: 'aa11', createdAt: now - 300 * day, unit: 'Trip.mov' }),
  personal('d3', 'duplicates', '/Users/demo/Downloads/Trip.mov', 2.1 * GB, { setId: 'aa11', createdAt: now - 100 * day, unit: 'Trip.mov' }),
  personal('s1', 'similar', '/Users/demo/Pictures/IMG_2041.jpg', 4.2e6, { setId: 'bb22', keep: true, best: true, unit: 'IMG_2041.jpg' }),
  personal('s2', 'similar', '/Users/demo/Pictures/IMG_2042.jpg', 4.1e6, { setId: 'bb22', unit: 'IMG_2041.jpg' }),
  personal('s3', 'similar', '/Users/demo/Pictures/IMG_2043.jpg', 4.0e6, { setId: 'bb22', unit: 'IMG_2041.jpg' }),
];
for (const item of candidates) item.sizeBytes = Math.round(item.sizeBytes);
const used = [['applications', 108], ['documents', 69], ['media', 89], ['developer', 79], ['caches', 44], ['system', 40], ['other', 22]].map(([id, size]) => ({ id, sizeBytes: size * GB }));
const volume = { path: '/System/Volumes/Data', capacityBytes: 494 * GB, usedBytes: 451 * GB, availableBytes: 43 * GB, logicalBytes: 451 * GB, categories: [...used, { id: 'unclassified', sizeBytes: 0 }, { id: 'available', sizeBytes: 43 * GB }], logicalCategories: used, unclassifiedUsedBytes: 0, categoryBasis: 'allocated-estimate' };
const folder = (name, path, size, cleanable, category, children = []) => ({ name, path, sizeBytes: Math.round(size * GB), cleanableBytes: Math.round(cleanable * GB), category, children });
const tree = [folder('/', '/', 451, 38, 'system', [
  folder('Users', '/Users', 286, 38, 'documents', [folder('demo', '/Users/demo', 286, 38, 'documents', [
    folder('Library', '/Users/demo/Library', 98, 29, 'caches', [folder('Caches', '/Users/demo/Library/Caches', 40, 20, 'caches'), folder('Developer', '/Users/demo/Library/Developer', 30, 9, 'developer')]),
    folder('Movies', '/Users/demo/Movies', 71, 0, 'media'), folder('Downloads', '/Users/demo/Downloads', 22, 6.7, 'documents'),
    { name: '12 more', path: null, sizeBytes: 3 * GB, cleanableBytes: 0, category: 'other', children: [] }])]),
  folder('Applications', '/Applications', 108, 0, 'applications'), folder('System', '/System', 40, 0, 'system')])];
const report = { scope: 'system', volumes: [volume], categories: used, logicalBytes: 451 * GB, candidates, coverage: [{ path: '/', state: 'complete', reason: '', inaccessibleCount: null }], complete: true, entriesScanned: 812345, tools: [], mutationSupported: true, limitations: [], largestFiles: [], largestFolders: [], tree, systemData: [] };
// storage-system-data (approved mock design/mocks/storage-system-data.html): developer devices, Claude session history,
// an old installer and the read-only System Data list. Served only by setup(page, { devices: true }).
const device = (id, group, unit, sizeBytes, extra = {}) => personal(id, group, `/Users/demo/.android/avd/${unit}`, sizeBytes, { category: 'developer', unit, modifiedAt: now - 90 * day, ...extra });
const deviceCandidates = [
  device('e1', 'android-emulators', 'mitm_probe', 6.1 * GB), device('e2', 'android-emulators', 'Medium_Phone', 5.4 * GB, { modifiedAt: now - 3600 }),
  device('i1', 'android-images', 'android-30 · google_apis · arm64-v8a', 3.1 * GB, { reason: 'Used by no emulator' }),
  device('r1', 'ios-runtimes', 'iOS 18.5 (22F77)', 8.2 * GB, { method: 'tool', path: '/Library/Developer/CoreSimulator/Images/iOS_22F77.dmg', reason: 'iOS simulator runtime', impact: 'Removed by Xcode for good.' }),
  device('h1', 'claude-history', 'Work/officekit', 4.1 * GB, { path: '/Users/demo/.claude/projects/-Users-demo-Work-officekit' }),
  device('h2', 'claude-history', 'Work/site', 2.3 * GB, { path: '/Users/demo/.claude/projects/-Users-demo-Work-site' }),
];
for (const item of deviceCandidates) item.sizeBytes = Math.round(item.sizeBytes);
const allCandidates = [...candidates, ...deviceCandidates];
const systemData = [
  { id: 'swap', label: 'Swap', sizeBytes: Math.round(23.6 * GB), note: 'Memory macOS moved to disk · a restart frees it', partial: false },
  { id: 'app-data', label: 'App data', sizeBytes: Math.round(26.1 * GB), note: 'Application Support · belongs to your apps', partial: false },
  { id: 'macos', label: 'Managed by macOS', sizeBytes: Math.round(15.2 * GB), note: 'Downloaded assets · needs admin · could not be measured in full', partial: true },
  { id: 'snapshots', label: 'Time Machine local snapshots', sizeBytes: null, note: '2 snapshots · macOS removes them when space is needed', partial: false },
];
// Built before `ready` below is defined, so it is spelled out here rather than spread from it.
const readyDevices = { ...readyBase(), report: { ...report, candidates: allCandidates, systemData } };
function readyBase() { return{ id: 'scan-1', state: 'ready', progress: 100, entriesScanned: 812345, candidateCount: allCandidates.length, candidateBytes: 0, report, error: null, startedAt: now - 7300, checkedAt: now - 7200, groups: [], safeReady: true, phase: 'done', safeCandidates: [] }; }
const groups = ids => ids.map(id => ({ id, count: candidates.filter(item => item.group === id).length, sizeBytes: candidates.filter(item => item.group === id && !item.keep).reduce((sum, item) => sum + item.sizeBytes, 0) }));
const ready = { id: 'scan-1', state: 'ready', progress: 100, entriesScanned: 812345, candidateCount: candidates.length, candidateBytes: 0, report, error: null, startedAt: now - 7300, checkedAt: now - 7200, groups: groups(['xcode', 'browser', 'app-caches', 'package-caches', 'logs', 'assistant', 'downloads', 'duplicates', 'similar']), safeReady: true, phase: 'done', safeCandidates: [] };
const running = { ...ready, id: 'scan-2', state: 'running', progress: 0, entriesScanned: 120000, report: null, startedAt: now - 83, checkedAt: null, groups: groups(['xcode', 'app-caches']), safeReady: false, phase: 'caches' };
// After the fast pass: the cache folders, offered only to a status request that asks for them.
const early = { ...running, safeReady: true, phase: 'disk', groups: groups(['xcode', 'browser', 'app-caches', 'package-caches', 'logs', 'assistant']) };
const earlyFolders = candidates.filter(item => item.method === 'delete');
const colours = ['#7cc0ef', '#f472b6', '#a78bfa'];
const svg = index => `<svg xmlns="http://www.w3.org/2000/svg" width="160" height="120"><rect width="160" height="120" fill="${colours[index % 3]}"/><circle cx="${60 + index * 12}" cy="60" r="30" fill="#fff8"/></svg>`;

// Requests still in flight when a test ends must not fail the next test.
test.afterEach(async ({ page }) => { await page.context().unrouteAll({ behavior: 'ignoreErrors' }); });

async function setup(page, { latest = 'ready', fastPass = false, devices = false } = {}) {
  const state = { latest, fastPass, polls: 0, plans: new Map(), planBodies: [], cleaned: new Set() };
  await page.context().route('**/api/**', async route => {
    const request = route.request(), url = new URL(request.url());
    if (url.pathname === '/api/storage-scans/latest') {
      if (state.latest === 'none') return route.fulfill({ status: 404, json: { detail: 'No storage check yet.' } });
      return route.fulfill({ json: devices ? readyDevices : ready });
    }
    if (url.pathname === '/api/storage-scans/scan-2') {
      if (request.method() === 'DELETE') { state.cancelled = true; return route.fulfill({ status: 204, body: '' }); }
      state.polls += 1;
      if (state.cancelled) return route.fulfill({ json: { ...running, state: 'cancelled' } });
      if (state.finish) return route.fulfill({ json: { ...ready, id: 'scan-2', checkedAt: now, report: { ...ready.report, candidates: ready.report.candidates.filter(item => !state.cleaned.has(item.id)) } } });
      if (state.fastPass) return route.fulfill({ json: { ...early, safeCandidates: url.searchParams.get('candidates') === 'safe' ? earlyFolders : [] } });
      return route.fulfill({ json: running });
    }
    const thumb = url.pathname.match(/^\/api\/storage-scans\/scan-1\/thumbnails\/(s\d)$/);
    if (thumb) return route.fulfill({ contentType: 'image/svg+xml', body: svg(Number(thumb[1].slice(1))) });
    if (url.pathname === '/api/storage-cleanup-plans') {
      const body = request.postDataJSON();
      expect(Object.keys(body).sort()).toEqual(['candidateIds', 'scanId']);
      state.planBodies.push(body);
      const items = allCandidates.filter(item => body.candidateIds.includes(item.id));
      const id = `plan-${state.planBodies.length}`; state.plans.set(id, items);
      return route.fulfill({ json: { id, expiresAt: Date.now() / 1000 + 300, items, estimatedBytes: items.reduce((sum, item) => sum + item.sizeBytes, 0), impact: 'Moves to Trash.' } });
    }
    const response = await route.fetch({ url: `${API}${url.pathname}${url.search}`, headers: { ...request.headers(), authorization: `Bearer ${process.env.OFFICEKIT_UI_TEST_TOKEN}`, origin: 'tauri://localhost' } });
    return route.fulfill({ response });
  });
  await page.exposeFunction('__storageApply', planId => {
    const items = state.plans.get(planId) || [];
    for (const item of items) state.cleaned.add(item.id);
    return { id: planId, items: items.map(item => ({ id: item.id, status: { tool: 'cleaned', delete: 'deleted' }[item.method] || 'moved', sizeBytes: item.sizeBytes, message: item.freshCount ? `Deleted · ${item.freshCount} files in use kept · 0 could not be deleted.` : '' })), movedBytes: 0, measuredFreeSpaceChangeBytes: 0, trashOccupancyIncreaseBytes: 0, reclaimedBytes: 0 };
  });
  await page.exposeFunction('__storageFinish', () => { state.finish = true; });
  await page.goto('/');
  await page.evaluate(running => {
    window.storageCalls = [];
    let settings = { version: 1, autoCheck: true, frequencyDays: 7, freePercent: 10, safeGb: 10, scope: 'system', olderThanDays: 90, skipFolders: ['/Users/demo/VMs', '/Volumes/Archive'] };
    const replies = {
      storage_auto_badge_clear: () => null, storage_settings_get: () => settings, storage_reveal: () => null,
      storage_settings_set: ({ settings: next }) => (settings = next),
      storage_skip_folder_add: () => (settings = { ...settings, skipFolders: [...settings.skipFolders, '/Users/demo/Parallels'] }),
      storage_scan_start: () => running, storage_scan_folder: () => null, storage_trash_empty: () => ({ state: 'emptied' }),
      storage_cleanup_apply: ({ planId }) => window.__storageApply(planId),
    };
    window.__TAURI__ = { core: { invoke: async (command, args) => {
      if (!replies[command]) return null;
      window.storageCalls.push({ command, args: args ?? null });
      return replies[command](args);
    } } };
  }, running);
  return state;
}
async function openStorage(page, group = null) {
  // The page is built during startup, which is done once the tools are listed.
  await expect(page.locator('#tool-gallery-status')).toHaveText(/^\d+ tools$/);
  await page.evaluate(group => { switchTab('workspace'); if (group) officekitStorageOpenGroup(group); else officekitOpenDirectFileTool('storage'); }, group);
}
// AGENTS.md "Button Limit": counted buttons are .btn buttons; links, row actions and tabs are not counted.
async function countedButtons(page) {
  const names = await page.locator('#tab-workspace button.btn:visible, #tab-settings button.btn:visible').evaluateAll(buttons => buttons
    .filter(button => !button.matches('.link,.ok-text-link,[role="tab"]') && !button.closest('dialog:not([open])'))
    .map(button => button.textContent.replace(/\s+/g, ' ').trim()));
  expect(names.length, names.join(', ')).toBeLessThanOrEqual(3);
  return names;
}
async function shot(page, name) {
  if (!SHOTS) return;
  fs.mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
}

test('opens on the last result with the disk bar, the headline and safe groups pre-selected', async ({ page }) => {
  await setup(page);
  await openStorage(page);
  await expect(page.locator('#storage-meta')).toContainText('Checked 2 h ago ·');
  await expect(page.locator('#storage-check-now')).toHaveText('Check now');
  await expect(page.locator('#storage-disk')).toContainText('Macintosh HD');
  await expect(page.locator('#storage-disk')).toContainText('451 GB of 494 GB used');
  await expect(page.locator('#storage-disk')).toContainText('43 GB free');
  await expect(page.locator('#storage-disk [role="img"]')).toHaveAttribute('aria-label', /Apps 108 GB; Documents 69 GB; .*; 43 GB free/);
  await expect(page.locator('#storage-disk .ok-storage-stack i.is-clean')).toHaveCount(2);
  await expect(page.locator('#storage-headline')).toContainText('can be freed right now, and');
  await expect(page.locator('#storage-headline')).toContainText('Safe caches are deleted, so the space comes back at once');
  await expect(page.locator('#storage-headline')).toContainText('more in your files once you’ve checked them.');
  for (const id of ['browser', 'app-caches', 'logs', 'assistant']) await expect(page.locator(`#storage-select-${id}`)).toBeChecked();
  // Xcode: the folder in use is kept and not ticked. Homebrew and pip are ticked; Docker prunes for good with no measured size, so it is not.
  await expect(page.locator('#storage-select-xcode')).toBeChecked();
  await expect(page.locator('#storage-select-package-caches')).toHaveJSProperty('indeterminate', true);
  for (const id of ['downloads', 'duplicates', 'similar']) await expect(page.locator(`#storage-select-${id}`)).not.toBeChecked();
  await expect(page.locator('#storage-groups-safe')).toContainText('DerivedData (3 projects');
  await expect(page.locator('#storage-groups-safe')).toContainText('Chrome, Safari · logins, history and cookies stay');
  await expect(page.locator('#storage-groups-safe')).toContainText('Figma, Slack, Spotify');
  await expect(page.locator('#storage-groups-safe')).toContainText('nothing needs them to run');
  await expect(page.locator('#storage-groups-yours')).toContainText('(folders count as one)');
  await expect(page.locator('#storage-groups-yours')).toContainText('Duplicate files');
  await expect(page.locator('#storage-groups-yours')).toContainText('one copy of each is always kept');
  await expect(page.locator('#storage-primary')).toHaveText('Free 37.9 GB');
  await expect(page.locator('#storage-groups-safe')).toContainText('Cursor, Gemini · past sessions can’t be resumed');
  // The Clean up | Space map toggle is a segmented control, not a counted button.
  await expect(page.locator('#storage-mode-clean')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#storage-mode-map')).toHaveAttribute('aria-pressed', 'false');
  expect(await countedButtons(page)).toEqual(['Free 37.9 GB']);
  await expect(page.locator('#storage-choose-folder')).toHaveText('Choose a folder…');
  await expect(page.locator('#storage-choose-folder')).not.toHaveClass(/\bbtn\b(?!-)/);
  const calls = await page.evaluate(() => window.storageCalls.map(call => call.command));
  expect(calls).toContain('storage_auto_badge_clear');
  expect(calls).not.toContain('storage_scan_start');
  await shot(page, 'storage-results');
});

test('the app tour marks the title this page keeps for itself', async ({ page }) => {
  await setup(page);
  await openStorage(page);
  await page.evaluate(() => OfficeKitTour.start(5));
  await expect(page.locator('#officekit-tour-badge')).toContainText('Step 6 of 7');
  await expect.poll(() => page.evaluate(() => {
    const text = document.createRange();
    text.selectNodeContents(document.getElementById('direct-file-title'));
    const title = text.getBoundingClientRect();
    const outline = document.getElementById('officekit-tour-spotlight');
    const box = outline.getBoundingClientRect();
    return title.width > 100 && getComputedStyle(outline).opacity === '1' && Math.abs(box.left - Math.max(0, title.left - 6)) <= 1
      && Math.abs(box.top - Math.max(0, title.top - 6)) <= 1 && Math.abs(box.height - title.height - 12) <= 1;
  })).toBe(true);
});

test('Review expands a group in place; recent items start unticked and the button follows the selection', async ({ page }) => {
  await setup(page);
  await openStorage(page);
  const before = await page.locator('#storage-primary').textContent();
  await page.locator('#storage-review-xcode').click();
  await expect(page.locator('#storage-review-xcode')).toHaveText('Hide');
  const rows = page.locator('#storage-groups-safe .ok-storage-row.is-sub');
  await expect(rows.filter({ hasText: 'DerivedData · OfficeKit' }).locator('input')).toBeChecked();
  await expect(rows.filter({ hasText: 'DerivedData · OfficeKit' })).toContainText('1,200 files · last changed');
  await expect(rows.filter({ hasText: 'DerivedData · Widget' }).locator('input')).not.toBeChecked();
  await expect(rows.filter({ hasText: 'DerivedData · Widget' }).locator('input')).toBeDisabled();
  await expect(rows.filter({ hasText: 'DerivedData · Widget' })).toContainText('In use — kept');
  await expect(page.locator('#storage-groups-safe')).toContainText('Each folder is emptied for good.');
  await expect(rows.filter({ hasText: 'DerivedData · OfficeKit' }).getByRole('button', { name: 'Show in Finder' })).toBeVisible();
  await rows.filter({ hasText: 'DerivedData · OfficeKit' }).getByRole('button', { name: 'Show in Finder' }).click();
  await expect.poll(() => page.evaluate(() => window.storageCalls.find(call => call.command === 'storage_reveal')?.args)).toEqual({ scanId: 'scan-1', candidateId: 'x1' });
  await rows.filter({ hasText: 'DerivedData · OfficeKit' }).locator('input').uncheck();
  await expect(page.locator('#storage-select-xcode')).toHaveJSProperty('indeterminate', true);
  await expect(page.locator('#storage-primary')).not.toHaveText(before);
  await page.locator('#storage-review-package-caches').click();
  await expect(page.locator('#storage-groups-safe')).toContainText('Docker clears its own cache; this can’t be put back');
  await countedButtons(page);
  // The one button stays in the bar, at the bottom edge of the window (there is no footer), while the long result scrolls.
  const primary = page.locator('#storage-primary');
  const top = await primary.boundingBox();
  await page.locator('#app-main').evaluate(main => { main.scrollTop = main.scrollHeight; });
  const scrolled = await primary.boundingBox();
  expect(scrolled.y).toBe(top.y);
  expect(scrolled.y + scrolled.height).toBeLessThanOrEqual(page.viewportSize().height);
  await page.locator('#app-main').evaluate(main => { main.scrollTop = 0; });
  await shot(page, 'storage-review');
});

test('duplicates keep one copy of every set and similar photos are never pre-selected', async ({ page }) => {
  await setup(page);
  await openStorage(page, 'duplicates');
  await expect(page.locator('#storage-review-duplicates')).toHaveText('Hide');
  const yours = page.locator('#storage-groups-yours');
  await expect(yours.locator('.ok-storage-tag', { hasText: 'KEEP' })).toHaveCount(1);
  await expect(yours.locator('.ok-storage-row.is-sub2').filter({ hasText: '~/Movies/' })).toContainText('KEEP');
  await page.locator('#storage-select-duplicates').check();
  await expect(page.locator('#storage-item-d2')).toBeChecked();
  await expect(page.locator('#storage-item-d3')).toBeChecked();
  await expect(page.locator('#storage-item-d1')).toHaveCount(0);
  await page.locator('#storage-keep-rule').selectOption('newest');
  await expect(yours.locator('.ok-storage-row.is-sub2').filter({ hasText: '~/Downloads/' })).toContainText('KEEP');
  await expect(page.locator('#storage-item-d3')).toHaveCount(0);
  await expect(page.locator('#storage-item-d1')).not.toBeChecked();
  await countedButtons(page);
  await shot(page, 'storage-duplicates');

  await expect(page.locator('#storage-select-similar')).not.toBeChecked();
  await expect(page.locator('#storage-sec-yours')).toContainText(/1 of \d+ selected/);
  await page.locator('#storage-review-similar').click();
  const set = page.locator('#storage-similar-set');
  await expect(set.locator('.ok-storage-photo')).toHaveCount(3);
  // Opening an unseen set ticks its copies while the rows render; the heading counts them in the same render.
  await expect(page.locator('#storage-sec-yours')).toContainText(/2 of \d+ selected/);
  await expect(set.locator('.ok-storage-photo.is-best')).toContainText('BEST');
  await expect(set.locator('.ok-storage-photo.is-best')).toHaveAttribute('aria-pressed', 'false');
  await expect(set.locator('.ok-storage-photo.is-selected')).toHaveCount(2);
  await expect(set.locator('img').first()).toHaveJSProperty('complete', true);
  await set.locator('.ok-storage-photo.is-selected').first().click();
  await expect(set.locator('.ok-storage-photo.is-selected')).toHaveCount(1);
  await countedButtons(page);
  await shot(page, 'storage-similar');
});

test('a mixed cleanup asks once, frees the caches, and Empty Trash asks first', async ({ page }) => {
  const state = await setup(page);
  await openStorage(page);
  await expect(page.locator('#storage-sec-yours')).toContainText('Off by default · go to the Trash, so you can put them back');
  await page.locator('#storage-select-downloads').check();
  // The heading follows the tick: no stale "not selected" once a row is chosen.
  await expect(page.locator('#storage-sec-yours')).toContainText('selected · 11.4 GB · goes to the Trash, so you can put it back');
  await expect(page.locator('#storage-sec-yours')).not.toContainText('Off by default');
  await expect(page.locator('#storage-primary')).toHaveText('Clean up 49.3 GB');
  await expect(page.locator('#storage-status')).toHaveText('37.9 GB deleted at once · 11.4 GB goes to the Trash');
  await page.locator('#storage-primary').click();
  const confirm = page.getByRole('dialog', { name: 'Delete 37.9 GB of caches?' });
  await expect(confirm).toContainText('Xcode data, browser caches, app caches, package caches, logs and AI assistant caches are deleted now');
  await expect(confirm).toContainText('11.4 GB of your files move to the Trash, where you can put them back.');
  await expect(confirm).toContainText('Deleted caches can’t be put back.');
  await expect(confirm.locator('button.btn')).toHaveText(['Cancel', 'Delete and clean up']);
  expect(await countedButtons(page)).toHaveLength(3);
  await shot(page, 'storage-confirm');
  await confirm.getByRole('button', { name: 'Delete and clean up' }).click();
  await expect(page.locator('#storage-done')).toContainText('37.9 GB freed');
  expect(state.planBodies).toHaveLength(1);
  expect(state.planBodies[0].candidateIds.sort()).toEqual(['a1', 'a2', 'a3', 'b1', 'b2', 'c1', 'c2', 'l1', 'o1', 'o2', 'p1', 'p2', 'x1', 'x2']);
  await expect(page.locator('#storage-done')).toContainText('Free space 43 GB → 80.9 GB. 11.4 GB of your files are in the Trash.');
  await expect(page.locator('#storage-body')).toContainText('Deleted · 4 files in use were kept');
  await expect(page.locator('#storage-body')).toContainText('Moved to the Trash');
  await expect(page.locator('#storage-status')).toHaveText('✓ 37.9 GB freed · 11.4 GB in Trash');
  await expect(page.locator('#storage-restore')).toHaveText('Put items back (Restore from Trash)');
  await expect(page.locator('#storage-primary')).toHaveText('Empty Trash…');
  expect(await countedButtons(page)).toEqual(['Empty Trash…']);
  await shot(page, 'storage-done');
  await page.locator('#storage-primary').click();
  const dialog = page.getByRole('dialog', { name: 'Empty the Trash?' });
  await expect(dialog).toContainText('This can’t be undone.');
  await expect(dialog.locator('button.btn')).toHaveText(['Cancel', 'Empty Trash']);
  await dialog.getByRole('button', { name: 'Empty Trash', exact: true }).click();
  await expect(page.locator('#storage-done')).toContainText('Trash emptied');
  await expect(page.locator('#storage-primary')).toBeHidden();
  const commands = await page.evaluate(() => window.storageCalls.map(call => call.command));
  expect(commands.filter(command => command === 'storage_trash_empty')).toHaveLength(1);
});

test('caches only: Free N, a Delete confirmation, and no Empty Trash after', async ({ page }) => {
  await setup(page);
  await openStorage(page);
  await expect(page.locator('#storage-primary')).toHaveText('Free 37.9 GB');
  await page.locator('#storage-primary').click();
  const confirm = page.getByRole('dialog', { name: 'Delete 37.9 GB of caches?' });
  await expect(confirm).not.toContainText('move to the Trash');
  await confirm.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page.locator('#storage-done')).toContainText('37.9 GB freed');
  await expect(page.locator('#storage-primary')).toBeHidden();
  await expect(page.locator('#storage-restore')).toHaveCount(0);
  expect(await countedButtons(page)).toEqual([]);
  await shot(page, 'storage-freed');
});

test('Docker prunes its own build cache: confirmed, and said on its row', async ({ page }) => {
  await setup(page);
  await openStorage(page);
  for (const id of ['xcode', 'browser', 'app-caches', 'logs', 'assistant']) await page.locator(`#storage-select-${id}`).uncheck();
  // Package caches start mixed (Docker unticked): tick the whole group, then clear it.
  await page.locator('#storage-select-package-caches').check();
  await page.locator('#storage-select-package-caches').uncheck();
  await page.locator('#storage-review-package-caches').click();
  await page.locator('#storage-groups-safe .ok-storage-row.is-sub').filter({ hasText: 'Docker cache' }).locator('input').check();
  await expect(page.locator('#storage-primary')).toHaveText('Clean up');
  await page.locator('#storage-primary').click();
  const dialog = page.getByRole('dialog', { name: 'Delete caches?' });
  await expect(dialog).toContainText('Docker clears its own cache.');
  await dialog.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page.locator('#storage-body')).toContainText('Cleared by its own tool; this can’t be put back');
});

test('with no earlier result the check starts on open, streams results, and Stop is a link', async ({ page }) => {
  const state = await setup(page, { latest: 'none' });
  await openStorage(page);
  await expect(page.locator('#storage-meta')).toContainText('Checking… ·');
  await expect(page.locator('#storage-check-now')).toHaveText('Stop');
  await expect(page.locator('#storage-body')).toContainText('so far · usually about 2 min');
  await expect(page.locator('#storage-body')).toContainText('Xcode');
  await expect(page.locator('#storage-primary')).toBeHidden();
  await expect(page.locator('#storage-footer')).toBeHidden();
  expect(await countedButtons(page)).toEqual([]);
  await shot(page, 'storage-checking');
  // Leaving the page does not stop the check; the result is shown when it is done.
  await page.evaluate(() => switchTab('home'));
  await page.evaluate(() => window.__storageFinish());
  await openStorage(page);
  await expect(page.locator('#storage-headline')).toContainText('can be freed right now', { timeout: 10000 });
  expect(state.polls).toBeGreaterThan(1);
  const commands = await page.evaluate(() => window.storageCalls.map(call => call.command));
  expect(commands.filter(command => command === 'storage_scan_start')).toHaveLength(1);
});

test('after the fast pass the caches can be freed while the rest of the disk is checked', async ({ page }) => {
  const state = await setup(page, { latest: 'none', fastPass: true });
  await openStorage(page);
  await expect(page.locator('#storage-meta')).toContainText('Checking the rest of the disk… ·');
  await expect(page.locator('#storage-early')).toContainText('37.9 GB');
  await expect(page.locator('#storage-early')).toContainText('of caches can be freed right now. Still checking your files, duplicates and the space map');
  await expect(page.locator('#storage-body')).toContainText('Appear when the check finishes');
  await expect(page.locator('#storage-groups-yours')).toHaveCount(0);
  await expect(page.locator('#storage-primary')).toHaveText('Free 37.9 GB');
  await expect(page.locator('#storage-primary')).toBeEnabled();
  expect(await countedButtons(page)).toEqual(['Free 37.9 GB']);
  await shot(page, 'storage-fast-pass');
  await page.locator('#storage-primary').click();
  await page.getByRole('dialog', { name: 'Delete 37.9 GB of caches?' }).getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page.locator('#storage-body')).toContainText('✓ 37.9 GB freed so far.');
  expect(state.planBodies[0].scanId).toBe('scan-2');
  await expect(page.locator('#storage-check-now')).toHaveText('Stop');
  // The finished result leaves out the folders already freed.
  await page.evaluate(() => window.__storageFinish());
  await expect(page.locator('#storage-headline')).toContainText('can be freed', { timeout: 10000 });
  await expect(page.locator('#storage-groups-safe')).not.toContainText('Figma');
  await expect(page.locator('#storage-groups-safe')).not.toContainText('AI assistant caches');
  await expect(page.locator('#storage-groups-safe')).toContainText('Package caches');
});

test('developer devices and Claude session history are listed unticked, warn when ticked, and System Data is read-only', async ({ page }) => {
  await setup(page, { devices: true });
  await openStorage(page);
  await expect(page.locator('#storage-groups-devices')).toContainText('Android emulators');
  await expect(page.locator('#storage-groups-devices')).toContainText('iOS simulator runtimes');
  await expect(page.locator('#storage-groups-yours')).toContainText('Claude session history');
  // Nothing new is ticked for you, and the headline counts none of it.
  for (const id of ['android-emulators', 'android-images', 'ios-runtimes', 'claude-history']) await expect(page.locator(`#storage-select-${id}`)).not.toBeChecked();
  await expect(page.locator('#storage-headline')).toContainText('37.9 GB');
  // Ticking Claude history shows its warning at once; unticking removes it.
  await expect(page.locator('#storage-warning-claude-history')).toHaveCount(0);
  await page.locator('#storage-select-claude-history').check();
  await expect(page.locator('#storage-warning-claude-history')).toContainText('Memory notes stay');
  await page.locator('#storage-select-claude-history').uncheck();
  await expect(page.locator('#storage-warning-claude-history')).toHaveCount(0);
  await page.locator('#storage-select-ios-runtimes').check();
  await expect(page.locator('#storage-warning-ios-runtimes')).toContainText('iOS 18.5 (22F77) is 8.2 GB to download again to get back');
  // System Data: collapsed, read-only, Show and Hide are row actions.
  const system = page.locator('#storage-system-data');
  await expect(system.locator('input')).toHaveCount(0);
  await expect(page.locator('#storage-system-swap')).toHaveCount(0);
  await page.locator('#storage-system-toggle').click();
  await expect(page.locator('#storage-system-swap')).toContainText('23.6 GB');
  await expect(page.locator('#storage-system-macos')).toContainText('≥ 15.2 GB');
  await expect(page.locator('#storage-system-snapshots')).toContainText('Could not be measured');
  expect(await countedButtons(page)).toHaveLength(1);
  await shot(page, 'storage-system-data');
});

test('the Space map opens folders, goes back by the path or Backspace, and reveals a folder', async ({ page }) => {
  await setup(page);
  await openStorage(page);
  await page.locator('#storage-mode-map').click();
  await expect(page.locator('#storage-mode-map')).toHaveAttribute('aria-pressed', 'true');
  const map = page.locator('#storage-map'), crumbs = page.locator('.ok-storage-crumbs');
  await expect(crumbs).toContainText('Macintosh HD · 451 GB · hatched = can be freed');
  await expect(map.locator('.ok-storage-block')).toHaveCount(3);
  await map.locator('.ok-storage-block', { hasText: 'Users' }).click();
  await map.locator('.ok-storage-block', { hasText: 'demo' }).click();
  await expect(crumbs).toContainText('Macintosh HD › Users › demo · 286 GB');
  // An empty "N more" block is not drawn; one with size is, and cannot be opened.
  await expect(map.locator('.ok-storage-block')).toHaveCount(4);
  await expect(map.locator('.ok-storage-block.is-more')).toHaveCount(1);
  await expect(map.locator('.ok-storage-block', { hasText: 'Library' })).toHaveClass(/is-clean/);
  await expect(map.locator('.ok-storage-block', { hasText: 'Movies' })).not.toHaveClass(/is-clean/);
  await map.locator('.ok-storage-block', { hasText: 'Library' }).focus();
  await expect(page.locator('#storage-map-detail')).toContainText('98 GB · 29 GB can be freed');
  expect(await countedButtons(page)).toEqual(['Free 37.9 GB']);
  await shot(page, 'storage-space-map');
  await page.locator('#storage-map-open').click();
  await expect(crumbs).toContainText('› Library · 98 GB');
  await map.locator('.ok-storage-block', { hasText: 'Caches' }).focus();
  await page.locator('#storage-map-reveal').click();
  await expect.poll(() => page.evaluate(() => window.storageCalls.filter(call => call.command === 'storage_reveal').at(-1)?.args)).toEqual({ scanId: 'scan-1', nodePath: '/Users/demo/Library/Caches' });
  await map.locator('.ok-storage-block').first().focus();
  await page.keyboard.press('Backspace');
  await expect(crumbs).toContainText('Macintosh HD › Users › demo · 286 GB');
  await crumbs.getByRole('button', { name: 'Macintosh HD' }).click();
  await expect(map.locator('.ok-storage-block')).toHaveCount(3);
  await page.locator('#storage-mode-clean').click();
  await expect(page.locator('#storage-headline')).toBeVisible();
});

test('Stop cancels a running check without changing anything', async ({ page }) => {
  const state = await setup(page, { latest: 'none' });
  await openStorage(page);
  await expect(page.locator('#storage-check-now')).toHaveText('Stop');
  await page.locator('#storage-check-now').click();
  await expect(page.locator('#storage-body')).toContainText('Check stopped. Nothing was changed.');
  expect(state.cancelled).toBe(true);
});

test('old duplicate and similar-image links open the storage results on their group', async ({ page }) => {
  await setup(page);
  await page.evaluate(() => selectSearchTool('dup_finder'));
  await expect(page.locator('#storage-system')).toBeVisible();
  await expect(page.locator('#storage-review-duplicates')).toHaveText('Hide');
  await page.evaluate(() => selectSearchTool('similar_images'));
  await expect(page.locator('#storage-similar-set')).toBeVisible();
  const names = await page.evaluate(() => fetch(officekitApiUrl('/api/tools')).then(response => response.json()).then(tools => tools.filter(tool => ['dup_finder', 'similar_images'].includes(tool.id)).map(tool => tool.name)).catch(() => null));
  if (names) expect(names.sort()).toEqual(['Find duplicate files', 'Find similar photos']);
});

test('Settings › Storage saves each change and lists folders to skip with links only', async ({ page }) => {
  await setup(page);
  await page.evaluate(() => { window.officekitOpenSettings('storage'); return window.officekitStorageSettings.load(); });
  await expect(page.locator('#settings-nav [data-settings-category="storage"]')).toHaveAttribute('aria-current', 'page');
  await expect(page.locator('[data-settings-pane="storage"]')).toBeVisible();
  const section = page.locator('#storage-settings');
  await expect(section.locator('#storage-auto-check')).toBeChecked();
  await expect(section.locator('#storage-frequency')).toHaveValue('7');
  await expect(section.locator('#storage-free-percent')).toHaveValue('10');
  await expect(section.locator('#storage-safe-gb')).toHaveValue('10');
  await expect(section.locator('#storage-scope')).toHaveValue('system');
  await expect(section.locator('#storage-older-than')).toHaveValue('90');
  await expect(section.locator('#storage-skip-row')).toContainText('2 folders');
  await expect(section.locator('button.btn:not(.link):not(.ok-text-link)')).toHaveCount(0);
  await section.locator('#storage-frequency').selectOption('30');
  await expect(section.locator('#storage-settings-status')).toHaveText('Saved.');
  await section.locator('#storage-auto-check').uncheck();
  await expect(section.locator('#storage-frequency')).toBeDisabled();
  await section.locator('#storage-auto-check').check();
  await section.locator('#storage-skip-edit').click();
  await expect(section.locator('#storage-skip-list')).toContainText('/Volumes/Archive');
  await section.locator('#storage-skip-add').click();
  await expect(section.locator('#storage-skip-list')).toContainText('/Users/demo/Parallels');
  await section.locator('#storage-skip-list li', { hasText: '/Volumes/Archive' }).getByRole('button', { name: 'Remove' }).click();
  await expect(section.locator('#storage-skip-list')).not.toContainText('/Volumes/Archive');
  const saved = await page.evaluate(() => window.storageCalls.filter(call => call.command === 'storage_settings_set').map(call => call.args.settings));
  expect(saved.at(-1)).toMatchObject({ autoCheck: true, frequencyDays: 30, skipFolders: ['/Users/demo/VMs', '/Users/demo/Parallels'] });
  await section.scrollIntoViewIfNeeded();
  if (SHOTS) { fs.mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: `${SHOTS}/storage-settings.png` }); }
});

test('there is no sidebar badge any more: the app has no sidebar (UI item 16)', async ({ page }) => {
  await setup(page);
  await expect(page.locator('#app-sidebar, #sidebar-storage')).toHaveCount(0);
  expect(await page.evaluate(() => typeof window.officekitStorageBadge)).toBe('undefined');
});
