import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { buttonCount } from './catalogue-real.mjs';
import { answer, calls, copied, open, saved, startReal } from './developer-parity.mjs';

// What 1.0.190's file-intake and Files browser tests asserted (legacy/ui-tests/file-intake.spec.mjs, compress-entries.spec.mjs
// and file-tools.spec.mjs), against the new window and the real local API. The picker is stood in for by a selection
// registered with the test's native grant, as the shell does. The ledger is
// docs/parity/test-migration/browser-calculators-data-files.md.
const API = `http://127.0.0.1:${process.env.OFFICEKIT_UI_TEST_API_PORT || '19873'}`;
const AUTH = { authorization: `Bearer ${process.env.OFFICEKIT_UI_TEST_TOKEN}` };
const PDFS = [path.resolve('tests/fixtures/pdf-protect-source.pdf'), path.resolve('tests/fixtures/pdf-page-management-source.pdf')];

async function select(request, paths, access = 'read') {
  const r = await request.post(`${API}/api/file-selections`, { headers: { ...AUTH, 'x-officekit-native-grant': process.env.OFFICEKIT_UI_TEST_NATIVE_GRANT_TOKEN }, data: { paths, access } });
  expect(r.status()).toBe(201);
  return r.json();
}
// Opens the app and picks `paths` through Choose files…, which lands on "What do you want to do?".
async function pick(page, request, paths) {
  const selection = await select(request, paths);
  const started = await startReal(page, { native: { file_selection_open: selection, file_intake_pending: [] } });
  await page.locator('#tray [data-act="choose"]').click();
  await expect(page.locator('#v-intake')).toBeVisible();
  return { selection, ...started };
}
const tile = (page, id) => page.locator(`#v-intake [data-ok-pick="${id}"]`);

test('the tool choice offers what fits the ticked files, opens the tool on them, and Esc, Backspace and ⌘Z come back to it', async ({ page, request }) => {
  const { selection, problems } = await pick(page, request, PDFS);
  const intake = page.locator('#v-intake');
  await expect(intake.locator('.ok-ifile')).toHaveCount(2);
  await expect(intake.locator('.ok-isum')).toContainText('2 files');
  await expect(intake.getByRole('searchbox', { name: 'Search tools for this file' })).toBeVisible();
  await expect(intake.getByText('Filter tools', { exact: true })).toHaveCount(0);
  // Two PDFs: Merge takes them, a one-file tool says why it cannot. Pressing a tool opens it, so there is no Continue.
  await expect(tile(page, 'pdf_merge')).not.toHaveAttribute('aria-disabled', 'true');
  await expect(tile(page, 'pdf_merge').locator('b')).not.toBeEmpty();
  await intake.locator('summary').click();
  await expect(tile(page, 'pdf_text_extract')).toHaveAttribute('aria-disabled', 'true');
  await expect(tile(page, 'pdf_text_extract')).toContainText('Choose at most 1 file');
  for (const id of ['file_compare', 'zip_create']) await expect(tile(page, id)).not.toHaveAttribute('aria-disabled', 'true');
  await expect(intake.getByRole('button', { name: /Continue/ })).toHaveCount(0);
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);

  // Unticking the second file: Merge needs two, the one-file tools open up.
  await intake.locator('.ok-ifile input').nth(1).uncheck();
  await expect(tile(page, 'pdf_merge')).toHaveAttribute('aria-disabled', 'true');
  await expect(tile(page, 'pdf_text_extract')).not.toHaveAttribute('aria-disabled', 'true');
  for (const key of ['Escape', 'Backspace', 'Meta+z']) {
    await tile(page, 'pdf_text_extract').click();
    await expect(page.locator('#v-tool')).toBeVisible();
    await expect(page.locator('#crumbs')).toContainText('Text from a PDF');
    await expect(page.locator('#v-tool')).toContainText('pdf-protect-source.pdf');
    await expect(page.locator('#v-tool')).not.toContainText('pdf-page-management-source.pdf');
    await expect(page.locator('#v-tool [data-ok-iback]')).toContainText('Back to tool choice');
    await page.keyboard.press(key);
    await expect(intake).toBeVisible();
    // The same files, with the same one left out.
    await expect(intake.locator('.ok-ifile input').nth(0)).toBeChecked();
    await expect(intake.locator('.ok-ifile input').nth(1)).not.toBeChecked();
    if (!(await tile(page, 'pdf_text_extract').isVisible())) await intake.locator('summary').click();
  }
  // While the choice is on screen the files are held; moving on to another page lets them go, as 1.0.190 did.
  expect((await request.get(`${API}/api/file-selections/${selection.id}`, { headers: AUTH })).status()).toBe(200);
  await page.locator('.tbar [data-nav="start"]').click();
  await expect(page.locator('#v-start')).toBeVisible();
  await expect.poll(async () => (await request.get(`${API}/api/file-selections/${selection.id}`, { headers: AUTH })).status()).toBe(404);
  // Back does not lead to a choice whose files are gone.
  await page.keyboard.press('Escape');
  await expect(intake).toBeHidden();
  expect(problems).toEqual([]);
});

test('a file with no recognised format is still offered the tools that work on any file', async ({ page, request }) => {
  await pick(page, request, [path.resolve('tests/fixtures/intake-no-extension')]);
  const intake = page.locator('#v-intake');
  await expect(intake.locator('.ok-ifile')).toContainText('intake-no-extension');
  await expect(intake.locator('.stage')).toContainText('FILE');
  if (await intake.locator('summary').count()) await intake.locator('summary').click();
  for (const id of ['file_inspector', 'zip_create', 'batch_rename', 'file_split_join']) await expect(tile(page, id)).not.toHaveAttribute('aria-disabled', 'true');
  await expect(tile(page, 'pdf_merge')).toHaveCount(0);
  await expect(intake.getByText('No tools in the current release support this file selection.')).toHaveCount(0);
});

test('the search on the tool choice narrows the tools, and Backspace in it edits the words instead of leaving the page', async ({ page, request }) => {
  await pick(page, request, [PDFS[0]]);
  const intake = page.locator('#v-intake'), q = page.locator('#ok-iq');
  await q.fill('text');
  await expect(tile(page, 'pdf_text_extract')).toBeVisible();
  await q.fill('compress');
  await expect(tile(page, 'pdf_text_extract')).toHaveCount(0);
  await expect(tile(page, 'pdf_compress')).toBeVisible();
  await q.fill('text');
  await expect(tile(page, 'pdf_text_extract')).toBeVisible();
  await q.press('Backspace');
  await expect(q).toHaveValue('tex');
  await expect(intake).toBeVisible();
});

test('⌘K finds Zip and unzip for "zip" and the photo tool for "compress image", and each opens its own page', async ({ page }) => {
  await startReal(page);
  const palette = async q => {
    await page.keyboard.press('Meta+k');
    await expect(page.locator('#pal')).toHaveClass(/on/);
    await page.locator('#pin').fill(q);
  };
  await palette('zip');
  await expect(page.locator('#presults .res b').first()).toHaveText('Zip and unzip');
  await page.locator('#presults .res').first().click();
  await expect(page.locator('#v-tool')).toBeVisible();
  await expect(page.locator('#crumbs')).toContainText('Zip and unzip');
  await palette('compress image');
  await expect(page.locator('#presults .res b').first()).toHaveText('Make a picture smaller');
  await page.locator('#presults .res').first().click();
  await expect(page.locator('#crumbs')).toContainText('Make a picture smaller');
});

// ── The six Files tools on real files in a temp folder each test makes and removes ──
const sha = (algorithm, data) => crypto.createHash(algorithm).update(data).digest('hex');
const tempDir = async name => fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), `officekit-parity-${name}-`)));
// The next chooser answers with a selection of `paths`; the next save panel with a grant for `target`.
const choose = async (page, request, paths, access = 'read') => answer(page, 'file_selection_open', await select(request, paths, access));
async function saveAs(page, request, target, kind, jobKind) {
  const r = await request.post(`${API}/api/file-output-grants`, { headers: { ...AUTH, 'x-officekit-native-grant': process.env.OFFICEKIT_UI_TEST_NATIVE_GRANT_TOKEN }, data: { path: target, kind, jobKind, overwrite: false } });
  expect(r.status()).toBe(201);
  await answer(page, 'file_output_choose', await r.json());
}
const filesApp = page => startReal(page, { native: { file_selection_open: null, file_output_choose: null, file_intake_pending: [], file_job_reveal: null } });

test('File inspector: a JPEG named .pdf is called out, its three checksums are the file\'s own, and Rename to .jpg… renames it', async ({ page, request }) => {
  const root = await tempDir('inspect'), scan = path.join(root, 'invoice-scan.pdf');
  const payload = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('JFIF'), Buffer.alloc(64, 7)]);
  await fs.writeFile(scan, payload);
  try {
    await filesApp(page);
    await open(page, 'file_inspector');
    const v = page.locator('#v-tool');
    await choose(page, request, [scan]);
    await v.locator('[data-mfpick="files"]').click();
    await expect(v).toContainText('JPEG');
    await expect(v.locator('[data-mismatch]')).toContainText('Name says .pdf · doesn’t match');
    await expect(v.locator('[data-mfren]')).toHaveText('Rename to .jpg…');
    await expect(v).toContainText(`${payload.length} bytes`);
    await expect(v).toContainText('MD5 · not for security');
    await expect(v.locator('.mf-hash')).toHaveText([sha('sha256', payload), sha('sha512', payload), sha('md5', payload)]);
    await expect(page.locator('#status')).toContainText('the file isn’t changed');
    const check = v.locator('#mf-check'), verdict = v.locator('#ft-check-result');
    await check.fill(sha('md5', payload));
    await expect(verdict).toContainText('matches MD5 (not for security)');
    await check.fill('0'.repeat(64));
    await expect(verdict).toContainText('doesn’t match');
    await check.fill('');
    await expect(verdict).not.toContainText('match');
    // Copy details is the one button; Copy beside a checksum and Show in Finder are row actions.
    expect(await buttonCount(page)).toBe(1);
    await v.getByRole('button', { name: 'Copy SHA-512 checksum' }).click();
    await expect.poll(() => copied(page)).toEqual([sha('sha512', payload)]);
    await v.locator('[data-mfreveal]').click();
    await expect.poll(async () => (await calls(page, 'file_job_reveal')).length).toBe(1);
    expect(await fs.readFile(scan)).toEqual(payload);
    // Rename to .jpg…: the same file is chosen again, this time with write access.
    await choose(page, request, [scan], 'read-write');
    await v.locator('[data-mfren]').click();
    await expect(page.locator('#sheet')).toContainText('Choose invoice-scan.pdf again to rename it.');
    await page.locator('#mf-doren').click();
    await expect(page.locator('#status')).toContainText('Renamed to invoice-scan.jpg');
    expect(await fs.readdir(root)).toEqual(['invoice-scan.jpg']);
    await expect(v.locator('[data-mfren]')).toHaveCount(0);
    await expect(v).not.toContainText('doesn’t match');
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('File inspector: Rename to the real extension refuses another file and a name that is taken, and several files are a list', async ({ page, request }) => {
  const root = await tempDir('inspect-fix'), scan = path.join(root, 'a.pdf'), other = path.join(root, 'b.pdf');
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32)]);
  await fs.writeFile(scan, png); await fs.writeFile(other, png); await fs.writeFile(path.join(root, 'a.png'), 'taken');
  await fs.mkdir(path.join(root, 'list')); await fs.writeFile(path.join(root, 'list', 'one.txt'), 'one'); await fs.writeFile(path.join(root, 'list', 'two.txt'), 'second file');
  try {
    await filesApp(page);
    await open(page, 'file_inspector');
    const v = page.locator('#v-tool');
    await choose(page, request, [scan]);
    await v.locator('[data-mfpick="files"]').click();
    await expect(v.locator('[data-mfren]')).toHaveText('Rename to .png…');
    await choose(page, request, [other], 'read-write');
    await v.locator('[data-mfren]').click();
    await page.locator('#mf-doren').click();
    await expect(page.locator('#status')).toContainText('Choose a.pdf again to rename it.');
    await choose(page, request, [scan], 'read-write');
    await v.locator('[data-mfren]').click();
    await page.locator('#mf-doren').click();
    await expect(page.locator('#status')).toContainText('A file named a.png already exists here.');
    expect((await fs.readdir(root)).sort()).toEqual(['a.pdf', 'a.png', 'b.pdf', 'list']);
    // A folder of two files: one row each on the left, the pressed one on the right.
    await choose(page, request, [path.join(root, 'list')]);
    await v.locator('[data-mfpick="folder"]').click();
    await expect(v.locator('.mf-li')).toHaveCount(2);
    await expect(v.locator('.drop')).toContainText('2 files');
    await expect(v.locator('.mf-hash').first()).toHaveText(sha('sha256', 'one'));
    await v.locator('.mf-li').nth(1).click();
    await expect(v.locator('.mf-hash').first()).toHaveText(sha('sha256', 'second file'));
    expect(await buttonCount(page)).toBe(1);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('Find files counts every kind for the chosen folder and lists what matches, changing nothing', async ({ page, request }) => {
  const root = await tempDir('find');
  await fs.writeFile(path.join(root, 'empty.txt'), ''); await fs.writeFile(path.join(root, 'notes.txt'), 'hello'); await fs.writeFile(path.join(root, 'fake.png'), 'plain text, not a png');
  await fs.mkdir(path.join(root, 'void')); await fs.symlink(path.join(root, 'gone'), path.join(root, 'dangling'));
  const old = new Date(Date.now() - 800 * 86_400_000); await fs.utimes(path.join(root, 'notes.txt'), old, old);
  try {
    await filesApp(page);
    await open(page, 'find_files');
    const v = page.locator('#v-tool'), count = k => v.locator(`[data-count="${k}"]`), table = v.locator('table.tb');
    await choose(page, request, [root]);
    await v.locator('[data-mfpick="folder"]').click();
    for (const k of ['empty-files', 'empty-folders', 'links', 'types']) await expect(count(k), k).toHaveText('1');
    await v.locator('#ft-age').selectOption('730');
    await expect(table).toContainText('notes.txt');
    await v.locator('[data-mfchip="empty-files"]').click();
    await expect(table).toContainText('empty.txt');
    await expect(table).not.toContainText('notes.txt');
    await v.locator('[data-mfchip="links"]').click();
    await expect(table).toContainText('dangling');
    await v.locator('[data-mfchip="range"]').click();
    await v.locator('#ft-from').fill('2000-01-01');
    await v.locator('#ft-to').fill('2100-01-01');
    await expect(count('range')).toHaveText('3');
    await expect(page.locator('#status')).toContainText('Nothing is moved or deleted');
    expect(await buttonCount(page)).toBe(1);
    await v.locator('[data-mfchip="empty-folders"]').click();
    await page.locator('#b-act').click();
    await expect.poll(() => copied(page)).toEqual(['void']);
    expect((await fs.readdir(root)).sort()).toEqual(['dangling', 'empty.txt', 'fake.png', 'notes.txt', 'void']);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('Compare: two folders are compared by content and the CSV keeps a formula-like name as text; two files differ from a byte', async ({ page, request }) => {
  const root = await tempDir('cmp'), left = path.join(root, 'left'), right = path.join(root, 'right');
  await fs.mkdir(left); await fs.mkdir(right);
  for (const [f, t] of [['left/same.txt', 'same'], ['right/same.txt', 'same'], ['left/diff.txt', 'one'], ['right/diff.txt', 'two'], ['left/=cmd.txt', 'x'], ['right/extra.txt', 'y']]) await fs.writeFile(path.join(root, f), t);
  await fs.writeFile(path.join(root, 'a.txt'), 'alpha\n'); await fs.writeFile(path.join(root, 'b.txt'), 'alphi\n');
  try {
    await filesApp(page);
    await open(page, 'folder_compare');
    const v = page.locator('#v-tool');
    await v.locator('[data-mfmode="folders"]').click();
    await choose(page, request, [left]);
    await v.locator('[data-mfpick="side0"]').click();
    await expect(v.locator('.drop').first()).toContainText('left');
    await choose(page, request, [right]);
    await v.locator('[data-mfpick="side1"]').click();
    for (const k of ['different', 'only-left', 'only-right', 'equal']) await expect(v.locator(`[data-count="${k}"]`), k).toHaveText('1');
    await expect(v.locator('table.tb')).toContainText('diff.txt');
    expect(await buttonCount(page)).toBe(1);
    await page.locator('#b-act').click();
    await expect(page.locator('#status')).toContainText('Saved compare-folders.csv');
    const csv = (await saved(page))[0].text;
    expect(csv.split('\r\n')[0]).toBe('File,Status,Left size (bytes),Left modified,Right size (bytes),Right modified');
    expect(csv).toContain("'=cmd.txt,Only left");
    // Two files.
    await v.locator('[data-mfmode="files"]').click();
    await choose(page, request, [path.join(root, 'a.txt')]);
    await v.locator('[data-mfpick="side0"]').click();
    await expect(v.locator('.drop').first()).toContainText('a.txt');
    await choose(page, request, [path.join(root, 'b.txt')]);
    await v.locator('[data-mfpick="side1"]').click();
    await expect(v.locator('#ft-compare-verdict')).toHaveText('Differ from byte 4');
    await expect(v).toContainText('alphi');
    expect(await buttonCount(page)).toBe(1);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('Split & join: part sizes are named by what they are for, and the parts join back into the same bytes', async ({ page, request }) => {
  const root = await tempDir('split'), big = path.join(root, 'big.bin'), data = crypto.randomBytes(3000);
  await fs.writeFile(big, data);
  try {
    await filesApp(page);
    await open(page, 'file_split_join');
    const v = page.locator('#v-tool'), act = page.locator('#b-act');
    await choose(page, request, [big]);
    await v.locator('[data-mfpick]').click();
    await expect(v.locator('select[data-mff="partSize"] option')).toHaveText(['4 GB (USB drive, FAT32)', '2 GB (email services)', '100 MB', '25 MB (Gmail attachment)', 'Custom size…']);
    await expect(act).toHaveText(/Split into 1 part/);
    await v.locator('select[data-mff="partSize"]').selectOption('Custom size…');
    await v.locator('input[data-mff="customMb"]').fill('0.0015'); // 1,500 bytes; the smallest part is 1 KB (1,024 bytes)
    await expect(act).toHaveText(/Split into 2 parts/);
    await v.locator('input[data-mff="customMb"]').fill('0');
    await expect(act).toBeDisabled();
    await v.locator('input[data-mff="customMb"]').fill('0.0015');
    expect(await buttonCount(page)).toBe(1);
    const archive = path.join(root, 'big.bin.split.zip');
    await saveAs(page, request, archive, 'file', 'split');
    await act.click();
    await expect(page.locator('#status')).toContainText('SHA-256 checksum for every part');
    await v.locator('[data-mfmode="join"]').click();
    await choose(page, request, [archive]);
    await v.locator('[data-mfpick]').click();
    await expect(v.locator('.drop')).toContainText('big.bin.split.zip');
    const joined = path.join(root, 'joined.bin');
    await saveAs(page, request, joined, 'file', 'join');
    await act.click();
    await expect(page.locator('#status')).toContainText('Joined and verified');
    expect(await fs.readFile(joined)).toEqual(data);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('outside the desktop app, choosing a file says direct access needs the app and that nothing was copied', async ({ page }) => {
  await filesApp(page);
  await open(page, 'file_inspector');
  await page.evaluate(() => { delete window.__TAURI__; });
  await page.locator('#v-tool [data-mfpick="files"]').click();
  await expect(page.locator('#status')).toContainText('Direct file access requires the OfficeKit desktop app. No files have been copied.');
  await expect(page.locator('#v-tool .mf-hash')).toHaveCount(0);
});
