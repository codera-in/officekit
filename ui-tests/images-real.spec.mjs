import { goTool } from './go-tool.mjs';
import { expect, test } from '@playwright/test';
import { buttonCount, openApp, rec, serveCatalogue } from './catalogue-real.mjs';

// Image pages on a stubbed API (plan 2026-12-20-redesign-phase-d4-images-media, Tasks D4-2 and D4-3): pages open empty,
// photos come through the native selection and file jobs (Resize, convert & compress) or the picker (Image tools), the
// 1.0.190 bounds and messages hold, and Save goes through the native save panel with Show in Finder after it.
const TOOLS = [['image_batch', 'Resize, convert & compress'], ['image_resize', 'Resize Images'], ['image_exif_strip', 'Strip EXIF & GPS Metadata'],
  ['image_collage_sheet', 'Collage & contact sheet'], ['image_text', 'Image to text'], ['qr_generator', 'QR code'], ['image_icon_pack', 'App & web icons'],
  ['image_data_uri', 'Image ↔ Data URI'], ['image_compare', 'Compare Images'], ['image_exif_view', 'EXIF Viewer'], ['image_palette', 'Dominant Colors'], ['image_converter', 'Convert Images']].map(([id, n]) => rec(id, n, 'Images'));
const PNG1 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const png = name => ({ name, mimeType: 'image/png', buffer: Buffer.from(PNG1, 'base64') });
const photo = (i, name = `p${i}.jpg`) => ({ id: `f${i}`, name, size_bytes: 1e6 * (i + 1) });

async function start(page, { tools, lic = 'active', native = true, routes = {}, files = [photo(0), photo(1)], jobs = {} } = {}) {
  await page.addInitScript(([lic, native]) => {
    Object.assign(window, { __lic: lic, __calls: [] });
    const exempt = new Set(['license_state', 'license_status', 'result_copy_text', 'result_save', 'result_reveal', 'current_wifi_name']);
    const invoke = async (cmd, args) => {
      window.__calls.push({ command: cmd, args: args === undefined ? null : JSON.parse(JSON.stringify(args)) });
      if (cmd === 'license_state') return window.__lic;
      if (cmd === 'license_status') return { device_slots_used: 1, device_slots_allowed: 3 };
      if (!exempt.has(cmd) && window.__lic !== 'active') throw 'license_required';
      if (cmd === 'result_save') return { state: 'saved', name: args.suggestedName };
      if (cmd === 'file_selection_open') return { id: 'sel1', displayNames: [], access: 'read' };
      if (cmd === 'file_output_choose') return { id: 'grant1', displayName: 'Picked folder' };
      if (cmd === 'file_intake_pending') return [];
      if (cmd === 'current_wifi_name') return 'Studio-5G';
      return null;
    };
    window.__TAURI__ = native ? { core: { invoke }, event: { listen: async () => () => {} } } : undefined;
  }, [lic, native]);
  await serveCatalogue(page, { tools: TOOLS.filter(t => tools.includes(t.id)) });
  const posts = [];
  await page.route('**/api/file-selections/sel1**', route => {
    if (route.request().method() === 'DELETE') return route.fulfill({ status: 204 });
    return route.fulfill({ json: { id: 'sel1', files, offset: 0, hasMore: false } });
  });
  let n = 0;
  const kinds = {};
  await page.route('**/api/file-jobs**', async route => {
    const req = route.request(), url = new URL(req.url());
    if (req.method() === 'POST' && url.pathname === '/api/file-jobs') {
      const body = JSON.parse(req.postData()); const id = `j${++n}`; kinds[id] = body.kind; posts.push({ path: '/api/file-jobs', body });
      return route.fulfill({ status: 202, json: { id, state: 'queued', progress: 0, total: 1 } });
    }
    const id = url.pathname.split('/')[3];
    if (url.pathname.endsWith('/cancellations')) return route.fulfill({ status: 202, json: {} });
    const answer = jobs[kinds[id]];
    if (url.pathname.endsWith('/results')) return route.fulfill({ json: typeof answer === 'function' ? answer() : answer });
    if (answer === 'fail') return route.fulfill({ json: { id, state: 'failed', error: 'The photos could not be processed.', progress: 0, total: 2 } });
    return route.fulfill({ json: { id, state: 'ready', progress: 2, total: 2 } });
  });
  for (const [path, answer] of Object.entries(routes)) {
    await page.route(`**${path}`, async route => {
      const req = route.request();
      posts.push({ path, body: req.postData() || '' });
      const a = typeof answer === 'function' ? await answer(req) : answer;
      if (a === 'down') return route.abort();
      return route.fulfill(a);
    });
  }
  const problems = await openApp(page);
  return { posts, problems };
}
const open = async (page, id) => {
  await goTool(page, id);
  await expect(page.locator('#v-tool')).toBeVisible();
};
const calls = (page, cmd) => page.evaluate(c => window.__calls.filter(x => x.command === c).map(x => x.args), cmd);
const pick = async (page, selector, files) => {
  const fc = page.waitForEvent('filechooser');
  await page.locator(selector).first().click();
  await (await fc).setFiles(files);
};
const PREVIEW = { before: { width: 4000, height: 3000, size_bytes: 1e6, data_uri: `data:image/png;base64,${PNG1}` }, after: { width: 1600, height: 1200, size_bytes: 300 * 1000, data_uri: `data:image/png;base64,${PNG1}` } };

test('Resize, convert & compress opens empty, reads photos from the native selection and saves them with 1.0.190’s steps', async ({ page }) => {
  const { posts, problems } = await start(page, { tools: ['image_batch'], jobs: {
    'image-preview': PREVIEW, 'image-estimate': { estimated_bytes: 600 * 1000 },
    'image-batch': { count: 2, total_in_bytes: 3 * 1e6, size_bytes: 700 * 1000, displayName: 'Photos (smaller)', skipped: [] } } });
  await open(page, 'image_batch');
  await expect(page.locator('#v-tool .fi-pi')).toHaveCount(0);
  await expect(page.locator('#status')).toHaveText('Choose photos to begin');
  await expect(page.locator('#b-act')).toBeDisabled();
  await expect(page.locator('#ib-presets [aria-pressed="true"]')).toHaveText('Smaller for email');
  await expect(page.locator('#v-tool .fi-step')).toHaveCount(4);
  await page.locator('#v-tool [data-fi="files"]').first().click();
  await expect(page.locator('#v-tool .fi-pi')).toHaveText(['p0.jpg', 'p1.jpg']);
  await expect(page.locator('#fi-prevbox img')).toHaveCount(2);
  await expect(page.locator('#fi-prevbox figcaption').nth(1)).toHaveText('After · 1600 × 1200 · 300 KB');
  await expect(page.locator('#status')).toContainText('3.0 MB → about 600 KB · saved to a new folder next to the originals');
  expect(await calls(page, 'file_selection_open')).toEqual([{ mode: 'files', access: 'read' }]);
  const preview = posts.find(p => p.body.kind === 'image-preview').body;
  expect(preview).toEqual({ kind: 'image-preview', selectionIds: ['sel1'], options: { file_id: 'f0', steps: [{ type: 'resize', max_edge: 1600 }, { type: 'format', format: 'jpeg' }, { type: 'compress', quality: 80 }, { type: 'strip' }] } });
  // Change… picks the output folder (an output grant) before saving.
  await page.locator('#status [data-fi="change"]').click();
  await expect(page.locator('#status')).toContainText('saved to “Picked folder”');
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  await expect(page.locator('#b-act')).toHaveText(/Save 2 photos/);
  await page.locator('#b-act').click();
  await expect(page.locator('#status')).toHaveText('Saved 2 photos · 3.0 MB → 700 KB in “Photos (smaller)”. Originals unchanged.');
  const save = posts.find(p => p.body.kind === 'image-batch').body;
  expect(save.outputGrantId).toBe('grant1');
  expect(save.options.steps).toHaveLength(4);
  expect(problems).toEqual([]);
});

test('a changed step becomes My settings, steps can be added and removed, and Instagram is 1.0.190’s', async ({ page }) => {
  await page.addInitScript(() => localStorage.removeItem('officekit.image-batch.my-settings'));
  const { posts } = await start(page, { tools: ['image_batch'], jobs: { 'image-preview': PREVIEW, 'image-estimate': { estimated_bytes: 1 } } });
  await open(page, 'image_batch');
  await page.locator('#ib-presets [data-p="instagram"]').click();
  await expect(page.locator('#v-tool .fi-step')).toHaveCount(3);
  await page.locator('#v-tool select[data-fk="s:2:quality"]').selectOption('90');
  await expect(page.locator('#ib-presets [aria-pressed="true"]')).toHaveText('My settings');
  await page.locator('#v-tool select[data-fich="add"]').selectOption('grayscale');
  await expect(page.locator('#v-tool .fi-step')).toHaveCount(4);
  await page.locator('#v-tool [data-fi="rm"]').first().click();
  await expect(page.locator('#v-tool .fi-step[data-step="resize"]')).toHaveCount(0);
  expect(JSON.parse(await page.evaluate(() => localStorage.getItem('officekit.image-batch.my-settings')))).toEqual([{ type: 'format', format: 'jpeg' }, { type: 'compress', quality: 90 }, { type: 'grayscale' }]);
  await page.locator('#v-tool [data-fi="files"]').first().click();
  await expect.poll(() => posts.filter(p => p.body.kind === 'image-estimate').length).toBeGreaterThan(0);
  expect(posts.find(p => p.body.kind === 'image-estimate').body.options.steps).toEqual([{ type: 'format', format: 'jpeg' }, { type: 'compress', quality: 90 }, { type: 'grayscale' }]);
});

test('a selection with no photos is refused with 1.0.190’s message', async ({ page }) => {
  const files = [{ id: 'x', name: 'notes.txt', size_bytes: 10 }];
  await start(page, { tools: ['image_batch'], files });
  await open(page, 'image_batch');
  await page.locator('#v-tool [data-fi="files"]').first().click();
  await expect(page.locator('#status')).toHaveText('No photos found in that selection. Choose JPEG, PNG, WebP, HEIC, GIF, TIFF or BMP files.');
  await expect(page.locator('#b-act')).toBeDisabled();
  expect((await page.evaluate(() => window.__calls)).filter(c => c.command === 'file_selection_open')).toHaveLength(1);
});

test('more than 500 photos are refused', async ({ page }) => {
  await start(page, { tools: ['image_batch'], files: Array.from({ length: 501 }, (_, i) => photo(i)) });
  await open(page, 'image_batch');
  await page.locator('#v-tool [data-fi="files"]').first().click();
  await expect(page.locator('#status')).toHaveText('That is more than 500 photos. Choose a smaller batch.');
});

test('a save that fails says nothing was saved and keeps the photos', async ({ page }) => {
  await start(page, { tools: ['image_batch'], jobs: { 'image-preview': PREVIEW, 'image-estimate': { estimated_bytes: 1 }, 'image-batch': 'fail' } });
  await open(page, 'image_batch');
  await page.locator('#v-tool [data-fi="files"]').first().click();
  await expect(page.locator('#v-tool .fi-pi')).toHaveCount(2);
  await page.locator('#b-act').click();
  await expect(page.locator('#status')).toHaveText('The photos could not be processed. Nothing was saved.');
  await expect(page.locator('#v-tool .fi-pi')).toHaveCount(2);
});

test('an old tool name opens on its one step, and Strip EXIF opens on Remove location & camera info', async ({ page }) => {
  await start(page, { tools: ['image_resize', 'image_exif_strip'] });
  await open(page, 'image_resize');
  await expect(page.locator('#v-tool .fi-step')).toHaveCount(1);
  await expect(page.locator('#v-tool .fi-step[data-step="resize"]')).toHaveCount(1);
  await open(page, 'image_exif_strip');
  await expect(page.locator('#v-tool .fi-step')).toHaveCount(1);
  await expect(page.locator('#v-tool .fi-step[data-step="strip"]')).toContainText('GPS location, camera and phone details are left out of the copies');
});

test('outside the desktop app choosing photos says it needs the app', async ({ page }) => {
  await start(page, { tools: ['image_batch'], native: false });
  await open(page, 'image_batch');
  await page.locator('#v-tool [data-fi="files"]').first().click();
  await expect(page.locator('#status')).toHaveText('Choosing photos requires the OfficeKit desktop app. No files have been copied.');
});

test('a locked Mac asks to activate before choosing photos', async ({ page }) => {
  await start(page, { tools: ['image_batch'], lic: 'locked' });
  await open(page, 'image_batch');
  await expect(page.locator('#v-tool .freeline')).toContainText('is part of the full version');
  await page.locator('#v-tool [data-fi="files"]').first().click();
  await expect(page.locator('#v-activate')).toBeVisible();
  expect(await calls(page, 'file_selection_open')).toEqual([]);
});

test('a locked Mac asks to activate before an Image tool reads a chosen, dropped or pasted image (1.0.190 never sent it)', async ({ page }) => {
  const { posts } = await start(page, { tools: ['image_text', 'image_compare', 'image_data_uri', 'image_collage_sheet'], lic: 'locked', routes: {
    '/api/image-texts': { json: {} }, '/api/image-comparisons': { json: {} }, '/api/data-uris': { json: {} }, '/api/image-collages': { json: {} }, '/api/contact-sheets': { json: {} } } });
  for (const [id, sel] of [['image_text', '[data-fi="pick"]'], ['image_compare', '[data-fi="pick"]'], ['image_data_uri', '[data-fi="pick"]'], ['image_collage_sheet', '[data-fi="add"]']]) {
    await open(page, id);
    await page.locator(`#v-tool ${sel}`).first().click();
    await expect(page.locator('#v-activate')).toBeVisible();
    await expect(page.locator('#a-email')).toBeFocused(); // the page focuses this itself; Escape still leaves while it is empty
    await page.keyboard.press('Escape');
    await page.locator('.ni[data-nav="tools"]').click();
  }
  await open(page, 'image_text');
  await page.evaluate(b64 => {
    const bytes = Uint8Array.from(atob(b64), c => c.charCodeAt(0)), dt = new DataTransfer(); dt.items.add(new File([bytes], 'scan.png', { type: 'image/png' }));
    document.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true }));
    const zone = document.querySelector('#v-tool [data-drop]'); zone.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
  }, PNG1);
  await expect(page.locator('#v-activate')).toBeVisible();
  expect(posts).toEqual([]);
});

test('Image to text reads the image through /api/image-texts, Copy text copies it, and 503 says reading is unavailable', async ({ page }) => {
  let unavailable = false;
  const { posts, problems } = await start(page, { tools: ['image_text'], routes: { '/api/image-texts': () => unavailable ? { status: 503, json: { detail: 'off' } }
    : { json: { text: 'Quarterly review\nRevenue 1.24M', lines: [{ text: 'Quarterly review', x: 0, y: 0, width: 1, height: 1 }, { text: 'Revenue 1.24M', x: 0, y: 0, width: 1, height: 1 }], width: 1, height: 1, engine: 'vision', language: 'en' } } } });
  await open(page, 'image_text');
  await expect(page.locator('#v-tool #fi-ocrt')).toHaveCount(0);
  await expect(page.locator('#b-act')).toBeDisabled();
  await pick(page, '#v-tool [data-fi="pick"]', [png('scan.png')]);
  await expect(page.locator('#fi-ocrt')).toHaveValue('Quarterly review\nRevenue 1.24M');
  await expect(page.locator('#status')).toHaveText('2 lines · English · read on this Mac with Apple Vision');
  expect(posts.find(p => p.path === '/api/image-texts').body).toContain('filename="scan.png"');
  await page.locator('#b-act').click();
  expect(await calls(page, 'result_copy_text')).toEqual([{ text: 'Quarterly review\nRevenue 1.24M' }]);
  await page.locator('#b-dl').click();
  expect((await calls(page, 'result_save'))[0].suggestedName).toBe('scan-text.txt');
  await expect(page.locator('#status [data-fi="reveal"]')).toBeVisible();
  await page.locator('#status [data-fi="reveal"]').click();
  expect(await calls(page, 'result_reveal')).toHaveLength(1);
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  unavailable = true;
  await pick(page, '#v-tool [data-fi="pick"]', [png('other.png')]);
  await expect(page.locator('#v-tool .errline')).toContainText("Text reading isn't available on this Mac.");
  await expect(page.locator('#b-act')).toBeDisabled();
  expect(problems).toEqual([]);
});

test('a pasted image is read; text never reaches a toast', async ({ page }) => {
  await start(page, { tools: ['image_text'], routes: { '/api/image-texts': { json: { text: 'secret 1234', lines: [{ text: 'secret 1234', x: 0, y: 0, width: 1, height: 1 }], width: 1, height: 1, engine: 'rapidocr', language: null } } } });
  await open(page, 'image_text');
  await page.evaluate(b64 => {
    const bytes = Uint8Array.from(atob(b64), c => c.charCodeAt(0)); const dt = new DataTransfer(); dt.items.add(new File([bytes], 'image.png', { type: 'image/png' }));
    document.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true }));
  }, PNG1);
  await expect(page.locator('#fi-ocrt')).toHaveValue('secret 1234');
  await expect(page.locator('#status')).toHaveText('1 line · read on this Mac with the built-in OCR');
  await page.locator('#b-act').click();
  await expect(page.locator('#toast')).not.toContainText('secret');
});

test('Collage builds a live preview from the engine, saves collage.png and offers Show in Finder', async ({ page }) => {
  const PNG = { status: 200, headers: { 'content-type': 'image/png' }, body: Buffer.from(PNG1, 'base64') };
  const { posts, problems } = await start(page, { tools: ['image_collage_sheet'], routes: { '/api/image-collages': PNG, '/api/contact-sheets': { status: 200, headers: { 'content-type': 'application/pdf' }, body: '%PDF-1.4' } } });
  await open(page, 'image_collage_sheet');
  await expect(page.locator('#v-tool .fi-clist .frow')).toHaveCount(0);
  await expect(page.locator('#b-act')).toBeDisabled();
  await pick(page, '#v-tool [data-fi="add"]', [png('a.png')]);
  await expect(page.locator('#fi-cerr')).toHaveText('');
  await expect(page.locator('#b-act')).toBeDisabled();
  await pick(page, '#v-tool [data-fi="add"]', [png('b.png'), { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('x') }]);
  await expect(page.locator('#v-tool .fi-clist .frow')).toHaveCount(2);
  await expect(page.locator('#v-tool .errline')).toContainText('Choose a supported image file.');
  await expect(page.locator('#fi-read')).toHaveText('Saves at 2500 × 880 px');
  await expect(page.locator('#fi-pvb img')).toBeVisible();
  const prev = posts.find(p => p.path === '/api/image-collages').body;
  expect(prev).toContain('name="preview_max_edge"');
  expect(prev).toContain('"columns":2');
  await page.locator('#v-tool [data-fk="c:columns"]').fill('11');
  await page.locator('#v-tool [data-fk="c:columns"]').dispatchEvent('change');
  await expect(page.locator('#fi-cerr')).toContainText('Columns must be a whole number from 1 to 10.');
  await expect(page.locator('#b-act')).toBeDisabled();
  await page.locator('#v-tool [data-fk="c:columns"]').fill('1');
  await page.locator('#v-tool [data-fk="c:columns"]').dispatchEvent('change');
  await expect(page.locator('#fi-read')).toHaveText('Saves at 1280 × 1700 px');
  await expect(page.locator('#fi-pvb img')).toBeVisible();
  await page.locator('#b-act').click();
  await expect(page.locator('#status')).toContainText('Saved collage.png. Your originals are unchanged.');
  await expect(page.locator('#toast')).not.toHaveClass(/on/); // said once
  expect((await calls(page, 'result_save'))[0].suggestedName).toBe('collage.png');
  await expect(page.locator('#b-act')).toHaveText('Show in Finder');
  await page.locator('#b-act').click();
  expect(await calls(page, 'result_reveal')).toHaveLength(1);
  await page.locator('#v-tool [data-fk="mode"][data-v="pages"]').click();
  await expect(page.locator('#fi-read')).toHaveText('1 page · 24 per page');
  await expect(page.locator('#b-act')).toHaveText(/Save PDF/);
  await page.locator('#b-act').click();
  await expect.poll(async () => (await calls(page, 'result_save')).map(x => x.suggestedName)).toEqual(['collage.png', 'contact-sheet.pdf']);
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  expect(problems).toEqual([]);
});

test('QR code opens empty, draws the engine’s code as you type, saves qr-code.png, and forgets what was typed', async ({ page }) => {
  const { posts, problems } = await start(page, { tools: ['qr_generator', 'image_text'], lic: 'locked', routes: { '/api/developer/qr-codes': req => {
    const b = JSON.parse(req.postData());
    return { json: b.format === 'svg' ? { format: 'svg', data: '<svg viewBox="0 0 21 21"><path fill="#000" d="M0 0h1v1H0z"/></svg>' } : { format: 'png', data: PNG1 } };
  } } });
  await open(page, 'qr_generator');
  await expect(page.locator('#v-tool [data-fk="url"]')).toHaveValue('');
  await expect(page.locator('#fi-qrv img')).toHaveCount(0);
  await expect(page.locator('#b-act')).toBeDisabled();
  await page.locator('#v-tool [data-fk="url"]').fill('https://officekit.app');
  await expect(page.locator('#fi-qrv img')).toBeVisible();
  expect(JSON.parse(posts.findLast(p => p.path === '/api/developer/qr-codes').body)).toEqual({ payload: 'https://officekit.app', error_correction: 'M', size_px: 512, format: 'png' });
  // Free on a locked Mac (QR code is a free tool).
  await page.locator('#b-act').click();
  expect((await calls(page, 'result_save'))[0].suggestedName).toBe('qr-code.png');
  await page.locator('#v-tool select[data-fk="save"]').selectOption('svg');
  await expect(page.locator('#b-act')).toHaveText(/^Save SVG/);
  await expect(page.locator('#v-tool')).not.toContainText('A logo covers'); // there is none
  await page.locator('#v-tool select[data-fk="color"]').selectOption('navy');
  await expect.poll(() => posts.filter(p => p.path === '/api/developer/qr-codes').length).toBeGreaterThan(1);
  await page.locator('#b-act').click();
  await expect.poll(async () => (await calls(page, 'result_save')).length).toBe(2);
  const svg = Buffer.from((await calls(page, 'result_save'))[1].base64Data, 'base64').toString();
  expect(svg).toContain('fill="#1e3a8a"');
  // Wi-Fi: the password goes into the code only, and the Mac's network is offered.
  await page.locator('#v-tool [data-fk="kind"][data-v="Wi-Fi"]').click();
  await page.locator('#v-tool [data-fi="net"]').click();
  await expect(page.locator('#v-tool [data-fk="ssid"]')).toHaveValue('Studio-5G');
  await page.locator('#v-tool [data-fk="password"]').fill('hunter22');
  await expect.poll(() => posts.findLast(p => p.path === '/api/developer/qr-codes').body).toContain('WIFI:T:WPA;S:Studio-5G;P:hunter22;;');
  await expect(page.locator('#toast')).not.toContainText('hunter22');
  await open(page, 'image_text');
  await open(page, 'qr_generator');
  await expect(page.locator('#v-tool [data-fk="url"]')).toHaveValue('');
  expect(problems).toEqual([]);
});

test('App & web icons builds the ZIP with the chosen platforms and says which sizes were enlarged', async ({ page }) => {
  const { posts } = await start(page, { tools: ['image_icon_pack'], routes: { '/api/icon-packs': { status: 200, headers: { 'content-type': 'application/zip', 'x-officekit-upscaled-sizes': '512, 1024' }, body: 'PK\u0003\u0004' } } });
  await open(page, 'image_icon_pack');
  await expect(page.locator('#b-act')).toBeDisabled();
  await pick(page, '#v-tool [data-fi="pick"]', [png('logo.png')]);
  await page.locator('#v-tool [data-fk="macos"]').click();
  await page.locator('#v-tool [data-fk="web"]').click();
  await page.locator('#b-act').click();
  await expect(page.locator('#v-tool .rnote')).toContainText('Enlarged sizes (edges may look soft): 512, 1024');
  expect(posts.find(p => p.path === '/api/icon-packs').body).toMatch(/name="platforms"\r\n\r\nmacos\r\n/);
  expect((await calls(page, 'result_save'))[0].suggestedName).toBe('logo-icons.zip');
  await page.locator('#v-tool [data-fk="macos"]').click();
  await page.locator('#b-act').click();
  await expect(page.locator('#v-tool .errline')).toContainText('Choose at least one platform.');
});

test('Image ↔ data URI encodes through the route, copies the URI and checks pasted URIs as 1.0.190 did', async ({ page }) => {
  const uri = `data:image/png;base64,${PNG1}`;
  await start(page, { tools: ['image_data_uri'], routes: { '/api/data-uris': { json: { mime: 'image/png', byte_length: 70, data_uri_length: uri.length, data_uri: uri } },
    '/api/data-uri-images': { status: 200, headers: { 'content-type': 'image/png' }, body: Buffer.from(PNG1, 'base64') } } });
  await open(page, 'image_data_uri');
  await pick(page, '#v-tool [data-fi="pick"]', [png('dot.png')]);
  await expect(page.locator('#v-tool .fi-uri')).toHaveValue(uri);
  await page.locator('#b-act').click();
  expect(await calls(page, 'result_copy_text')).toEqual([{ text: uri }]);
  await page.locator('#v-tool select[data-fk="dir"]').selectOption('decode');
  await page.locator('#fi-uri').fill('data:text/plain;base64,AAAA');
  await expect(page.locator('#v-tool .fi-chk')).toHaveText('Only base64 image data URIs (PNG, JPEG, WebP, GIF, BMP, TIFF or SVG) are supported.');
  await expect(page.locator('#b-act')).toBeDisabled();
  await page.locator('#fi-uri').fill(uri);
  await page.locator('#b-act').click();
  await expect.poll(async () => (await calls(page, 'result_save')).map(x => x.suggestedName)).toEqual(['decoded-image.png']);
});

test('Compare images shows the size mismatch and its fix, then the difference with its counts', async ({ page }) => {
  const diff = `data:image/png;base64,${PNG1}`;
  const { posts } = await start(page, { tools: ['image_compare'], routes: { '/api/image-comparisons': req => req.postData().includes('scale-b-to-a')
    ? { json: { comparable: true, a: { w: 10, h: 10 }, b: { w: 10, h: 10 }, threshold: 8, changed_pixels: 5, changed_ratio: 0.05, max_channel_delta: 200, difference_png: diff, changed_bbox: [1, 2, 4, 6] } } // the route's [left, upper, right, lower]
    : { json: { comparable: false, a: { w: 10, h: 10 }, b: { w: 20, h: 20 }, threshold: 8 } } } });
  await open(page, 'image_compare');
  await pick(page, '#v-tool [data-fi="pick"][data-k="a"]', [png('before.png')]);
  await pick(page, '#v-tool [data-fi="pick"][data-k="b"]', [png('after.png')]);
  await expect(page.locator('#v-tool .errline')).toContainText('The first is 10 × 10 and the second is 20 × 20. They need the same size to be compared.');
  await expect(page.locator('#b-act')).toBeDisabled();
  await page.locator('#v-tool [data-fi="scale"]').click();
  await expect(page.locator('#v-tool .stats')).toContainText('5.00%');
  await expect(page.locator('#v-tool')).toContainText('All the changes fit in an area of 3 × 4');
  expect(posts.filter(p => p.path === '/api/image-comparisons')).toHaveLength(2);
  await page.locator('#b-act').click();
  await expect.poll(async () => (await calls(page, 'result_save')).map(x => x.suggestedName)).toEqual(['before-vs-after-difference.png']);
});

test('the Photo card reads photo details through a file job, hides the location until Show, and hands a clean copy to Strip EXIF', async ({ page }) => {
  const details = loc => ({ photo: { width: 4032, height: 3024, dpi: 72, camera: 'Apple iPhone 15 Pro', taken: '', location: loc ? { present: true, text: '51.5194° N, 0.1270° W' } : { present: true }, colors: [{ hex: '#2E4A62' }, { hex: '#D9C7A8' }] } });
  let withLoc = false;
  const { posts } = await start(page, { tools: ['image_exif_view', 'image_exif_strip'], files: [photo(0, 'IMG_1.HEIC')], jobs: { 'photo-details': () => details(withLoc), 'image-preview': PREVIEW, 'image-estimate': { estimated_bytes: 1 } } });
  await open(page, 'image_exif_view');
  await page.locator('#v-tool [data-fi="pick"]').click();
  await expect(page.locator('#v-tool .kv')).toContainText('Apple iPhone 15 Pro');
  await expect(page.locator('#v-tool .kv')).toContainText('4032 × 3024 · 72 DPI');
  await expect(page.locator('#v-tool .kv')).toContainText('Hidden');
  withLoc = true;
  await page.locator('#v-tool [data-fi="show"]').click();
  await expect(page.locator('#v-tool .kv')).toContainText('51.5194° N');
  expect(posts.filter(p => p.body.kind === 'photo-details').map(p => p.body.options.include_location)).toEqual([false, true]);
  await expect(page.locator('#v-tool .fi-pic img')).toBeVisible();
  await expect(page.locator('#v-tool .fi-swb')).toHaveCount(0); // the colors have a page of their own
  await page.locator('#v-tool [data-fi="clean"]').click();
  await expect(page.locator('#v-tool .fi-step[data-step="strip"]')).toHaveCount(1);
  await expect(page.locator('#v-tool .fi-pi')).toHaveText(['IMG_1.HEIC']);
});

test('a number typed into a step is clamped, and Save clicked straight after it still saves (the bar is not redrawn under the click)', async ({ page }) => {
  const { posts } = await start(page, { tools: ['image_batch'], jobs: { 'image-preview': PREVIEW, 'image-estimate': { estimated_bytes: 1 },
    'image-batch': { count: 2, total_in_bytes: 3 * 1e6, size_bytes: 700 * 1000, displayName: 'Photos (smaller)', skipped: [] } } });
  await open(page, 'image_batch');
  await page.locator('#v-tool [data-fi="files"]').first().click();
  await page.locator('#v-tool select[data-fich="add"]').selectOption('adjust');
  await page.locator('#v-tool [data-fk="s:4:brightness"]').fill('150');
  await page.locator('#b-act').click();
  await expect(page.locator('#status')).toContainText('Saved 2 photos');
  expect(posts.find(p => p.body.kind === 'image-batch').body.options.steps[4]).toEqual({ type: 'adjust', brightness: 100, contrast: 0, saturation: 0 });
  await expect(page.locator('#v-tool [data-fk="s:4:brightness"]')).toHaveValue('100');
});

test('Main colors shows the photo with its five colors, and a press copies one', async ({ page }) => {
  const colors = ['#2E4A62', '#D9C7A8', '#111111', '#222222', '#333333'].map(hex => ({ hex }));
  await start(page, { tools: ['image_palette'], files: [photo(0)], jobs: { 'photo-details': { photo: { width: 40, height: 30, dpi: null, camera: '', taken: '', location: { present: false }, colors } }, 'image-preview': PREVIEW } });
  await open(page, 'image_palette');
  await page.locator('#v-tool [data-fi="pick"]').click();
  await expect(page.locator('#v-tool .fi-swb b')).toHaveText(colors.map(c => c.hex));
  await expect(page.locator('#v-tool .fi-pic img')).toBeVisible();
  await expect(page.locator('#v-tool .kv')).toHaveCount(0);
  await page.locator('#v-tool .fi-swb').nth(1).click();
  expect(await calls(page, 'result_copy_text')).toEqual([{ text: '#D9C7A8' }]);
});

test('a photo with no camera or date says so', async ({ page }) => {
  await start(page, { tools: ['image_exif_view'], files: [photo(0)], jobs: { 'photo-details': { photo: { width: 40, height: 30, dpi: null, camera: '', taken: '', location: { present: false }, colors: [] } }, 'image-preview': PREVIEW } });
  await open(page, 'image_exif_view');
  await page.locator('#v-tool [data-fi="pick"]').click();
  await expect(page.locator('#v-tool .fi-none')).toHaveText('No camera or date details in this photo');
});

test('Remove location says what is in the photo, then that it is gone, and a saved batch is not saved twice', async ({ page }) => {
  const details = { found: [{ kind: 'location', text: '' }, { kind: 'camera', text: 'Apple iPhone 16 Pro' }], left: [] };
  const { posts } = await start(page, { tools: ['image_exif_strip'], jobs: { 'image-preview': { ...PREVIEW, details }, 'image-estimate': { estimated_bytes: 1 },
    'image-batch': { count: 2, total_in_bytes: 2000, size_bytes: 2000, displayName: 'Photos (edited)', folder_id: 'folder-1', skipped: [], files: [{ removed: ['location', 'camera'] }, { removed: [] }] } } });
  await open(page, 'image_exif_strip');
  await page.locator('#v-tool [data-fi="files"]').first().click();
  await expect(page.locator('#fi-prevbox img')).toHaveCount(1); // one picture, not the same one twice
  await expect(page.locator('#fi-prevbox .fi-frow')).toHaveText(['LocationWhere it was takenWill be removed', 'CameraApple iPhone 16 ProWill be removed']);
  await page.locator('#b-act').click();
  await expect(page.locator('#fi-prevbox .fi-frow em')).toHaveText(['Removed', 'Removed']);
  await expect(page.locator('#fi-prevbox')).toContainText('Details removed from 1 of 2 photos. The other one had none.');
  await expect(page.locator('#status')).toContainText('Saved 2 photos');
  await expect(page.locator('#b-act')).toHaveText('Show in Finder');
  await page.locator('#b-act').click();
  const job = (await calls(page, 'file_job_reveal'))[0];
  expect(job.itemId).toBe('folder-1');
  expect(posts.filter(p => p.body.kind === 'image-batch')).toHaveLength(1);
  // Something changed: it is a new save again.
  await page.locator('#v-tool select[data-fich="add"]').selectOption('grayscale');
  await expect(page.locator('#b-act')).toHaveText(/Save 2 photos/);
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
});

test('Remove location counts the whole batch first, and saves nothing when no photo holds details', async ({ page }) => {
  const estimate = { estimated_bytes: 1, photo_count: 2, with_details: 0 };
  await start(page, { tools: ['image_exif_strip'], jobs: { 'image-preview': { ...PREVIEW, details: { found: [], left: [] } }, 'image-estimate': () => estimate } });
  await open(page, 'image_exif_strip');
  await page.locator('#v-tool [data-fi="files"]').first().click();
  await expect(page.locator('#fi-prevbox')).toContainText('None of these 2 photos holds location or camera details, so there is nothing to remove.');
  await expect(page.locator('#status')).toHaveText('Nothing to remove.');
  await expect(page.locator('#b-act')).toBeDisabled();
  estimate.with_details = 1;
  await page.locator('#v-tool [data-fi="files"]').first().click();
  await expect(page.locator('#fi-prevbox')).toContainText('1 of 2 photos holds location or camera details.');
  await expect(page.locator('#b-act')).toBeEnabled();
});

test('Resize starts below the photo’s own size and says when there is nothing to resize; Convert starts on another format', async ({ page }) => {
  const small = { before: { ...PREVIEW.before, width: 1440, height: 1080 }, after: { ...PREVIEW.after, width: 1280, height: 960 } };
  await start(page, { tools: ['image_resize', 'image_converter'], jobs: { 'image-preview': small, 'image-estimate': { estimated_bytes: 1 } } });
  await open(page, 'image_resize');
  await page.locator('#v-tool [data-fi="files"]').first().click();
  await expect(page.locator('#v-tool [data-fk="s:0:max_edge"]')).toHaveValue('1280');
  await page.locator('#v-tool [data-fk="s:0:max_edge"]').selectOption('1920');
  await expect(page.locator('#fi-prevbox .fi-say')).toHaveText('Already smaller than 1920 px, nothing to resize');
  await open(page, 'image_converter');
  await expect(page.locator('#v-tool [data-fk="s:0:format"]')).toHaveValue('png');
  await expect(page.locator('#fi-prevbox h2')).toContainText('JPG → PNG');
  await expect(page.locator('#v-tool .fi-step')).not.toContainText('HEIC');
});

test('Image to text with nothing found is read-only and says so', async ({ page }) => {
  await start(page, { tools: ['image_text'], routes: { '/api/image-texts': { json: { text: '', lines: [], width: 1, height: 1, engine: 'vision', language: null } } } });
  await open(page, 'image_text');
  await pick(page, '#v-tool [data-fi="pick"]', [png('sky.png')]);
  await expect(page.locator('#fi-ocrt')).toHaveAttribute('placeholder', 'No text found');
  await expect(page.locator('#fi-ocrt')).not.toBeEditable();
  await expect(page.locator('#b-act')).toBeDisabled();
});
