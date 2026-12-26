import { goTool } from './go-tool.mjs';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readdir, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { openApp, rec, serveCatalogue } from './catalogue-real.mjs';
import { getPythonCandidates } from '../scripts/run-python-tests.mjs';

// The image pages against the real local API (plan 2026-12-20-redesign-phase-d4-images-media, Task D4-4): small images
// made with Pillow here are resized, converted to JPEG and compressed through the batch (a native file selection, as in
// the packaged app), a QR code is drawn by the developer route, and Image to text reads a generated image with text.
const API = `http://127.0.0.1:${process.env.OFFICEKIT_UI_TEST_API_PORT || '19873'}`;
const AUTH = { authorization: `Bearer ${process.env.OFFICEKIT_UI_TEST_TOKEN}` };
const GRANT = { ...AUTH, 'x-officekit-native-grant': process.env.OFFICEKIT_UI_TEST_NATIVE_GRANT_TOKEN };
// The Python the test API itself runs on (scripts/ui-test-api-server.mjs): the repository's .venv when there is one,
// else python3. CI installs the requirements with setup-python and has no .venv, so a fixed .venv path failed there
// with ENOENT (run 51770131593).
const PY = getPythonCandidates()[0];

// Writes images with Pillow: [name, width, height, text?]. Paths go as argv, never through a shell.
function makeImages(dir, list) {
  const code = `import json,sys
from PIL import Image, ImageDraw, ImageFont
d=sys.argv[1]
for name,w,h,text in json.loads(sys.argv[2]):
    im=Image.new('RGB',(w,h),'white')
    dr=ImageDraw.Draw(im)
    if text:
        f=ImageFont.truetype('/System/Library/Fonts/Helvetica.ttc',72)
        dr.text((40,60),text,fill='black',font=f)
    else:
        for x in range(0,w,8): dr.line([(x,0),(x,h)],fill=((x*7)%256,(x*3)%256,(x*5)%256),width=4)
    im.save(d+'/'+name)
`;
  execFileSync(PY, ['-c', code, dir, JSON.stringify(list)]);
}
const size = (path) => JSON.parse(execFileSync(PY, ['-c', 'import sys,json;from PIL import Image;im=Image.open(sys.argv[1]);print(json.dumps([im.format,im.width,im.height]))', path]).toString());

async function select(request, paths) {
  const r = await request.post(`${API}/api/file-selections`, { headers: GRANT, data: { paths, access: 'read' } });
  expect(r.status()).toBe(201);
  return (await r.json()).id;
}
async function start(page, tools, selection = null) {
  await page.addInitScript(id => {
    window.__calls = [];
    window.__TAURI__ = {
      core: { invoke: async (cmd, args) => {
        window.__calls.push({ command: cmd, args: args ?? null });
        if (cmd === 'license_state') return 'active';
        if (cmd === 'license_status') return { device_slots_used: 1, device_slots_allowed: 3 };
        if (cmd === 'file_selection_open') return { id, displayNames: [], access: 'read' };
        if (cmd === 'file_intake_pending') return [];
        if (cmd === 'result_save') return { state: 'saved', name: args.suggestedName };
        if (cmd === 'result_copy_text') return null;
        return null;
      } },
      event: { listen: async () => () => {} },
    };
  }, selection);
  await serveCatalogue(page, { tools });
  const problems = await openApp(page);
  return problems;
}
const open = async (page, id) => {
  await goTool(page, id);
  await expect(page.locator('#v-tool')).toBeVisible();
};

test.setTimeout(90_000);

test('the batch resizes two PNGs, converts them to JPEG and compresses them into a new folder next to the originals', async ({ page, request }) => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'officekit-img-')));
  try {
    const src = join(dir, 'photos');
    execFileSync(PY, ['-c', 'import os,sys;os.mkdir(sys.argv[1])', src]);
    makeImages(src, [['wide.png', 1200, 600, ''], ['tall.png', 400, 900, '']]);
    const selection = await select(request, [src]);
    const problems = await start(page, [rec('image_batch', 'Resize, convert & compress', 'Images')], selection);
    await open(page, 'image_batch');
    await page.locator('#v-tool [data-fi="files"]').first().click();
    await expect(page.locator('#v-tool .fi-pi')).toHaveText(['tall.png', 'wide.png']);
    // Resize to 800 px, JPEG, quality 70 (Smaller for email, then edited): the preview and estimate are the engine's.
    await page.locator('#v-tool select[data-fk="s:0:max_edge"]').selectOption('800');
    await page.locator('#v-tool select[data-fk="s:2:quality"]').selectOption('70');
    await expect(page.locator('#fi-prevbox figcaption').nth(1)).toContainText('After · 356 × 800', { timeout: 30_000 });
    await expect(page.locator('#status')).toContainText('→ about', { timeout: 30_000 });
    await page.locator('#b-act').click();
    await expect(page.locator('#status')).toContainText('Saved 2 photos', { timeout: 60_000 });
    await expect(page.locator('#status')).toContainText('in “photos (smaller)”. Originals unchanged.');
    const out = join(dir, 'photos (smaller)');
    expect((await readdir(out)).sort()).toEqual(['tall.jpg', 'wide.jpg']);
    expect((await readdir(src)).sort()).toEqual(['tall.png', 'wide.png']);
    expect(size(join(out, 'wide.jpg'))).toEqual(['JPEG', 800, 400]);
    expect(size(join(out, 'tall.jpg'))).toEqual(['JPEG', 356, 800]);
    expect(problems).toEqual([]);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('QR code draws a real code from the developer route and saves qr-code.png', async ({ page }) => {
  const problems = await start(page, [rec('qr_generator', 'QR code', 'Images')]);
  await open(page, 'qr_generator');
  await page.locator('#v-tool [data-fk="url"]').fill('https://example.com/officekit');
  await expect(page.locator('#fi-qrv img')).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('#fi-qrv')).toContainText('512 × 512 px · error correction M');
  await page.locator('#b-act').click();
  const saved = await page.evaluate(() => window.__calls.find(c => c.command === 'result_save').args);
  expect(saved.suggestedName).toBe('qr-code.png');
  expect(Buffer.from(saved.base64Data, 'base64').subarray(1, 4).toString()).toBe('PNG');
  expect(problems).toEqual([]);
});

test('Image to text reads a generated image with text on this Mac', async ({ page }) => {
  // Apple Vision reads the text, and only macOS has it; the Linux container cannot run this check.
  test.skip(!!process.env.OFFICEKIT_UI_CONTAINER, 'Image to text needs Apple Vision, which only a Mac has');
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'officekit-ocr-')));
  try {
    makeImages(dir, [['note.png', 1100, 220, 'Invoice 4521 paid']]);
    const problems = await start(page, [rec('image_text', 'Image to text', 'Images')]);
    await open(page, 'image_text');
    const fc = page.waitForEvent('filechooser');
    await page.locator('#v-tool [data-fi="pick"]').first().click();
    await (await fc).setFiles(join(dir, 'note.png'));
    await expect(page.locator('#fi-ocrt')).toHaveValue(/Invoice 4521 paid/i, { timeout: 60_000 });
    await expect(page.locator('#status')).toContainText('1 line');
    await page.locator('#b-act').click();
    const copied = await page.evaluate(() => window.__calls.find(c => c.command === 'result_copy_text').args.text);
    expect(copied).toMatch(/Invoice 4521 paid/i);
    expect(problems).toEqual([]);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
