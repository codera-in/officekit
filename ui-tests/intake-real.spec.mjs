import { expect, test } from '@playwright/test';
import { buttonCount, openApp, rec, serveCatalogue } from './catalogue-real.mjs';

// Files reach "Choose a tool for your file" from the picker, ⌘O, a drop and Finder (plan 2026-12-19-redesign-phase-c-catalogue, Task C4).
const MiB = 1024 * 1024;
const SELECTIONS = {
  'sel-pick': [{ id: 'f1', name: 'Quarterly report.pdf', size_bytes: 2.5 * MiB }, { id: 'f2', name: 'Photo 1.HEIC', size_bytes: 300 * 1024 }],
  'sel-finder': [{ id: 'f3', name: 'Lease.pdf', size_bytes: 1.2 * MiB }],
  'sel-second': [{ id: 'f5', name: 'Addendum.pdf', size_bytes: 1.1 * MiB }],
  'sel-drop': [{ id: 'f4', name: 'Interview.m4a', size_bytes: 40 * MiB }],
  // Every file fails validation (no name, a negative size): nothing can be listed.
  'sel-bad': [{ id: 'b1', name: '', size_bytes: 10 }, { id: 'b2', name: 'x.pdf', size_bytes: -1 }],
  'sel-many': Array.from({ length: 31 }, (_, i) => ({ id: `m${i}`, name: `f${i}.txt`, size_bytes: 10 })),
};

// A native shell: the licence, the picker (window.__pick), the intake queue (window.__queue) and its event.
async function native(page, { lic = 'active', pick = 'sel-pick', queue = [] } = {}) {
  await page.addInitScript(([lic, pick, queue]) => {
    window.__lic = lic; window.__pick = pick; window.__queue = queue; window.__calls = []; window.__listeners = {};
    const paid = new Set(['file_selection_open', 'file_intake_pending', 'file_intake_ack']);
    window.__TAURI__ = {
      core: { invoke: async (cmd, args) => {
        window.__calls.push([cmd, args || null]);
        if (cmd === 'license_state') return window.__lic;
        if (cmd === 'license_status') return { device_slots_used: 1, device_slots_allowed: 3 };
        if (paid.has(cmd) && window.__lic !== 'active') throw 'license_required';
        if (cmd === 'file_selection_open') return window.__pick ? { id: window.__pick, displayNames: [], access: 'read', expiresAt: 0 } : null;
        if (cmd === 'file_intake_pending') { const q = window.__queue; window.__queue = []; return q; }
        return null;
      } },
      event: { listen: async (name, fn) => { window.__listeners[name] = fn; return () => {}; } },
    };
  }, [lic, pick, queue]);
}
async function serveSelections(page, delays = {}) {
  const deleted = [];
  await page.route('**/api/file-selections/**', async route => {
    const id = decodeURIComponent(new URL(route.request().url()).pathname.split('/')[3]);
    if (delays[id]) await new Promise(r => setTimeout(r, delays[id]));
    if (route.request().method() === 'DELETE') { deleted.push(id); return route.fulfill({ status: 204 }); }
    const files = SELECTIONS[id];
    return files ? route.fulfill({ json: { id, displayNames: [], access: 'read', expiresAt: 0, files, offset: 0, hasMore: false } }) : route.fulfill({ status: 404, json: { detail: 'gone' } });
  });
  return deleted;
}
const calls = (page, cmd) => page.evaluate(c => window.__calls.filter(x => x[0] === c), cmd);
const intakeNames = page => page.locator('#v-intake .ok-ifile b');

// A window that opens with files already waiting goes straight to the intake page or the tool. openApp() waits to
// see Start first, which is on screen only for a moment then: it passed or failed by timing (flaky in CI run
// 51781413807). These tests open the window and wait for the page the files lead to.
const launch = page => page.goto('/');

test('Choose files… lists the picked files with their real names, types and sizes', async ({ page }) => {
  await native(page);
  await serveCatalogue(page);
  await serveSelections(page);
  const problems = await openApp(page);
  await page.locator('#tray [data-act="choose"]').click();
  await expect(intakeNames(page)).toHaveText(['Quarterly report.pdf', 'Photo 1.HEIC']);
  await expect(page.locator('#v-intake')).toContainText('Quarterly report.pdf2.6 MB');
  await expect(page.locator('#v-intake')).toContainText('Photo 1.HEIC307 KB');
  await expect(page.locator('#v-intake .ok-isum')).toContainText('2 files, ');
  for (const sample of ['Lease-agreement.pdf', 'IMG_0412.HEIC', 'Team sync.m4a']) await expect(page.locator('#v-intake')).not.toContainText(sample);
  expect((await calls(page, 'file_selection_open'))[0][1]).toEqual({ mode: 'files', access: 'read' });
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  expect(problems).toEqual([]);
});

test('⌘O opens the same picker; cancelling it changes nothing', async ({ page }) => {
  await native(page, { pick: null });
  await serveCatalogue(page);
  await serveSelections(page);
  await openApp(page);
  await page.keyboard.press('Meta+o');
  await expect.poll(() => calls(page, 'file_selection_open').then(c => c.length)).toBe(1);
  await expect(page.locator('#v-start')).toBeVisible();
  await page.evaluate(() => { window.__pick = 'sel-finder'; });
  await page.keyboard.press('Meta+o');
  await expect(intakeNames(page)).toHaveText(['Lease.pdf']);
});

test('files opened from Finder before launch show at start-up and are acknowledged', async ({ page }) => {
  await native(page, { queue: [{ id: 'sel-finder', intakeSource: 'open_with' }] });
  await serveCatalogue(page);
  await serveSelections(page);
  await launch(page);
  await expect(intakeNames(page)).toHaveText(['Lease.pdf']);
  await expect(page.locator('#v-intake .nl-files h4')).toHaveText('Opened from Finder');
  expect((await calls(page, 'file_intake_ack')).map(c => c[1])).toEqual([{ selectionId: 'sel-finder' }]);
});

test('a drop on the window arrives through the native queue', async ({ page }) => {
  await native(page);
  await serveCatalogue(page);
  await serveSelections(page);
  await openApp(page);
  await page.evaluate(() => { window.__queue = [{ id: 'sel-drop', intakeSource: 'drop' }]; window.__listeners['officekit-file-intake']({ payload: { selectionId: 'sel-drop' } }); });
  await expect(intakeNames(page)).toHaveText(['Interview.m4a']);
  await expect(page.locator('#v-intake .nl-files h4')).toHaveText('Dropped into OfficeKit');
});

test('a second batch asks before replacing; Replace releases the first selection', async ({ page }) => {
  await native(page);
  await serveCatalogue(page);
  const deleted = await serveSelections(page);
  await openApp(page);
  await page.locator('#tray [data-act="choose"]').click();
  await expect(intakeNames(page)).toHaveCount(2);
  await page.evaluate(() => { window.__queue = [{ id: 'sel-drop', intakeSource: 'drop' }]; window.__listeners['officekit-file-intake']({}); });
  await expect(page.locator('#sheet')).toContainText('You also opened Interview.m4a.');
  await page.locator('#sheet [data-pgdo]').click();
  await expect(intakeNames(page)).toHaveText(['Interview.m4a']);
  expect(deleted).toEqual(['sel-pick']);
});

test('a batch dropped while another is being read still arrives', async ({ page }) => {
  await native(page);
  await serveCatalogue(page);
  await serveSelections(page, { 'sel-finder': 800 });
  await openApp(page);
  await page.evaluate(() => { window.__queue = [{ id: 'sel-finder', intakeSource: 'open_with' }]; window.__listeners['officekit-file-intake']({}); });
  await page.waitForTimeout(100);
  await page.evaluate(() => { window.__queue = [{ id: 'sel-drop', intakeSource: 'drop' }]; window.__listeners['officekit-file-intake']({}); });
  await expect(intakeNames(page)).toHaveText(['Lease.pdf']);
  await expect(page.locator('#sheet')).toContainText('You also opened Interview.m4a.');
});

test('batches queued together ask in turn; Keep current and Escape release each new one', async ({ page }) => {
  await native(page, { queue: [{ id: 'sel-finder', intakeSource: 'open_with' }, { id: 'sel-drop', intakeSource: 'drop' }, { id: 'sel-pick', intakeSource: 'launcher' }] });
  await serveCatalogue(page);
  const deleted = await serveSelections(page);
  await launch(page);
  await expect(intakeNames(page)).toHaveText(['Lease.pdf']);
  await expect(page.locator('#sheet')).toContainText('You also opened Interview.m4a.');
  await page.locator('#sheet [data-ok-keep]').click();
  await expect(page.locator('#sheet')).toContainText('You also opened Quarterly report.pdf and 1 more.');
  await page.keyboard.press('Escape');
  await expect(page.locator('#sheet')).not.toHaveClass(/\bon\b/);
  await expect(intakeNames(page)).toHaveText(['Lease.pdf']);
  await expect.poll(() => [...deleted].sort()).toEqual(['sel-drop', 'sel-pick']);
  expect((await calls(page, 'file_intake_ack')).map(c => c[1].selectionId)).toEqual(['sel-finder', 'sel-drop', 'sel-pick']);
});

test('a tool chosen in the launcher for Finder files opens straight away when it fits them', async ({ page }) => {
  await native(page, { queue: [{ id: 'sel-finder', intakeSource: 'launcher', intakeTool: 'pdf_split' }] });
  await serveCatalogue(page);
  await serveSelections(page);
  await launch(page);
  await expect(page.locator('#v-tool')).toBeVisible();
  await expect(page.locator('#crumbs')).toContainText('Split');
});

test('a launcher choice that does not fit the files leaves the tool choice on screen', async ({ page }) => {
  await native(page, { queue: [{ id: 'sel-drop', intakeSource: 'launcher', intakeTool: 'pdf_merge' }] });
  await serveCatalogue(page);
  await serveSelections(page);
  await launch(page);
  await expect(intakeNames(page)).toHaveText(['Interview.m4a']);
  await expect(page.locator('#v-intake .nl-files h4')).toHaveText('Selected in Finder');
});

test('more than 30 files: the batch limit message, nothing listed', async ({ page }) => {
  await native(page, { pick: 'sel-many' });
  await serveCatalogue(page);
  await serveSelections(page);
  await openApp(page);
  await page.locator('#tray [data-act="choose"]').click();
  await expect(page.locator('#toastt')).toHaveText('Choose at most 30 regular files in one batch.');
  await expect(page.locator('#v-start')).toBeVisible();
});

test('a list where every file fails validation says so and releases it, without an error', async ({ page }) => {
  await native(page, { pick: 'sel-bad' });
  await serveCatalogue(page);
  const deleted = await serveSelections(page);
  const problems = await openApp(page);
  await page.locator('#tray [data-act="choose"]').click();
  await expect(page.locator('#toastt')).toHaveText('OfficeKit could not read the selected file list.');
  await expect(page.locator('#v-start')).toBeVisible();
  await expect.poll(() => deleted).toEqual(['sel-bad']);
  expect(problems).toEqual([]);
});

test('an all-invalid batch arriving over the tool choice keeps the current files and asks nothing', async ({ page }) => {
  await native(page);
  await serveCatalogue(page);
  const deleted = await serveSelections(page);
  const problems = await openApp(page);
  await page.locator('#tray [data-act="choose"]').click();
  await expect(intakeNames(page)).toHaveCount(2);
  await page.evaluate(() => { window.__queue = [{ id: 'sel-bad', intakeSource: 'drop' }]; window.__listeners['officekit-file-intake']({}); });
  await expect(page.locator('#toastt')).toHaveText('OfficeKit could not read the selected file list.');
  await expect(page.locator('#sheet')).not.toHaveClass(/\bon\b/);
  await expect(intakeNames(page)).toHaveText(['Quarterly report.pdf', 'Photo 1.HEIC']);
  expect(deleted).toEqual(['sel-bad']);
  expect(problems).toEqual([]);
});

test('locked: Choose files opens Activate and no picker', async ({ page }) => {
  await native(page, { lic: 'locked' });
  await serveCatalogue(page);
  await serveSelections(page);
  await openApp(page);
  await page.locator('.tbar [data-nav="files"]').click();
  await page.locator('#tray [data-act="choose"]').click();
  await expect(page.locator('#v-activate')).toBeVisible();
  await expect(page.locator('#v-activate')).toContainText('Work on files');
  expect(await calls(page, 'file_selection_open')).toEqual([]);
});

test('checking: the pick waits, then runs once the licence is active', async ({ page }) => {
  await native(page, { lic: 'checking' });
  await serveCatalogue(page);
  await serveSelections(page);
  await openApp(page);
  await page.locator('#tray [data-act="choose"]').click();
  expect(await calls(page, 'file_selection_open')).toEqual([]);
  await expect(page.locator('#v-activate')).toBeHidden();
  await page.evaluate(() => { window.__lic = 'active'; window.dispatchEvent(new Event('focus')); });
  await expect(intakeNames(page)).toHaveCount(2);
});

// The shell takes every drop on the window. One that lands on an open tool is that tool's: it is not asked about again.
const dropFiles = (page, sel) => page.evaluate(s => { window.__queue = [{ intakeSource: 'drop', displayNames: [], access: 'read-write', ...s }]; window.__listeners['officekit-file-intake']({}); }, sel);
const TOOLS = [rec('pdf_compress', 'Compress PDF', 'PDF & Document Tools'), rec('pdf_merge', 'Merge PDFs', 'PDF & Document Tools'), rec('find_files', 'Find files', 'File Utilities'), rec('file_compare', 'Compare files', 'File Utilities'),
  rec('zip_create', 'Create ZIP', 'File Utilities'), rec('pii_redaction', 'Hide personal details', 'Privacy & Security'), rec('voice_transcription', 'Speech to text', 'Audio & Speech')];
async function dropApp(page, tool) {
  await native(page);
  await serveCatalogue(page, { tools: TOOLS });
  const deleted = await serveSelections(page);
  await page.route('**/api/file-selections/*/files/*/content', r => r.fulfill({ contentType: 'application/octet-stream', body: '%PDF-1.4 test' }));
  const jobs = [], subsets = [];
  await page.route('**/api/file-jobs', r => { jobs.push(r.request().postDataJSON()); return r.fulfill({ status: 500, json: { detail: 'stopped here' } }); });
  await page.route('**/api/file-selections/*/subsets', r => { subsets.push(r.request().postDataJSON().fileIds); return r.fulfill({ status: 201, json: { id: `sub-${subsets.length}`, displayNames: [], access: 'read-write', expiresAt: 0 } }); });
  await openApp(page);
  if (tool) {
    await page.keyboard.press('Meta+k');
    await page.locator('#pin').fill(TOOLS.find(t => t.id === tool).name);
    const found = page.locator('#pal .res').filter({ has: page.locator('.g') });
    await found.last().click();
    await expect(page.locator('#v-tool')).toBeVisible();
  }
  return { deleted, jobs, subsets };
}

test('a PDF dropped on an open PDF tool goes into that tool', async ({ page }) => {
  const { deleted } = await dropApp(page, 'pdf_compress');
  await page.evaluate(() => window.__listeners['tauri://drag-over']({ payload: { position: { x: 5, y: 5 } } }));
  await expect(page.locator('#v-tool [data-drop]')).toHaveClass(/\bhot\b/);
  await page.evaluate(() => window.__listeners['tauri://drag-leave']({}));
  await expect(page.locator('#v-tool .hot')).toHaveCount(0);
  await dropFiles(page, { id: 'sel-finder' });
  await expect(page.locator('#v-tool')).toContainText('Lease.pdf');
  await expect(page.locator('#v-intake')).toBeHidden();
  expect(deleted).toEqual(['sel-finder']);
});

test('a second PDF dropped on Merge joins the first, wherever on the page it lands', async ({ page }) => {
  await dropApp(page, 'pdf_merge');
  await dropFiles(page, { id: 'sel-finder' });
  const names = page.locator('#tinput .frow b');
  await expect(names).toHaveText(['Lease.pdf']);
  await page.evaluate(() => window.__listeners['tauri://drag-over']({ payload: { position: { x: innerWidth / 2, y: innerHeight / 2 } } }));
  await dropFiles(page, { id: 'sel-second' });
  await expect(names).toHaveText(['Lease.pdf', 'Addendum.pdf']);
  await expect(page.locator('#b-act')).toBeEnabled();
});

test('a file the open tool cannot use still gets the tool choice', async ({ page }) => {
  await dropApp(page, 'pdf_compress');
  await dropFiles(page, { id: 'sel-drop' });
  await expect(intakeNames(page)).toHaveText(['Interview.m4a']);
});

test('a recording dropped on Speech to text opens there, without the choice page', async ({ page }) => {
  await dropApp(page, 'voice_transcription');
  await dropFiles(page, { id: 'sel-drop' });
  await expect(page.locator('#v-tool [role="tab"][aria-selected="true"]')).toHaveText('Transcribe a file');
  await expect(page.locator('#v-tool')).not.toContainText('Back to tool choice');
  await expect(page.locator('#v-intake')).toBeHidden();
});

test('two files dropped on Compare fill both sides; a folder turns it to Folders', async ({ page }) => {
  const { jobs, subsets } = await dropApp(page, 'file_compare');
  await dropFiles(page, { id: 'sel-pick' });
  await expect(page.locator('#v-tool .pair')).toContainText('Quarterly report.pdf');
  await expect(page.locator('#v-tool .pair')).toContainText('Photo 1.HEIC');
  expect(subsets).toEqual([['f1'], ['f2']]);
  await expect.poll(() => jobs.length).toBe(1);
  await dropFiles(page, { id: 'dir-1', intakeKind: 'folder', displayNames: ['Invoices'] });
  await expect(page.locator('#v-tool [data-mfmode="folders"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#v-tool .pair')).toContainText('Invoices');
});

test('a folder dropped on Find files is searched there', async ({ page }) => {
  const { jobs } = await dropApp(page, 'find_files');
  await dropFiles(page, { id: 'dir-1', intakeKind: 'folder', displayNames: ['Invoices'] });
  await expect.poll(() => jobs.length).toBe(1);
  await expect(page.locator('#v-tool')).toContainText('Invoices');
});

test('a folder dropped anywhere else asks what to do with it; Cancel lets it go', async ({ page }) => {
  const { deleted } = await dropApp(page);
  await dropFiles(page, { id: 'dir-1', intakeKind: 'folder', displayNames: ['Invoices'] });
  await expect(page.locator('#sheet h2')).toHaveText('What would you like to do with “Invoices”?');
  await expect(page.locator('#sheet [data-in-folder]')).toHaveCount(2);
  await page.locator('#sheet [data-act="close"]').click();
  await expect.poll(() => deleted).toEqual(['dir-1']);
  await dropFiles(page, { id: 'dir-2', intakeKind: 'folder', displayNames: ['Photos'] });
  await page.locator('#sheet [data-in-folder="zip_create"]').click();
  await expect(page.locator('#v-tool')).toContainText('Photos');
  expect(deleted).toEqual(['dir-1']);
});
