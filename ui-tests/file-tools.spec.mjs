import { test, expect } from '@playwright/test';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

// The six Files tools (UI item 19): File inspector, Find files, Compare, ZIP & archives, Rename files, Split & join.
const API = `http://127.0.0.1:${process.env.OFFICEKIT_UI_TEST_API_PORT || '19873'}`;
const nativeHeaders = () => ({
  authorization: `Bearer ${process.env.OFFICEKIT_UI_TEST_TOKEN}`,
  'X-OfficeKit-Native-Grant': process.env.OFFICEKIT_UI_TEST_NATIVE_GRANT_TOKEN,
  origin: 'tauri://localhost',
});

test.beforeEach(async ({ context, page }) => {
  await context.addInitScript(() => {
    const startupReads = new Set(['ergonomics_get_state', 'screenshot_shortcut_configure', 'dictation_model_status', 'dictation_hotkey_status', 'dictation_microphone_permission', 'dictation_accessibility_permission']);
    window.__officekitReveals = [];
    window.__TAURI__ = { event: { listen: async () => () => {} }, core: { invoke: async (command, args) => {
      if (startupReads.has(command)) return null;
      // A queue answers successive pickers in order; each entry is a selection (or null for a cancelled picker).
      if (command === 'file_selection_open') return window.__officekitTestSelectionQueue?.length ? window.__officekitTestSelectionQueue.shift() : null;
      if (command === 'file_output_choose') { window.__officekitOutputRequests = [...(window.__officekitOutputRequests || []), args]; return window.__officekitTestOutputQueue?.length ? window.__officekitTestOutputQueue.shift() : null; }
      if (command === 'file_job_reveal') { window.__officekitReveals.push(args); return; }
      if (command === 'result_copy_text') { window.__officekitCopiedText = args.text; return; }
      if (command === 'result_save') { window.__officekitSavedFile = args; return { state: 'saved', name: args.suggestedName }; }
      throw new Error(`Unexpected native test command: ${command}`);
    } } };
  });
  await context.route('**/api/**', async route => {
    const url = new URL(route.request().url());
    await route.continue({ url: `${API}${url.pathname}${url.search}`, headers: { ...route.request().headers(), authorization: `Bearer ${process.env.OFFICEKIT_UI_TEST_TOKEN}`, origin: 'tauri://localhost' } });
  });
  await page.goto('/');
  await page.locator('[data-sidebar-tab="tools"]').click();
});

async function makeDir(prefix) { return fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()), `officekit-${prefix}-`)); }
async function authorize(page, paths, access = 'read') {
  const response = await page.request.post(`${API}/api/file-selections`, { headers: nativeHeaders(), data: { paths: await Promise.all(paths.map(item => fs.realpath(item))), access } });
  expect(response.status()).toBe(201);
  return response.json();
}
async function queueSelections(page, ...selections) { await page.evaluate(values => { window.__officekitTestSelectionQueue = [...(window.__officekitTestSelectionQueue || []), ...values]; }, selections); }
async function grantOutput(page, target, kind, jobKind) {
  const response = await page.request.post(`${API}/api/file-output-grants`, { headers: nativeHeaders(), data: { path: target, kind, jobKind } });
  expect(response.status()).toBe(201);
  const grant = await response.json();
  await page.evaluate(value => { window.__officekitTestOutputQueue = [...(window.__officekitTestOutputQueue || []), value]; }, grant);
}
const status = page => page.locator('#file-tool-status');
// Counted buttons: the bar and the work area, minus tabs, segmented options, in-text links and row actions (AGENTS.md Button Limit).
async function countedButtons(page) {
  return page.evaluate(() => [...document.querySelectorAll('#file-tools button')].filter(button => {
    if (!button.offsetParent) return false;
    return !button.closest('[role="tablist"]') && !button.matches('.ok-segment,.ok-text-link,.ok-row-action,[role="tab"],[aria-pressed]') && !button.closest('summary');
  }).length);
}
const sha = (algorithm, data) => crypto.createHash(algorithm).update(data).digest('hex');
const open = (page, id) => page.evaluate(toolId => selectSearchTool(toolId), id);

test('the Files category lists six tools and the old names are search entries that open the right tool', async ({ page }) => {
  await page.evaluate(() => window.selectCategoryPill('File Utilities'));
  const ids = await page.locator('#tool-gallery-results [data-open-tool]').evaluateAll(nodes => [...new Set(nodes.map(node => node.dataset.openTool))].sort());
  expect(ids).toEqual(['archive_manager', 'batch_rename', 'file_inspector', 'file_split_join', 'find_files', 'folder_compare']);
  const expected = {
    file_hash: ['File inspector', null], file_type: ['File inspector', null], file_info: ['File inspector', null], file_inspector: ['File inspector', null],
    symlink_inspector: ['Find files', 'links'], file_age_finder: ['Find files', 'old'], empty_file_finder: ['Find files', 'empty-files'], empty_folder_finder: ['Find files', 'empty-folders'], find_files: ['Find files', 'old'],
    file_compare: ['Compare', null], folder_compare: ['Compare', null], zip_create: ['ZIP & archives', null], zip_extract: ['ZIP & archives', null], archive_inspector: ['ZIP & archives', null], archive_manager: ['ZIP & archives', null],
    batch_rename: ['Rename files', null], file_split_join: ['Split & join', null],
  };
  for (const [id, [title]] of Object.entries(expected)) {
    expect(await open(page, id), id).toBe(true);
    await expect(page.locator('#file-tool-title'), id).toHaveText(title);
    await expect(page.locator('#file-tools')).toBeVisible();
  }
  // Old names still find the merged tool in search.
  const search = await page.request.get(`${API}/api/tools/search?q=checksum`, { headers: nativeHeaders() });
  expect((await search.json()).tools.map(tool => tool.id)).toContain('file_inspector');
});

test('opening an old name lands in the matching mode or chip', async ({ page }) => {
  await open(page, 'zip_create');
  await expect(page.locator('.ok-segment[data-value="make"]')).toHaveAttribute('aria-pressed', 'true');
  await open(page, 'zip_extract');
  await expect(page.locator('.ok-segment[data-value="open"]')).toHaveAttribute('aria-pressed', 'true');
  await open(page, 'archive_inspector');
  await expect(page.locator('.ok-segment[data-value="open"]')).toHaveAttribute('aria-pressed', 'true');
  await open(page, 'file_compare');
  await expect(page.locator('.ok-segment[data-value="files"]')).toHaveAttribute('aria-pressed', 'true');
  await open(page, 'folder_compare');
  await page.locator('#ft-compare-tab-files').click();
  await page.locator('.ok-segment[data-value="folders"]').click();
  await expect(page.locator('.ok-segment[data-value="folders"]')).toHaveAttribute('aria-pressed', 'true');
  const root = await makeDir('find-modes');
  try {
    await fs.writeFile(path.join(root, 'empty.txt'), '');
    await queueSelections(page, await authorize(page, [root]));
    await open(page, 'empty_file_finder');
    await page.locator('#ft-choose-folder').click();
    await expect(page.locator('[data-chip="empty-files"]')).toHaveAttribute('aria-pressed', 'true');
    await open(page, 'symlink_inspector');
    await expect(page.locator('[data-chip="links"]')).toHaveAttribute('aria-pressed', 'true');
    await open(page, 'file_age_finder');
    await expect(page.locator('[data-chip="old"]')).toHaveAttribute('aria-pressed', 'true');
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('file inspector shows the real type against the name, the checksums, and compares a pasted one', async ({ page }, testInfo) => {
  const root = await makeDir('inspect');
  const scan = path.join(root, 'invoice-scan.pdf');
  const payload = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('JFIF'), Buffer.alloc(64, 7)]);
  await fs.writeFile(scan, payload);
  try {
    await queueSelections(page, await authorize(page, [scan]));
    await open(page, 'file_inspector');
    await expect(page.locator('#file-tool-title')).toHaveText('File inspector');
    await page.screenshot({ path: `/private/tmp/claude-502/s/177378097041/scratchpad/shots/item19/inspector-empty-${testInfo.project.name}.png` });
    await page.locator('#ft-choose-files').click();
    await expect(page.locator('.ok-ft-detail')).toContainText('JPEG');
    await expect(page.locator('.ok-ft-detail')).toContainText('Name says .pdf · doesn’t match');
    await expect(page.locator('#ft-fix-extension')).toHaveText('Rename to .jpg…');
    await expect(page.locator('.ok-ft-detail')).toContainText(`${payload.length} bytes`);
    await expect(page.locator('.ok-ft-detail')).toContainText('MD5');
    await expect(page.locator('.ok-ft-detail')).toContainText('not for security');
    await expect(page.locator('.ok-ft-digest').nth(0)).toHaveText(sha('sha256', payload));
    await expect(page.locator('.ok-ft-digest').nth(1)).toHaveText(sha('sha512', payload));
    await expect(page.locator('.ok-ft-digest').nth(2)).toHaveText(sha('md5', payload));
    await expect(status(page)).toContainText('the file isn’t changed');
    // Check against.
    await page.locator('#ft-check-against').fill(sha('sha256', payload).toUpperCase());
    await expect(page.locator('#ft-check-result')).toHaveText('✓ matches SHA-256');
    await page.locator('#ft-check-against').fill(sha('md5', payload));
    await expect(page.locator('#ft-check-result')).toContainText('matches MD5 (not for security)');
    await page.locator('#ft-check-against').fill('0'.repeat(64));
    await expect(page.locator('#ft-check-result')).toContainText('doesn’t match');
    await page.locator('#ft-check-against').fill('xyz');
    await expect(page.locator('#ft-check-result')).toContainText('doesn’t look like a checksum');
    await page.locator('#ft-check-against').fill('');
    await expect(page.locator('#ft-check-result')).toHaveText('');
    // Copy details is the one button, and Copy per checksum is a row action.
    expect(await countedButtons(page)).toBe(1);
    await page.locator('#ft-copy-details').click();
    await expect(status(page)).toContainText('Details copied');
    const copied = await page.evaluate(() => window.__officekitCopiedText);
    expect(copied).toContain(`SHA-256: ${sha('sha256', payload)}`);
    expect(copied).toContain('Real type: JPEG');
    await page.getByRole('button', { name: 'Copy SHA-512 checksum' }).click();
    expect(await page.evaluate(() => window.__officekitCopiedText)).toBe(sha('sha512', payload));
    await page.locator('#ft-reveal').click();
    expect(await page.evaluate(() => window.__officekitReveals.length)).toBe(1);
    await page.screenshot({ path: `/private/tmp/claude-502/s/177378097041/scratchpad/shots/item19/inspector-${testInfo.project.name}.png` });
    expect(await fs.readFile(scan)).toEqual(payload);
    // Rename to .jpg…: choose the same file again with write access.
    await queueSelections(page, await authorize(page, [scan], 'read-write'));
    await page.locator('#ft-fix-extension').click();
    await expect(status(page)).toContainText('Renamed to invoice-scan.jpg');
    expect(await fs.readdir(root)).toEqual(['invoice-scan.jpg']);
    await expect(page.locator('#ft-fix-extension')).toHaveCount(0);
    await expect(page.locator('.ok-ft-detail')).not.toContainText('doesn’t match');
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('rename to the real extension refuses a different file and a taken name', async ({ page }) => {
  const root = await makeDir('inspect-fix');
  const scan = path.join(root, 'a.pdf');
  const other = path.join(root, 'b.pdf');
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32)]);
  await fs.writeFile(scan, png); await fs.writeFile(other, png); await fs.writeFile(path.join(root, 'a.png'), 'taken');
  try {
    await queueSelections(page, await authorize(page, [scan]));
    await open(page, 'file_inspector');
    await page.locator('#ft-choose-files').click();
    await expect(page.locator('#ft-fix-extension')).toHaveText('Rename to .png…');
    await queueSelections(page, await authorize(page, [other], 'read-write'));
    await page.locator('#ft-fix-extension').click();
    await expect(status(page)).toContainText('Choose a.pdf again to rename it.');
    await queueSelections(page, await authorize(page, [scan], 'read-write'));
    await page.locator('#ft-fix-extension').click();
    await expect(status(page)).toContainText('A file named a.png already exists here.');
    expect((await fs.readdir(root)).sort()).toEqual(['a.pdf', 'a.png', 'b.pdf']);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('several files become a list on the left, one row each', async ({ page }) => {
  const root = await makeDir('inspect-list');
  try {
    await fs.writeFile(path.join(root, 'one.txt'), 'one');
    await fs.writeFile(path.join(root, 'two.txt'), 'second file');
    await queueSelections(page, await authorize(page, [root]));
    await open(page, 'file_inspector');
    await page.locator('#ft-choose-folder').click();
    const rows = page.locator('.ok-ft-list li');
    await expect(rows).toHaveCount(2);
    await expect(page.locator('.ok-ft-detail')).toContainText(sha('sha256', 'one'));
    await rows.nth(1).locator('button').click();
    await expect(page.locator('.ok-ft-detail')).toContainText(sha('sha256', 'second file'));
    await expect(page.locator('.ok-ft-zone')).toContainText('2 files');
    expect(await countedButtons(page)).toBe(1);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('browser-only use explains that direct access needs the desktop app', async ({ page }) => {
  await page.evaluate(() => { delete window.__TAURI__; selectSearchTool('file_inspector'); });
  await page.locator('#ft-choose-files').click();
  await expect(status(page)).toContainText('No files have been copied');
});

test('find files counts every chip in one pass and lists what matches', async ({ page }, testInfo) => {
  const root = await makeDir('find');
  try {
    await fs.writeFile(path.join(root, 'empty.txt'), '');
    await fs.writeFile(path.join(root, 'notes.txt'), 'hello');
    await fs.writeFile(path.join(root, 'fake.png'), 'plain text, not a png');
    await fs.mkdir(path.join(root, 'void'));
    await fs.symlink(path.join(root, 'gone'), path.join(root, 'dangling'));
    const old = new Date(Date.now() - 800 * 86_400_000);
    await fs.utimes(path.join(root, 'notes.txt'), old, old);
    await queueSelections(page, await authorize(page, [root]));
    await open(page, 'find_files');
    await page.locator('#ft-choose-folder').click();
    await expect(page.locator('[data-count="empty-files"]')).toHaveText('1');
    await expect(page.locator('[data-count="empty-folders"]')).toHaveText('1');
    await expect(page.locator('[data-count="links"]')).toHaveText('1');
    await expect(page.locator('[data-count="types"]')).toHaveText('1');
    await page.locator('#ft-age').selectOption('730');
    await expect(page.locator('.ok-ft-table')).toContainText('notes.txt');
    await page.locator('[data-chip="empty-files"]').click();
    await expect(page.locator('.ok-ft-table')).toContainText('empty.txt');
    await expect(page.locator('.ok-ft-table')).not.toContainText('notes.txt');
    await page.locator('[data-chip="links"]').click();
    await expect(page.locator('.ok-ft-table')).toContainText('dangling');
    await page.locator('[data-chip="range"]').click();
    await page.locator('#ft-from').fill('2000-01-01');
    await page.locator('#ft-to').fill('2100-01-01');
    await expect(page.locator('[data-count="range"]')).toHaveText('3');
    await expect(status(page)).toContainText('nothing is moved or deleted');
    expect(await countedButtons(page)).toBe(1);
    await page.locator('[data-chip="empty-folders"]').click();
    await page.locator('#ft-copy-list').click();
    expect(await page.evaluate(() => window.__officekitCopiedText)).toBe('void');
    await page.screenshot({ path: `/private/tmp/claude-502/s/177378097041/scratchpad/shots/item19/find-${testInfo.project.name}.png` });
    expect((await fs.readdir(root)).sort()).toEqual(['dangling', 'empty.txt', 'fake.png', 'notes.txt', 'void']);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('compare folders by content and download the CSV with spreadsheet formulas neutralised', async ({ page }, testInfo) => {
  const root = await makeDir('cmp');
  const left = path.join(root, 'left'); const right = path.join(root, 'right');
  try {
    await fs.mkdir(left); await fs.mkdir(right);
    await fs.writeFile(path.join(left, 'same.txt'), 'same'); await fs.writeFile(path.join(right, 'same.txt'), 'same');
    await fs.writeFile(path.join(left, 'diff.txt'), 'one'); await fs.writeFile(path.join(right, 'diff.txt'), 'two');
    await fs.writeFile(path.join(left, '=cmd.txt'), 'x');
    await fs.writeFile(path.join(right, 'extra.txt'), 'y');
    await queueSelections(page, await authorize(page, [left]), await authorize(page, [right]));
    await open(page, 'folder_compare');
    await page.locator('#ft-compare-tab-files').click();
    await page.locator('#ft-choose-a').click();
    await page.locator('#ft-choose-b').click();
    await expect(page.locator('[data-count="different"]')).toHaveText('1');
    await expect(page.locator('[data-count="only-left"]')).toHaveText('1');
    await expect(page.locator('[data-count="only-right"]')).toHaveText('1');
    await expect(page.locator('[data-count="equal"]')).toHaveText('1');
    await expect(page.locator('.ok-ft-table')).toContainText('diff.txt');
    expect(await countedButtons(page)).toBe(1);
    await page.screenshot({ path: `/private/tmp/claude-502/s/177378097041/scratchpad/shots/item19/compare-${testInfo.project.name}.png` });
    await page.locator('#ft-download-csv').click();
    await expect(status(page)).toContainText('Saved compare-folders.csv');
    const saved = await page.evaluate(() => window.__officekitSavedFile);
    const csv = Buffer.from(saved.base64Data, 'base64').toString('utf8');
    expect(csv).toContain("'=cmd.txt");
    expect(csv.split('\r\n')[0]).toBe('File,Status,Left size (bytes),Left modified,Right size (bytes),Right modified');
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('compare two files reports the first byte that differs', async ({ page }) => {
  const root = await makeDir('cmp-files');
  try {
    await fs.writeFile(path.join(root, 'a.txt'), 'alpha\n'); await fs.writeFile(path.join(root, 'b.txt'), 'alphi\n');
    await queueSelections(page, await authorize(page, [path.join(root, 'a.txt')]), await authorize(page, [path.join(root, 'b.txt')]));
    await open(page, 'file_compare');
    await page.locator('#ft-choose-a').click();
    await page.locator('#ft-choose-b').click();
    await expect(page.locator('#ft-compare-verdict')).toHaveText('Differ from byte 4');
    await expect(page.locator('.ok-ft-diff')).toBeVisible();
    expect(await countedButtons(page)).toBe(1);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('rename shows the live preview, flags a clash, applies, and undoes', async ({ page }, testInfo) => {
  const root = await makeDir('rename');
  try {
    for (const name of ['b.txt', 'a.txt']) await fs.writeFile(path.join(root, name), name);
    await queueSelections(page, await authorize(page, [path.join(root, 'a.txt'), path.join(root, 'b.txt')], 'read-write'));
    await open(page, 'batch_rename');
    await page.locator('#ft-choose-files').click();
    await expect(page.locator('.ok-ft-rename-table')).toContainText('001.txt');
    await expect(page.locator('#ft-primary')).toHaveText('Rename 2 files');
    await expect(status(page)).toContainText('no clashes');
    await page.locator('#ft-rename-template').fill('Trip-{n:2}');
    await expect(page.locator('.ok-ft-rename-table')).toContainText('Trip-01.txt');
    await page.locator('.ok-segment[data-value="case"]').click();
    await page.locator('#ft-rename-case').selectOption('upper');
    await expect(page.locator('.ok-ft-rename-table')).toContainText('A.txt');
    await page.locator('.ok-segment[data-value="replace"]').click();
    await page.locator('#ft-rename-find').fill('a');
    await page.locator('#ft-rename-replace').fill('b');
    await expect(page.locator('[data-clash]').first()).toBeVisible();
    await expect(page.locator('#ft-primary')).toBeDisabled();
    await expect(status(page)).toContainText('fix before renaming');
    await page.screenshot({ path: `/private/tmp/claude-502/s/177378097041/scratchpad/shots/item19/rename-clash-${testInfo.project.name}.png` });
    await page.locator('.ok-segment[data-value="text"]').click();
    await page.locator('#ft-rename-prefix').fill('2026-');
    await expect(page.locator('.ok-ft-rename-table')).toContainText('2026-a.txt');
    expect(await countedButtons(page)).toBe(1);
    await page.locator('#ft-primary').click();
    await expect(status(page)).toContainText('Renamed 2 files');
    expect((await fs.readdir(root)).sort()).toEqual(['2026-a.txt', '2026-b.txt']);
    await page.locator('#ft-undo').click();
    await expect(status(page)).toContainText('Undone');
    expect((await fs.readdir(root)).sort()).toEqual(['a.txt', 'b.txt']);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('make a ZIP, then open it and extract a chosen entry', async ({ page }, testInfo) => {
  const root = await makeDir('zip');
  try {
    await fs.writeFile(path.join(root, 'one.txt'), 'first'); await fs.writeFile(path.join(root, 'two.txt'), 'second');
    const out = path.join(root, 'made.zip');
    await queueSelections(page, await authorize(page, [path.join(root, 'one.txt'), path.join(root, 'two.txt')]));
    await open(page, 'zip_create');
    await page.locator('#ft-choose-files').click();
    await expect(page.locator('#ft-zip-name')).toBeVisible();
    await expect(page.locator('#ft-primary')).toHaveText('Make ZIP');
    expect(await countedButtons(page)).toBe(1);
    await grantOutput(page, out, 'file', 'archive-create');
    await page.locator('#ft-primary').click();
    await expect(status(page)).toContainText('Saved');
    expect((await fs.stat(out)).size).toBeGreaterThan(50);
    await queueSelections(page, await authorize(page, [out]));
    await open(page, 'zip_extract');
    await page.locator('#ft-choose-files').click();
    await expect(page.locator('.ft-entry')).toHaveCount(2);
    await expect(page.locator('#ft-primary')).toHaveText('Extract 2 files');
    await page.screenshot({ path: `/private/tmp/claude-502/s/177378097041/scratchpad/shots/item19/zip-open-${testInfo.project.name}.png` });
    await page.locator('.ft-entry').first().uncheck();
    await expect(page.locator('#ft-primary')).toHaveText('Extract 1 file');
    expect(await countedButtons(page)).toBe(1);
    const dest = path.join(root, 'extracted');
    await grantOutput(page, dest, 'directory', 'archive-extract');
    await page.locator('#ft-primary').click();
    await expect(status(page)).toContainText('Extracted');
    expect((await fs.readdir(dest)).length).toBe(1);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('split offers part sizes by purpose, then joins the parts back verified', async ({ page }, testInfo) => {
  const root = await makeDir('split');
  try {
    const big = path.join(root, 'big.bin');
    const data = crypto.randomBytes(3000);
    await fs.writeFile(big, data);
    await queueSelections(page, await authorize(page, [big]));
    await open(page, 'file_split_join');
    await page.locator('#ft-choose-files').click();
    await expect(page.locator('#ft-part-size option')).toHaveText(['4 GB (USB drive, FAT32)', '2 GB (email services)', '100 MB', '25 MB (Gmail attachment)', 'Custom size…']);
    await expect(page.locator('#ft-primary')).toHaveText('Split into 1 part');
    await page.locator('#ft-part-size').selectOption('custom');
    await page.locator('#ft-part-custom').fill('0.001');
    await expect(page.locator('#ft-primary')).toHaveText(/Split into 3 parts/);
    await page.screenshot({ path: `/private/tmp/claude-502/s/177378097041/scratchpad/shots/item19/split-${testInfo.project.name}.png` });
    await page.locator('#ft-part-custom').fill('0');
    await expect(page.locator('#ft-primary')).toBeDisabled();
    await page.locator('#ft-part-custom').fill('0.001');
    expect(await countedButtons(page)).toBe(1);
    const archive = path.join(root, 'big.bin.split.zip');
    await grantOutput(page, archive, 'file', 'split');
    await page.locator('#ft-primary').click();
    await expect(status(page)).toContainText('SHA-256 checksum for every part');
    await page.locator('.ok-segment[data-value="join"]').click();
    await queueSelections(page, await authorize(page, [archive]));
    await page.locator('#ft-choose-files').click();
    const joined = path.join(root, 'joined.bin');
    await grantOutput(page, joined, 'file', 'join');
    await page.locator('#ft-primary').click();
    await expect(status(page)).toContainText('Joined and verified');
    expect(await fs.readFile(joined)).toEqual(data);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
