import { goTool } from './go-tool.mjs';
import { expect, test } from '@playwright/test';
import { buttonCount, openApp, rec, serveCatalogue } from './catalogue-real.mjs';

// File utilities on a stubbed API (plan 2026-12-20-redesign-phase-d5-files-storage-privacy, D5-3): the six pages open
// empty, read only what the native chooser hands them through 1.0.190's file jobs, keep to 1.0.190's bounds and
// messages, and a locked Mac chooses nothing and runs no job before it asks to activate.
const TOOLS = [rec('file_inspector', 'File inspector', 'File Utilities'), rec('find_files', 'Find files', 'File Utilities'), rec('empty_file_finder', 'Empty file finder', 'File Utilities'),
  rec('file_compare', 'Compare two files', 'File Utilities'), rec('archive_manager', 'ZIP & archives', 'File Utilities'), rec('zip_extract', 'Extract ZIP', 'File Utilities'),
  rec('batch_rename', 'Rename files', 'File Utilities'), rec('file_split_join', 'Split & join', 'File Utilities'), rec('loan_emi', 'Loan EMI', 'Calculators')];
const SHA = 'ab'.repeat(32);
const INSPECT = { files: [{ id: 'f1', name: 'notes.txt', detected_type: 'Plain text', mime_type: 'text/plain', size_bytes: 2048, created_at: null, modified_at: '2026-12-01T10:00:00Z',
  mode: 'rw-r--r--', readable: true, writable: true, sha256: SHA, sha512: 'cd'.repeat(64), md5: 'ef'.repeat(16), extension: '.txt', extension_matches: true }], skipped_links: 1, denied_folders: 0, platform_limits: [] };
const FIND = { scanned: 42, counts: { empty_files: 2, empty_folders: 1, broken_links: 0, wrong_extension: 0, modified_between: 0 }, lists_capped: false, denied_folders: 0,
  old_files: [], empty_files: [{ id: 'e1', name: 'a/empty.log', modified_at: '2026-01-02T00:00:00Z' }, { id: 'e2', name: 'b.txt', modified_at: '2026-01-03T00:00:00Z' }],
  empty_folders: [{ id: 'd1', name: 'old' }], broken_links: [], wrong_extension: [], modified_between: [] };
const PREVIEW = { previewId: 'p1', clashes: 0, files: [{ oldName: 'a.txt', newName: '001.txt' }, { oldName: 'b.txt', newName: '002.txt' }] };
const CLASHING = { previewId: 'p2', clashes: 1, files: [{ oldName: 'a.txt', newName: 'b.txt', clash: 'exists' }, { oldName: 'c.txt', newName: 'c.txt', unchanged: true }] };

async function start(page, { lic = 'active', native = {}, reports = {}, routes = {} } = {}) {
  await page.addInitScript(([lic, native]) => {
    Object.assign(window, { __lic: lic, __calls: [], __native: native });
    const invoke = async (cmd, args) => {
      window.__calls.push({ command: cmd, args: args === undefined ? null : JSON.parse(JSON.stringify(args)) });
      if (cmd === 'license_state') return window.__lic;
      if (cmd === 'license_status') return { device_slots_used: 1, device_slots_allowed: 3 };
      if (cmd === 'file_intake_pending') return [];
      if (cmd === 'file_selection_open') { const q = window.__native.selections || []; return q.shift() || null; }
      if (cmd in window.__native) return window.__native[cmd];
      return null;
    };
    window.__TAURI__ = { core: { invoke }, event: { listen: async () => () => {} } };
  }, [lic, native]);
  await serveCatalogue(page, { tools: TOOLS });
  const jobs = [], hits = [];
  await page.route('**/api/file-jobs**', async route => {
    const req = route.request(), url = new URL(req.url());
    if (req.method() === 'POST' && url.pathname === '/api/file-jobs') { const body = JSON.parse(req.postData()); jobs.push(body); return route.fulfill({ json: { id: `job${jobs.length}`, state: 'queued' } }); }
    const m = /\/api\/file-jobs\/job(\d+)(\/results|\/cancellations)?/.exec(url.pathname);
    const job = jobs[Number(m[1]) - 1];
    if (m[2] === '/results') { const r = reports[job.kind]; return route.fulfill({ json: typeof r === 'function' ? r(job) : r }); }
    return route.fulfill({ json: { state: 'ready', progress: 0 } });
  });
  for (const [path, answer] of Object.entries(routes)) await page.route(`**${path}**`, route => { hits.push({ path, method: route.request().method() }); return route.fulfill(answer); });
  const problems = await openApp(page);
  return { jobs, hits, problems };
}
const open = async (page, id) => {
  await goTool(page, id);
  await expect(page.locator('#v-tool')).toBeVisible();
};
const calls = (page, cmd) => page.evaluate(c => window.__calls.filter(x => x.command === c).map(x => x.args), cmd);
const SEL = (id, names, extra = {}) => ({ id, displayNames: names, access: 'read', ...extra });

test('a locked Mac chooses nothing and runs no file job on any File utilities page before it asks to activate', async ({ page }) => {
  const { jobs } = await start(page, { lic: 'locked', native: { selections: [SEL('s1', ['notes.txt'])] } });
  for (const id of ['file_inspector', 'find_files', 'file_compare', 'archive_manager', 'batch_rename', 'file_split_join']) {
    await open(page, id);
    await expect(page.locator('#v-tool .freeline')).toContainText('is part of the full version');
    expect(await buttonCount(page)).toBeLessThanOrEqual(3);
    await page.locator('#v-tool [data-mfpick]').first().click();
    await expect(page.locator('#v-activate')).toBeVisible();
    await expect(page.locator('#a-email')).toBeFocused(); // the page focuses this itself; Escape still leaves while it is empty
    await page.keyboard.press('Escape');
    // A drop on the page asks too, and sends nothing.
    await page.locator('#v-tool [data-drop]').first().dispatchEvent('drop', { dataTransfer: await page.evaluateHandle(() => { const d = new DataTransfer(); d.items.add(new File(['x'], 'x.txt')); return d; }) });
    await expect(page.locator('#v-activate')).toBeVisible();
    await expect(page.locator('#a-email')).toBeFocused(); // the page focuses this itself; Escape still leaves while it is empty
    await page.keyboard.press('Escape');
  }
  expect(await calls(page, 'file_selection_open')).toEqual([]);
  expect(jobs).toEqual([]);
});

test('File inspector opens empty, reads the chosen file with file-inspect and checks a checksum as 1.0.190 did', async ({ page }) => {
  const { jobs } = await start(page, { native: { selections: [SEL('s1', ['notes.txt'])] }, reports: { 'file-inspect': INSPECT } });
  await open(page, 'file_inspector');
  const v = page.locator('#v-tool');
  for (const sample of ['IMG_5120', 'invoice-0412', 'Prototype:']) await expect(v).not.toContainText(sample);
  await expect(page.locator('#b-act')).toBeDisabled();
  await v.locator('[data-mfpick="files"]').click();
  await expect(v).toContainText('Plain text · text/plain');
  await expect(v).toContainText('2.0 KB · 2,048 bytes');
  await expect(v).toContainText('Unavailable on this system');
  await expect(v).toContainText('1 link not followed.');
  expect(jobs[0]).toEqual({ kind: 'file-inspect', selectionIds: ['s1'], options: { includeSubfolders: false } });
  expect(await calls(page, 'file_selection_open')).toEqual([{ mode: 'files', access: 'read' }]);
  await v.locator('#mf-check').fill(SHA.toUpperCase());
  await expect(v.locator('#ft-check-result')).toHaveText('✓ matches SHA-256');
  await v.locator('#mf-check').fill('xyz');
  await expect(v.locator('#ft-check-result')).toHaveText('That doesn’t look like a checksum. Expected 32, 64 or 128 hex characters.');
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  await page.locator('#b-act').click();
  await expect(page.locator('#status')).toContainText('Details copied to clipboard.');
  const copied = (await calls(page, 'result_copy_text'))[0].text;
  expect(copied).toContain(`SHA-256: ${SHA}`);
  expect(copied).toContain('Real type: Plain text (text/plain)');
});

test('Find files opens on the chip its entry name asks for, lists 1.0.190’s rows and copies the names', async ({ page }) => {
  const { jobs } = await start(page, { native: { selections: [SEL('s2', ['Projects'])] }, reports: { 'find-files': FIND } });
  await open(page, 'empty_file_finder');
  const v = page.locator('#v-tool');
  await v.locator('[data-mfpick="folder"]').click();
  await expect(v).toContainText('Projects · 42 files');
  expect(jobs[0]).toEqual({ kind: 'find-files', selectionIds: ['s2'], options: { includeSubfolders: true } });
  await expect(v.locator('[data-mfchip="empty-files"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(v.locator('[data-count="empty-files"]')).toHaveText('2');
  await expect(v.locator('tbody tr')).toHaveCount(2);
  await expect(v).toContainText('empty.log');
  await v.locator('[data-mfchip="range"]').click();
  await expect(v).toContainText('Choose a start or end date.');
  await v.locator('[data-mfchip="empty-files"]').click();
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  await page.locator('#b-act').click();
  await expect(page.locator('#status')).toContainText('2 names copied to clipboard.');
  expect((await calls(page, 'result_copy_text'))[0].text).toBe('a/empty.log\nb.txt');
});

test('Rename files previews, flags clashes, renames with the preview id and undoes the last rename', async ({ page }) => {
  let previews = 0;
  const { jobs } = await start(page, { native: { selections: [SEL('s3', ['a.txt', 'b.txt'], { access: 'read-write' })] },
    reports: { 'rename-preview': () => (previews++ === 0 ? CLASHING : PREVIEW), 'rename-apply': { renamed: 2, undoId: 'u1' }, 'rename-undo': { renamed: 2 } } });
  await open(page, 'batch_rename');
  const v = page.locator('#v-tool');
  await v.locator('[data-mfseg="mode"][data-v="Number"]').click();
  await expect(page.locator('#b-act')).toBeDisabled();
  await v.locator('[data-mfpick="files"]').click();
  expect(await calls(page, 'file_selection_open')).toEqual([{ mode: 'files', access: 'read-write' }]);
  await expect(v.locator('[data-clash="exists"]')).toContainText('name already taken');
  await expect(page.locator('#status')).toContainText('2 files · 1 clash: fix before renaming');
  await expect(page.locator('#b-act')).toBeDisabled();
  expect(jobs[0]).toEqual({ kind: 'rename-preview', selectionIds: ['s3'], options: { pattern_type: 'sequence', prefix: '', suffix: '', start_num: 1, digits: 3 } });
  await v.locator('[data-mfseg="mode"][data-v="Change case"]').click();
  await expect(page.locator('#status')).toContainText('2 files · no clashes');
  expect(jobs[1].options).toEqual({ pattern_type: 'casing', casing: 'kebab' });
  await expect(page.locator('#b-act')).toHaveText(/Rename 2 files/);
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  await page.locator('#b-act').click();
  await expect(page.locator('#status')).toContainText('Renamed 2 files.');
  await expect(page.locator('#status')).toContainText('Choose files again to rename more.');
  expect(jobs[2]).toEqual({ kind: 'rename-apply', selectionIds: ['s3'], options: { previewId: 'p1' } });
  // The undo is kept for 8 hours, also when OfficeKit is closed and opened again.
  await page.reload();
  await open(page, 'batch_rename');
  await expect(page.locator('#status')).toContainText('Last rename: 2 files.');
  await page.locator('#status [data-mfundo]').click();
  await expect(page.locator('#status')).toContainText('Undone: 2 files have their old names back.');
  expect(jobs[3]).toEqual({ kind: 'rename-undo', selectionIds: ['s3'], options: { previewId: 'u1' } });
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('officekit.rename.undo')))).toEqual([]);
});

test('ZIP & archives lists an archive’s entries and extracts into a folder chosen in the save panel', async ({ page }) => {
  const LIST = { format: 'zip', total: 2, hasMore: false, entries: [{ id: 'x1', name: 'a.txt', kind: 'file', size_bytes: 10, extractable: true }, { id: 'x2', name: 'secret.pdf', kind: 'file', size_bytes: 20, extractable: false }] };
  const { jobs } = await start(page, { native: { selections: [SEL('s4', ['handover.zip'])], file_output_choose: { id: 'g1', displayName: 'handover' } },
    reports: { 'archive-extract': { displayName: 'handover' } },
    routes: { '/api/archive-formats': { json: { formats: [{ id: 'zip', extensions: ['.zip'], read: 'supported', extract: 'supported' }] } }, '/api/file-selections/s4/archive-entries': { json: LIST } } });
  // Extract ZIP opens in Open an archive (1.0.190 keeps the mode a chooser was opened in).
  await open(page, 'zip_extract');
  const v = page.locator('#v-tool');
  await expect(v.locator('[data-mfpick="folder"]')).toHaveCount(0); // a folder is never an archive
  await v.locator('[data-mfpick="files"]').click();
  await expect(v).toContainText('handover.zip · 2 entries · ZIP');
  await expect(v.locator('[data-mfmode="open"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#status')).toContainText('1 of 1 selected · extracts into a new folder you choose');
  await expect(page.locator('#b-act')).toHaveText(/Extract 1 file/);
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  await page.locator('#b-act').click();
  await expect(page.locator('#status')).toContainText('Extracted into handover. The archive wasn’t changed.');
  expect((await calls(page, 'file_output_choose'))[0]).toEqual({ kind: 'directory', suggestedName: 'handover', jobKind: 'archive-extract', overwrite: false });
  expect(jobs[0]).toEqual({ kind: 'archive-extract', selectionIds: ['s4'], options: { all: true, entryIds: [] }, outputGrantId: 'g1' });
});

test('Split & join keeps 1.0.190’s part-size bounds and joins through the save panel', async ({ page }) => {
  const { jobs } = await start(page, { native: { selections: [SEL('s5', ['movie.mov'])], file_output_choose: { id: 'g2', displayName: 'movie.mov.split.zip' } },
    reports: { split: { displayName: 'movie.mov.split.zip', size_bytes: 3 * 1e6 } },
    routes: { '/api/file-selections/s5': { json: { id: 's5', displayNames: ['movie.mov'], access: 'read', files: [{ id: 'm', name: 'movie.mov', size_bytes: 60 * 1e6 }], offset: 0, hasMore: false } } } });
  await open(page, 'file_split_join');
  const v = page.locator('#v-tool');
  await v.locator('[data-mfpick]').click();
  await expect(v).toContainText('movie.mov · 60.0 MB');
  await v.locator('select[data-mff="partSize"]').selectOption('25 MB (Gmail attachment)');
  await expect(v.locator('#ft-part-summary')).toHaveText('→ 3 parts + a checksum for each');
  await v.locator('select[data-mff="partSize"]').selectOption('Custom size…');
  await v.locator('input[data-mff="customMb"]').fill('0.0005');
  await expect(v.locator('#ft-part-summary')).toHaveText('Choose a size between 1 KB and 4 GB.');
  await expect(page.locator('#b-act')).toBeDisabled();
  await v.locator('input[data-mff="customMb"]').fill('25');
  await expect(page.locator('#b-act')).toHaveText(/Split into 3 parts/);
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  await page.locator('#b-act').click();
  await expect(page.locator('#status')).toContainText('Saved movie.mov.split.zip · 3.0 MB, with a SHA-256 checksum for every part.');
  expect(jobs[0]).toEqual({ kind: 'split', selectionIds: ['s5'], options: { chunkSize: 25 * 1e6 }, outputGrantId: 'g2' });
});

test('Compare two files asks for one file per side and shows 1.0.190’s verdict', async ({ page }) => {
  const REPORT = { same_file: false, equal: false, first_difference_offset: 1204, size_a: 10, size_b: 12, sha256_a: 'a', sha256_b: 'b', encoding_a: 'utf-8', encoding_b: 'utf-8',
    line_endings_a: 'lf', line_endings_b: 'crlf', mode: 'text', hunks: [{ lines: [{ op: ' ', text: 'same' }, { op: '-', text: 'old line' }, { op: '+', text: 'new line' }] }], truncated: false, bytes_a: null, bytes_b: null };
  const { jobs } = await start(page, { native: { selections: [SEL('a', ['x.txt', 'y.txt']), SEL('b', ['a.txt']), SEL('c', ['b.txt'])] }, reports: { 'compare-files': REPORT } });
  await open(page, 'file_compare');
  const v = page.locator('#v-tool');
  await v.locator('[data-mfpick="side0"]').click();
  await expect(page.locator('#status')).toContainText('Choose one file for each side.');
  await v.locator('[data-mfpick="side0"]').click();
  await v.locator('[data-mfpick="side1"]').click();
  await expect(v.locator('#ft-compare-verdict')).toHaveText('Differ from byte 1,204');
  await expect(v).toContainText('old line');
  await expect(v).toContainText('new line');
  expect(jobs[0]).toEqual({ kind: 'compare-files', selectionIds: ['b', 'c'], options: {} });
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
});

// Rename by content (docs/lld/rename-by-content.md) on a fixed report, for states a real folder cannot produce on every Mac.
const ROW = { id: 'r1', oldName: 'meeting notes.pdf', newName: 'Lease.pdf', group: 'mismatch', basis: 'title' };
const REPORT = { files: [ROW], fine: [], fineCount: 0, nothing: 0, overLimit: 0, skipped: {}, model: 'available', stopped: false, read: 1 };
async function byContent(page, answer) {
  const state = { running: null, hold: null, cancelled: 0, ...answer };
  const kinds = {}; let n = 0; const jobs = [], released = [];
  await start(page, { native: { selections: [SEL('s1', ['Downloads']), SEL('s2', ['Other'])] } });
  await page.route('**/api/file-selections/*', route => { released.push(route.request().url().split('/').pop()); return route.fulfill({ status: 204 }); });
  await page.route('**/api/file-jobs**', async route => {
    const req = route.request(), url = new URL(req.url()), m = /file-jobs\/(j\d+)(\/results|\/cancellations)?/.exec(url.pathname);
    if (!m) { const body = JSON.parse(req.postData()); jobs.push(body); if (state.fail) return route.fulfill({ status: 503, json: { detail: state.fail } }); kinds[`j${++n}`] = body; return route.fulfill({ json: { id: `j${n}`, state: 'queued' } }); }
    const job = kinds[m[1]];
    if (m[2] === '/cancellations') { state.cancelled++; state.running = null; return route.fulfill({ status: 202, json: {} }); }
    if (m[2] === '/results') {
      if (job.kind === 'rename-choices' && state.hold) await state.hold;
      return route.fulfill({ json: { 'rename-suggest': state.report, 'rename-choices': { previewId: 'p1', clashes: state.clash ? 1 : 0, files: (job.options.names || []).map(x => ({ id: x.fileId, newName: x.name, clash: state.clash || null })) },
        'rename-apply': { renamed: 1, undoId: 'u1' }, 'rename-undo': state.undo || { renamed: 1, missing: 0 } }[job.kind] });
    }
    return route.fulfill({ json: job.kind === 'rename-suggest' && state.running ? state.running : { state: 'ready' } });
  });
  await open(page, 'batch_rename');
  await page.locator('#v-tool [data-mfpick="folder"]').click();
  const kindsRun = kind => jobs.filter(j => j.kind === kind).length;
  return { state, jobs, released, ran: kindsRun };
}
const nameField = (page, name) => page.getByRole('textbox', { name: `New name for ${name}`, exact: true });
const tick = (page, name) => page.getByRole('checkbox', { name: `Rename ${name}`, exact: true });

for (const [model, sentence] of [['off', 'Apple Intelligence is turned off'], ['preparing', 'Apple Intelligence is still getting ready'], ['unsupported', 'Apple Intelligence isn’t available'], ['available', null], ['unused', null]]) {
  test(`By content says why there is no local AI: ${model}`, async ({ page }) => {
    await byContent(page, { report: { ...REPORT, model } });
    await expect(nameField(page, 'meeting notes.pdf')).toBeVisible();
    if (sentence) await expect(page.locator('.rc-ai')).toHaveText(`${sentence}, so names come only from titles, headings and dates.`);
    else await expect(page.locator('.rc-ai')).toHaveCount(0);
  });
}

test('By content shows real progress and suggestions while it reads, holds other presses back, and Stop keeps what it found', async ({ page }) => {
  const running = { state: 'running', progress: 212, total: 446, insights: { read: 212, suggested: 1, rows: [{ ...ROW, group: 'random' }] } };
  const run = await byContent(page, { running, report: { ...REPORT, stopped: true } });
  const v = page.locator('#v-tool');
  await expect(v.locator('.wk-n')).toHaveText('212 of 446 files');
  await expect(v.locator('.wk-s')).toHaveText('1 suggestion so far');
  await expect(v.locator('.wk')).toHaveCount(1);
  await expect(nameField(page, 'meeting notes.pdf')).toBeDisabled();
  await expect(page.locator('#b-act')).toHaveText('Stop');
  expect(await buttonCount(page)).toBe(1);
  await v.locator('[data-mfseg][data-v="Number"]').click();
  await expect(page.locator('#status')).toHaveText('Stop reading before you change the mode.');
  await expect(v.locator('[data-mfseg][data-v="By content"]')).toHaveAttribute('aria-pressed', 'true');
  await v.locator('[data-mfpick="folder"]').click();
  await page.waitForTimeout(600);
  await expect(page.locator('#status')).toHaveText('Stop reading before you choose other files.');
  expect((await calls(page, 'file_selection_open')).length).toBe(1);
  await page.locator('#b-act').click();
  await expect(page.locator('#status')).toHaveText('Stopped early · 0 of 1 selected · no clashes');
  expect(run.state.cancelled).toBe(1);
});

test('By content: typing ticks the row, and a clash found on the click stops the rename', async ({ page }) => {
  const run = await byContent(page, { report: REPORT });
  await expect(page.locator('#status')).toHaveText('0 of 1 selected · no clashes');
  await expect(page.locator('#b-act')).toBeDisabled();
  await nameField(page, 'meeting notes.pdf').pressSequentially('!');
  await expect(nameField(page, 'meeting notes.pdf')).toBeFocused();
  await expect(tick(page, 'meeting notes.pdf')).toBeChecked();
  await expect(page.locator('#b-act')).toHaveText('Rename 1 file');
  await expect.poll(() => run.ran('rename-choices')).toBe(1);
  await page.waitForTimeout(600); // past the guard against a late click on Stop
  run.state.clash = 'changed';
  await page.locator('#b-act').click();
  await expect(page.locator('.rc-note')).toHaveText('changed since it was read');
  await expect(nameField(page, 'meeting notes.pdf')).toHaveAttribute('aria-invalid', 'true');
  await expect(page.locator('#status')).toHaveText('1 clash to fix · 1 of 1 selected');
  await expect(page.locator('#b-act')).toBeDisabled();
  expect(run.ran('rename-apply')).toBe(0);
});

test('By content: Cancel during the last check renames nothing and gives the names back', async ({ page }) => {
  const run = await byContent(page, { report: { ...REPORT, files: [{ ...ROW, group: 'random' }] } });
  await expect(page.locator('#b-act')).toHaveText('Rename 1 file');
  await page.waitForTimeout(600);
  let release; run.state.hold = new Promise(r => { release = r; });
  await page.locator('#b-act').click();
  await expect(nameField(page, 'meeting notes.pdf')).toBeDisabled();
  await expect(page.locator('#rc-sub')).toBeDisabled();
  await page.locator('#status [data-mfcancel]').click();
  release();
  await expect(nameField(page, 'meeting notes.pdf')).toBeEnabled();
  await expect(page.locator('#b-act')).toBeEnabled();
  expect(run.ran('rename-apply')).toBe(0);
});

test('By content: a click meant for Stop never renames, and a waiting check never writes into the next tool', async ({ page }) => {
  await page.addInitScript(() => new MutationObserver((_, me) => { const b = document.getElementById('b-act'); if (b && b.textContent.includes('Rename 1 file')) { me.disconnect(); window.__late = true; b.click(); } }).observe(document, { subtree: true, childList: true, characterData: true }));
  const run = await byContent(page, { report: { ...REPORT, files: [{ ...ROW, group: 'random' }] } });
  await expect.poll(() => page.evaluate(() => window.__late)).toBe(true);
  await page.waitForTimeout(300);
  expect(run.ran('rename-choices') + run.ran('rename-apply')).toBe(0);
  await nameField(page, 'meeting notes.pdf').fill('Other.pdf');
  await open(page, 'file_inspector');
  const before = await page.locator('#status').textContent();
  await page.waitForTimeout(600);
  expect(await page.locator('#status').textContent()).toBe(before);
  expect(run.ran('rename-choices')).toBe(0);
});

test('By content says when every name is fine, says why files were left alone, and shows a failed read', async ({ page }) => {
  const run = await byContent(page, { report: { ...REPORT, files: [], fine: ['lease.pdf'], fineCount: 1, skipped: { media: 1, password: 2 } } });
  await expect(page.locator('.rc-none')).toHaveText('Every name already fits its file.');
  await expect(page.locator('.rc-rest')).toContainText('3 skipped: 1 audio and video, 2 password-protected');
  await page.locator('.rc-rest summary').click();
  await expect(page.locator('.rc-rest li')).toHaveText('lease.pdf');
  expect(await buttonCount(page)).toBe(0);
  run.state.fail = 'File job queue is full';
  await page.locator('#rc-sub').click();
  await expect(page.locator('#status')).toHaveText('File job queue is full');
  await expect(page.locator('#rc-sub')).toBeEnabled();
});

test('By content: Undo says how many files are no longer there', async ({ page }) => {
  await byContent(page, { report: { ...REPORT, files: [{ ...ROW, group: 'random' }] }, undo: { renamed: 0, missing: 1 } });
  await expect(page.locator('#b-act')).toHaveText('Rename 1 file');
  await page.waitForTimeout(600);
  await page.locator('#b-act').click();
  await expect(page.locator('.rc-done')).toContainText('Renamed 1 file');
  await page.locator('.rc-done [data-mfundo]').click();
  await expect(page.locator('#status')).toHaveText('Nothing left to undo: 1 file moved, replaced or deleted since.');
});

test('By content: after a long list is renamed, the result and its Undo are on the screen', async ({ page }) => {
  await page.setViewportSize({ width: 960, height: 700 });
  await byContent(page, { report: { ...REPORT, files: Array.from({ length: 30 }, (_, i) => ({ ...ROW, id: `r${i}`, oldName: `f${i}.pdf`, newName: `Lease ${i}.pdf`, group: 'random' })) } });
  await expect(page.locator('#b-act')).toHaveText('Rename 30 files');
  await page.locator('#scroll').evaluate(s => { s.scrollTop = s.scrollHeight; });
  await page.waitForTimeout(600);
  await page.locator('#b-act').click();
  await expect(page.locator('.rc-done')).toContainText('Renamed');
  await expect(page.locator('.rc-done [data-mfundo]')).toBeInViewport({ ratio: 1 });
});
