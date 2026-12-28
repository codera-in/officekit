import { goTool } from './go-tool.mjs';
import { expect, test } from '@playwright/test';
import { buttonCount, openApp, rec, serveCatalogue } from './catalogue-real.mjs';

// Storage & cleanup on a stubbed API and shell (plan 2026-12-20-redesign-phase-d5b-storage, D5b-2): the five pages run
// 1.0.190's flows: they open on the last check (never the prototype's sample), delete caches only after 1.0.190's one
// confirmation, move your files to the Trash without one, show the engine's 409s and outcome messages, remove apps after a
// sheet naming them, restore through the shell's own dialogs, and a locked Mac reads only the free last check.
const TOOLS = [rec('storage_analyzer', 'Storage analyser & cleaner', 'Storage & Cleanup'), rec('dup_finder', 'Find duplicate files', 'Storage & Cleanup'),
  rec('similar_images', 'Find similar photos', 'Storage & Cleanup'), rec('applications', 'Applications', 'Storage & Cleanup'),
  rec('trash_restore', 'Restore from Trash', 'Storage & Cleanup'), rec('archive_manager', 'ZIP & archives', 'File Utilities'), rec('loan_emi', 'Loan EMI', 'Calculators')];
const SAMPLE = ['Projects-Drive', 'Video Forge Pro', 'Holiday-2025', 'Prototype:', 'Meet Lite', 'IMG_5121', 'Chat Desk'];
const NOW = Math.floor(Date.now() / 1000), OLD = NOW - 90 * 86400, HOME = '/Users/me';
const GB = 1e9;
const SAFE = new Set(['xcode', 'browser', 'app-caches', 'package-caches', 'logs', 'assistant', 'build']);

let seq = 0;
const cand = (group, name, size, over = {}) => ({ id: `c${++seq}`, name, path: `${HOME}/${name}`, category: SAFE.has(group) ? 'caches' : group === 'similar' ? 'similar' : group === 'duplicates' ? 'duplicates' : 'downloads',
  sizeBytes: size, modifiedAt: OLD, createdAt: OLD, method: SAFE.has(group) ? 'delete' : 'trash', eligible: true, reason: 'r', impact: 'i', group, safe: SAFE.has(group), unit: name,
  setId: null, keep: false, best: false, fileCount: SAFE.has(group) ? 3 : 0, freshCount: 0, ...over });
const cats = (total, avail) => [{ id: 'caches', sizeBytes: total - avail - 1000 }, { id: 'unclassified', sizeBytes: 1000 }, { id: 'available', sizeBytes: avail }];
function report(candidates, over = {}) {
  const cap = 500 * GB, avail = 60 * GB;
  return { scope: 'system', categories: [{ id: 'caches', sizeBytes: 100 }], logicalBytes: 100, candidates, complete: true, entriesScanned: 1000, tools: [], mutationSupported: true, limitations: [],
    coverage: [{ path: '/System/Volumes/Data', state: 'complete', reason: '', inaccessibleCount: 0 }], largestFiles: [], largestFolders: [], systemData: [],
    volumes: [{ path: '/System/Volumes/Data', capacityBytes: cap, usedBytes: cap - avail, availableBytes: avail, logicalBytes: 100, categories: cats(cap, avail), logicalCategories: [{ id: 'caches', sizeBytes: 100 }], unclassifiedUsedBytes: 1000, categoryBasis: 'allocated-estimate' }],
    tree: [{ name: 'Data', path: '/System/Volumes/Data', sizeBytes: 3000, cleanableBytes: 0, category: 'other', children: [
      { name: 'Users', path: '/Users', sizeBytes: 2000, cleanableBytes: 500, category: 'documents', children: [{ name: 'me', path: '/Users/me', sizeBytes: 1500, cleanableBytes: 500, category: 'documents', children: [] }] },
      { name: 'Library', path: '/Library', sizeBytes: 1000, cleanableBytes: 0, category: 'system', children: [] }] }], ...over };
}
const scan = (rep, over = {}) => ({ id: 'scan-1', state: 'ready', progress: 100, entriesScanned: 1000, candidateCount: rep ? rep.candidates.length : 0, candidateBytes: 0, report: rep, error: null,
  startedAt: NOW - 60, checkedAt: rep ? NOW - 7200 : null, groups: [], safeReady: true, phase: 'done', safeCandidates: [], ...over });
const plan = (items, id = 'plan-1') => ({ id, expiresAt: NOW + 300, items, estimatedBytes: items.reduce((a, i) => a + i.sizeBytes, 0), impact: 'x' });
const outcome = (p, status, message) => ({ id: p.id, items: p.items.map(i => ({ id: i.id, status, sizeBytes: i.sizeBytes, message })), movedBytes: status === 'moved' ? p.estimatedBytes : 0,
  measuredFreeSpaceChangeBytes: 0, trashOccupancyIncreaseBytes: 0, reclaimedBytes: status === 'deleted' ? p.estimatedBytes : 0 });

const APP = (id, name, over = {}) => ({ id: id.padEnd(24, '0'), name, bundleId: `com.example.${name.toLowerCase().replace(/\W/g, '')}`, version: '1.0', path: `/Applications/${name}.app`,
  sizeBytes: 2e9, appBytes: 2e9, leftoverBytes: 0, lastUsedAt: NOW - 300 * 86400, source: 'other', apple: false, running: false, removable: true, reason: '', uninstaller: false, leftovers: [], ...over });
const APPS = { apps: [APP('a1', 'Sketch Pad'), APP('a2', 'Safari', { apple: true, removable: false, reason: 'Part of macOS' }), APP('a3', 'Busy Tool', { running: true, removable: false, reason: 'Quit it first' })],
  orphans: [], totalBytes: 6e9, orphanBytes: 0, spotlight: true };
const appStatus = rep => ({ id: 'apps-1', state: 'ready', report: rep, error: null, startedAt: NOW - 5, checkedAt: NOW });
const TRASH = [{ id: 't1', name: 'report.pdf', original_folder_display: '~/Documents', moved_at: NOW - 3600, size_bytes: 2048, state: 'restorable' },
  { id: 't2', name: 'notes.txt', original_folder_display: '~/Desktop', moved_at: NOW - 7200, size_bytes: 100, state: 'name-taken' }];

async function start(page, { lic = 'active', latest = null, native = {}, routes = {} } = {}) {
  await page.addInitScript(([lic, native]) => {
    Object.assign(window, { __lic: lic, __calls: [], __native: native, __listeners: {}, __emits: [], __hold: {} });
    const invoke = async (cmd, args) => {
      window.__calls.push({ command: cmd, args: args === undefined ? null : JSON.parse(JSON.stringify(args)) });
      if (cmd === 'license_state') return window.__lic;
      if (cmd === 'license_status') return { device_slots_used: 1, device_slots_allowed: 3 };
      if (cmd === 'file_intake_pending') return [];
      if (window.__lic !== 'active' && !['officekit_quit', 'app_version'].includes(cmd)) throw 'license_required';
      if (cmd in window.__hold) return new Promise(r => { window.__hold[cmd] = r; });
      if (cmd in window.__native) { const v = window.__native[cmd]; return Array.isArray(v) && v.__queue ? v.shift() : v; }
      return null;
    };
    window.__TAURI__ = { core: { invoke }, event: { listen: async (n, fn) => { window.__listeners[n] = fn; return () => {}; }, emit: async n => { window.__emits.push(n); } } };
  }, [lic, native]);
  await serveCatalogue(page, { tools: TOOLS });
  const hits = [];
  await page.route('**/api/storage-scans/latest', route => { hits.push({ method: 'GET', path: '/api/storage-scans/latest' });
    return latest ? route.fulfill({ json: latest }) : route.fulfill({ status: 404, json: { detail: 'No check yet.' } }); });
  for (const [path, answer] of Object.entries(routes)) await page.route(`**${path}`, async route => {
    const req = route.request(), url = new URL(req.url());
    hits.push({ method: req.method(), path: url.pathname + url.search, body: req.postData() ? JSON.parse(req.postData()) : null });
    const a = typeof answer === 'function' ? await answer(req, url) : answer;
    return a.raw ? route.fulfill(a.raw) : route.fulfill(a.status ? { status: a.status, json: a.json } : { json: a });
  });
  const problems = await openApp(page);
  return { hits, problems };
}
const open = async (page, id) => {
  await goTool(page, id);
  await expect(page.locator('#v-tool')).toBeVisible();
};
const calls = (page, cmd) => page.evaluate(c => window.__calls.filter(x => x.command === c).map(x => x.args), cmd);
const native = (page, cmd, value) => page.evaluate(([c, v]) => { window.__native[c] = v; }, [cmd, value]);
const v = page => page.locator('#v-tool');
const status = page => page.locator('#status');
const fire = (page, name, payload) => page.evaluate(([n, p]) => window.__listeners[n]({ payload: p }), [name, payload]);
const PAID = ['storage_scan_start', 'storage_scan_folder', 'storage_cleanup_apply', 'storage_trash_empty', 'storage_settings_get', 'storage_auto_badge_clear', 'application_scan_start', 'application_removal_apply', 'trash_restore_confirm', 'trash_restore_apply'];

test('a locked Mac reads only the free last check, sends no paid request or command, and asks to activate first', async ({ page }) => {
  const rep = report([cand('xcode', 'DerivedData-App', 1.2 * GB)]);
  const { hits } = await start(page, { lic: 'locked', latest: scan(rep), routes: { '/api/storage-scans/scan-1**': scan(rep), '/api/storage-cleanup-plans': { status: 500, json: {} }, '/api/trash-records**': { records: [], hasMore: false } } });
  await open(page, 'storage_analyzer');
  await expect(v(page).locator('.freeline')).toContainText('is part of the full version');
  await expect(v(page)).toContainText('can be freed right now');
  for (const s of SAMPLE) await expect(v(page)).not.toContainText(s);
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  await page.locator('#b-act').click();
  await expect(page.locator('#v-activate')).toBeVisible();
  await expect(page.locator('#a-email')).toBeFocused(); // the page focuses this itself; Escape still leaves while it is empty
  await page.keyboard.press('Escape');
  await v(page).locator('[data-sto="check"]').click();
  await expect(page.locator('#v-activate')).toBeVisible();
  await expect(page.locator('#a-email')).toBeFocused(); // the page focuses this itself; Escape still leaves while it is empty
  await page.keyboard.press('Escape');
  for (const id of ['applications', 'trash_restore']) {
    await open(page, id);
    await expect(v(page).locator('.freeline')).toContainText('is part of the full version');
    expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  }
  expect(hits.filter(h => h.path !== '/api/storage-scans/latest')).toEqual([]);
  for (const c of PAID) expect(await calls(page, c)).toEqual([]);
});

test('Storage opens on the last check, deletes ticked caches only after 1.0.190’s one confirmation, and shows what was kept', async ({ page }) => {
  const xc = cand('xcode', 'DerivedData-App', 1.2 * GB), dl = cand('downloads', 'old-installer.dmg', 0.5 * GB);
  const rep = report([xc, dl]);
  const p = plan([xc]);
  const { hits, problems } = await start(page, { latest: scan(rep), native: { storage_settings_get: { olderThanDays: 90 }, storage_cleanup_apply: outcome(p, 'deleted', 'Deleted · 1 file in use kept') },
    routes: { '/api/storage-cleanup-plans': p, '/api/storage-cleanup-plans/plan-1/execution': { done: 1 } } });
  await open(page, 'storage_analyzer');
  await expect(v(page)).toContainText('Macintosh HD');
  await expect(v(page).locator('#storage-headline')).toContainText('1.2 GB');
  await expect(v(page).locator('#storage-group-xcode')).toHaveAttribute('aria-checked', 'true');
  await expect(v(page).locator('#storage-group-downloads')).toHaveAttribute('aria-checked', 'false');
  await expect(v(page).locator('#storage-sec-yours')).toContainText('Off by default · go to the Trash, so you can put them back');
  await expect(page.locator('#b-act')).toHaveText('Free 1.2 GB');
  await expect(status(page)).toHaveText('1 group selected');
  for (const s of SAMPLE) await expect(v(page)).not.toContainText(s);
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  expect(await calls(page, 'storage_auto_badge_clear')).toHaveLength(1);
  await page.locator('#b-act').click();
  const sheet = page.locator('#sheet.on');
  await expect(sheet.locator('h2')).toHaveText('Delete 1.2 GB of caches?');
  await expect(sheet).toContainText('Xcode data is deleted now, so the space comes back at once.');
  await expect(sheet).toContainText('Deleted caches can’t be put back.');
  await sheet.locator('[data-act="close"]').click();
  expect(hits.filter(h => h.path === '/api/storage-cleanup-plans')).toEqual([]);
  await page.locator('#b-act').click();
  await page.locator('#sto-go').click();
  await expect(v(page).locator('#storage-done')).toContainText('1.2 GB freed');
  await expect(v(page).locator('#storage-done')).toContainText('Free space 60 GB → 61.2 GB.');
  await expect(v(page).locator('#storage-done')).toContainText('Deleted · 1 file in use was kept');
  // Said once: the card. Nothing is left to do, so the bar goes, and "Checked … ago" no longer describes the page.
  await expect(page.locator('#abar')).not.toHaveClass(/\bon\b/);
  await expect(v(page)).not.toContainText('Checked ');
  await expect(v(page).locator('#storage-check-now')).toHaveText('Check again');
  expect(hits.find(h => h.path === '/api/storage-cleanup-plans').body).toEqual({ scanId: 'scan-1', candidateIds: [xc.id] });
  expect(await calls(page, 'storage_cleanup_apply')).toEqual([{ planId: 'plan-1' }]);
  expect(problems).toEqual([]);
});

test('while a cleanup runs the page is the cleanup: current group, sizes, a real count, nothing to tick, and Cancel stops it', async ({ page }) => {
  const xc = cand('xcode', 'DerivedData-App', 1.2 * GB), xc2 = cand('xcode', 'DerivedData-Site', 0.8 * GB), br = cand('browser', 'Safari', 0.4 * GB);
  const p = plan([xc, xc2, br]);
  let answer = { id: 'plan-1', state: 'running', phase: 'checking', done: 0, total: 3, movedBytes: 0, currentId: null, currentBytes: 0, items: [], stopRequested: false };
  const { hits } = await start(page, { latest: scan(report([xc, xc2, br])), routes: { '/api/storage-cleanup-plans': p, '/api/storage-cleanup-plans/plan-1/execution': () => answer } });
  await page.evaluate(() => { window.__hold.storage_cleanup_apply = true; });
  await open(page, 'storage_analyzer');
  await page.locator('#b-act').click();
  await page.locator('#sto-go').click();
  const work = v(page).locator('#storage-working');
  await expect(work.locator('.wk-t')).toHaveText('Checking which files are in use…', { timeout: 1000 });
  await expect(v(page).locator('[role=checkbox]')).toHaveCount(0);
  await expect(page.locator('#b-act')).toHaveText('Cancel');
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  answer = { ...answer, phase: 'working', done: 1, movedBytes: 1.6 * GB, currentId: xc2.id, currentBytes: 0.4 * GB, items: [{ id: xc.id, status: 'deleted', sizeBytes: 1.2 * GB }] };
  await expect(work.locator('.wk-t')).toHaveText('Deleting Xcode');
  await expect(work.locator('.wk-s')).toHaveText('DerivedData-Site');
  await expect(work.locator('.wk-n')).toHaveText('1 of 3');
  await expect(work.locator('.wk-bar')).toHaveAttribute('aria-valuenow', '50');
  await expect(work.locator('.wk-big')).toHaveText('1.6 GB freed so far');
  await expect(work.locator('[data-wkr=xcode]')).toHaveAttribute('data-s', 'run');
  await expect(work.locator('[data-wkr=browser]')).toHaveAttribute('data-s', 'wait');
  answer = { ...answer, done: 2, movedBytes: 2 * GB, currentId: br.id, currentBytes: 0, items: [{ id: xc.id, status: 'deleted', sizeBytes: 1.2 * GB }, { id: xc2.id, status: 'deleted', sizeBytes: 0.8 * GB }] };
  await expect(work.locator('[data-wkr=xcode]')).toHaveAttribute('data-s', 'done');
  await expect(work.locator('[data-wkr=xcode] .v')).toHaveText('2 GB');
  await page.locator('#b-act').click();
  await expect(page.locator('#b-act')).toHaveText('Stopping…');
  await expect(page.locator('#b-act')).toBeDisabled();
  await expect.poll(() => hits.filter(h => h.method === 'DELETE').length).toBeGreaterThan(0);
  await page.evaluate(o => window.__hold.storage_cleanup_apply(o), { id: 'plan-1', items: [{ id: xc.id, status: 'deleted', sizeBytes: 1.2 * GB, message: 'Deleted.' }, { id: xc2.id, status: 'deleted', sizeBytes: 0.8 * GB, message: 'Deleted.' },
    { id: br.id, status: 'skipped', sizeBytes: 0, message: 'Stopped before this item.' }], movedBytes: 0, measuredFreeSpaceChangeBytes: 0, trashOccupancyIncreaseBytes: 0, reclaimedBytes: 2 * GB });
  await expect(v(page).locator('#storage-done')).toContainText('Stopped. 2 GB freed');
  await expect(v(page).locator('#storage-done')).toContainText('Kept, because you stopped before it');
  await expect(v(page).locator('#storage-kept')).toContainText('Browser caches');
  await expect(v(page).locator('#storage-kept')).not.toContainText('Xcode');
  await expect(v(page).locator('#storage-done')).not.toContainText('left where');
});

test('your files go to the Trash without a sheet; Empty Trash asks, then empties through the shell', async ({ page }) => {
  const dl = cand('downloads', 'old-installer.dmg', 0.5 * GB);
  const rep = report([dl]);
  const p = plan([dl]);
  await start(page, { latest: scan(rep), native: { storage_cleanup_apply: outcome(p, 'moved', 'Moved to Trash.'), storage_trash_empty: { state: 'emptied' } }, routes: { '/api/storage-cleanup-plans': p } });
  await open(page, 'storage_analyzer');
  await v(page).locator('#storage-group-downloads').click();
  await expect(page.locator('#b-act')).toHaveText('Move 500 MB to Trash');
  await page.locator('#b-act').click();
  await expect(page.locator('#sheet.on')).toHaveCount(0);
  await expect(v(page).locator('#storage-done')).toContainText('500 MB moved to Trash');
  await expect(v(page).locator('#storage-done')).toContainText('The space comes back when the Trash is emptied.');
  await expect(v(page).locator('#storage-restore')).toContainText('Put items back (Restore from Trash)');
  await expect(page.locator('#b-act')).toHaveText('Empty Trash…');
  await page.locator('#b-act').click();
  await expect(page.locator('#sheet.on')).toContainText('This permanently deletes everything in the Trash, including the 500 MB moved just now.');
  await page.locator('#sto-et').click();
  await expect(v(page).locator('#storage-done')).toContainText('Trash emptied');
  expect(await calls(page, 'storage_trash_empty')).toHaveLength(1);
});

test('a 409 from the engine is shown and nothing runs; a check that has not measured the caches offers nothing', async ({ page }) => {
  const dl = cand('downloads', 'old-installer.dmg', 0.5 * GB);
  await start(page, { latest: scan(report([dl])), routes: { '/api/storage-cleanup-plans': { status: 409, json: { detail: 'Wait for the check to finish to clean your files.' } } } });
  await open(page, 'storage_analyzer');
  await v(page).locator('#storage-group-downloads').click();
  await page.locator('#b-act').click();
  await expect(status(page)).toHaveText('Wait for the check to finish to clean your files.');
  await expect(status(page)).toHaveClass(/bad/);
  expect(await calls(page, 'storage_cleanup_apply')).toEqual([]);
});

test('with no earlier check one starts on open; cache folders can be freed early, your files wait for the end', async ({ page }) => {
  const xc = cand('xcode', 'DerivedData-App', 1.2 * GB), dl = cand('downloads', 'old-installer.dmg', 0.5 * GB);
  let polls = 0;
  const { hits } = await start(page, { native: { storage_scan_start: scan(null, { state: 'running', progress: 0, safeReady: false, phase: 'caches', checkedAt: null }) },
    routes: { '/api/storage-scans/scan-1**': () => (++polls < 3 ? scan(null, { state: 'running', progress: 0, phase: 'disk', checkedAt: null, safeCandidates: polls === 1 ? [xc] : [], groups: [{ id: 'xcode', count: 1, sizeBytes: xc.sizeBytes }] })
      : polls < 60 ? scan(null, { state: 'running', progress: 0, phase: 'disk', checkedAt: null }) : scan(report([xc, dl]), { checkedAt: NOW })) } });
  await open(page, 'storage_analyzer');
  await expect(v(page).locator('#storage-early')).toContainText('of caches can be freed right now.');
  await expect(v(page)).toContainText('Appear when the check finishes');
  await expect(v(page).locator('#storage-meta')).toContainText('Checking the rest of the disk…');
  await expect(page.locator('#b-act')).toHaveText('Free 1.2 GB');
  expect(await calls(page, 'storage_scan_start')).toHaveLength(1);
  expect(hits.some(h => h.path === '/api/storage-scans/scan-1?candidates=safe')).toBe(true);
});

test('while the check runs, its card is drawn on every poll and the moving bar carries on instead of starting over', async ({ page }) => {
  let polls = 0;
  await start(page, { native: { storage_scan_start: scan(null, { state: 'running', progress: 0, safeReady: false, phase: 'caches', checkedAt: null }) },
    routes: { '/api/storage-scans/scan-1**': () => (++polls, scan(null, { state: 'running', progress: 0, safeReady: false, phase: 'caches', checkedAt: null })) } });
  await open(page, 'storage_analyzer');
  const bar = v(page).locator('.wk.ind .wk-bar i');
  await expect(v(page).locator('.wk-t')).toHaveText('Checking this Mac');
  const delay = () => bar.evaluate(n => { const d = getComputedStyle(n).animationDelay; return parseFloat(d) * (d.endsWith('ms') ? 1 : 1000); });
  // A busy CI container polls slowly, so the waits are generous (one run of the whole file timed out at 10 s).
  await expect.poll(delay, { timeout: 20000 }).toBeLessThan(0);
  // Where the bar's animation is, read with the page's own clock. Across a redraw it must have moved on by exactly the
  // time that passed: a restart moves it back, and a delay that runs ahead (CodeRabbit on #129) moves it too far.
  // currentTime counts from when this card was drawn; the negative delay is how far the work had run by then.
  const clock = () => bar.evaluate(n => { const a = n.getAnimations()[0], d = getComputedStyle(n).animationDelay, ms = parseFloat(d) * (d.endsWith('ms') ? 1 : 1000);
    return { now: performance.now(), at: a ? Number(a.currentTime) - ms : NaN }; });
  const first = await delay(), before = await clock(), seen = polls;
  await expect.poll(() => polls, { timeout: 20000 }).toBeGreaterThan(seen + 1);
  await expect.poll(delay, { timeout: 20000 }).toBeLessThan(first - 500);
  const after = await clock();
  expect(Number.isFinite(before.at) && Number.isFinite(after.at)).toBe(true);
  expect(Math.abs((after.at - before.at) - (after.now - before.now))).toBeLessThan(400);
});

test('Find duplicate files opens on its group: one copy always kept, the keep rule and Keep this change it', async ({ page }) => {
  const set = 'a'.repeat(32);
  const a = cand('duplicates', 'film.mov', 0.3 * GB, { path: `${HOME}/Movies/film.mov`, setId: set, keep: true, createdAt: OLD - 100, unit: 'film.mov' });
  const b = cand('duplicates', 'film.mov', 0.3 * GB, { path: `${HOME}/Downloads/film.mov`, setId: set, createdAt: OLD, unit: 'film.mov' });
  await start(page, { latest: scan(report([a, b])) });
  await open(page, 'dup_finder');
  const g = v(page).locator('#storage-group-duplicates + .xp');
  await expect(g).toContainText('1 set · 300 MB');
  await expect(g.locator('.chip-ok')).toHaveCount(1);
  await expect(g.locator('.mf-unit').first()).toContainText('~/Movies/');
  await expect(g).toContainText('Every copy is exactly the same inside');
  await g.locator('.checkrow[data-stocb]').click();
  await expect(page.locator('#b-act')).toHaveText('Move 300 MB to Trash');
  await expect(g.locator(`[data-stocb="i:${b.id}"]`)).toHaveAttribute('aria-checked', 'true');
  await g.locator('#storage-keep-rule').selectOption('newest');
  await expect(g.locator('.mf-unit').nth(1).locator('.chip-ok')).toHaveCount(1);
  await expect(page.locator('#b-act')).toHaveText('Clean up');
  await g.locator(`[data-stokeepthis="${a.id}"]`).click();
  await expect(g.locator('.mf-unit').first().locator('.chip-ok')).toHaveCount(1);
});

test('Find similar photos opens a set: the sharpest is kept, the rest are suggested, thumbnails come from the check', async ({ page }) => {
  const set = 'b'.repeat(32), set2 = 'c'.repeat(32);
  const best = cand('similar', 'p1.jpg', 3e6, { setId: set, keep: true, best: true, unit: 'p1.jpg' }), other = cand('similar', 'p2.jpg', 2e6, { setId: set, unit: 'p1.jpg' });
  const b2 = cand('similar', 'q1.jpg', 1e6, { setId: set2, keep: true, best: true, unit: 'q1.jpg' }), o2 = cand('similar', 'q2.jpg', 1e6, { setId: set2, unit: 'q1.jpg' });
  const { hits } = await start(page, { latest: scan(report([best, other, b2, o2])), routes: { '/api/storage-scans/scan-1/thumbnails/**': { raw: { status: 200, contentType: 'image/jpeg', body: Buffer.from([0xff, 0xd8, 0xff, 0xd9]) } } } });
  await open(page, 'similar_images');
  const g = v(page).locator('#storage-group-similar + .xp');
  await expect(g).toContainText('Set 1 of 2 · 2 photos');
  await expect(g.locator(`[data-stoph="${best.id}"]`)).toHaveAttribute('aria-label', /best, kept/);
  await expect(g.locator(`[data-stoph="${other.id}"]`)).toHaveAttribute('aria-pressed', 'true');
  await expect(g).toContainText('We suggest keeping the sharpest one and removing 1.');
  await expect(g).toContainText('1 more set · not reviewed yet');
  await expect(page.locator('#b-act')).toHaveText('Move 2 MB to Trash');
  await g.locator(`[data-stoph="${other.id}"]`).click();
  await expect(page.locator('#b-act')).toHaveText('Clean up');
  await g.locator('#storage-similar-next').click();
  await expect(g).toContainText('Set 2 of 2');
  await expect.poll(() => hits.filter(h => h.path.includes('/thumbnails/')).length).toBeGreaterThan(0);
});

test('Applications: Apple and running apps can’t be ticked, the sheet names the app, and Quit asks while it moves', async ({ page }) => {
  const done = { id: 'rp-1', items: [{ id: APPS.apps[0].id, path: '/Applications/Sketch Pad.app', status: 'moved', sizeBytes: 2e9, message: 'Moved to Trash.', reason: '' }], movedBytes: 2e9 };
  await start(page, { native: { application_scan_start: appStatus(APPS), application_icons: ['data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', null, 'javascript:alert(1)'] },
    routes: { '/api/application-removal-plans': { id: 'rp-1', expiresAt: NOW + 300, apps: [{ id: APPS.apps[0].id, name: 'Sketch Pad', sizeBytes: 2e9 }], orphanIds: [], estimatedBytes: 2e9 } } });
  await page.evaluate(() => { window.__hold.application_removal_apply = true; });
  await open(page, 'applications');
  await expect(v(page)).toContainText('3 apps · 6 GB');
  // The app's own icon where macOS has one, its letters otherwise.
  await expect(v(page).locator('img.app-ic')).toHaveCount(1);
  expect(await calls(page, 'application_icons')).toEqual([{ paths: ['/Applications/Sketch Pad.app', '/Applications/Safari.app', '/Applications/Busy Tool.app'] }]);
  await expect(v(page).locator(`[data-app="${APPS.apps[1].id}"]`)).not.toHaveAttribute('role', 'checkbox');
  await expect(v(page).locator(`[data-app="${APPS.apps[2].id}"]`)).toContainText('Quit it first');
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  await v(page).locator(`[data-app="${APPS.apps[2].id}"]`).click({ force: true });
  await expect(page.locator('#b-act')).toBeDisabled();
  await v(page).locator(`[data-app="${APPS.apps[0].id}"]`).click();
  await expect(page.locator('#b-act')).toHaveText('Move 1 app to Trash');
  await expect(status(page)).toHaveText('1 app selected · 2 GB');
  await page.locator('#b-act').click();
  await expect(page.locator('#sheet.on h2')).toHaveText('Move Sketch Pad to the Trash?');
  await expect(page.locator('#sheet.on')).toContainText('Its settings go too. You can put it back from Restore from Trash.');
  await page.locator('#apps-go').click();
  await expect(v(page).locator('#apps-working [data-wkr]')).toContainText('Sketch Pad');
  await expect(v(page).locator('[role=checkbox]')).toHaveCount(0);
  // 1.0.190's quit guard: a removal is a file operation, so Quit asks first.
  await fire(page, 'quick-access', { action: 'quit' });
  await expect(page.locator('#sheet.on')).toContainText('Quitting stops the active recording or file operations.');
  await page.locator('#sheet.on [data-act="close"]').click();
  expect(await calls(page, 'officekit_quit')).toEqual([]);
  // …and the storage pages wait for it, as in 1.0.190.
  await goTool(page, 'trash_restore');
  await expect(page.locator('#toast, .toast').first()).toContainText('Wait for this operation or cancel it before switching file tools.');
  await page.evaluate(d => window.__hold.application_removal_apply(d), done);
  await goTool(page, 'applications');
  await expect(v(page).locator('#apps-done')).toContainText('2 GB moved to Trash');
  await expect(v(page).locator('#apps-done')).toContainText('Moved to the Trash with its leftovers');
  expect(await calls(page, 'application_removal_apply')).toEqual([{ planId: 'rp-1' }]);
  await fire(page, 'quick-access', { action: 'quit' });
  await expect.poll(() => calls(page, 'officekit_quit').then(c => c.length)).toBe(1);
});

test('Applications: Cancel stops before the next app, and the result names what went and what was kept', async ({ page }) => {
  const apps = [APP('b1', 'Sketch Pad'), APP('b2', 'Paper Lamp')];
  let progress = { id: 'rp-1', state: 'running', phase: 'working', done: 0, total: 2, movedBytes: 0, currentId: apps[0].id, currentBytes: 0, items: [], stopRequested: false };
  const { hits } = await start(page, { native: { application_scan_start: appStatus({ ...APPS, apps, totalBytes: 4e9 }) }, routes: {
    '/api/application-removal-plans/rp-1/execution': req => { if (req.method() === 'DELETE') progress = { ...progress, stopRequested: true }; return progress; },
    '/api/application-removal-plans': { id: 'rp-1', expiresAt: NOW + 300, apps: apps.map(a => ({ id: a.id, name: a.name, sizeBytes: 2e9 })), orphanIds: [], estimatedBytes: 4e9 } } });
  await page.evaluate(() => { window.__hold.application_removal_apply = true; });
  await open(page, 'applications');
  for (const a of apps) await v(page).locator(`[data-app="${a.id}"]`).click();
  await page.locator('#b-act').click();
  await page.locator('#apps-go').click();
  await expect(page.locator('#b-act')).toHaveText('Cancel');
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  await page.locator('#b-act').click();
  await expect(page.locator('#b-act')).toHaveText('Stopping…');
  await expect(page.locator('#b-act')).toBeDisabled();
  await expect.poll(() => hits.filter(h => h.method === 'DELETE').length).toBeGreaterThan(0);
  await page.evaluate(([a, b]) => window.__hold.application_removal_apply({ id: 'rp-1', movedBytes: 2e9, items: [
    { id: a, path: '/Applications/Sketch Pad.app', status: 'moved', sizeBytes: 2e9, message: 'Moved to Trash.', reason: '' },
    { id: b, path: '/Applications/Paper Lamp.app', status: 'skipped', sizeBytes: 0, message: 'Stopped before this item.', reason: 'stopped' }] }), apps.map(a => a.id));
  await expect(v(page).locator('#apps-done')).toContainText('Stopped · 2 GB moved to the Trash');
  await expect(v(page).locator('#apps-done')).toContainText('Kept: not reached before you stopped');
});

test('Applications: an app macOS would not let go is not a success; it says why and offers the way out', async ({ page }) => {
  const why = 'macOS did not let OfficeKit move this app. Allow OfficeKit in App Management, then try again.';
  await start(page, { native: { application_scan_start: appStatus(APPS), application_reveal: true, security_settings_open: { state: 'opened' },
    application_removal_apply: { id: 'rp-1', items: [{ id: APPS.apps[0].id, path: '/Applications/Sketch Pad.app', status: 'failed', sizeBytes: 0, message: why, reason: 'app-management' }], movedBytes: 0 } },
    routes: { '/api/application-removal-plans': { id: 'rp-1', expiresAt: NOW + 300, apps: [{ id: APPS.apps[0].id, name: 'Sketch Pad', sizeBytes: 2e9 }], orphanIds: [], estimatedBytes: 2e9 } } });
  await open(page, 'applications');
  await v(page).locator(`[data-app="${APPS.apps[0].id}"]`).click();
  await page.locator('#b-act').click();
  await page.locator('#apps-go').click();
  const done = v(page).locator('#apps-done');
  await expect(done).toContainText('Sketch Pad was not moved');
  await expect(done).toContainText(why);
  await expect(done.locator('.rhead .ok')).toHaveCount(0);
  await expect(page.locator('body')).not.toContainText('moved to Trash');
  await expect(done).not.toContainText('Put items back');
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  await done.getByText('Open App Management').click();
  await done.getByText('Show in Finder').click();
  expect(await calls(page, 'security_settings_open')).toEqual([{ pane: 'app-management' }]);
  expect(await calls(page, 'application_reveal')).toEqual([{ scanId: 'apps-1', itemId: APPS.apps[0].id }]);
});

test('Quit asks while a File utilities job runs (1.0.190’s tray guard)', async ({ page }) => {
  await start(page, { native: { file_selection_open: { id: 's1', displayNames: ['a.txt'], access: 'read' }, file_output_choose: { id: 'g1', displayName: 'archive.zip' } },
    routes: { '/api/archive-formats': { formats: [] }, '/api/file-selections/s1/archive-entries**': { status: 422, json: {} },
      '/api/file-jobs': { id: 'job1', state: 'queued' }, '/api/file-jobs/job1': { state: 'running', progress: 0 } } });
  await open(page, 'archive_manager');
  await v(page).locator('[data-mfpick="files"]').click();
  await expect(page.locator('#b-act')).toHaveText('Make ZIP');
  await page.locator('#b-act').click();
  await expect(status(page)).toContainText('Making the ZIP…');
  await fire(page, 'quick-access', { action: 'quit' });
  await expect(page.locator('#sheet.on')).toContainText('Quitting stops the active recording or file operations.');
  expect(await calls(page, 'officekit_quit')).toEqual([]);
});

test('Restore from Trash lists every record, restores through the shell’s own confirmation, and Forget asks the shell', async ({ page }) => {
  const { hits } = await start(page, { native: { trash_restore_confirm: 'grant-1', trash_restore_apply: { items: [{ id: 't1', state: 'restored', restored_to: '/Users/me/Documents/report.pdf' }], restored_bytes: 2048 }, trash_record_forget: true },
    routes: { '/api/trash-records**': { records: TRASH, hasMore: false } } });
  await open(page, 'trash_restore');
  await expect(v(page).locator('#trash-summary')).toHaveText('2 items moved by OfficeKit in the last 30 days · 1 selected');
  await expect(v(page).locator('[data-trrec="1"]')).toHaveAttribute('aria-disabled', 'true');
  await expect(v(page)).toContainText('Name taken');
  await expect(v(page).locator('[data-trto="1"]')).toHaveText('Restore to…');
  for (const s of SAMPLE) await expect(v(page)).not.toContainText(s);
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  await page.locator('#b-act').click();
  await expect(v(page).locator('#trash-result')).toContainText('1 restored to their original folders · 2.0 KB');
  await expect(status(page)).toHaveText('Done · 1 restored');
  expect(await calls(page, 'trash_restore_confirm')).toEqual([{ items: [{ id: 't1', name: 'report.pdf', folder: '~/Documents' }], destinationGrantId: null }]);
  expect(await calls(page, 'trash_restore_apply')).toEqual([{ restoreGrantId: 'grant-1', recordIds: ['t1'] }]);
  await page.locator('#b-act').click();
  await v(page).locator('[data-trforget="1"]').click();
  await expect.poll(() => calls(page, 'trash_record_forget')).toEqual([{ recordId: 't2', name: 'notes.txt' }]);
  expect(hits.filter(h => h.path.startsWith('/api/trash-records') && h.method !== 'GET')).toEqual([]);
});

test('a down or failing API shows its message on each page, and long names stay inside the page', async ({ page }) => {
  const long = `${'Quarterly-report-final-final-'.repeat(8)}.pdf`;
  await start(page, { routes: { '/api/trash-records**': { status: 503, json: { detail: 'The local service is not answering.' } } } });
  await page.route('**/api/storage-scans/latest', route => route.fulfill({ status: 500, json: { detail: 'The last check could not be read.' } }));
  await open(page, 'storage_analyzer');
  await expect(v(page)).toContainText('The last check could not be read.');
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  await open(page, 'trash_restore');
  await expect(v(page).locator('.errline')).toContainText('The Trash list could not be loaded. Try again.');
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  await page.unroute('**/api/trash-records**');
  await page.route('**/api/trash-records**', route => route.fulfill({ json: { records: [{ ...TRASH[0], name: long, original_folder_display: `~/${'Deep/'.repeat(30)}` }], hasMore: false } }));
  await open(page, 'storage_analyzer');
  await open(page, 'trash_restore');
  await expect(v(page)).toContainText('Quarterly-report-final-final-');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
});

test('duplicates that are all too new say they are kept, and left-out libraries are a quiet line', async ({ page }) => {
  const pair = ['a.pdf', 'b.pdf'].map((n, i) => cand('duplicates', n, 5e6, { setId: 'a1', keep: i === 0, eligible: false, method: 'unsupported', modifiedAt: NOW - 3600 }));
  const rep = report([cand('xcode', 'DerivedData-App', GB), ...pair], { coverage: [{ path: '/System/Volumes/Data', state: 'partial', reason: 'r', inaccessibleCount: 2 }] });
  await start(page, { latest: scan(rep), routes: { '/api/storage-scans/scan-1**': scan(rep) }, native: { storage_permissions_open: { state: 'opened' } } });
  await open(page, 'storage_analyzer');
  const row = page.locator('#storage-group-duplicates');
  await expect(row).toContainText('changed in the last 7 days, so all are kept for now');
  await expect(row).not.toContainText('0 B');
  await expect(page.locator('#storage-left-out')).toContainText('Photos and Music libraries');
  await page.locator('#storage-access').click();
  await expect.poll(async () => (await calls(page, 'storage_permissions_open')).length).toBe(1);
});

test('an item that stayed is named with its reason, and only your files left gives them the headline', async ({ page }) => {
  const app = cand('app-caches', 'com.example.app', 0, { eligible: false, method: 'unsupported', freshCount: 4 });
  const a = cand('downloads', 'Setup.zip', 9e6), b = cand('downloads', 'Old.zip', 6e6);
  const p = plan([a, b]);
  await start(page, { latest: scan(report([app, a, b])), routes: { '/api/storage-scans/scan-1**': scan(report([app, a, b])), '/api/storage-cleanup-plans': p, '/api/storage-cleanup-plans/plan-1/execution': { status: 404, json: {} } },
    native: { storage_cleanup_apply: { id: 'plan-1', items: [{ id: a.id, status: 'moved', sizeBytes: 9e6, message: 'Moved to Trash.' }, { id: b.id, status: 'skipped', sizeBytes: 0, message: 'Kept: an app has it open.' }],
      movedBytes: 9e6, measuredFreeSpaceChangeBytes: 0, trashOccupancyIncreaseBytes: 9e6, reclaimedBytes: 0 } } });
  await open(page, 'storage_analyzer');
  await expect(page.locator('#storage-headline')).toContainText('15 MB of your files may be ready to go.');
  await expect(page.locator('#storage-group-app-caches')).toContainText('used today, so kept for now');
  await page.locator('#storage-group-downloads').click();
  await page.locator('#b-act').click();
  const stayed = page.locator('#storage-stayed');
  await expect(stayed).toContainText('Old.zip');
  await expect(stayed).toContainText('Kept: an app has it open.');
});
