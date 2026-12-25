import { copyFile, mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { expect, test } from '@playwright/test';
import { buttonCount } from './catalogue-real.mjs';
import { goTool } from './go-tool.mjs';
import { calls, hasExif, noisy, pick, pngSize, saved, select, solid, start, withExif } from './images-parity-kit.mjs';

// What the 1.0.190 window's image browser specs asserted against the real local API that no live spec did
// (docs/parity/test-migration/browser-pdf-images-screenshots.md says which parked test each one answers).
test.setTimeout(90_000);
const few = async page => expect(await buttonCount(page)).toBeLessThanOrEqual(3);
const DANDELION = new URL('../tests/fixtures/similar-images/cc0/dandelion.jpg', import.meta.url);
const image = (name, buffer) => ({ name, mimeType: 'image/png', buffer });

test('Compare images: two sizes are not compared until the second is fitted; then no change is found, Overlay fades the second picture, and the difference is saved at the first one’s size', async ({ page }) => {
  const problems = await start(page, 'image_compare');
  await pick(page, '#v-tool [data-fi="pick"][data-k="a"]', image('before.png', solid(2, 2, [0, 0, 0])));
  await pick(page, '#v-tool [data-fi="pick"][data-k="b"]', image('after.png', solid(4, 4, [0, 0, 0])));
  const note = page.locator('#v-tool .errline');
  await expect(note).toContainText('The images are different sizes.', { timeout: 30_000 });
  await expect(note).toContainText('The first is 2 × 2 and the second is 4 × 4.');
  await expect(page.locator('#v-tool')).not.toContainText(/\d%/); // nothing was measured
  await expect(page.locator('#v-tool [role="tab"]')).toHaveCount(0);
  await expect(page.locator('#b-act')).toBeDisabled();
  // In the narrow window the link wraps onto a second line, so the middle of its box is not on it: press it by key.
  await page.locator('#v-tool [data-fi="scale"]').press('Enter');
  await page.getByRole('tab', { name: 'Difference' }).click();
  await expect(page.locator('#v-tool')).toContainText('No change found with this setting. Both pictures are 2 × 2.', { timeout: 30_000 });
  await expect(page.getByRole('slider', { name: 'Ignore small color changes' })).toBeVisible();
  await page.getByRole('tab', { name: 'Overlay' }).click();
  const fade = page.getByRole('slider', { name: 'How much of the second picture shows' });
  await fade.fill('25');
  await expect(page.locator('#v-tool .rng output')).toHaveText('25%');
  await expect(page.locator('#v-tool .fi-ov > div')).toHaveCSS('opacity', '0.25');
  await page.getByRole('tab', { name: 'Difference' }).click();
  await expect(page.locator('#v-tool img[alt="Difference map"]')).toBeVisible();
  await page.locator('#b-act').click();
  await expect.poll(async () => (await saved(page)).length).toBe(1);
  const [file] = await saved(page);
  expect(file.name).toBe('before-vs-after-difference.png');
  expect(pngSize(file.bytes)).toEqual([2, 2]);
  await few(page);
  expect(problems).toEqual([]);
});

test('Image ↔ data URI: the real route encodes a PNG, Copy and Save .txt hold that text; pasted text that is no image is refused and stays to be mended, then saves the same PNG', async ({ page }) => {
  const source = solid(2, 2, [102, 51, 153]), uri = `data:image/png;base64,${source.toString('base64')}`;
  const problems = await start(page, 'image_data_uri');
  await pick(page, '#v-tool [data-fi="pick"]', image('pixel.png', source));
  await expect(page.locator('#v-tool .fi-uri')).toHaveValue(uri, { timeout: 30_000 });
  await expect(page.locator('#v-tool .fi-fbar')).toContainText(`image/png · ${source.length} bytes → ${uri.length} characters of text.`);
  await page.locator('#abar .btn', { hasText: 'Copy text' }).click();
  await expect.poll(() => calls(page, 'result_copy_text')).toEqual([{ text: uri }]);
  await page.locator('#abar .btn', { hasText: 'Save .txt' }).click();
  await expect.poll(async () => (await saved(page)).map(f => [f.name, f.bytes.toString()])).toEqual([['pixel-data-uri.txt', uri]]);
  await few(page);

  await page.locator('#v-tool select[data-fk="dir"]').selectOption('decode');
  const field = page.locator('#fi-uri'), save = page.locator('#abar .btn', { hasText: 'Save image' });
  await field.fill('data:image/png;base64,aGVsbG8='); // well formed, but the bytes are not a PNG
  await expect(save).toBeEnabled();
  const refused = page.waitForResponse(r => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/data-uri-images');
  await save.click();
  expect((await refused).status()).toBe(422);
  // As 1.0.190: the box is marked and the reason is under it (ui-tests/gaps-images.spec.mjs has the whole of it).
  await expect(field).toHaveAttribute('aria-invalid', 'true');
  await expect(page.locator('#v-tool .fi-chk')).toHaveText('The file contents do not match its image type.');
  await expect(field).toHaveValue('data:image/png;base64,aGVsbG8=');
  await expect(save).toBeEnabled();
  expect(await saved(page)).toHaveLength(1); // nothing new was saved
  await field.fill(uri);
  await save.click();
  await expect.poll(async () => (await saved(page)).length, { timeout: 30_000 }).toBe(2);
  const decoded = (await saved(page))[1];
  expect(decoded.name).toBe('decoded-image.png');
  expect(decoded.bytes.equals(source)).toBe(true);
  await expect(page.locator('#status')).toContainText('decoded-image.png');
  await expect(page.locator('#v-tool .errline')).toHaveCount(0);
  await few(page);
  expect(problems.filter(p => !/422/.test(p))).toEqual([]);
});

// The entries of a ZIP (stored or deflated), from its local headers.
function unzip(buf) {
  const out = new Map(); let i = 0;
  while (i + 30 <= buf.length && buf.readUInt32LE(i) === 0x04034b50) {
    const method = buf.readUInt16LE(i + 8), size = buf.readUInt32LE(i + 18), n = buf.readUInt16LE(i + 26), from = i + 30 + n + buf.readUInt16LE(i + 28), data = buf.subarray(from, from + size);
    out.set(buf.toString('utf8', i + 30, i + 30 + n), method === 8 ? inflateRawSync(data) : data); i = from + size;
  }
  return out;
}

test('App & web icons: no platform is refused before any request; all three make one ZIP with every size, each a real picture of that size', async ({ page }) => {
  const sent = []; page.on('request', r => { if (new URL(r.url()).pathname === '/api/icon-packs') sent.push(r.postData() || ''); });
  const problems = await start(page, 'image_icon_pack');
  await pick(page, '#v-tool [data-fi="pick"]', image('test-icon.png', solid(16, 8, [102, 51, 153])));
  await page.locator('#v-tool [data-fk="web"]').click(); // Web is on to begin with: now none is
  await page.locator('#b-act').click();
  await expect(page.locator('#v-tool .errline')).toContainText('Choose at least one platform.');
  expect(sent).toEqual([]);
  for (const k of ['web', 'windows', 'macos']) await page.locator(`#v-tool [data-fk="${k}"]`).click();
  await page.locator('#v-tool select[data-fk="fit"]').selectOption('crop');
  await page.locator('#b-act').click();
  await expect.poll(async () => (await saved(page)).length, { timeout: 30_000 }).toBe(1);
  expect(sent).toHaveLength(1);
  expect(sent[0]).toContain('name="platforms"\r\n\r\nweb,windows,macos\r\n');
  expect(sent[0]).toContain('name="fit"\r\n\r\ncrop\r\n');
  await expect(page.locator('#v-tool .rnote')).toContainText('Enlarged sizes (edges may look soft): 16,24,32,48,64,128,180,192,256,512,1024');
  const [zip] = await saved(page);
  expect(zip.name).toBe('test-icon-icons.zip');
  const entries = unzip(zip.bytes);
  const sizes = { 'web/favicon-16x16.png': 16, 'web/favicon-32x32.png': 32, 'web/android-chrome-192x192.png': 192, 'web/android-chrome-512x512.png': 512, 'web/apple-touch-icon.png': 180,
    'macos/icon.iconset/icon_16x16.png': 16, 'macos/icon.iconset/icon_16x16@2x.png': 32, 'macos/icon.iconset/icon_32x32.png': 32, 'macos/icon.iconset/icon_32x32@2x.png': 64,
    'macos/icon.iconset/icon_128x128.png': 128, 'macos/icon.iconset/icon_128x128@2x.png': 256, 'macos/icon.iconset/icon_256x256.png': 256, 'macos/icon.iconset/icon_256x256@2x.png': 512,
    'macos/icon.iconset/icon_512x512.png': 512, 'macos/icon.iconset/icon_512x512@2x.png': 1024 };
  expect([...entries.keys()].sort()).toEqual([...Object.keys(sizes), 'web/favicon.ico', 'windows/app.ico', 'macos/icon.icns'].sort());
  for (const [name, size] of Object.entries(sizes)) expect(pngSize(entries.get(name)), name).toEqual([size, size]);
  for (const name of ['web/favicon.ico', 'windows/app.ico']) expect([...entries.get(name).subarray(0, 4)], name).toEqual([0, 0, 1, 0]);
  expect(entries.get('macos/icon.icns').subarray(0, 4).toString()).toBe('icns');
  await expect(page.locator('#status')).toContainText('test-icon-icons.zip');
  await few(page);
  expect(problems).toEqual([]);
});

async function folder(files) {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'officekit-imgp-'))), src = join(dir, 'Photos');
  await mkdir(src);
  for (const [name, data] of Object.entries(files)) await writeFile(join(src, name), data);
  return { dir, src };
}

test('Convert images: a JPEG is saved as WebP in a new folder, a file that is no picture is named with the reason, and the originals are as they were', async ({ page, request }) => {
  const original = await readFile(DANDELION);
  const { dir, src } = await folder({ 'dandelion.jpg': original, 'broken.png': 'definitely not a png' });
  try {
    const problems = await start(page, 'image_converter', await select(request, [src]));
    await page.locator('#v-tool [data-fi="files"]').first().click();
    await expect(page.locator('#v-tool .fi-pi')).toHaveText(['broken.png', 'dandelion.jpg'], { timeout: 30_000 });
    await expect(page.locator('#v-tool .fi-step')).toHaveCount(1); // the old name opens on its one step
    await page.locator('#v-tool select[data-fk="s:0:format"]').selectOption('webp');
    await expect(page.locator('#b-act')).toHaveText(/Save 2 photos/);
    await few(page);
    await page.locator('#b-act').click();
    await expect(page.locator('#status')).toContainText('Saved 1 photo', { timeout: 60_000 });
    await expect(page.locator('#status')).toContainText('in “Photos (edited)”. Originals unchanged.');
    await expect(page.locator('#status')).toContainText('1 photo couldn’t be processed: broken.png (The image file is invalid or cannot be decoded.)');
    const out = join(dir, 'Photos (edited)');
    expect(await readdir(out)).toEqual(['dandelion.webp']);
    const webp = await readFile(join(out, 'dandelion.webp'));
    expect(webp.subarray(0, 4).toString()).toBe('RIFF');
    expect(webp.subarray(8, 12).toString()).toBe('WEBP');
    expect((await readdir(src)).sort()).toEqual(['broken.png', 'dandelion.jpg']);
    expect((await readFile(join(src, 'dandelion.jpg'))).equals(original)).toBe(true);
    expect(problems).toEqual([]);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('Remove location: a photo that holds a camera and a place is saved without them, and the original still has them', async ({ page, request }) => {
  const original = withExif(await readFile(DANDELION));
  expect(hasExif(original)).toBe(true);
  const { dir, src } = await folder({ 'dandelion.jpg': original });
  try {
    const problems = await start(page, 'image_exif_strip', await select(request, [src]));
    await page.locator('#v-tool [data-fi="files"]').first().click();
    await expect(page.locator('#fi-prevbox .fi-frow')).toContainText(['Location', 'Camera'], { timeout: 30_000 });
    await expect(page.locator('#fi-prevbox')).not.toContainText('12.5'); // where it was taken is not written out
    await page.locator('#b-act').click();
    await expect(page.locator('#status')).toContainText('Saved 1 photo', { timeout: 60_000 });
    await expect.poll(async () => { const said = await page.locator('#fi-prevbox .fi-frow em').allTextContents(); return said.length >= 2 && said.every(s => s === 'Removed'); }).toBe(true);
    const [folderName] = (await readdir(dir)).filter(n => n !== 'Photos');
    const clean = await readFile(join(dir, folderName, 'dandelion.jpg'));
    expect([...clean.subarray(0, 3)]).toEqual([0xff, 0xd8, 0xff]);
    expect(hasExif(clean)).toBe(false);
    expect(clean.includes(Buffer.from('Apple'))).toBe(false);
    expect((await readFile(join(src, 'dandelion.jpg'))).equals(original)).toBe(true);
    await few(page);
    expect(problems).toEqual([]);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('Collage & contact sheet: the last picture dragged to the front leads the list, and the one page saves a collage, a PDF or a ZIP of PNG pages', async ({ page }) => {
  const problems = await start(page, 'image_collage_sheet');
  await pick(page, '#v-tool [data-fi="add"]', [1, 2, 3, 4].map(n => image(`p${n}.png`, noisy(120, 80, n))));
  const rows = page.locator('#v-tool .fi-clist .frow');
  await expect(rows.locator('.fn b')).toHaveText(['p1.png', 'p2.png', 'p3.png', 'p4.png']);
  await expect(page.locator('#fi-pvb img')).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('#b-act')).toHaveText(/Save collage/);
  await few(page);
  await rows.nth(3).dragTo(rows.nth(0));
  await expect(rows.locator('.fn b')).toHaveText(['p4.png', 'p1.png', 'p2.png', 'p3.png']);
  await expect(page.locator('#fi-pvb img')).toBeVisible({ timeout: 30_000 });
  const size = (await page.locator('#fi-read').textContent()).match(/(\d+) × (\d+) px/).slice(1).map(Number);
  await page.locator('#b-act').click();
  await expect.poll(async () => (await saved(page)).map(f => f.name), { timeout: 30_000 }).toEqual(['collage.png']);
  expect(pngSize((await saved(page))[0].bytes)).toEqual(size);
  await page.locator('#v-tool [data-fk="mode"][data-v="pages"]').click();
  await expect(rows).toHaveCount(4);
  await expect(page.locator('#fi-read')).toContainText('1 page');
  await expect(page.locator('#b-act')).toHaveText(/Save PDF/);
  await page.locator('#v-tool select[data-fk="p:format"]').selectOption('png-zip');
  await expect(page.locator('#b-act')).toHaveText(/Save ZIP/);
  await few(page);
  await page.locator('#b-act').click();
  await expect.poll(async () => (await saved(page)).length, { timeout: 30_000 }).toBe(2);
  const zip = (await saved(page))[1];
  expect(zip.name).toMatch(/\.zip$/);
  const pages = [...unzip(zip.bytes).entries()];
  expect(pages).toHaveLength(1);
  expect([...pages[0][1].subarray(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47]);
  expect(problems).toEqual([]);
});

test('File inspector: a photo gets a Photo card that keeps the place hidden until Show and hides it again; a text file beside it gets no card and no photo read', async ({ page, request }) => {
  const { dir, src } = await folder({ 'dandelion.jpg': withExif(await readFile(DANDELION)), 'note.txt': 'hello' });
  try {
    const reads = []; // one entry per photo-details job
    page.on('request', r => { if (r.method() === 'POST' && /"kind":\s*"photo-details"/.test(r.postData() || '')) reads.push(JSON.parse(r.postData()).options.include_location); });
    const problems = await start(page, ['file_inspector', 'image_exif_strip'], await select(request, [src]));
    await page.locator('#v-tool [data-mfpick="files"]').click();
    const rows = page.locator('#v-tool .mf-li'), card = page.locator('#ft-photo');
    await expect(rows.locator('b')).toHaveText(['dandelion.jpg', 'note.txt'], { timeout: 30_000 });
    await expect(card).toContainText('Apple', { timeout: 30_000 });
    await expect(card).toContainText('Taken');
    await expect(card).toContainText(/\d+ × \d+/);
    await expect(card).toContainText('Hidden');
    expect(await page.evaluate(() => document.body.innerText.includes('12.5'))).toBe(false);
    await card.locator('[data-mfloc="show"]').click();
    await expect(card).toContainText('12.50000, 77.00000');
    await card.locator('[data-mfloc="hide"]').click();
    await expect(card).toContainText('Hidden');
    await expect(card).not.toContainText('12.50000');
    expect(reads).toEqual([false, true]);
    await few(page);
    // The text file: its details show, with no Photo card, and nothing asked for photo details.
    await rows.nth(1).click();
    await expect(rows.nth(1)).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#v-tool')).toContainText('note.txt');
    await expect(card).toHaveCount(0);
    expect(reads).toHaveLength(2);
    await rows.nth(0).click();
    await expect(card).toContainText('Apple');
    await page.locator('#v-tool [data-mfclean]').click();
    await expect(page.locator('#v-tool .fi-step[data-step="strip"]')).toHaveCount(1);
    await expect(page.locator('#v-tool .fi-step')).toHaveCount(1);
    await expect(page.locator('#v-tool .fi-pi')).toContainText(['dandelion.jpg']);
    expect(problems).toEqual([]);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

// Image to text with the reader stood in for (Apple Vision is not the same on every machine): what the page does with its answers.
const LINES = ['Invoice 2041', 'Due 15 January', 'Total 1,250.00'].map((text, i) => ({ text, x: 40, y: 40 + i * 80, width: 300, height: 40 }));
const READ = { text: LINES.map(l => l.text).join('\n'), lines: LINES, width: 800, height: 600, language: 'en', engine: 'vision' };
const SAID = '3 lines · English · read on this Mac with Apple Vision';
// answer(n) → { status, body } for the n-th read, or a promise of one. Call it after start(): the last route added wins.
async function reader(page, answer) {
  const asked = [];
  await page.route('**/api/image-texts', async route => {
    asked.push(route.request().postDataBuffer()?.length || 0);
    const { status = 200, body = READ } = await answer(asked.length);
    await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  });
  return asked;
}
const transfer = (page, kind, name) => page.evaluate(([b64, kind, name]) => {
  const dt = new DataTransfer(); dt.items.add(new File([Uint8Array.from(atob(b64), c => c.charCodeAt(0))], name, { type: 'image/png' }));
  if (kind === 'paste') document.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  else document.querySelector('#v-tool [data-drop]').dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
}, [solid(8, 8, [255, 255, 255]).toString('base64'), kind, name]);

test('Image to text: a pasted image with no name is read once, the text can be mended before Copy, and the .txt is named after it; a cancelled save says so', async ({ page }) => {
  await page.addInitScript(() => { window.__saveStates = ['saved', 'cancelled']; });
  await start(page, 'image_text');
  const asked = await reader(page, () => ({}));
  await transfer(page, 'paste', '');
  const text = page.locator('#fi-ocrt');
  await expect(text).toHaveValue(READ.text);
  await expect(text).toBeEditable();
  await expect(page.locator('#status')).toHaveText(SAID);
  expect(asked).toHaveLength(1);
  await text.fill('Invoice 2041 (edited)');
  await page.locator('#b-act').click();
  await expect.poll(() => calls(page, 'result_copy_text')).toEqual([{ text: 'Invoice 2041 (edited)' }]);
  await page.locator('#b-dl').click();
  await expect.poll(async () => (await saved(page)).map(f => [f.name, f.bytes.toString()])).toEqual([['pasted-image-text.txt', 'Invoice 2041 (edited)']]);
  await expect(page.locator('#status')).toContainText('Saved pasted-image-text.txt.');
  await page.locator('#b-dl').click();
  await expect(page.locator('#status')).toHaveText('Save cancelled.');
  await few(page);
});

test('Image to text: a dropped image is read once; an image the reader cannot read, and one with no text, each say so with Copy and Download off', async ({ page }) => {
  const answers = [{}, { status: 422, body: { detail: 'This image could not be read.', code: 'INVALID_IMAGE' } }, { body: { ...READ, text: '', lines: [], language: null } }];
  await start(page, 'image_text');
  const asked = await reader(page, n => answers[n - 1]);
  await transfer(page, 'drop', 'dropped.png');
  await expect(page.locator('#fi-ocrt')).toHaveValue(READ.text);
  await expect(page.locator('#status')).toHaveText(SAID);
  expect(asked).toHaveLength(1);
  await pick(page, '#v-tool [data-fi="pick"]', image('broken.png', solid(8, 8, [0, 0, 0])));
  await expect(page.locator('#v-tool .errline')).toContainText('This image could not be read.');
  await expect(page.locator('#status')).toHaveText('This image could not be read.');
  await expect(page.locator('#b-act')).toBeDisabled();
  await expect(page.locator('#b-dl')).toBeDisabled();
  await pick(page, '#v-tool [data-fi="pick"]', image('blank.png', solid(8, 8, [0, 0, 0])));
  await expect(page.locator('#status')).toHaveText('No text found in this image.');
  await expect(page.locator('#b-act')).toBeDisabled();
  await expect(page.locator('#b-dl')).toBeDisabled();
  expect(asked).toHaveLength(3);
});

test('Image to text: a slow read of an earlier image never replaces the text of the one chosen after it, here or on coming back; and it says nothing on another page', async ({ page }) => {
  let release; const held = new Promise(resolve => { release = resolve; });
  const second = { ...READ, text: 'Receipt 77', lines: [{ text: 'Receipt 77', x: 10, y: 10, width: 200, height: 30 }] };
  await start(page, ['image_text', 'image_data_uri']);
  const asked = await reader(page, async n => { if (n === 1) { await held; return {}; } return { body: second }; });
  await pick(page, '#v-tool [data-fi="pick"]', image('first.png', solid(8, 8, [0, 0, 0])));
  await expect(page.locator('#status')).toHaveText('Reading text…');
  await expect.poll(() => asked.length).toBe(1);
  // After 300 ms of reading the progress card is up and the image card steps back (wkPlace in ui/look/work.js), so
  // "Change image" cannot be pressed until the read ends. The spec used to press it, which only worked on a Mac
  // fast enough to get there in under 300 ms: on the CI runner it waited 90 s (run 51770131593). A paste is taken
  // at any moment of a read, so the next image comes that way, with the progress card already showing.
  await expect(page.locator('#v-tool .wk')).toBeVisible();
  await expect.poll(() => page.locator('#v-tool [data-fi="pick"]').evaluate(link => !!link.closest('[inert]'))).toBe(true);
  await transfer(page, 'paste', 'second.png');
  await expect(page.locator('#fi-ocrt')).toHaveValue('Receipt 77');
  // Leave, and let the first read finish while another page is open.
  await goTool(page, 'image_data_uri');
  await expect(page.locator('#v-tool select[data-fk="dir"]')).toBeVisible();
  const before = await page.locator('#status').textContent();
  const late = page.waitForResponse(r => new URL(r.url()).pathname === '/api/image-texts');
  release();
  await (await late).finished();
  await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
  await expect(page.locator('#status')).toHaveText(before);
  await expect(page.locator('#win')).not.toContainText('Apple Vision');
  await goTool(page, 'image_text');
  await expect(page.locator('#fi-ocrt')).toHaveValue('Receipt 77');
  await expect(page.locator('#v-tool')).toContainText('second.png');
  expect(asked).toHaveLength(2);
});
