import { test, expect } from '@playwright/test';
import fs from 'node:fs/promises';


const apiPort = process.env.OFFICEKIT_UI_TEST_API_PORT || '19873';
const uiPort = process.env.OFFICEKIT_UI_TEST_UI_PORT || '19874';

test.beforeEach(async ({ context, page }) => {
  const webOrigin = process.env.OFFICEKIT_UI_TEST_ORIGIN || `http://127.0.0.1:${process.env.OFFICEKIT_UI_TEST_UI_PORT || '19874'}`;
  const apiPort = process.env.OFFICEKIT_UI_TEST_API_PORT || '19873';
  await context.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== `http://127.0.0.1:${uiPort}`) {
      await route.abort();
    } else if (url.pathname === '/api/screenshot/edit') {
      const body = route.request().postData() || '';
      const format = body.match(/name="format"\r\n\r\n(\w+)/)?.[1] || 'png';
      if (format === 'jpeg') {
        await route.fulfill({ status: 200, contentType: 'image/jpeg', body: Buffer.from([0xff, 0xd8, 0xff]) });
      } else if (format === 'webp') {
        // A fixed 1 × 1 WebP (RIFF … WEBP): WebKit cannot encode WebP on a canvas, so the stub is not drawn.
        await route.fulfill({ status: 200, contentType: 'image/webp', body: Buffer.from(WEBP_STUB_BASE64, 'base64') });
      } else {
        const dimensions = /"type"\s*:\s*"crop"/.test(body) ? [100, 60] : /"type"\s*:\s*"rotate"/.test(body) ? [80, 120] : [120, 80];
        await route.fulfill({ status: 200, contentType: 'image/png', body: await makeEditedScreenshotPng(page, ...dimensions) });
      }
    } else if (url.pathname === '/api/media-image-stagings' && route.request().method() === 'POST') {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
        stagingId: '55555555-5555-4555-8555-555555555555', filename: 'edited-screenshot.png',
        sizeBytes: 512, mediaType: 'image/png', width: 120, height: 80, expiresInSeconds: 300,
      }) });
    } else if (url.pathname.startsWith('/api/media-image-stagings/') && route.request().method() === 'DELETE') {
      await route.fulfill({ status: 204, body: '' });
    } else if (url.pathname.startsWith('/api/')) {
      const response = await route.fetch({
        url: `http://127.0.0.1:${apiPort}${url.pathname}${url.search}`,
        headers: {
          ...route.request().headers(),
          authorization: `Bearer ${process.env.OFFICEKIT_UI_TEST_TOKEN}`,
        },
      });
      await route.fulfill({ response });
    } else {
      await route.continue();
    }
  });
  await page.goto('/');
  await page.evaluate(() => switchTab('screenshot'));
});

test('the editor saves with Copy and Save only; the Media Toolkit handoff waits for the Save format choice', async ({ page }) => {
  await page.locator('#screenshot-file-input').setInputFiles({ name: 'handoff.png', mimeType: 'image/png', buffer: await makeScreenshotPng(page) });
  await expect(page.locator('#screenshot-copy-button')).toBeEnabled();
  await expect(page.locator('#screenshot-more-menu')).toHaveCount(0);
  await expect(page.locator('#screenshot-media-toolkit-button')).toHaveCount(0);
});
async function makeScreenshotPng(page) {
  const dataUrl = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 120;
    canvas.height = 80;
    const context = canvas.getContext('2d');
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, 120, 80);
    context.fillStyle = '#0044cc';
    context.fillRect(25, 20, 45, 35);
    return canvas.toDataURL('image/png');
  });
  return Buffer.from(dataUrl.split(',')[1], 'base64');
}

const WEBP_STUB_BASE64 = 'UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEAAwA0JaQAA3AA/vuUAAA=';

async function makeEditedScreenshotPng(page, width, height) {
  const dataUrl = await page.evaluate(([imageWidth, imageHeight]) => {
    const canvas = document.createElement('canvas');
    canvas.width = imageWidth;
    canvas.height = imageHeight;
    const context = canvas.getContext('2d');
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, imageWidth, imageHeight);
    context.fillStyle = '#ff00ff';
    context.fillRect(10, 10, Math.min(15, imageWidth - 10), Math.min(15, imageHeight - 10));
    return canvas.toDataURL('image/png');
  }, [width, height]);
  return Buffer.from(dataUrl.split(',')[1], 'base64');
}

test('rectangle and text annotations can be drawn and exported from the editor', async ({ page }) => {
  await expect(page.locator('#screenshot-action-dock')).toBeHidden();
  await expect(page.locator('#screenshot-source-actions')).toBeVisible();
  await page.locator('#screenshot-file-input').setInputFiles({ name: 'annotation.png', mimeType: 'image/png', buffer: await makeScreenshotPng(page) });
  await expect(page.locator('#screenshot-canvas')).toBeVisible();
  await expect(page.locator('#screenshot-action-dock')).toBeVisible();
  await expect(page.locator('#screenshot-action-dock')).toHaveCSS('position', 'fixed');
  // The advanced fields are gone: a shape is drawn by dragging over the image, and text by clicking where it goes.
  const canvas = page.locator('#screenshot-canvas');
  await page.locator('#screenshot-shape-picker summary').click();
  await page.getByRole('button', { name: 'Rectangle', exact: true }).click();
  await dragCanvasRegion(page, canvas, 5, 5, 30, 20);
  await expect.poll(() => operationCount(page)).toBe(1);
  await page.getByRole('button', { name: 'Text', exact: true }).click();
  const box = await canvas.boundingBox();
  await canvas.click({ position: { x: box.width * 0.3, y: box.height * 0.6 } });
  const editor = page.getByRole('textbox', { name: /Annotation text/ });
  await editor.fill('Review');
  await editor.press('Escape');
  await expect.poll(() => operationCount(page)).toBe(2);
  await page.locator('#screenshot-export-button').click();
  // After a save the bar reads "Saved ✓" for 2 s (UI item 8).
  await expect(page.locator('#screenshot-dock-hint')).toContainText('Saved ✓');
  await expect(page.locator('#screenshot-copy-button')).toBeEnabled();
});

test('placing text returns to Select so another click moves it instead of duplicating it', async ({ page }) => {
  await page.locator('#screenshot-file-input').setInputFiles({ name: 'text-move.png', mimeType: 'image/png', buffer: await makeScreenshotPng(page) });
  const canvas = page.locator('#screenshot-canvas');
  const box = await canvas.boundingBox();
  const dimensions = await canvas.evaluate(node => ({ width: node.width, height: node.height }));
  const point = (x, y) => ({ x: x * box.width / dimensions.width, y: y * box.height / dimensions.height });
  await page.locator('#screenshot-tool-text').click();
  await canvas.click({ position: point(12, 12) });
  const editor = page.getByRole('textbox', { name: /Annotation text/ });
  await editor.fill('Move');
  await editor.press('Escape');
  await expect(page.locator('#screenshot-tool-select')).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => operationCount(page)).toBe(1);
  await canvas.click({ position: point(14, 13) });
  const beforeMove = await page.locator('#screenshot-selection').boundingBox();
  await page.mouse.move(box.x + point(14, 13).x, box.y + point(14, 13).y);
  await page.mouse.down();
  await page.mouse.move(box.x + point(30, 24).x, box.y + point(30, 24).y, { steps: 3 });
  await page.mouse.up();
  await expect.poll(() => operationCount(page)).toBe(1);
  // A selected text mark names its gesture in the strip's hint (the dock's slot is for results).
  await expect(page.locator('#screenshot-tool-hint')).toContainText('Double-click to edit');
  const afterMove = await page.locator('#screenshot-selection').boundingBox();
  expect(afterMove.x).toBeGreaterThan(beforeMove.x + 10);
  expect(afterMove.y).toBeGreaterThan(beforeMove.y + 10);
});

test('a new text box starts empty, so extra clicks never save a copy of the last text', async ({ page }) => {
  await page.locator('#screenshot-file-input').setInputFiles({ name: 'text-empty.png', mimeType: 'image/png', buffer: await makeScreenshotPng(page) });
  const canvas = page.locator('#screenshot-canvas');
  const box = await canvas.boundingBox();
  const dimensions = await canvas.evaluate(node => ({ width: node.width, height: node.height }));
  const point = (x, y) => ({ x: x * box.width / dimensions.width, y: y * box.height / dimensions.height });
  const editors = page.getByRole('textbox', { name: /Annotation text/ });
  await page.locator('#screenshot-tool-text').click();
  await canvas.click({ position: point(12, 12) });
  await editors.fill('Fd');
  await editors.press('Escape');
  await expect.poll(() => operationCount(page)).toBe(1);
  // Placing text again opens an empty box; leaving it empty saves nothing.
  await page.locator('#screenshot-tool-text').click();
  await canvas.click({ position: point(100, 60) });
  await expect(editors).toHaveCount(1);
  await expect(editors).toHaveValue('');
  // A click elsewhere finishes the open (empty) box and opens no second one on top of it (CR-8): the empty box saves nothing.
  await canvas.click({ position: point(90, 20) });
  await expect(editors).toHaveCount(0);
  await expect.poll(() => operationCount(page)).toBe(1);
  await expect.poll(() => operationCount(page)).toBe(1);
});

test('Freehand draws the pointer path live instead of showing a rectangular region', async ({ page }) => {
  await page.locator('#screenshot-file-input').setInputFiles({ name: 'freehand.png', mimeType: 'image/png', buffer: await makeScreenshotPng(page) });
  const canvas = page.locator('#screenshot-canvas');
  await page.locator('#screenshot-tool-freehand').click();
  const box = await canvas.boundingBox();
  const dimensions = await canvas.evaluate(node => ({ width: node.width, height: node.height }));
  const point = (x, y) => ({ x: box.x + x * box.width / dimensions.width, y: box.y + y * box.height / dimensions.height });
  const start = point(10, 10);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  for (const [x, y] of [[20, 30], [40, 15], [70, 60]]) {
    const next = point(x, y);
    await page.mouse.move(next.x, next.y);
  }
  const preview = page.locator('#screenshot-canvas-stage svg[aria-hidden="true"] polyline').last();
  await expect(preview).toBeVisible();
  await expect(page.locator('#screenshot-selection')).toBeHidden();
  const previewPoints = await preview.getAttribute('points');
  expect(previewPoints.split(' ')).toHaveLength(4);
  const end = point(70, 60);
  await page.mouse.up(end);
  // The new stroke is selected once it is drawn; the strip hint and the dock's state line say so.
  await expect(page.locator('#screenshot-dock-hint')).toContainText('1 mark selected');
  await expect.poll(() => operationCount(page)).toBe(1);
});

test('directional stamps, rotation, pixelation and annotation erasing compose through undoable edits', async ({ page }) => {
  await page.locator('#screenshot-file-input').setInputFiles({ name: 'expanded-tools.png', mimeType: 'image/png', buffer: await makeScreenshotPng(page) });
  const canvas=page.locator('#screenshot-canvas');
  await page.locator('#screenshot-stamp-picker summary').click();
  await page.locator('[data-stamp="check"]').click();
  await expect(page.locator('#screenshot-stamp-picker')).not.toHaveAttribute('open');
  await dragCanvasRegion(page,canvas,12,12,32,24);
  await expect.poll(() => operationCount(page)).toBe(1);
  await page.locator('#screenshot-image-menu summary').click();
  await page.locator('#screenshot-rotate').click();
  await expect(page.locator('#screenshot-dimensions')).toContainText('80 × 120');
  await page.locator('#screenshot-tool-pixelate').click();
  await dragCanvasRegion(page,canvas,4,4,20,18);
  await expect.poll(() => operationCount(page)).toBe(3);
  await page.locator('#screenshot-tool-eraser').click();
  await dragCanvasRegion(page,canvas,35,40,10,10);
  await expect.poll(() => operationCount(page)).toBe(2);
  await expect(page.locator('#screenshot-dock-hint')).toContainText('annotation erased');
  await page.locator('#screenshot-undo-button').click();
  await expect.poll(() => operationCount(page)).toBe(3);
});

test('zoom scales a large fitted image by one step instead of its backing pixel size', async ({ page }) => {
  await page.locator('#screenshot-file-input').setInputFiles({ name: 'large-image.png', mimeType: 'image/png', buffer: await makeEditedScreenshotPng(page, 2400, 1600) });
  const canvas=page.locator('#screenshot-canvas');
  const before=await canvas.evaluate(node=>node.getBoundingClientRect().width);
  // The zoom buttons are gone (PM-13): ⌘= steps the zoom by one step, like the + key.
  await canvas.focus();
  await page.keyboard.press('ControlOrMeta+=');
  const after=await canvas.evaluate(node=>node.getBoundingClientRect().width);
  expect(after/before).toBeGreaterThan(1.18);
  expect(after/before).toBeLessThan(1.22);
});

async function chooseSaveFormat(page, label) {
  await page.locator('#screenshot-save-menu > summary').click();
  await page.getByRole('menuitemradio', { name: label, exact: true }).click();
  await expect(page.locator('#screenshot-save-menu')).not.toHaveAttribute('open', '');
  await expect(page.locator('#screenshot-save-format-label')).toHaveText(label === 'PNG · lossless' ? 'PNG' : label);
}

test('the Save menu offers four formats, and Save exports the chosen WebP with Copy still available', async ({ page }) => {
  await page.locator('#screenshot-file-input').setInputFiles({ name: 'save-menu.png', mimeType: 'image/png', buffer: await makeScreenshotPng(page) });
  await expect(page.locator('#screenshot-export-button')).toBeEnabled();
  await page.locator('#screenshot-save-menu > summary').click();
  await expect(page.locator('#screenshot-save-menu [data-save-format]')).toHaveCount(4);
  for (const label of ['PNG · lossless', 'PNG · optimized', 'JPEG', 'WebP']) {
    await expect(page.getByRole('menuitemradio', { name: label, exact: true })).toBeVisible();
  }
  await expect(page.getByRole('menuitemradio', { name: 'PNG · lossless', exact: true })).toHaveAttribute('aria-checked', 'true');
  await page.getByRole('menuitemradio', { name: 'WebP', exact: true }).click();
  await expect(page.locator('#screenshot-save-menu')).not.toHaveAttribute('open', '');
  await expect(page.locator('#screenshot-save-format-label')).toHaveText('WebP');
  await expect(page.locator('#screenshot-copy-button')).toBeEnabled();

  const requestPromise = page.waitForRequest(request => new URL(request.url()).pathname === '/api/screenshot/edit');
  const responsePromise = page.waitForResponse(response => new URL(response.url()).pathname === '/api/screenshot/edit');
  await page.locator('#screenshot-export-button').click();
  expect((await requestPromise).postData()).toMatch(/name="format"\r\n\r\nwebp/);
  const response = await responsePromise;
  expect(response.status()).toBe(200);
  expect(response.headers()['content-type']).toContain('image/webp');
  const downloadReady = page.waitForEvent('download');
  await page.getByRole('link', { name: 'Download screenshot-edited.webp' }).click();
  const download = await downloadReady;
  expect(download.suggestedFilename()).toBe('screenshot-edited.webp');
  const bytes = await fs.readFile(await download.path());
  expect(bytes.subarray(0, 4).toString('latin1')).toBe('RIFF');
  expect(bytes.subarray(8, 12).toString('latin1')).toBe('WEBP');
});

test('ControlOrMeta+S saves in the chosen format', async ({ page }) => {
  await page.locator('#screenshot-file-input').setInputFiles({ name: 'shortcut-save.png', mimeType: 'image/png', buffer: await makeScreenshotPng(page) });
  await expect(page.locator('#screenshot-export-button')).toBeEnabled();
  await chooseSaveFormat(page, 'JPEG');
  // Choosing a format returns focus to Save, so the shortcut needs no extra click.
  const requestPromise = page.waitForRequest(request => new URL(request.url()).pathname === '/api/screenshot/edit');
  await page.keyboard.press('ControlOrMeta+s');
  expect((await requestPromise).postData()).toMatch(/name="format"\r\n\r\njpeg/);
});

test('Enter in the text editor adds a line, the overlay shows both lines, and Escape commits them as one text mark', async ({ page }) => {
  await page.locator('#screenshot-file-input').setInputFiles({ name: 'multiline.png', mimeType: 'image/png', buffer: await makeScreenshotPng(page) });
  const canvas = page.locator('#screenshot-canvas');
  const box = await canvas.boundingBox();
  const dimensions = await canvas.evaluate(node => ({ width: node.width, height: node.height }));
  const point = (x, y) => ({ x: x * box.width / dimensions.width, y: y * box.height / dimensions.height });
  await page.locator('#screenshot-tool-text').click();
  await canvas.click({ position: point(12, 12) });
  const editor = page.getByRole('textbox', { name: /Annotation text/ });
  await editor.fill('First');
  await editor.press('Enter');
  await expect(editor).toBeVisible();
  await editor.pressSequentially('Second');
  await expect(editor).toHaveValue('First\nSecond');
  await editor.press('Escape');
  await expect(page.getByRole('textbox', { name: /Annotation text/ })).toHaveCount(0);
  await expect.poll(() => operationCount(page)).toBe(1);
  await expect(page.locator('#screenshot-dock-hint')).toContainText('Text saved');
});

test('Copy image shows a success toast and surfaces clipboard failures', async ({ page }) => {
  await page.locator('#screenshot-file-input').setInputFiles({ name: 'copy.png', mimeType: 'image/png', buffer: await makeScreenshotPng(page) });
  await page.evaluate(() => {
    window.officekitEditScreenshot = async () => ({ blob: new Blob(['png'], { type: 'image/png' }), fileName: 'copy.png' });
    window.officekitWriteScreenshotClipboardImage = async () => {};
  });
  await page.locator('#screenshot-copy-button').click();
  await expect(page.locator('#app-feedback-toast')).toContainText('Edited image copied to the clipboard.');
  await page.evaluate(() => { window.officekitWriteScreenshotClipboardImage = async () => { throw new Error('Clipboard access denied.'); }; });
  await page.locator('#screenshot-copy-button').click();
  await expect(page.locator('#app-feedback-toast')).toContainText('Clipboard access denied.');
  await expect(page.locator('#app-feedback-toast')).toHaveAttribute('role', 'alert');
});

async function dragCanvasRegion(page, canvas, x, y, width, height) {
  const box = await canvas.boundingBox();
  const dimensions = await canvas.evaluate(node => ({ width: node.width, height: node.height }));
  const point = (px, py) => ({
    x: box.x + px * box.width / dimensions.width,
    y: box.y + py * box.height / dimensions.height,
  });
  const start = point(x, y);
  const end = point(x + width, y + height);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(end.x, end.y, { steps: 3 });
  await page.mouse.up();
}

test('screenshot editor pastes an image and clears it without calling the processor', async ({ page }) => {
  await expect(page.locator('#screenshot-source-actions')).toBeVisible();
  await expect(page.locator('#screenshot-toolbar')).toBeHidden();
  let processorCalls = 0;
  page.on('request', request => {
    if (new URL(request.url()).pathname === '/api/screenshot/edit') processorCalls += 1;
  });
  const png = await makeScreenshotPng(page);
  const base64 = png.toString('base64');
  await page.evaluate(value => {
    const binary = atob(value);
    const bytes = Uint8Array.from(binary, character => character.charCodeAt(0));
    const transfer = new DataTransfer();
    transfer.items.add(new File([bytes], 'pasted-screenshot.png', { type: 'image/png' }));
    document.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: transfer }));
  }, base64);

  await expect(page.locator('#screenshot-canvas')).toBeVisible();
  await expect(page.locator('#screenshot-dock-hint')).toContainText('Image ready');
  await expect(page.locator('#screenshot-export-button')).toBeEnabled();
  await expect(page.locator('#screenshot-dimensions')).toContainText('120 × 80');
  await expect(page.locator('#screenshot-file-name')).toHaveText('pasted-screenshot.png');
  await expect(page.locator('#screenshot-source-actions')).toBeHidden();
  await expect(page.locator('#screenshot-filebar')).toBeVisible();
  await expect(page.locator('#screenshot-toolbar')).toBeVisible();
  expect(processorCalls).toBe(0);

  await page.locator('#screenshot-image-menu summary').click();
  await page.getByRole('button', { name: 'Clear image' }).click();
  await expect(page.locator('#screenshot-canvas')).toBeHidden();
  await expect(page.locator('#screenshot-dimensions')).toHaveText('No image selected');
  await expect(page.locator('#screenshot-source-actions')).toBeVisible();
  await expect(page.locator('#screenshot-filebar')).toBeHidden();
  await expect(page.locator('#screenshot-toolbar')).toBeHidden();
  await expect(page.locator('#screenshot-action-dock')).toBeHidden();
  await expect(page.locator('#screenshot-status')).toContainText('Clipboard contents were not changed');
});

test('screenshot editor reads a clipboard image from the native Tauri bridge on explicit paste', async ({ page }) => {
  await page.evaluate(() => {
    window.__TAURI__ = {
      clipboardManager: {
        readImage: async () => ({
          size: async () => ({ width: 3, height: 2 }),
          rgba: async () => new Uint8Array(3 * 2 * 4).fill(255),
        }),
      },
    };
  });

  await page.getByRole('link', { name: 'Paste from clipboard' }).click();

  await expect(page.locator('#screenshot-canvas')).toBeVisible();
  await expect(page.locator('#screenshot-dimensions')).toContainText('3 × 2');
  await expect(page.locator('#screenshot-dock-hint')).toContainText('Image ready');
});

test('at the 1100 x 800 minimum the canvas stays above the dock, the rail stays put and the image name truncates', async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 800 });
  await page.locator('#screenshot-file-input').setInputFiles({ name: 'a-very-long-screenshot-file-name-that-must-truncate-in-the-top-row-at-the-minimum-window-width.png', mimeType: 'image/png', buffer: await makeScreenshotPng(page) });
  await expect(page.locator('#screenshot-canvas')).toBeVisible();
  const stage = await page.locator('#screenshot-canvas-stage').boundingBox();
  const dock = await page.locator('#screenshot-action-dock').boundingBox();
  const rail = await page.locator('#screenshot-toolbar').boundingBox();
  const topRow = await page.locator('#screenshot-filebar').boundingBox();
  expect(stage.y + stage.height).toBeLessThanOrEqual(dock.y + 1);
  expect(stage.height).toBeGreaterThan(200);
  expect(topRow.height).toBeLessThanOrEqual(48);
  expect(rail.width).toBeLessThanOrEqual(56);
  await expect(page.locator('#screenshot-file-name')).toHaveCSS('text-overflow', 'ellipsis');
  const pageFits = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
  expect(pageFits).toBe(true);
});
test('screenshot editor crops, blurs, masks, undoes, redoes and exports an opaque PNG', async ({ page }) => {
  const source = await makeScreenshotPng(page);
  const sourceFile = page.locator('#screenshot-file-input');
  await sourceFile.setInputFiles({ name: 'synthetic-screen.png', mimeType: 'image/png', buffer: source });
  const canvas = page.locator('#screenshot-canvas');
  await expect(canvas).toBeVisible();
  await expect(page.locator('#screenshot-filebar')).toHaveClass(/flex/);
  await expect(page.locator('#screenshot-dimensions')).toContainText('120 × 80');

  await page.getByRole('button', { name: 'Blur', exact: true }).click();
  await dragCanvasRegion(page, canvas, 5, 5, 20, 20);
  await expect.poll(() => operationCount(page)).toBe(1);
  await expect(page.locator('#screenshot-undo-button')).toBeEnabled();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(() => operationCount(page)).toBe(0);
  await page.getByRole('button', { name: 'Redo' }).click();
  await expect.poll(() => operationCount(page)).toBe(1);

  await page.getByRole('button', { name: 'Crop', exact: true }).click();
  await dragCanvasRegion(page, canvas, 10, 10, 100, 60);
  await expect(page.locator('#screenshot-crop-apply')).toBeVisible();
  await expect(page.locator('#screenshot-dimensions')).toContainText('120 × 80');
  await page.keyboard.press('Enter');
  await expect(page.locator('#screenshot-dimensions')).toContainText('100 × 60');
  await page.getByRole('button', { name: 'Mask', exact: true }).click();
  await page.locator('#screenshot-colour').evaluate(input => {
    input.value = '#ff00ff';
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await dragCanvasRegion(page, canvas, 10, 10, 15, 15);

  const responsePromise = page.waitForResponse(response => new URL(response.url()).pathname === '/api/screenshot/edit');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  const response = await responsePromise;
  expect(response.status()).toBe(200);
  expect(response.headers()['content-type']).toContain('image/png');
  await expect(page.getByRole('link', { name: 'Download screenshot-edited.png' })).toBeVisible();
  await expect(page.locator('#screenshot-copy-button')).toBeEnabled();

  const downloadReady = page.waitForEvent('download');
  await page.getByRole('link', { name: 'Download screenshot-edited.png' }).click();
  const download = await downloadReady;
  expect(download.suggestedFilename()).toBe('screenshot-edited.png');
  const edited = await page.evaluate(async base64 => {
    const binary = atob(base64);
    const bytes = Uint8Array.from(binary, character => character.charCodeAt(0));
    const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
    const output = document.createElement('canvas');
    output.width = bitmap.width;
    output.height = bitmap.height;
    const context = output.getContext('2d', { willReadFrequently: true });
    context.drawImage(bitmap, 0, 0);
    const pixel = [...context.getImageData(17, 17, 1, 1).data];
    bitmap.close();
    return { width: output.width, height: output.height, pixel };
  }, (await fs.readFile(await download.path())).toString('base64'));
  expect(edited.width).toBe(100);
  expect(edited.height).toBe(60);
  expect(edited.pixel).toEqual([255, 0, 255, 255]);

  await chooseSaveFormat(page, 'JPEG');
  const jpegResponsePromise = page.waitForResponse(response => new URL(response.url()).pathname === '/api/screenshot/edit');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  const jpegResponse = await jpegResponsePromise;
  expect(jpegResponse.status()).toBe(200);
  expect(jpegResponse.headers()['content-type']).toContain('image/jpeg');
  const jpegDownloadReady = page.waitForEvent('download');
  await page.getByRole('link', { name: 'Download screenshot-edited.jpg' }).click();
  const jpegDownload = await jpegDownloadReady;
  const jpeg = await fs.readFile(await jpegDownload.path());
  expect(jpegDownload.suggestedFilename()).toBe('screenshot-edited.jpg');
  expect([...jpeg.subarray(0, 3)]).toEqual([0xff, 0xd8, 0xff]);

  await expect(sourceFile).toHaveValue('');
  await expect(page.locator('#screenshot-dock-hint')).toContainText('Saved ✓');
});

async function openSourceImage(page) {
  await page.locator('#screenshot-file-input').setInputFiles({ name: 'slice-three.png', mimeType: 'image/png', buffer: await makeScreenshotPng(page) });
  await expect(page.locator('#screenshot-canvas')).toBeVisible();
  // Choosing a tool moves focus to the canvas, so the editor's own keys apply (not the hidden file input).
  await page.locator('#screenshot-tool-select').click();
}

// The number of annotations in the open image. The top row no longer shows an edit counter (PM-13), so tests read the state.
function operationCount(page) {
  return page.evaluate(() => officekitScreenshot.operations.length);
}

// Counted buttons (AGENTS.md "Button Limit"): visible .btn buttons and menu summaries on the editor's own screen, the
// empty state's Choose image… included. Text links, rail and segmented controls are not counted. Items inside a menu are
// not counted on purpose: the Save formats, the image menu's items, the shape and stamp pickers and the Outline, Border
// and Position popovers are layers over the screen, and their own items are not separate buttons on it. The approved
// mock counts its menu triggers ("Image menu (…)") and not their items. Their summaries still count.
async function countedVisibleButtons(page) {
  return page.evaluate(() => [...document.querySelectorAll('#screenshot-filebar summary.btn, #screenshot-editor-shell button.btn, #screenshot-editor-shell summary.btn, #screenshot-source-actions button.btn, #screenshot-action-dock button.btn, #screenshot-action-dock summary.btn')]
    .filter(element => element.getClientRects().length > 0
      && !(element.closest('details') && !element.closest('summary'))
      && !/\b(?:link|screenshot-tool)\b/.test(element.className) && !element.hasAttribute('aria-pressed'))
    .map(element => element.id || element.getAttribute('aria-label') || element.textContent.trim().slice(0, 30)));
}

// Pointer hit test: the element at the centre of a locator, or one of its descendants (UX-2, UX-3, UX-17, UX-18).
async function hitByPoint(page, locator) {
  return locator.evaluate(node => {
    const box = node.getBoundingClientRect();
    const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    return Boolean(hit && (hit === node || node.contains(hit)));
  });
}

// Visible direct children of the options strip whose boxes overlap (UX-18: a title drawn over a swatch row).
async function visibleStripOverlaps(page) {
  return page.evaluate(() => {
    const boxes = [...document.querySelectorAll('#screenshot-options-bar > *')].filter(node => node.getClientRects().length > 0)
      .map(node => ({ name: node.id || node.getAttribute('aria-label') || node.textContent.trim().slice(0, 20), rect: node.getBoundingClientRect() }));
    const pairs = [];
    for (let i = 0; i < boxes.length; i += 1) for (let j = i + 1; j < boxes.length; j += 1) {
      const a = boxes[i].rect, b = boxes[j].rect;
      if (a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) pairs.push([boxes[i].name, boxes[j].name]);
    }
    return pairs;
  });
}

// A click at an image pixel of the canvas (the canvas is drawn at its displayed size).
async function clickCanvasPixel(page, x, y) {
  const canvas = page.locator('#screenshot-canvas');
  const box = await canvas.boundingBox();
  const dimensions = await canvas.evaluate(node => ({ width: node.width, height: node.height }));
  await page.mouse.click(box.x + x * box.width / dimensions.width, box.y + y * box.height / dimensions.height);
}

// Dispatches one drag event on the window with image files, or text only (no Files type).
function dispatchWindowDrag(page, type, { files = [], text = null } = {}) {
  return page.evaluate(({ type, files, text }) => {
    const transfer = new DataTransfer();
    for (const file of files) transfer.items.add(new File([new Uint8Array(file.bytes)], file.name, { type: file.type }));
    if (text != null) transfer.setData('text/plain', text);
    const event = new DragEvent(type, { dataTransfer: transfer, bubbles: true, cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  }, { type, files, text });
}

test('PNG · optimized sends the edited PNG to Media Toolkit and keeps the editor image (QA-3)', async ({ page }) => {
  await page.locator('#screenshot-file-input').setInputFiles({ name: 'optimize.png', mimeType: 'image/png', buffer: await makeScreenshotPng(page) });
  await expect(page.locator('#screenshot-export-button')).toBeEnabled();
  await page.locator('#screenshot-save-menu > summary').click();
  await page.getByRole('menuitemradio', { name: 'PNG · optimized', exact: true }).click();
  const editRequest = page.waitForRequest(request => new URL(request.url()).pathname === '/api/screenshot/edit');
  const stagingRequest = page.waitForRequest(request => new URL(request.url()).pathname === '/api/media-image-stagings');
  await page.locator('#screenshot-export-button').click();
  // Anchored: "png-optimized" must not match, so the value is exactly png (QA-3).
  expect((await editRequest).postData()).toMatch(/name="format"\r\n\r\npng\r\n/);
  expect((await stagingRequest).postData()).toMatch(/filename="[^"]+\.png"/);
  // The hand-off opens Media Toolkit (the converter tab in its Media Toolkit mode).
  await expect(page.locator('#tab-converter')).toBeVisible();
  // The editor keeps its image and its edits; only the hand-off leaves the app.
  expect(await page.evaluate(() => officekitScreenshot.bitmap !== null && officekitScreenshot.original !== null)).toBe(true);
});

test('an image dragged over the empty editor highlights the drop zone, and dropping it opens the image (SE-1, QA-4)', async ({ page }) => {
  const base64 = (await makeScreenshotPng(page)).toString('base64');
  const drag = (type, relatedTarget = null) => page.evaluate(({ type, base64, relatedTarget }) => {
    const bytes = Uint8Array.from(atob(base64), character => character.charCodeAt(0));
    const transfer = new DataTransfer();
    transfer.items.add(new File([bytes], 'dropped.png', { type: 'image/png' }));
    window.dispatchEvent(new DragEvent(type, { dataTransfer: transfer, bubbles: true, cancelable: true, relatedTarget }));
  }, { type, base64, relatedTarget });
  await drag('dragenter');
  await expect(page.locator('#screenshot-source-actions')).toHaveAttribute('data-drop-active', 'true');
  await drag('dragleave');
  await expect(page.locator('#screenshot-source-actions')).not.toHaveAttribute('data-drop-active');
  await drag('drop');
  await expect(page.locator('#screenshot-canvas')).toBeVisible();
  await expect(page.locator('#screenshot-file-name')).toHaveText('dropped.png');
  // Settle before the test ends: the loader's /api calls finish while the context routes are still live (QA-9).
  await expect(page.locator('#screenshot-dimensions')).toContainText('120 × 80');
  await page.waitForLoadState('networkidle');
});

// A drop test that ends with a request still in flight must not fail teardown (QA-9).
test.afterEach(async ({ context }) => {
  await context.unrouteAll({ behavior: 'ignoreErrors' });
});

test('crop shows Apply crop and Cancel, hides Copy and Save, Esc restores them, and Apply makes a smaller image', async ({ page }) => {
  await openSourceImage(page);
  await page.getByRole('button', { name: 'Crop', exact: true }).click();
  await dragCanvasRegion(page, page.locator('#screenshot-canvas'), 10, 10, 60, 40);
  await expect(page.locator('#screenshot-crop-apply')).toBeVisible();
  await expect(page.locator('#screenshot-crop-cancel')).toBeVisible();
  await expect(page.locator('#screenshot-copy-button')).toBeHidden();
  await expect(page.locator('#screenshot-export-button')).toBeHidden();
  await expect(page.locator('#screenshot-crop-size')).toContainText(' × ');
  await expect(page.locator('#screenshot-dimensions')).toContainText('120 × 80', { timeout: 1000 });
  // AGENTS.md Button Limit: at most three counted buttons on screen. A failure prints every visible counted button.
  const counted = await countedVisibleButtons(page);
  expect(counted.length, `visible counted buttons: ${counted.join(', ')}`).toBeLessThanOrEqual(3);

  await page.keyboard.press('Escape');
  await expect(page.locator('#screenshot-copy-button')).toBeVisible();
  await expect(page.locator('#screenshot-export-button')).toBeVisible();
  await expect(page.locator('#screenshot-crop-apply')).toBeHidden();

  await page.getByRole('button', { name: 'Crop', exact: true }).click();
  await dragCanvasRegion(page, page.locator('#screenshot-canvas'), 10, 10, 100, 60);
  await page.locator('#screenshot-crop-apply').click();
  await expect(page.locator('#screenshot-dimensions')).toContainText('100 × 60');
  await expect(page.locator('#screenshot-copy-button')).toBeVisible();
});

test('while dragging a rectangle, the mark is drawn as an SVG shape over the canvas', async ({ page }) => {
  await openSourceImage(page);
  await page.keyboard.press('r');
  const box = await page.locator('#screenshot-canvas').boundingBox();
  await page.mouse.move(box.x + 20, box.y + 15);
  await page.mouse.down();
  await page.mouse.move(box.x + 70, box.y + 50, { steps: 4 });
  await expect(page.locator('#screenshot-canvas-stage svg rect').first()).toBeAttached();
  await page.mouse.up();
  await expect(page.locator('#screenshot-canvas-stage svg rect')).toHaveCount(0);
});

test('holding Space pans, and releasing it restores the previous tool', async ({ page }) => {
  await openSourceImage(page);
  await page.locator('#screenshot-tool-freehand').click();
  expect(await page.evaluate(() => officekitScreenshot.tool)).toBe('freehand');
  await page.keyboard.down('Space');
  expect(await page.evaluate(() => officekitScreenshot.tool)).toBe('pan');
  await page.keyboard.up('Space');
  expect(await page.evaluate(() => officekitScreenshot.tool)).toBe('freehand');
});

test('? opens the shortcut sheet and Escape closes it', async ({ page }) => {
  await openSourceImage(page);
  await page.keyboard.press('?');
  await expect(page.locator('#screenshot-shortcuts')).toBeVisible();
  await expect(page.locator('#screenshot-shortcuts')).toContainText('Keyboard shortcuts');
  await page.keyboard.press('Escape');
  await expect(page.locator('#screenshot-shortcuts')).toBeHidden();
});

test('the rail tooltips show their letters and the Pan tool is gone', async ({ page }) => {
  await openSourceImage(page);
  await expect(page.locator('#screenshot-tool-select')).toHaveAttribute('data-tip', /· V$/);
  await expect(page.locator('#screenshot-tool-freehand')).toHaveAttribute('data-tip', /· P$/);
  await expect(page.locator('#screenshot-tool-text')).toHaveAttribute('data-tip', /· T$/);
  await expect(page.locator('#screenshot-tool-pan')).toHaveCount(0);
});

test('tool rail buttons share one 40px square and one vertical axis', async ({ page }) => {
  await page.locator('#screenshot-file-input').setInputFiles({ name: 'alignment-test.png', mimeType: 'image/png', buffer: await makeScreenshotPng(page) });
  await expect(page.locator('#screenshot-toolbar')).toBeVisible();
  const metrics = await page.locator('#screenshot-toolbar > button, #screenshot-toolbar > details > summary').evaluateAll(nodes => nodes.map(node => {
    const rect = node.getBoundingClientRect();
    return { id: node.id || node.getAttribute('aria-label'), width: Math.round(rect.width), height: Math.round(rect.height), centerX: Math.round(rect.left + rect.width / 2) };
  }));
  expect(metrics.length).toBeGreaterThanOrEqual(12);
  for (const metric of metrics) {
    expect(metric.width, metric.id).toBe(40);
    expect(metric.height, metric.id).toBe(40);
  }
  const axis = metrics.map(metric => metric.centerX);
  expect(Math.max(...axis) - Math.min(...axis)).toBeLessThanOrEqual(1);
});
test('options bar controls share uniform height and precise vertical center alignment', async ({ page }) => {
  await page.locator('#screenshot-file-input').setInputFiles({ name: 'options-alignment.png', mimeType: 'image/png', buffer: await makeScreenshotPng(page) });
  await page.locator('#screenshot-shape-picker summary').click();
  await page.locator('#screenshot-tool-rectangle').click();

  await expect(page.locator('#screenshot-strip-width')).toBeVisible();
  await expect(page.locator('#screenshot-strip-outline')).toBeVisible();

  const optionsMetrics = await page.evaluate(() => {
    const desc = document.getElementById('screenshot-tool-description');
    const strokeControl = document.getElementById('screenshot-strip-width');
    const outerControl = document.getElementById('screenshot-strip-outline');

    const getMetrics = el => {
      const rect = el.getBoundingClientRect();
      return {
        id: el.id,
        height: Math.round(rect.height),
        centerY: Math.round(rect.top + rect.height / 2),
      };
    };

    return {
      // The 28 px rule is for the segmented Width control (26 px segments and a 1 px border). The Outline swatches are
      // 18 px by design, and the colour input and width slider sit inside their popovers, closed here.
      inputs: [strokeControl.querySelector('[role="group"]')].map(getMetrics),
      rowItems: [desc, strokeControl, outerControl].map(getMetrics),
    };
  });

  // Inputs, selects, and buttons in the sub-toolbar must share 28px height
  for (const item of optionsMetrics.inputs) {
    expect(item.height).toBeGreaterThanOrEqual(27);
    expect(item.height).toBeLessThanOrEqual(29);
  }

  // Controls on the same flex line in the options bar must have aligned vertical centers (within 2px)
  const lines = new Map();
  for (const item of optionsMetrics.rowItems) {
    const lineKey = Math.round(item.centerY / 20) * 20;
    if (!lines.has(lineKey)) lines.set(lineKey, []);
    lines.get(lineKey).push(item.centerY);
  }
  for (const [, ys] of lines) {
    expect(Math.max(...ys) - Math.min(...ys)).toBeLessThanOrEqual(2);
  }
});

test('the options strip shows only the active tool controls when switching Rectangle, Mask and Blur', async ({ page }) => {
  await page.locator('#screenshot-file-input').setInputFiles({ name: 'strip-switch.png', mimeType: 'image/png', buffer: await makeScreenshotPng(page) });
  const allControls = ['colour', 'fill', 'outline', 'border', 'width', 'size', 'block', 'note', 'marklinks'];
  const expectations = [
    { tool: 'rectangle', shown: ['colour', 'outline', 'width'] },
    { tool: 'mask', shown: ['colour'] },
    { tool: 'blur', shown: ['note'] },
  ];
  for (const { tool, shown } of expectations) {
    if (tool === 'rectangle') {
      await page.locator('#screenshot-shape-picker summary').click();
      await page.locator('#screenshot-tool-rectangle').click();
    } else {
      await page.getByRole('button', { name: tool === 'mask' ? 'Mask' : 'Blur', exact: true }).click();
    }
    for (const control of allControls) {
      const slot = page.locator(`#screenshot-strip-${control}`);
      if (shown.includes(control)) {
        await expect(slot, `${tool}: ${control} is shown`).toBeVisible();
        const box = await slot.boundingBox();
        expect(box?.width ?? 0, `${tool}: ${control} has width`).toBeGreaterThan(0);
        expect(box?.height ?? 0, `${tool}: ${control} has height`).toBeGreaterThan(0);
      } else {
        await expect(slot, `${tool}: ${control} is hidden`).toBeHidden();
      }
    }
  }
});

test('the shortcut picker is in Settings, not the empty state, and changing it sends screenshot_shortcut_configure', async ({ page }) => {
  await page.addInitScript(() => {
    window.__shortcutCalls = [];
    window.__TAURI__ = {
      core: { invoke: async (command, args = {}) => {
        if (command === 'screenshot_shortcut_configure') window.__shortcutCalls.push(args);
        return null;
      } },
      event: { listen: async () => () => {} },
    };
  });
  // The init script applies to the next navigation, so the page reloads with the stubbed bridge.
  await page.goto('/');
  await page.evaluate(() => switchTab('screenshot'));
  await expect(page.locator('#screenshot-select-button')).toBeVisible();
  await expect(page.locator('#tab-screenshot #screenshot-shortcut')).toHaveCount(0);

  // Settings › Screenshots holds the shortcut, above the capture bar (Settings regroup, 2026-12-04).
  await page.evaluate(() => window.officekitOpenSettings('screenshots'));
  const pane = page.locator('[data-settings-pane="screenshots"]');
  const picker = pane.locator('#screenshot-shortcut');
  await expect(pane.locator('#screenshot-shortcut-row')).toBeVisible();
  await expect(picker).toHaveValue('1');
  await picker.selectOption('2');
  await expect.poll(() => page.evaluate(() => window.__shortcutCalls.at(-1))).toEqual({ choice: 2 });
  await picker.selectOption('0');
  await expect.poll(() => page.evaluate(() => window.__shortcutCalls.at(-1))).toEqual({ choice: 0 });
});

test('the counted buttons are exactly the ones each editor state shows (QA-2, AGENTS.md Button Limit)', async ({ page }) => {
  const loaded = ['Image menu', 'screenshot-copy-button', 'screenshot-export-button'];
  await expect(page.locator('#screenshot-source-actions')).toBeVisible();
  expect(await countedVisibleButtons(page)).toEqual(['screenshot-select-button']);

  await openSourceImage(page);
  expect(await countedVisibleButtons(page)).toEqual(loaded);

  // A selected mark: Position… and Delete are text links, so the list is unchanged.
  await page.keyboard.press('r');
  await dragCanvasRegion(page, page.locator('#screenshot-canvas'), 10, 10, 60, 40);
  await page.keyboard.press('v');
  await clickCanvasPixel(page, 40, 30);
  await expect(page.locator('#screenshot-strip-marklinks')).toBeVisible();
  expect(await countedVisibleButtons(page)).toEqual(loaded);
  await page.keyboard.press('Escape');

  // A text box open for typing: the textarea is not a button.
  await page.keyboard.press('t');
  await clickCanvasPixel(page, 80, 60);
  await expect(page.locator('#screenshot-canvas-stage textarea')).toBeVisible();
  expect(await countedVisibleButtons(page)).toEqual(loaded);
  await page.keyboard.press('Escape');

  // A pending crop: Apply is counted, Cancel is a text link, and Copy and Save step aside.
  await page.getByRole('button', { name: 'Crop', exact: true }).click();
  await dragCanvasRegion(page, page.locator('#screenshot-canvas'), 10, 10, 60, 40);
  await expect(page.locator('#screenshot-crop-apply')).toBeVisible();
  expect(await countedVisibleButtons(page)).toEqual(['Image menu', 'screenshot-crop-apply']);
  await page.keyboard.press('Escape');

  // The shortcut sheet is a dialog over the same screen.
  await page.keyboard.press('?');
  await expect(page.locator('#screenshot-shortcuts')).toBeVisible();
  expect(await countedVisibleButtons(page)).toEqual(loaded);
});

test('Escape closes an open Save menu (QA-2)', async ({ page }) => {
  await openSourceImage(page);
  await page.locator('#screenshot-save-menu > summary').click();
  await expect(page.locator('#screenshot-save-menu')).toHaveAttribute('open', '');
  await page.keyboard.press('Escape');
  await expect(page.locator('#screenshot-save-menu')).not.toHaveAttribute('open', '');
});

test('⌘= zooms in, ⌘− zooms out by about a fifth, and ⌘0 fits the image (QA-5, SE-10)', async ({ page }) => {
  await openSourceImage(page);
  const zoom = () => page.evaluate(() => officekitScreenshot.zoom);
  const fitted = await zoom();
  await page.keyboard.press('ControlOrMeta+=');
  await expect.poll(zoom).toBeCloseTo(fitted * 1.2, 3);
  await page.keyboard.press('ControlOrMeta+-');
  await expect.poll(zoom).toBeCloseTo(fitted, 3);
  await page.keyboard.press('ControlOrMeta+=');
  await page.keyboard.press('ControlOrMeta+0');
  await expect.poll(zoom).toBe(1);
});

test('the Shapes flyout items take the pointer, only its summary reads as pressed, and Rounded has an icon (PM-17, UX-2)', async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 800 });
  await openSourceImage(page);
  await page.locator('#screenshot-shape-picker > summary').click();
  for (const name of ['Rectangle', 'Rounded rectangle', 'Circle', 'Line']) {
    expect(await hitByPoint(page, page.locator(`#screenshot-shape-picker [aria-label="${name}"]`)), name).toBe(true);
  }
  // While the flyout is open the rail's active tool is not pressed; the open summary is the only pressed control.
  expect(await page.evaluate(() => getComputedStyle(document.getElementById('screenshot-tool-select')).backgroundColor)).toBe('rgba(0, 0, 0, 0)');
  await expect(page.locator('#screenshot-shape-picker [aria-label="Rounded rectangle"] svg')).toBeVisible();
});

test('the Outline and Border popovers take the pointer from the options strip (UX-17)', async ({ page }) => {
  await openSourceImage(page);
  await page.locator('#screenshot-tool-freehand').click();
  await page.locator('#screenshot-strip-outline > summary').click();
  expect(await hitByPoint(page, page.locator('#screenshot-outline-width')), 'Outline width').toBe(true);
  await page.locator('#screenshot-tool-highlight').click();
  await page.locator('#screenshot-strip-border > summary').click();
  expect(await hitByPoint(page, page.locator('#screenshot-border-width')), 'Border width').toBe(true);
});

test('Position… opens its X, Y, W and H inputs by pointer (UX-3, SE-6)', async ({ page }) => {
  await openSourceImage(page);
  await page.keyboard.press('r');
  await dragCanvasRegion(page, page.locator('#screenshot-canvas'), 10, 10, 60, 40);
  await page.keyboard.press('v');
  await clickCanvasPixel(page, 40, 30);
  await page.locator('#screenshot-position-link').click();
  await expect(page.locator('#screenshot-position-popover')).toBeVisible();
  expect(await hitByPoint(page, page.locator('#screenshot-region-x')), 'X').toBe(true);
  expect(await hitByPoint(page, page.locator('#screenshot-region-height')), 'H').toBe(true);
});

test('at 1100 x 800 with a mark selected the strip fits: Position… and Delete are on screen and take the pointer (UX-18, SE-12)', async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 800 });
  await openSourceImage(page);
  await page.keyboard.press('r');
  await dragCanvasRegion(page, page.locator('#screenshot-canvas'), 10, 10, 60, 40);
  await page.keyboard.press('v');
  await clickCanvasPixel(page, 40, 30);
  await expect(page.locator('#screenshot-delete-link')).toBeVisible();
  expect(await page.locator('#screenshot-options-bar').evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
  // The title is never squeezed (flex-shrink 0): its text is not cut.
  expect(await page.locator('#screenshot-tool-description').evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
  expect(await hitByPoint(page, page.locator('#screenshot-position-link')), 'Position…').toBe(true);
  expect(await hitByPoint(page, page.locator('#screenshot-delete-link')), 'Delete').toBe(true);
  expect(await visibleStripOverlaps(page)).toEqual([]);
});

test('at 900 px with a mark selected no strip items overlap (UX-18)', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 800 });
  await openSourceImage(page);
  await page.keyboard.press('r');
  await dragCanvasRegion(page, page.locator('#screenshot-canvas'), 10, 10, 60, 40);
  await page.keyboard.press('v');
  await clickCanvasPixel(page, 40, 30);
  await expect(page.locator('#screenshot-delete-link')).toBeVisible();
  expect(await visibleStripOverlaps(page)).toEqual([]);
});

test('Enter on a focused "Cancel" cancels a pending crop instead of applying it (CR-17)', async ({ page }) => {
  await openSourceImage(page);
  await page.getByRole('button', { name: 'Crop', exact: true }).click();
  await dragCanvasRegion(page, page.locator('#screenshot-canvas'), 10, 10, 60, 40);
  await page.locator('#screenshot-crop-cancel').focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#screenshot-crop-apply')).toBeHidden();
  await expect(page.locator('#screenshot-dimensions')).toContainText('120 × 80');
});

test('a one-line text box stays one line tall and inside the image (UX-11)', async ({ page }) => {
  await openSourceImage(page);
  await page.keyboard.press('t');
  await clickCanvasPixel(page, 60, 70);
  const input = page.locator('#screenshot-canvas-stage textarea');
  await input.fill('Then press Save');
  const box = await input.boundingBox();
  const canvas = await page.locator('#screenshot-canvas').boundingBox();
  expect(box.height).toBeLessThan(60);
  expect(box.y + box.height).toBeLessThanOrEqual(canvas.y + canvas.height + 1);
});

test('a text drag does not highlight the drop zone, and a file drag does (QA-10)', async ({ page }) => {
  const zone = page.locator('#screenshot-source-actions');
  const png = { name: 'dropped.png', type: 'image/png', bytes: Array.from(await makeScreenshotPng(page)) };
  await page.evaluate(() => switchTab('screenshot'));
  await dispatchWindowDrag(page, 'dragenter', { text: 'some words' });
  await expect(zone).not.toHaveAttribute('data-drop-active');
  await dispatchWindowDrag(page, 'dragenter', { files: [png] });
  await expect(zone).toHaveAttribute('data-drop-active', 'true');
  await dispatchWindowDrag(page, 'dragleave', { files: [png] });
  await expect(zone).not.toHaveAttribute('data-drop-active');
});

test('dragover over an empty editor is accepted for files and not for text (QA-10)', async ({ page }) => {
  const png = { name: 'dropped.png', type: 'image/png', bytes: Array.from(await makeScreenshotPng(page)) };
  await page.evaluate(() => switchTab('screenshot'));
  expect(await dispatchWindowDrag(page, 'dragover', { files: [png] })).toBe(true);
  expect(await dispatchWindowDrag(page, 'dragover', { text: 'some words' })).toBe(false);
});

test('a drop onto a loaded editor does not replace the image (QA-10)', async ({ page }) => {
  await openSourceImage(page);
  const other = { name: 'other.png', type: 'image/png', bytes: Array.from(await makeScreenshotPng(page)) };
  await page.evaluate(() => { window.__bitmapBeforeDrop = officekitScreenshot.bitmap; });
  await dispatchWindowDrag(page, 'drop', { files: [other] });
  // Loading is asynchronous: let any load that started finish (two frames after no load is running) before checking
  // that the same image object is still open, so a late replacement cannot pass on the first poll.
  await page.waitForFunction(() => officekitScreenshotLoads === 0);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  expect(await page.evaluate(() => officekitScreenshot.bitmap === window.__bitmapBeforeDrop)).toBe(true);
  await expect(page.locator('#screenshot-file-name')).toHaveText('slice-three.png');
});

test('a second image dropped while the first is still loading does not replace it', async ({ page }) => {
  await page.evaluate(() => switchTab('screenshot'));
  const accepts = await page.evaluate(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 4; canvas.height = 4;
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    const before = officekitScreenshotAcceptsDrop();
    // The load is started and the editor asked again in the same task, while the image is still decoding.
    const loading = officekitLoadScreenshot(new File([blob], 'first.png', { type: 'image/png' }));
    const during = officekitScreenshotAcceptsDrop();
    await loading;
    return { before, during, after: officekitScreenshotAcceptsDrop() };
  });
  expect(accepts).toEqual({ before: true, during: false, after: false });
});

test('dropping a non-image file on the empty editor names the formats it takes (QA-10)', async ({ page }) => {
  await page.evaluate(() => switchTab('screenshot'));
  const notes = { name: 'notes.txt', type: 'text/plain', bytes: Array.from(Buffer.from('not an image\n')) };
  await dispatchWindowDrag(page, 'drop', { files: [notes] });
  await expect(page.locator('#screenshot-status')).toContainText('Drop a PNG, JPEG, WebP or TIFF image.');
});


// ---- Stamps, Frame and Auto crop (SF-1 … SF-12, QA-4) ----

const loadedButtons = ['Image menu', 'screenshot-copy-button', 'screenshot-export-button'];

test('a click with Stamp places one stamp, a second click another, and the tool stays on Stamp (SF-1)', async ({ page }) => {
  await openSourceImage(page);
  await page.keyboard.press('n');
  await expect(page.locator('#screenshot-strip-stampsize')).toBeVisible();
  await clickCanvasPixel(page, 40, 30);
  await expect.poll(() => operationCount(page)).toBe(1);
  await clickCanvasPixel(page, 80, 50);
  await expect.poll(() => operationCount(page)).toBe(2);
  const stamps = await page.evaluate(() => officekitScreenshot.operations.map(op => ({ type: op.type, points: op.points.length, size: op.size })));
  expect(stamps.map(op => [op.type, op.points])).toEqual([['stamp', 1], ['stamp', 1]]);
  expect(stamps.every(op => op.size >= 12 && op.size <= 256)).toBe(true);
  expect(await page.evaluate(() => officekitScreenshot.tool)).toBe('stamp');
  expect(await countedVisibleButtons(page)).toEqual(loadedButtons);
});

// The strip's swatches are the 18 px circles their rule sets, not stretched to the app-wide 40 px button minimum, so
// every frame stays choosable at the 1100 px window minimum beside the sidebar (redesign, 2026-12-19).
test('frame swatches are 18 px and all of them show at the window minimum', async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 900 });
  await openSourceImage(page);
  await page.keyboard.press('f');
  await expect(page.locator('#screenshot-strip-frame')).toBeVisible();
  const sizes = await page.locator('#screenshot-frame-swatches .ok-swatch').evaluateAll(nodes => nodes.map(node => [Math.round(node.getBoundingClientRect().width), Math.round(node.getBoundingClientRect().height)]));
  expect(sizes.length).toBeGreaterThan(1);
  for (const size of sizes) expect(size).toEqual([18, 18]);
  await expect(page.getByRole('radio', { name: 'No frame' })).toBeVisible();
});

test('Frame previews the backdrop, reads "framed" in the file bar, and Save sends it as the last edit (SF-5 … SF-7)', async ({ page }) => {
  await openSourceImage(page);
  await page.keyboard.press('f');
  await expect(page.locator('#screenshot-strip-frame')).toBeVisible();
  await page.getByRole('radio', { name: 'Ocean' }).click();
  await expect(page.locator('#screenshot-frame-backdrop')).toBeVisible();
  await expect(page.locator('#screenshot-dimensions')).toContainText('framed');
  expect(await countedVisibleButtons(page)).toEqual(loadedButtons);
  const request = page.waitForRequest(req => req.url().endsWith('/api/screenshot/edit') && /"type"\s*:\s*"frame"/.test(req.postData() || ''));
  await page.locator('#screenshot-export-button').click();
  const body = (await request).postData();
  const operations = JSON.parse(body.match(/name="operations"\r\n\r\n([^\r]*)/)[1]);
  expect(operations.at(-1)).toEqual({ type: 'frame', preset: 'ocean', padding: 'M', corners: 12, shadow: true });
  // None removes it again.
  await page.getByRole('radio', { name: 'No frame' }).click();
  await expect(page.locator('#screenshot-frame-backdrop')).toBeHidden();
  await expect(page.locator('#screenshot-dimensions')).not.toContainText('framed');
});

test('Shift+C finds the edges of a plain margin and proposes them as the pending crop (SF-10, SF-11)', async ({ page }) => {
  // The test image is white with a blue block at 25,20 (45 × 35): a plain margin on every side.
  await openSourceImage(page);
  await page.keyboard.press('Shift+C');
  await expect(page.locator('#screenshot-crop-apply')).toBeVisible();
  await expect(page.locator('#screenshot-crop-auto')).toHaveAttribute('aria-pressed', 'true');
  expect(await page.evaluate(() => ({ ...officekitScreenshot.crop }))).toEqual({ x: 25, y: 20, width: 45, height: 35, auto: true });
  await expect(page.locator('#screenshot-crop-size')).toHaveText('45 × 35');
  await expect(page.locator('#screenshot-dock-hint')).toContainText('trimmed a plain border');
  expect(await page.evaluate(() => officekitScreenshot.tool)).toBe('crop');
  expect(await countedVisibleButtons(page)).toEqual(['Image menu', 'screenshot-crop-apply']);
  expect(await operationCount(page)).toBe(0);
  // Esc leaves the image as it was and releases the chip.
  await page.keyboard.press('Escape');
  await expect(page.locator('#screenshot-crop-auto')).toHaveAttribute('aria-pressed', 'false');
  expect(await operationCount(page)).toBe(0);
});
