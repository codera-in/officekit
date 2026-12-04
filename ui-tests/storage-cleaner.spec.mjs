import { test, expect } from '@playwright/test';
import fs from 'node:fs';

// UI/UX item 9 (approved mock design/mocks/storage-auto-check.html): the storage analyser opens on the last result,
// safe groups are pre-selected, "Your files" never are, one button follows the selection, and Settings › Storage
// holds the automatic-check options. Native commands and the storage routes are stubbed; everything else is the real API.
const API = `http://127.0.0.1:${process.env.OFFICEKIT_UI_TEST_API_PORT || '19873'}`;
const SHOTS = process.env.OFFICEKIT_STORAGE_SHOTS || '';
const GB = 1e9, now = Math.floor(Date.now() / 1000), day = 86400;
const base = { modifiedAt: now - 200 * day, createdAt: null, method: 'trash', eligible: true, reason: 'Rebuilt automatically when needed.', impact: 'Moves to Trash.', setId: null, keep: false, best: false };
const safe = (id, group, unit, sizeBytes, extra = {}) => ({ ...base, id, name: unit, path: `/Users/demo/Library/${group}/${unit}`, category: group === 'app-caches' ? 'caches' : 'developer', group, safe: true, unit, sizeBytes, ...extra });
const personal = (id, group, path, sizeBytes, extra = {}) => ({ ...base, id, name: path.split('/').pop(), path, category: group, group, safe: false, unit: path.split('/').pop(), sizeBytes, reason: 'Your file.', impact: 'Review before removing.', ...extra });
const candidates = [
  safe('x1', 'xcode', 'OfficeKit-abc', 9.1 * GB),
  safe('x2', 'xcode', 'Paystub-def', 5.1 * GB),
  safe('x3', 'xcode', 'Widget-ghi', 0.4 * GB, { eligible: false, modifiedAt: now - 2 * day, reason: 'Used in the last 7 days.' }),
  safe('a1', 'app-caches', 'Google Chrome', 4.2 * GB), safe('a2', 'app-caches', 'Slack', 3.1 * GB), safe('a3', 'app-caches', 'Spotify', 2.5 * GB),
  safe('p1', 'package-caches', 'Homebrew', 2.6 * GB), safe('p2', 'package-caches', 'pip', 1.5 * GB),
  { ...safe('p3', 'package-caches', 'npm', 0), method: 'tool', path: '/Users/demo/.npm', reason: 'Size not measured.', impact: 'npm clears its own cache; this cannot be put back.' },
  safe('c1', 'assistant', 'Cursor', 2.1 * GB), safe('c2', 'assistant', 'Gemini', 1.4 * GB),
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
const report = { scope: 'system', volumes: [volume], categories: used, logicalBytes: 451 * GB, candidates, coverage: [{ path: '/', state: 'complete', reason: '', inaccessibleCount: null }], complete: true, entriesScanned: 812345, tools: [], mutationSupported: true, limitations: [], largestFiles: [], largestFolders: [] };
const groups = ids => ids.map(id => ({ id, count: candidates.filter(item => item.group === id).length, sizeBytes: candidates.filter(item => item.group === id && !item.keep).reduce((sum, item) => sum + item.sizeBytes, 0) }));
const ready = { id: 'scan-1', state: 'ready', progress: 100, entriesScanned: 812345, candidateCount: candidates.length, candidateBytes: 0, report, error: null, startedAt: now - 7300, checkedAt: now - 7200, groups: groups(['xcode', 'app-caches', 'package-caches', 'assistant', 'downloads', 'duplicates', 'similar']) };
const running = { ...ready, id: 'scan-2', state: 'running', progress: 0, entriesScanned: 120000, report: null, startedAt: now - 83, checkedAt: null, groups: groups(['xcode', 'app-caches']) };
const colours = ['#7cc0ef', '#f472b6', '#a78bfa'];
const svg = index => `<svg xmlns="http://www.w3.org/2000/svg" width="160" height="120"><rect width="160" height="120" fill="${colours[index % 3]}"/><circle cx="${60 + index * 12}" cy="60" r="30" fill="#fff8"/></svg>`;

async function setup(page, { latest = 'ready' } = {}) {
  const state = { latest, polls: 0, plans: new Map(), planBodies: [] };
  await page.context().route('**/api/**', async route => {
    const request = route.request(), url = new URL(request.url());
    if (url.pathname === '/api/storage-scans/latest') {
      if (state.latest === 'none') return route.fulfill({ status: 404, json: { detail: 'No storage check yet.' } });
      return route.fulfill({ json: ready });
    }
    if (url.pathname === '/api/storage-scans/scan-2') {
      if (request.method() === 'DELETE') { state.cancelled = true; return route.fulfill({ status: 204, body: '' }); }
      state.polls += 1;
      if (state.cancelled) return route.fulfill({ json: { ...running, state: 'cancelled' } });
      return route.fulfill({ json: state.finish ? { ...ready, id: 'scan-2', checkedAt: now } : running });
    }
    const thumb = url.pathname.match(/^\/api\/storage-scans\/scan-1\/thumbnails\/(s\d)$/);
    if (thumb) return route.fulfill({ contentType: 'image/svg+xml', body: svg(Number(thumb[1].slice(1))) });
    if (url.pathname === '/api/storage-cleanup-plans') {
      const body = request.postDataJSON();
      expect(Object.keys(body).sort()).toEqual(['candidateIds', 'scanId']);
      state.planBodies.push(body);
      const items = candidates.filter(item => body.candidateIds.includes(item.id));
      const id = `plan-${state.planBodies.length}`; state.plans.set(id, items);
      return route.fulfill({ json: { id, expiresAt: Date.now() / 1000 + 300, items, estimatedBytes: items.reduce((sum, item) => sum + item.sizeBytes, 0), impact: 'Moves to Trash.' } });
    }
    const response = await route.fetch({ url: `${API}${url.pathname}${url.search}`, headers: { ...request.headers(), authorization: `Bearer ${process.env.OFFICEKIT_UI_TEST_TOKEN}`, origin: 'tauri://localhost' } });
    return route.fulfill({ response });
  });
  await page.exposeFunction('__storageApply', planId => {
    const items = state.plans.get(planId) || [];
    return { id: planId, items: items.map(item => ({ id: item.id, status: item.method === 'tool' ? 'cleaned' : 'moved', sizeBytes: item.sizeBytes, message: '' })), movedBytes: 0, measuredFreeSpaceChangeBytes: 0, trashOccupancyIncreaseBytes: 0, reclaimedBytes: 0 };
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
  await expect(page.locator('#storage-headline')).toContainText('can be freed safely, and');
  await expect(page.locator('#storage-headline')).toContainText('more in your files once you’ve checked them.');
  for (const id of ['xcode', 'app-caches', 'assistant']) await expect(page.locator(`#storage-select-${id}`)).toBeChecked();
  // Homebrew and pip move to the Trash and are ticked; npm clears its own cache for good, so it is not.
  await expect(page.locator('#storage-select-package-caches')).toHaveJSProperty('indeterminate', true);
  for (const id of ['downloads', 'duplicates', 'similar']) await expect(page.locator(`#storage-select-${id}`)).not.toBeChecked();
  await expect(page.locator('#storage-groups-safe')).toContainText('Xcode build data');
  await expect(page.locator('#storage-groups-safe')).toContainText('Google Chrome, Slack, Spotify');
  await expect(page.locator('#storage-groups-yours')).toContainText('Duplicate files');
  await expect(page.locator('#storage-groups-yours')).toContainText('one copy of each is always kept');
  await expect(page.locator('#storage-primary')).toHaveText(/^Move 3\d\.\d GB to Trash$/);
  expect(await countedButtons(page)).toEqual([await page.locator('#storage-primary').textContent()]);
  await expect(page.locator('#storage-choose-folder')).toHaveText('Choose a folder…');
  await expect(page.locator('#storage-choose-folder')).not.toHaveClass(/\bbtn\b(?!-)/);
  const calls = await page.evaluate(() => window.storageCalls.map(call => call.command));
  expect(calls).toContain('storage_auto_badge_clear');
  expect(calls).not.toContain('storage_scan_start');
  await shot(page, 'storage-results');
});

test('Review expands a group in place; recent items start unticked and the button follows the selection', async ({ page }) => {
  await setup(page);
  await openStorage(page);
  const before = await page.locator('#storage-primary').textContent();
  await page.locator('#storage-review-xcode').click();
  await expect(page.locator('#storage-review-xcode')).toHaveText('Hide');
  const rows = page.locator('#storage-groups-safe .ok-storage-row.is-sub');
  await expect(rows.filter({ hasText: 'OfficeKit-abc' }).locator('input')).toBeChecked();
  await expect(rows.filter({ hasText: 'Widget-ghi' }).locator('input')).not.toBeChecked();
  await expect(rows.filter({ hasText: 'Widget-ghi' }).locator('input')).toBeDisabled();
  await expect(rows.filter({ hasText: 'Widget-ghi' })).toContainText('Used in the last 7 days');
  await expect(rows.filter({ hasText: 'OfficeKit-abc' }).getByRole('button', { name: 'Show in Finder' })).toBeVisible();
  await rows.filter({ hasText: 'OfficeKit-abc' }).getByRole('button', { name: 'Show in Finder' }).click();
  await expect.poll(() => page.evaluate(() => window.storageCalls.find(call => call.command === 'storage_reveal')?.args)).toEqual({ scanId: 'scan-1', candidateId: 'x1' });
  await rows.filter({ hasText: 'OfficeKit-abc' }).locator('input').uncheck();
  await expect(page.locator('#storage-select-xcode')).toHaveJSProperty('indeterminate', true);
  await expect(page.locator('#storage-primary')).not.toHaveText(before);
  await page.locator('#storage-review-package-caches').click();
  await expect(page.locator('#storage-groups-safe')).toContainText('npm clears its own cache; this can’t be put back');
  await countedButtons(page);
  // The one button stays in the bar, above the footer, while the long result scrolls.
  const primary = page.locator('#storage-primary');
  const top = await primary.boundingBox();
  await page.locator('#app-main').evaluate(main => { main.scrollTop = main.scrollHeight; });
  const scrolled = await primary.boundingBox();
  expect(scrolled.y).toBe(top.y);
  const footer = await page.locator('footer[role=contentinfo]').boundingBox();
  expect(scrolled.y + scrolled.height).toBeLessThanOrEqual(footer.y);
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
  await page.locator('#storage-review-similar').click();
  const set = page.locator('#storage-similar-set');
  await expect(set.locator('.ok-storage-photo')).toHaveCount(3);
  await expect(set.locator('.ok-storage-photo.is-best')).toContainText('BEST');
  await expect(set.locator('.ok-storage-photo.is-best')).toHaveAttribute('aria-pressed', 'false');
  await expect(set.locator('.ok-storage-photo.is-selected')).toHaveCount(2);
  await expect(set.locator('img').first()).toHaveJSProperty('complete', true);
  await set.locator('.ok-storage-photo.is-selected').first().click();
  await expect(set.locator('.ok-storage-photo.is-selected')).toHaveCount(1);
  await countedButtons(page);
  await shot(page, 'storage-similar');
});

test('moving the selection shows the done card, Empty Trash asks first, and Restore is a link', async ({ page }) => {
  const state = await setup(page);
  await openStorage(page);
  await page.locator('#storage-primary').click();
  await expect(page.locator('#storage-done')).toContainText(/3\d\.\d GB moved to Trash/);
  expect(state.planBodies).toHaveLength(1);
  expect(state.planBodies[0].candidateIds.sort()).toEqual(['a1', 'a2', 'a3', 'c1', 'c2', 'p1', 'p2', 'x1', 'x2']);
  await expect(page.locator('#storage-done')).toContainText('Free space now: 43 GB →');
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

test('a permanent tool-cache clear is confirmed and said on its row', async ({ page }) => {
  await setup(page);
  await openStorage(page);
  await page.locator('#storage-review-package-caches').click();
  await page.locator('#storage-groups-safe .ok-storage-row.is-sub').filter({ hasText: 'npm cache' }).locator('input').check();
  await page.locator('#storage-primary').click();
  const dialog = page.getByRole('dialog', { name: 'Some caches are cleared for good' });
  await expect(dialog).toContainText('npm clears its own cache');
  await dialog.getByRole('button', { name: 'Move to Trash', exact: true }).click();
  await expect(page.locator('#storage-body')).toContainText('Package tools clear their own caches; this can’t be put back');
});

test('with no earlier result the check starts on open, streams results, and Stop is a link', async ({ page }) => {
  const state = await setup(page, { latest: 'none' });
  await openStorage(page);
  await expect(page.locator('#storage-meta')).toContainText('Checking… ·');
  await expect(page.locator('#storage-check-now')).toHaveText('Stop');
  await expect(page.locator('#storage-body')).toContainText('so far · usually about 2 min');
  await expect(page.locator('#storage-body')).toContainText('Xcode build data');
  await expect(page.locator('#storage-primary')).toBeHidden();
  expect(await countedButtons(page)).toEqual([]);
  await shot(page, 'storage-checking');
  // Leaving the page does not stop the check; the result is shown when it is done.
  await page.evaluate(() => switchTab('home'));
  await page.evaluate(() => window.__storageFinish());
  await openStorage(page);
  await expect(page.locator('#storage-headline')).toContainText('can be freed safely', { timeout: 10000 });
  expect(state.polls).toBeGreaterThan(1);
  const commands = await page.evaluate(() => window.storageCalls.map(call => call.command));
  expect(commands.filter(command => command === 'storage_scan_start')).toHaveLength(1);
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

test('the sidebar shows the amount found until the page is looked at', async ({ page }) => {
  await setup(page);
  await page.evaluate(() => window.officekitStorageBadge(31.6e9));
  await expect(page.locator('#sidebar-storage')).toContainText('Storage');
  await expect(page.locator('#sidebar-storage button')).toHaveAccessibleName('Storage analyser, 31.6 GB can be freed safely');
  await expect(page.locator('#sidebar-storage .ok-sidebar-badge')).toHaveText('31.6 GB');
  if (SHOTS) { fs.mkdirSync(SHOTS, { recursive: true }); await page.locator('#app-sidebar').screenshot({ path: `${SHOTS}/storage-sidebar-badge.png` }); }
  await page.locator('#sidebar-storage button').click();
  await expect(page.locator('#storage-system')).toBeVisible();
  await expect(page.locator('#sidebar-storage')).toHaveCount(0);
});
