import { test, expect } from '@playwright/test';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';

// The four image tools (UI item 20): Resize, convert & compress, Image editor, Collage & contact sheet, App & web icons,
// plus the File inspector's Photo section.
const API = `http://127.0.0.1:${process.env.OFFICEKIT_UI_TEST_API_PORT || '19873'}`;
const SHOTS = '/private/tmp/claude-502/s/177378097041/scratchpad/shots/item20';
const nativeHeaders = () => ({
  authorization: `Bearer ${process.env.OFFICEKIT_UI_TEST_TOKEN}`,
  'X-OfficeKit-Native-Grant': process.env.OFFICEKIT_UI_TEST_NATIVE_GRANT_TOKEN,
  origin: 'tauri://localhost',
});

test.beforeEach(async ({ context, page }) => {
  await context.addInitScript(() => {
    const startupReads = new Set(['ergonomics_get_state', 'screenshot_shortcut_configure', 'dictation_model_status', 'dictation_hotkey_status', 'dictation_microphone_permission', 'dictation_accessibility_permission', 'dictation_accessibility_trusted']);
    window.__officekitOutputRequests = [];
    window.__TAURI__ = { event: { listen: async () => () => {} }, core: { invoke: async (command, args) => {
      if (startupReads.has(command)) return null;
      if (command === 'file_selection_open') return window.__officekitTestSelectionQueue?.length ? window.__officekitTestSelectionQueue.shift() : null;
      if (command === 'file_output_choose') { window.__officekitOutputRequests.push(args); return window.__officekitTestOutputQueue?.length ? window.__officekitTestOutputQueue.shift() : null; }
      if (command === 'result_copy_text') { window.__officekitCopiedText = args.text; return; }
      if (command === 'file_job_reveal') return;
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
async function grantOutput(page, target) {
  const response = await page.request.post(`${API}/api/file-output-grants`, { headers: nativeHeaders(), data: { path: target, kind: 'directory', jobKind: 'image-batch' } });
  expect(response.status()).toBe(201);
  const grant = await response.json();
  await page.evaluate(value => { window.__officekitTestOutputQueue = [...(window.__officekitTestOutputQueue || []), value]; }, grant);
}
const open = (page, id) => page.evaluate(toolId => selectSearchTool(toolId), id);
const stepTypes = page => page.locator('#image-batch-steps [data-step]').evaluateAll(nodes => nodes.map(node => node.dataset.step));
// Counted buttons: the bar and the work area, minus segmented options, in-text links and row actions (AGENTS.md Button Limit).
async function countedButtons(page, selector) {
  return page.evaluate(sel => [...document.querySelectorAll(`${sel} button, ${sel} label.btn`)].filter(button => {
    if (!button.offsetParent) return false;
    return !button.matches('.ok-segment,.ok-text-link,.ok-row-action,.link,[role="tab"],[aria-pressed]') && !button.closest('summary');
  }).length, selector);
}

// A noisy RGB PNG, so converting it to JPEG really shrinks it.
function noisyPng(width, height, seed = 1) {
  let value = seed;
  const rows = [];
  for (let y = 0; y < height; y += 1) {
    const row = Buffer.alloc(1 + width * 3);
    for (let x = 0; x < width * 3; x += 1) { value = (value * 1103515245 + 12345) & 0x7fffffff; row[1 + x] = (value >> 16) & 255; }
    rows.push(row);
  }
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = buffer => { let c = 0xffffffff; for (const byte of buffer) c = crcTable[(c ^ byte) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const out = Buffer.alloc(12 + data.length); out.writeUInt32BE(data.length, 0); out.write(type, 4, 'ascii'); data.copy(out, 8); out.writeUInt32BE(crc(out.subarray(4, 8 + data.length)), 8 + data.length); return out; };
  const header = Buffer.alloc(13); header.writeUInt32BE(width, 0); header.writeUInt32BE(height, 4); header[8] = 8; header[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header), chunk('IDAT', zlib.deflateSync(Buffer.concat(rows))), chunk('IEND', Buffer.alloc(0))]);
}

// A JPEG with a camera, a capture time and a GPS position (12°30′ N, 77° E) spliced in after the start marker.
function withExif(jpeg) {
  const le16 = n => { const b = Buffer.alloc(2); b.writeUInt16LE(n); return b; };
  const le32 = n => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
  const entry = (tag, type, count, value) => Buffer.concat([le16(tag), le16(type), le32(count), value]);
  const make = Buffer.from('Apple\0'); const taken = Buffer.from('2026:12:02 17:41:00\0');
  const ifd0 = Buffer.concat([le16(3), entry(0x010f, 2, 6, le32(50)), entry(0x0132, 2, 20, le32(56)), entry(0x8825, 4, 1, le32(76)), le32(0)]);
  const rational = values => Buffer.concat(values.flatMap(v => [le32(v), le32(1)]));
  const gps = Buffer.concat([le16(4), entry(1, 2, 2, Buffer.from('N\0\0\0')), entry(2, 5, 3, le32(130)), entry(3, 2, 2, Buffer.from('E\0\0\0')), entry(4, 5, 3, le32(154)), le32(0)]);
  const tiff = Buffer.concat([Buffer.from('II*\0'), le32(8), ifd0, make, taken, gps, rational([12, 30, 0]), rational([77, 0, 0])]);
  const payload = Buffer.concat([Buffer.from('Exif\0\0'), tiff]);
  const segment = Buffer.concat([Buffer.from([0xff, 0xe1]), Buffer.from([(payload.length + 2) >> 8, (payload.length + 2) & 255]), payload]);
  return Buffer.concat([jpeg.subarray(0, 2), segment, jpeg.subarray(2)]);
}

test('Images lists four tools, and the old image names open the merged tool with only their step', async ({ page }, testInfo) => {
  await page.evaluate(() => window.selectCategoryPill('Images'));
  const ids = await page.locator('#tool-gallery-results [data-open-tool]').evaluateAll(nodes => [...new Set(nodes.map(node => node.dataset.openTool))].sort());
  // QR code joined Images in UI item 21.
  expect(ids).toEqual(['image_batch', 'image_collage_sheet', 'image_icon_pack', 'qr_generator', 'screenshot_editor']);
  await page.screenshot({ path: `${SHOTS}/images-category-${testInfo.project.name}.png` });
  const steps = { image_converter: ['format'], image_resize: ['resize'], image_compress: ['compress'], image_rotate_flip: ['rotate_flip'], image_grayscale: ['grayscale'], image_adjust: ['adjust'], image_border: ['border'], image_dpi: ['density'], image_exif_strip: ['strip'] };
  for (const [id, expected] of Object.entries(steps)) {
    expect(await open(page, id), id).toBe(true);
    await expect(page.locator('#image-batch-title'), id).toBeVisible();
    expect(await stepTypes(page), id).toEqual(expected);
  }
  expect(await open(page, 'image_batch')).toBe(true);
  expect(await stepTypes(page)).toEqual(['resize', 'format', 'compress', 'strip']);
  // The editor keeps its id, its shortcut target and the word screenshot in search.
  const search = await page.request.get(`${API}/api/tools/search?q=screenshot`, { headers: nativeHeaders() });
  const editor = (await search.json()).tools.find(tool => tool.id === 'screenshot_editor');
  expect(editor.name).toBe('Image editor');
  for (const [query, id] of [['compress photos', 'image_batch'], ['grayscale', 'image_grayscale'], ['exif', 'file_inspector'], ['contact sheet', 'image_collage_sheet'], ['favicon', 'image_icon_pack']]) {
    const found = await page.request.get(`${API}/api/tools/search?q=${encodeURIComponent(query)}`, { headers: nativeHeaders() });
    expect((await found.json()).tools.map(tool => tool.id), query).toContain(id);
  }
  // Media Toolkit is listed under Video & audio.
  await page.evaluate(() => window.selectCategoryPill('Video & audio'));
  const media = await page.locator('#tool-gallery-results [data-open-tool]').evaluateAll(nodes => nodes.map(node => node.dataset.openTool));
  expect(media).toContain('media_toolkit');
  // Old photo names open the File inspector, and the two kept names their own page.
  expect(await open(page, 'image_exif_view')).toBe(true);
  await expect(page.locator('#file-tool-title')).toHaveText('File inspector');
  expect(await open(page, 'image_palette')).toBe(true);
  await expect(page.locator('#file-tool-title')).toHaveText('File inspector');
  expect(await open(page, 'image_collage')).toBe(true);
  await expect(page.locator('#image-tools-view-title')).toHaveText('Collage & contact sheet');
  await expect(page.locator('[data-sheet-mode="image"]')).toHaveAttribute('aria-pressed', 'true');
  expect(await open(page, 'image_contact_sheet')).toBe(true);
  await expect(page.locator('[data-sheet-mode="pages"]')).toHaveAttribute('aria-pressed', 'true');
  expect(await open(page, 'image_data_uri')).toBe(true);
  await expect(page.locator('#image-tools-view-title')).toHaveText('Image ↔ data URI');
});

test('a preset previews the photo, estimates the total, and saves one copy per photo in a new folder', async ({ page }, testInfo) => {
  const root = await makeDir('batch');
  const folder = path.join(root, 'Photos');
  await fs.mkdir(folder);
  const originals = {};
  for (const [index, name] of ['a.png', 'b.png', 'c.png'].entries()) { originals[name] = noisyPng(1500, 1000, index + 1); await fs.writeFile(path.join(folder, name), originals[name]); }
  await fs.writeFile(path.join(folder, 'notes.txt'), 'not a photo');
  try {
    await open(page, 'image_batch');
    await expect(page.locator('#image-batch-title')).toHaveText('Resize, convert & compress');
    await expect(page.locator('#image-batch-save')).toBeDisabled();
    await page.screenshot({ path: `${SHOTS}/batch-empty-${testInfo.project.name}.png` });
    await queueSelections(page, await authorize(page, [folder]));
    await page.locator('#image-batch-choose-folder').click();
    await expect(page.locator('.ok-ib-list button')).toHaveCount(3);
    await expect(page.locator('#image-batch-save')).toHaveText('Save 3 photos');
    await expect(page.locator('.ok-ib-figure img')).toHaveCount(2, { timeout: 15_000 });
    await expect(page.locator('.ok-ib-figure figcaption').nth(1)).toContainText('1500 × 1000');
    // Fit within 1600 never enlarges a 1500 px photo; switch the resize step to 800 and the preview follows.
    await page.locator('#ib-resize-edge').selectOption('800');
    await expect(page.locator('.ok-ib-figure figcaption').nth(1)).toContainText('800 × 533', { timeout: 15_000 });
    await expect(page.locator('[data-preset="mine"]')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#image-batch-estimate')).toContainText('about', { timeout: 15_000 });
    await expect(page.locator('#image-batch-estimate')).toContainText('→');
    expect(await countedButtons(page, '#tab-image-batch')).toBeLessThanOrEqual(3);
    expect(await countedButtons(page, '#tab-image-batch')).toBe(1);
    await page.screenshot({ path: `${SHOTS}/batch-preview-${testInfo.project.name}.png` });
    await page.locator('[data-preset="email"]').click();
    await expect(page.locator('[data-preset="email"]')).toHaveAttribute('aria-pressed', 'true');
    await page.locator('#image-batch-save').click();
    await expect(page.locator('#image-batch-status')).toContainText('Saved 3 photos', { timeout: 30_000 });
    await expect(page.locator('#image-batch-status')).toContainText('Photos (smaller)');
    const saved = (await fs.readdir(path.join(root, 'Photos (smaller)'))).sort();
    expect(saved).toEqual(['a.jpg', 'b.jpg', 'c.jpg']);
    for (const name of saved) expect((await fs.readFile(path.join(root, 'Photos (smaller)', name))).subarray(0, 2).toString('hex')).toBe('ffd8');
    for (const [name, content] of Object.entries(originals)) expect(Buffer.compare(await fs.readFile(path.join(folder, name)), content)).toBe(0);
    await page.screenshot({ path: `${SHOTS}/batch-saved-${testInfo.project.name}.png` });
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('steps can be added once, removed and remembered as My settings; Change… saves where it was chosen', async ({ page }) => {
  const root = await makeDir('batch-steps');
  const folder = path.join(root, 'Shots');
  await fs.mkdir(folder);
  await fs.writeFile(path.join(folder, 'one.png'), noisyPng(600, 400));
  try {
    await open(page, 'image_batch');
    await queueSelections(page, await authorize(page, [folder]));
    await page.locator('#image-batch-choose-folder').click();
    await expect(page.locator('.ok-ib-list button')).toHaveCount(1);
    const options = await page.locator('#image-batch-add option').allTextContents();
    expect(options).toEqual(['+ Add a step', 'Rotate & flip', 'Black & white', 'Brightness & colour', 'Border & corners', 'DPI']);
    expect(options).not.toContain('Remove background');
    await page.locator('#image-batch-add').selectOption('grayscale');
    await page.locator('#image-batch-add').selectOption('density');
    expect(await stepTypes(page)).toEqual(['resize', 'format', 'compress', 'strip', 'grayscale', 'density']);
    expect(await page.locator('#image-batch-add option').allTextContents()).not.toContain('Black & white');
    await page.locator('#image-batch-steps [data-step="strip"] .ok-row-action').click();
    expect(await stepTypes(page)).toEqual(['resize', 'format', 'compress', 'grayscale', 'density']);
    await expect(page.locator('[data-preset="mine"]')).toHaveAttribute('aria-pressed', 'true');
    expect(await countedButtons(page, '#tab-image-batch')).toBe(1);
    // Remembered: opening the tool again offers the same steps.
    await open(page, 'image_resize');
    expect(await stepTypes(page)).toEqual(['resize']);
    await open(page, 'image_batch');
    await page.locator('[data-preset="mine"]').click();
    expect(await stepTypes(page)).toEqual(['resize', 'format', 'compress', 'grayscale', 'density']);
    // The output goes where Change… chose.
    await grantOutput(page, path.join(root, 'Chosen'));
    await page.locator('#image-batch-change').click();
    await expect(page.locator('#image-batch-status')).toContainText('Chosen');
    expect(await page.evaluate(() => window.__officekitOutputRequests.at(-1))).toMatchObject({ kind: 'directory', jobKind: 'image-batch', overwrite: false });
    await page.locator('#image-batch-save').click();
    await expect(page.locator('#image-batch-status')).toContainText('Saved 1 photo', { timeout: 30_000 });
    expect(await fs.readdir(path.join(root, 'Chosen'))).toEqual(['one.jpg']);
    await expect(fs.stat(path.join(root, 'Shots (smaller)'))).rejects.toThrow();
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('a selection with no photos says so and an unreadable photo is reported, not hidden', async ({ page }) => {
  const root = await makeDir('batch-bad');
  const folder = path.join(root, 'Mixed');
  await fs.mkdir(folder);
  await fs.writeFile(path.join(folder, 'notes.txt'), 'hello');
  try {
    await open(page, 'image_batch');
    await queueSelections(page, await authorize(page, [folder]));
    await page.locator('#image-batch-choose-folder').click();
    await expect(page.locator('#image-batch-status')).toContainText('No photos found');
    await expect(page.locator('#image-batch-save')).toBeDisabled();
    await fs.writeFile(path.join(folder, 'good.png'), noisyPng(300, 200));
    await fs.writeFile(path.join(folder, 'broken.png'), 'definitely not a png');
    await queueSelections(page, await authorize(page, [folder]));
    await page.locator('#image-batch-choose-files').click().catch(() => {});
    await page.locator('#image-batch-choose-folder').click();
    await expect(page.locator('.ok-ib-list button')).toHaveCount(2);
    await page.locator('#image-batch-save').click();
    await expect(page.locator('#image-batch-status')).toContainText('Saved 1 photo', { timeout: 30_000 });
    await expect(page.locator('#image-batch-status')).toContainText('broken.png');
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('Collage & contact sheet is one tool with two outputs and one button', async ({ page }, testInfo) => {
  await open(page, 'image_collage_sheet');
  await expect(page.locator('#image-tools-view-title')).toHaveText('Collage & contact sheet');
  const png = noisyPng(120, 80);
  await page.locator('#tab-image-tools input[type=file][data-slot=files]').setInputFiles([1, 2, 3, 4].map(n => ({ name: `p${n}.png`, mimeType: 'image/png', buffer: png })));
  await expect(page.locator('.image-tools__order li')).toHaveCount(4);
  await expect(page.locator('[data-role="ordered-img"]')).toBeVisible({ timeout: 15_000 });
  expect(await countedButtons(page, '#tab-image-tools .image-tools__body')).toBe(1);
  await expect(page.locator('[data-action="save"]')).toHaveText('Save collage');
  // Drag the last image to the front.
  await page.locator('.image-tools__order li').nth(3).dragTo(page.locator('.image-tools__order li').nth(0));
  await expect(page.locator('.image-tools__order li span').nth(1)).toHaveText('p4.png');
  await expect(page.locator('[data-role="ordered-img"]')).toBeVisible({ timeout: 15_000 });
  await page.screenshot({ path: `${SHOTS}/collage-${testInfo.project.name}.png` });
  await page.locator('[data-sheet-mode="pages"]').click();
  await expect(page.locator('[data-action="save"]')).toHaveText('Save PDF');
  await expect(page.locator('.image-tools__order li')).toHaveCount(4);
  await expect(page.locator('[data-role="canvas-size"]')).toContainText('1 page');
  expect(await countedButtons(page, '#tab-image-tools .image-tools__body')).toBe(1);
  await page.locator('[data-param="format"]').selectOption('png-zip');
  await expect(page.locator('[data-action="save"]')).toHaveText('Save ZIP');
  await page.screenshot({ path: `${SHOTS}/contact-sheet-${testInfo.project.name}.png` });
});

test('the File inspector shows a Photo section and keeps the location hidden until Show', async ({ page }, testInfo) => {
  const root = await makeDir('photo');
  const photo = path.join(root, 'IMG_2210.jpg');
  try {
    const jpeg = await page.evaluate(async () => {
      const canvas = document.createElement('canvas'); canvas.width = 96; canvas.height = 64;
      const context = canvas.getContext('2d'); context.fillStyle = '#c8501e'; context.fillRect(0, 0, 96, 64); context.fillStyle = '#1e50c8'; context.fillRect(0, 32, 96, 32);
      const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.95));
      return [...new Uint8Array(await blob.arrayBuffer())];
    });
    await fs.writeFile(photo, withExif(Buffer.from(jpeg)));
    await queueSelections(page, await authorize(page, [photo]));
    await open(page, 'file_inspector');
    await page.locator('#ft-choose-files').click();
    const card = page.locator('#ft-photo');
    await expect(card).toBeVisible({ timeout: 15_000 });
    await expect(card).toContainText('Taken');
    await expect(card).toContainText('Apple');
    await expect(card).toContainText('96 × 64');
    await expect(card).toContainText('Hidden');
    await expect(card).not.toContainText('12.5');
    expect(await page.evaluate(() => document.body.innerText.includes('12.50000'))).toBe(false);
    expect(await page.locator('#ft-photo .ok-ft-swatches i').count()).toBeGreaterThan(0);
    await page.screenshot({ path: `${SHOTS}/inspector-photo-hidden-${testInfo.project.name}.png` });
    await page.locator('#ft-photo-show').click();
    await expect(card).toContainText('12.50000, 77.00000');
    await page.locator('#ft-photo-hide').click();
    await expect(card).toContainText('Hidden');
    await expect(card).not.toContainText('12.50000');
    await page.locator('#ft-photo-copy-hex').click();
    expect(await page.evaluate(() => window.__officekitCopiedText)).toMatch(/^#[0-9A-F]{6}(, #[0-9A-F]{6})*$/);
    // The bar keeps one button, and "Make a clean copy…" opens Resize, convert & compress with only that step.
    expect(await countedButtons(page, '#file-tools')).toBe(1);
    await page.locator('#ft-photo-clean').click();
    await expect(page.locator('#image-batch-title')).toBeVisible();
    expect(await stepTypes(page)).toEqual(['strip']);
    await expect(page.locator('.ok-ib-list button')).toHaveCount(1);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('a file that is not a photo has no Photo section', async ({ page }) => {
  const root = await makeDir('nophoto');
  const note = path.join(root, 'note.txt');
  await fs.writeFile(note, 'hello');
  try {
    await queueSelections(page, await authorize(page, [note]));
    await open(page, 'file_inspector');
    await page.locator('#ft-choose-files').click();
    await expect(page.locator('.ok-ft-detail')).toBeVisible();
    await expect(page.locator('#ft-photo')).toHaveCount(0);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
