import { goTool } from './go-tool.mjs';
import { expect, test } from '@playwright/test';
import fs from 'node:fs';
import zlib from 'node:zlib';
import { buttonCount, openApp, rec, serveCatalogue } from './catalogue-real.mjs';

// The Screenshot Editor on a stubbed API (plan 2026-12-20-redesign-phase-h-side-windows, Task H6): 1.0.190's editor in
// the prototype's layout. /api/screenshot/edit answers with the uploaded image, so the preview keeps its size; every
// call is recorded. Native events are kept in __listeners so a test can fire them.
const TOOL = rec('screenshot_editor', 'Image editor', 'Images');
const MEDIA = rec('media_toolkit', 'Media Toolkit', 'Images');
const PRIVACY = rec('pii_redaction', 'Find & mask personal info', 'Privacy & Security');

// A real 200 × 120 PNG, one color (zlib, CRC-32 from node:zlib).
function png(width = 200, height = 120) {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]), len = Buffer.alloc(4), crc = Buffer.alloc(4);
    len.writeUInt32BE(data.length); crc.writeUInt32BE(zlib.crc32(body) >>> 0);
    return Buffer.concat([len, body, crc]);
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 2;
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(width * 3, 0xd0)]);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(Buffer.concat(Array(height).fill(row)))), chunk('IEND', Buffer.alloc(0))]);
}
const PNG = png();
const imageFile = { name: 'Board.png', mimeType: 'image/png', buffer: PNG };

async function start(page, { lic = 'active', edit = 'ok', queue = [], selections = {}, media = false, hotkey = false, clip = true, screen = 'granted' } = {}) {
  await page.addInitScript(([lic, queue, hotkey, clip, screen]) => {
    Object.assign(window, { __lic: lic, __calls: [], __queue: queue, __listeners: {}, __clipWrites: [] });
    if (hotkey) localStorage.setItem('officekit.media.clipboardHotkey', 'true');
    if (navigator.clipboard) navigator.clipboard.read = async () => [];
    const exempt = new Set(['license_state', 'license_status', 'result_copy_text', 'result_copy_image', 'result_save', 'result_reveal']);
    window.__TAURI__ = {
      core: { invoke: async (cmd, args) => {
        window.__calls.push({ command: cmd, args: args === undefined ? null : JSON.parse(JSON.stringify(args)) });
        if (cmd === 'result_copy_image') { window.__clipWrites.push('image'); return null; }
        if (cmd === 'license_state') return window.__lic;
        if (cmd === 'license_status') return { device_slots_used: 1, device_slots_allowed: 3 };
        if (!exempt.has(cmd) && window.__lic !== 'active') throw 'license_required';
        if (cmd === 'result_save') return { state: 'saved', name: args.suggestedName };
        if (cmd === 'file_intake_pending') { const q = window.__queue; window.__queue = []; return q; }
        if (cmd === 'media_clipboard_hotkey_set_enabled') return args.enabled;
        if (cmd === 'dictation_screen_recording_permission') return { permission: screen };
        if (/_permission$/.test(cmd)) return { permission: 'granted' };
        return null;
      } },
      clipboardManager: {
        readImage: async () => { if (!clip) throw new Error('The clipboard does not contain an image.'); return { rgba: async () => new Uint8Array(4), size: async () => ({ width: 1, height: 1 }) }; },
      },
      image: { Image: { new: async (rgba, width, height) => ({ width, height }) } },
      event: { listen: async (name, fn) => { window.__listeners[name] = fn; return () => {}; }, emit: async () => {} },
    };
  }, [lic, queue, hotkey, clip, screen]);
  await serveCatalogue(page, { tools: [TOOL, MEDIA, PRIVACY] });
  const api = { calls: [], edit };
  await page.route('**/api/screenshot/edit', async route => {
    const req = route.request(), form = req.postDataBuffer() || Buffer.alloc(0), text = form.toString('latin1');
    const field = name => (new RegExp(`name="${name}"\\r\\n\\r\\n([^\\r]*)`).exec(text) || [])[1];
    api.calls.push({ path: '/api/screenshot/edit', format: field('format'), operations: JSON.parse(field('operations') || '[]') });
    if (api.edit === 'down') return route.abort('connectionrefused');
    if (api.edit === 'error') return route.fulfill({ status: 422, json: { detail: 'An edit region falls outside the image.' } });
    if (api.edit === 'locked') return route.fulfill({ status: 403, json: { detail: 'Activate OfficeKit to use this tool.' } });
    return route.fulfill({ headers: { 'content-type': 'image/png' }, body: PNG });
  });
  for (const [id, files] of Object.entries(selections)) {
    await page.route(`**/api/file-selections/${id}**`, route => {
      const req = route.request(), path = new URL(req.url()).pathname;
      api.calls.push({ path, method: req.method() });
      if (req.method() === 'DELETE') return route.fulfill({ status: 204 });
      if (path.endsWith('/content')) return route.fulfill({ headers: { 'content-type': 'image/png' }, body: PNG });
      return route.fulfill({ json: { id, displayNames: [], access: 'read', expiresAt: 0, files, offset: 0, hasMore: false } });
    });
  }
  if (media) {
    await page.route('**/api/media-capabilities', route => route.fulfill({ json: { version: 1, maxInputBytes: 67108864, maxBatchItems: 30, media: [
      { id: 'image', label: 'Images', operations: [{ id: 'image-optimize', label: 'Optimize image', available: true, formats: ['png', 'jpg'] }] }] } }));
    await page.route('**/api/media-operation-defaults**', route => route.fulfill({ json: {} }));
    await page.route('**/api/media-pipeline-triggers', route => route.fulfill({ json: {} }));
    await page.route('**/api/media-image-stagings**', route => {
      const req = route.request(), path = new URL(req.url()).pathname;
      api.calls.push({ path, method: req.method() });
      if (req.method() === 'DELETE') return route.fulfill({ status: 204 });
      return route.fulfill({ status: 201, json: { stagingId: '0f5e6a1c-1111-4a2b-9c3d-123456789abc', filename: 'screenshot-edited.png', sizeBytes: PNG.length, expiresInSeconds: 300 } });
    });
    await page.route('**/api/media-jobs**', route => {
      const req = route.request(), path = new URL(req.url()).pathname;
      if (req.method() === 'POST') { api.calls.push({ path, body: JSON.parse(req.postData()) }); return route.fulfill({ status: 202, json: { id: 'job1' } }); }
      return route.fulfill({ json: { id: 'job1', state: 'ready', phase: 'done', progress: 1, total: 1, items: [{ id: 'i1', name: 'screenshot-edited.png', state: 'ready', artifactId: 'a1', outputName: 'screenshot-edited-optimized.png', outputBytes: 90 }] } });
    });
    await page.route('**/api/media-artifacts/**', route => route.fulfill({ headers: { 'content-type': 'image/png' }, body: PNG }));
  }
  const problems = await openApp(page);
  return { api, problems };
}
const openEditor = async page => {
  await goTool(page, 'screenshot_editor');
  await expect(page.locator('#v-tool #tab-screenshot')).toBeVisible();
};
const fire = (page, name, payload) => page.evaluate(([n, p]) => window.__listeners[n]({ payload: p }), [name, payload]);
const choose = page => page.locator('#screenshot-file-input').setInputFiles(imageFile);
const dragOnCanvas = async (page, [x1, y1], [x2, y2]) => {
  const box = await page.locator('#screenshot-canvas').boundingBox();
  await page.mouse.move(box.x + box.width * x1, box.y + box.height * y1);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * x2, box.y + box.height * y2, { steps: 6 });
  await page.mouse.up();
};
const edits = api => api.calls.filter(c => c.path === '/api/screenshot/edit');

test('it opens empty as 1.0.190 did: the drop zone holds Choose image…, Capture area and Paste, and no bar action', async ({ page }) => {
  const { api, problems } = await start(page);
  await openEditor(page);
  await expect(page.locator('#screenshot-source-actions')).toBeVisible();
  await expect(page.locator('[data-access-banner="screen"]')).toBeHidden();
  await expect(page.locator('#screenshot-source-actions #screenshot-select-button')).toHaveText('Choose image…');
  await expect(page.locator('#screenshot-capture-button')).toBeVisible();
  await expect(page.locator('#screenshot-paste-button')).toBeVisible();
  await expect(page.locator('#screenshot-editor-shell')).toBeHidden();
  await expect(page.locator('#screenshot-action-dock')).toBeHidden();
  await expect(page.locator('#abar')).not.toHaveClass(/\bon\b/);
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  expect(edits(api)).toEqual([]);
  expect(problems).toEqual([]);
});

test('the prototype layout keeps every id and data-attribute 1.0.190\'s editor code looks up', async ({ page }) => {
  const html = fs.readFileSync(new URL('../legacy/index.html', import.meta.url), 'utf8');
  const at = html.indexOf('<section id="tab-screenshot"');
  const section = html.slice(at, html.indexOf('</section>', at));
  const ids = [...section.matchAll(/\sid="([^"]+)"/g)].map(m => m[1]);
  const attrs = [...new Set([...section.matchAll(/\s(data-[a-z-]+)="([^"]*)"/g)].map(m => `[${m[1]}="${m[2]}"]`))]
    // data-tip is 1.0.190's tooltip (title here); data-officekit-click was its inline-click dispatcher, which
    // ui/wire/screenshot.js replaces with its own handler for the same link.
    .filter(a => !a.startsWith('[data-tip=') && !a.startsWith('[data-officekit-click='));
  expect(ids.length).toBeGreaterThan(40);
  await start(page);
  await openEditor(page);
  const missing = await page.evaluate(([ids, attrs]) => [
    ...ids.filter(id => !document.getElementById(id)),
    ...attrs.filter(a => !document.querySelector(`#tab-screenshot ${a}, #screenshot-shortcuts ${a}`)),
  ], [ids, attrs]);
  expect(missing).toEqual([]);
});

test('Screen Recording off: 1.0.190\'s banner says capture needs it and choosing a file still works; allowed, no banner', async ({ page }) => {
  await start(page, { screen: 'denied' });
  await openEditor(page);
  const banner = page.locator('#tab-screenshot [data-access-banner="screen"]');
  await expect(banner).toBeVisible();
  await expect(banner).toContainText('Needs Screen Recording access');
  await expect(banner).toContainText('Screenshot capture needs it. Choosing a file still works.');
  await expect(banner.locator('[data-pgallow="screen"]')).toBeVisible();
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
});

test('a chosen image opens in the prototype editor; a drawn rectangle is 1.0.190 operation, ⌘Z undoes it, Save saves', async ({ page }) => {
  const { api, problems } = await start(page);
  await openEditor(page);
  await choose(page);
  await expect(page.locator('#screenshot-file-name')).toHaveText('Board.png');
  await expect(page.locator('#screenshot-dimensions')).toHaveText('200 × 120');
  for (const id of ['#screenshot-toolbar', '#screenshot-options-bar', '#screenshot-canvas', '#screenshot-action-dock']) await expect(page.locator(id)).toBeVisible();
  // The prototype's editor: rail of stroke icons with their keys, the option strip, the checkerboard surface.
  const look = await page.evaluate(() => ({ rail: document.querySelector('#screenshot-toolbar').className, strip: document.querySelector('#screenshot-options-bar').className,
    icons: document.querySelectorAll('#screenshot-toolbar svg.i').length, fa: document.querySelectorAll('#tab-screenshot [class*="fa-"]').length }));
  expect(look).toEqual({ rail: 'toolrail', strip: 'optstrip sestrip', icons: 15, fa: 0 });
  await page.locator('#screenshot-shape-picker > summary').click();
  // Each shape is a whole row of its menu, so the highlight covers its name.
  const fits = await page.locator('#screenshot-shape-picker .se-list button').evaluateAll(b => b.map(x => x.offsetWidth >= x.parentElement.clientWidth - 12 && x.scrollWidth <= x.clientWidth && !!x.querySelector('svg')));
  expect(fits).toEqual([true, true, true, true]);
  await page.locator('#screenshot-tool-rectangle').click();
  await expect(page.locator('#screenshot-tool-description')).toContainText('Rectangle');
  // The Width slider keeps its own short length: it once took the whole strip's width and ran off the toolbar.
  expect((await page.locator('#screenshot-width-slider').boundingBox()).width).toBeLessThan(120);
  await dragOnCanvas(page, [0.1, 0.1], [0.5, 0.6]);
  await expect.poll(() => edits(api).length).toBeGreaterThan(0);
  const drawn = edits(api).at(-1);
  expect(drawn.format).toBe('png');
  expect(drawn.operations).toHaveLength(1);
  expect(drawn.operations[0]).toMatchObject({ type: 'rectangle', color: expect.stringMatching(/^#[0-9a-f]{6}$/i) });
  await expect(page.locator('#screenshot-undo-button')).toBeEnabled();
  await page.locator('#screenshot-canvas').focus();
  await page.keyboard.press('Meta+z');
  await expect(page.locator('#screenshot-redo-button')).toBeEnabled();
  await page.keyboard.press('Meta+Shift+z');
  await expect(page.locator('#screenshot-undo-button')).toBeEnabled();
  await page.locator('#screenshot-export-button').click();
  await expect.poll(() => page.evaluate(() => window.__calls.filter(c => c.command === 'result_save').map(c => c.args.suggestedName))).toEqual(['screenshot-edited.png']);
  expect(edits(api).at(-1).operations.map(o => o.type)).toEqual(['rectangle']);
  expect(problems).toEqual([]);
});

test('the save format menu, Crop with Auto and Panel, Frame and the shortcuts sheet are 1.0.190 controls', async ({ page }) => {
  const { api } = await start(page);
  await openEditor(page);
  await choose(page);
  await expect(page.locator('#screenshot-dimensions')).toHaveText('200 × 120');
  await page.locator('#screenshot-save-menu > summary').click();
  await page.getByRole('menuitemradio', { name: 'JPEG' }).click();
  await expect(page.locator('#screenshot-save-format-label')).toHaveText('JPEG');
  await page.locator('#screenshot-tool-crop').click();
  await expect(page.locator('#screenshot-strip-crop')).toBeVisible();
  await expect(page.locator('#screenshot-crop-auto')).toBeVisible();
  await expect(page.locator('#screenshot-crop-panel')).toBeVisible();
  await dragOnCanvas(page, [0.2, 0.2], [0.7, 0.8]);
  await expect(page.locator('#screenshot-crop-actions')).toBeVisible();
  await page.locator('#screenshot-crop-apply').click();
  await expect.poll(() => edits(api).at(-1)?.operations.map(o => o.type)).toEqual(['crop']);
  await page.locator('#screenshot-tool-frame').click();
  await expect(page.locator('#screenshot-strip-frame')).toBeVisible();
  await page.locator('#screenshot-keys').click();
  await expect(page.locator('#screenshot-shortcuts')).toBeVisible();
  await expect(page.locator('#screenshot-shortcuts')).toContainText('Auto crop');
  await page.locator('#screenshot-shortcuts-close').click();
  await expect(page.locator('#screenshot-shortcuts')).toBeHidden();
  await page.locator('#screenshot-export-button').click();
  await expect.poll(() => edits(api).at(-1).format).toBe('jpeg');
});

test('the API down, an error, or a licence refusal shows 1.0.190 message; the image stays', async ({ page }) => {
  const { api } = await start(page, { edit: 'error' });
  await openEditor(page);
  await choose(page);
  await page.locator('#screenshot-tool-mask').click();
  await dragOnCanvas(page, [0.1, 0.1], [0.4, 0.4]);
  await expect(page.locator('#screenshot-dock-hint')).toContainText('An edit region falls outside the image.');
  api.edit = 'down';
  await page.locator('#screenshot-export-button').click();
  await expect(page.locator('#screenshot-dock-hint')).not.toHaveText('');
  await expect(page.locator('#screenshot-file-name')).toHaveText('Board.png');
  api.edit = 'locked';
  await page.locator('#screenshot-export-button').click();
  await expect(page.locator('#screenshot-dock-hint')).toContainText('Activate OfficeKit');
});

test('on a Mac that is not activated, Choose image… asks to activate first and nothing reaches the paid route', async ({ page }) => {
  const { api } = await start(page, { lic: 'locked' });
  await openEditor(page);
  await page.locator('#screenshot-select-button').click();
  await expect(page.locator('#v-activate')).toBeVisible();
  // The editor has left the page, so no file input of it remains to take a file.
  await expect(page.locator('#screenshot-file-input')).toHaveCount(0);
  expect(edits(api)).toEqual([]);
});

test('a capture from the capture bar or the screenshot shortcut opens in the editor with its tool, also while it is open', async ({ page }) => {
  await start(page);
  await fire(page, 'capture-bar-edit', { image: PNG.toString('base64'), name: 'Shot.png', mime: 'image/png', tool: 'crop' });
  await expect(page.locator('#screenshot-file-name')).toHaveText('Shot.png');
  await expect(page.locator('#screenshot-tool-crop')).toHaveAttribute('aria-pressed', 'true');
  await fire(page, 'screenshot-requested', null);
  await expect(page.locator('#screenshot-file-name')).toHaveText('Shot.png');
  await page.evaluate(b64 => { window.__TAURI__.core.invoke = (orig => async (cmd, args) => cmd === 'screenshot_capture' ? b64 : orig(cmd, args))(window.__TAURI__.core.invoke); }, PNG.toString('base64'));
  await fire(page, 'screenshot-requested', null);
  await expect(page.locator('#screenshot-file-name')).toHaveText('screenshot.png');
  await expect(page.locator('#screenshot-tool-rectangle')).toHaveAttribute('aria-pressed', 'true');
});

test('one image dropped on the empty editor opens in it; away from the editor its paste and drop do nothing', async ({ page }) => {
  const id = '11111111-1111-4111-8111-111111111111';
  const { api } = await start(page, { selections: { 'sel-drop': [{ id, name: 'Dropped.png', size_bytes: PNG.length }] } });
  await openEditor(page);
  await page.evaluate(() => { window.__queue = [{ id: 'sel-drop', intakeSource: 'drop' }]; window.__listeners['officekit-file-intake']({ payload: null }); });
  await expect(page.locator('#screenshot-file-name')).toHaveText('Dropped.png');
  await expect.poll(() => api.calls.some(c => c.path === '/api/file-selections/sel-drop' && c.method === 'DELETE')).toBe(true);
  // Away from the page the editor leaves the document (its lookups are answered from the section itself).
  await page.locator('.ni[data-nav="start"]').click();
  await expect(page.locator('#tab-screenshot')).toHaveCount(0);
  expect(await page.evaluate(() => typeof window.officekitScreenshotAcceptsDrop === 'function' && window.officekitScreenshotAcceptsDrop())).toBe(false);
  await openEditor(page);
  await expect(page.locator('#screenshot-file-name')).toHaveText('Dropped.png');
});

test('PNG · optimized hands the edited copy to the Media Toolkit as 1.0.190 did; Prepare sends it as a staged image', async ({ page }) => {
  const { api, problems } = await start(page, { media: true });
  await openEditor(page);
  await choose(page);
  await expect(page.locator('#screenshot-dimensions')).toHaveText('200 × 120');
  await page.locator('#screenshot-save-menu > summary').click();
  await page.getByRole('menuitemradio', { name: 'PNG · optimized' }).click();
  await page.locator('#screenshot-export-button').click();
  await expect(page.locator('#v-tool')).toContainText('screenshot-edited.png · edited copy · expires in 300 seconds');
  await expect(page.locator('#abar')).toContainText('Edited copy ready. Choose an image operation');
  expect(api.calls.filter(c => c.path === '/api/media-image-stagings').map(c => c.method)).toEqual(['POST']);
  await page.locator('#abar .btn.primary').click();
  await expect.poll(() => api.calls.filter(c => c.path === '/api/media-jobs').map(c => c.body.items)).toEqual([[
    { source: { kind: 'staged-image', stagingId: '0f5e6a1c-1111-4a2b-9c3d-123456789abc' }, operations: [{ operationId: 'image-optimize', options: expect.any(Object) }] }]]);
  expect(await page.evaluate(() => window.__calls.filter(c => c.command === 'result_save'))).toEqual([]);
  expect(problems).toEqual([]);
});

test('⌃⇧C, when it was turned on, prepares the clipboard image with Optimize and puts the copy back; off, nothing is read', async ({ page }) => {
  const { api } = await start(page, { media: true, hotkey: true });
  await expect.poll(() => page.evaluate(() => window.__calls.filter(c => c.command === 'media_clipboard_hotkey_set_enabled').map(c => c.args.enabled))).toEqual([true]);
  await fire(page, 'officekit-media-clipboard-hotkey', null);
  await expect(page.locator('#toastt')).toContainText('Prepared screenshot-edited-optimized.png');
  expect(api.calls.filter(c => c.path === '/api/media-jobs').map(c => c.body.items[0])).toEqual([
    { source: { kind: 'staged-image', stagingId: '0f5e6a1c-1111-4a2b-9c3d-123456789abc' }, operations: [{ operationId: 'image-optimize', options: { quality: 82, preserveMetadata: false } }] }]);
  expect(await page.evaluate(() => window.__clipWrites)).toEqual(['image']);
});

test('⌃⇧C with no image on the clipboard says so and posts nothing', async ({ page }) => {
  const { api } = await start(page, { media: true, hotkey: true, clip: false });
  await expect.poll(() => page.evaluate(() => window.__calls.some(c => c.command === 'media_clipboard_hotkey_set_enabled'))).toBe(true);
  await fire(page, 'officekit-media-clipboard-hotkey', null);
  await expect(page.locator('#toastt')).toHaveText('The clipboard does not contain a readable image; no content was changed.');
  expect(api.calls.filter(c => /media-(jobs|image-stagings)/.test(c.path))).toEqual([]);
});

test('⌃⇧C is not registered unless it was turned on', async ({ page }) => {
  await start(page, { media: true });
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => window.__calls.filter(c => c.command === 'media_clipboard_hotkey_set_enabled'))).toEqual([]);
});

// AGENTS.md: Copy text (G) reads the image's text through POST /api/image-texts and copies the chosen lines or all of it.
test('Copy text (G) reads the text through /api/image-texts and copies all of it, or the chosen line, as 1.0.190 did', async ({ page }) => {
  const { problems } = await start(page);
  const reads = [];
  await page.route('**/api/image-texts', route => { reads.push(route.request().method());
    return route.fulfill({ json: { text: 'Invoice 42\nTotal 9.50', engine: 'vision', language: 'en', width: 200, height: 120,
      lines: [{ text: 'Invoice 42', x: 10, y: 10, width: 80, height: 14 }, { text: 'Total 9.50', x: 10, y: 40, width: 80, height: 14 }] } }); });
  await openEditor(page);
  await choose(page);
  await expect(page.locator('#screenshot-file-name')).toHaveText('Board.png');
  await page.locator('#screenshot-canvas').focus();
  await page.keyboard.press('g');
  await expect.poll(() => reads).toEqual(['POST']);
  await expect(page.locator('#screenshot-copy-text-button')).toBeEnabled();
  await page.locator('#screenshot-copy-text-button').click();
  const copied = () => page.evaluate(() => window.__calls.filter(c => c.command === 'result_copy_text').map(c => c.args.text));
  await expect.poll(copied).toEqual(['Invoice 42\nTotal 9.50']);
  await expect(page.locator('#screenshot-dock-hint')).toContainText('Copied 2 lines');
  // A clicked line is the choice; ⌘C copies just it.
  const box = await page.locator('#screenshot-canvas').boundingBox();
  await page.mouse.click(box.x + box.width * 50 / 200, box.y + box.height * 47 / 120);
  await page.keyboard.press('Meta+c');
  await expect.poll(copied).toEqual(['Invoice 42\nTotal 9.50', 'Total 9.50']);
  expect(problems).toEqual([]);
});

// AGENTS.md "Approved Privacy and Image Annotation Behavior": the editor's keys reach 1.0.190's code inside the new shell.
test('the editor keys pick 1.0.190 tools, a stamp places on a click, mask is an operation, Esc cancels before it goes back, ⌘S saves', async ({ page }) => {
  const { api } = await start(page);
  await openEditor(page);
  await choose(page);
  await expect(page.locator('#screenshot-dimensions')).toHaveText('200 × 120');
  await page.locator('#screenshot-canvas').focus();
  const tool = () => page.locator('#screenshot-tool-description');
  for (const [key, name] of [['v', 'Select'], ['p', 'Pen'], ['a', 'Arrow'], ['h', 'Highlight'], ['t', 'Text'], ['e', 'Eraser'], ['b', 'Blur'], ['x', 'Pixelate'], ['c', 'Crop'], ['m', 'Mask']]) {
    await page.keyboard.press(key);
    await expect(tool(), `key ${key}`).toContainText(name);
  }
  await page.keyboard.press('Enter');
  await expect.poll(() => edits(api).at(-1)?.operations.map(o => o.type)).toEqual(['mask']);
  expect(edits(api).at(-1).operations[0]).toMatchObject({ type: 'mask', color: expect.stringMatching(/^#[0-9a-f]{6}$/i) });
  await expect(page.locator('#screenshot-undo-button')).toBeEnabled();
  await page.locator('#screenshot-canvas').focus();
  await page.keyboard.press('n');
  await expect(tool()).toContainText('Stamp');
  const box = await page.locator('#screenshot-canvas').boundingBox();
  await page.mouse.click(box.x + box.width / 2 + 20, box.y + box.height / 2 + 10);
  await expect.poll(() => edits(api).at(-1)?.operations.map(o => o.type)).toEqual(['mask', 'stamp']);
  await page.keyboard.press('Meta+z');
  await expect.poll(() => edits(api).at(-1)?.operations.map(o => o.type)).toEqual(['mask']);
  await page.keyboard.press('Shift+C');
  await expect(page.locator('#screenshot-strip-crop')).toBeVisible();
  const c = await page.locator('#screenshot-canvas').boundingBox(), mid = [c.x + c.width / 2, c.y + c.height / 2];
  await page.mouse.move(mid[0] - 40, mid[1] - 25); await page.mouse.down(); await page.mouse.move(mid[0] + 30, mid[1] + 20, { steps: 5 }); await page.mouse.up();
  await expect(page.locator('#screenshot-crop-actions')).toBeVisible();
  await page.locator('#screenshot-canvas').focus();
  // Esc cancels the pending crop and stays in the editor (1.0.190); it does not also go back.
  await page.keyboard.press('Escape');
  await expect(page.locator('#screenshot-crop-actions')).toBeHidden();
  await expect(page.locator('#v-tool #tab-screenshot')).toBeVisible();
  await page.keyboard.press('f');
  await expect(tool()).toContainText('Frame');
  await page.keyboard.press('v');
  await page.keyboard.press('Meta+s');
  await expect.poll(() => page.evaluate(() => window.__calls.filter(c => c.command === 'result_save').length)).toBe(1);
  expect(edits(api).at(-1).operations.map(o => o.type)).toEqual(['mask', 'frame']);
  // An open menu closes on Esc and the editor stays; with nothing left to cancel, Esc goes back as everywhere in the app.
  await page.locator('#screenshot-save-menu > summary').click();
  await page.locator('#screenshot-canvas').focus();
  await page.keyboard.press('Escape');
  await expect(page.locator('#screenshot-save-menu')).not.toHaveAttribute('open', '');
  await expect(page.locator('#v-tool #tab-screenshot')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('#tab-screenshot')).toHaveCount(0);
});

test('an image picked on the tool choice opens in the editor, once', async ({ page }) => {
  const id = '22222222-2222-4222-8222-222222222222';
  await start(page, { queue: [{ id: 'sel-open', intakeSource: 'open_with' }], selections: { 'sel-open': [{ id, name: 'Opened.png', size_bytes: PNG.length }] } });
  await page.locator('#v-intake [data-ok-pick="screenshot_editor"]').click();
  await expect(page.locator('#screenshot-canvas')).toBeVisible();
  await expect.poll(() => page.locator('#screenshot-canvas').evaluate(c => [c.width, c.height])).toEqual([200, 120]);
});
