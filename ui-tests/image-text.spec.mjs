import { expect, test } from '@playwright/test';
import { routeAuthenticatedApi, waitForAppReady } from './authenticated-app.mjs';

// Copy text (owner-approved mock ocr-copy-text, 2026-12-13): the Screenshot editor's Copy text tool and
// Images › Image to text. Apple Vision is covered by the Swift and Python tests; here the route is faked so the
// result is the same on every machine. The clipboard is faked too, to read back what was copied.

const LINES = [
  { text: 'Invoice 2041', x: 40, y: 40, width: 300, height: 40 },
  { text: 'Due 15 January', x: 40, y: 120, width: 320, height: 40 },
  { text: 'Total 1,250.00', x: 40, y: 200, width: 340, height: 40 },
];
const READ = { text: LINES.map(line => line.text).join('\n'), lines: LINES, width: 800, height: 600, language: 'en', engine: 'vision' };

async function start(page, { reply = { status: 200, body: READ } } = {}) {
  await page.addInitScript(() => {
    try { localStorage.setItem('officekit.favorites.seeded.v1', '1'); } catch { /* storage blocked */ }
    window.__copied = [];
    window.officekitCopyResultTextForTests = text => { window.__copied.push(text); };
  });
  await routeAuthenticatedApi(page);
  const requests = [];
  // Registered after the general route, so it wins for this path.
  await page.route('**/api/image-texts', async route => {
    requests.push(route.request().postDataBuffer()?.length || 0);
    await route.fulfill({ status: reply.status, contentType: 'application/json', body: JSON.stringify(reply.body) });
  });
  await page.goto('/');
  await waitForAppReady(page);
  // Until the release profile loads, selectSearchTool only queues the navigation.
  await page.waitForFunction(() => window.officekitReleaseProfile !== null);
  // The clipboard: record instead of writing, so the test can read it back.
  await page.evaluate(() => { window.officekitCopyResultText = async text => { window.__copied.push(text); }; });
  return requests;
}

async function openEditorImage(page) {
  await page.evaluate(() => switchTab('screenshot'));
  await page.evaluate(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 800; canvas.height = 600;
    const context2d = canvas.getContext('2d');
    context2d.fillStyle = '#fff'; context2d.fillRect(0, 0, 800, 600);
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    const transfer = new DataTransfer();
    transfer.items.add(new File([blob], 'invoice.png', { type: 'image/png' }));
    const input = document.getElementById('screenshot-file-input');
    input.files = transfer.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await expect(page.locator('#screenshot-file-name')).toHaveText('invoice.png');
}

// A point inside line `index`, in page coordinates.
async function linePoint(page, index) {
  const box = await page.locator('#screenshot-canvas').boundingBox();
  const line = LINES[index];
  return { x: box.x + (line.x + 10) / READ.width * box.width, y: box.y + (line.y + line.height / 2) / READ.height * box.height };
}

const dockButtons = page => page.locator('#screenshot-action-dock').evaluate(root => [...root.querySelectorAll('button')]
  .filter(button => button.getClientRects().length && getComputedStyle(button).visibility !== 'hidden' && !button.closest('[hidden]'))
  // The Save format menu is closed, so its items are not on screen (and Save with its caret is one button).
  .filter(button => !button.matches('.link, [aria-haspopup="menu"]') && !button.closest('[role="menu"]'))
  .map(button => button.textContent.trim()));

test('Copy text is the last rail tool; it reads the image, outlines the lines and copies all of them', async ({ page }) => {
  const requests = await start(page);
  await openEditorImage(page);
  const rail = await page.evaluate(() => [...document.querySelectorAll('#screenshot-toolbar > button, #screenshot-toolbar > details > summary')].map(node => node.id));
  expect(rail.at(-1)).toBe('screenshot-tool-copy-text');
  const button = page.locator('#screenshot-tool-copy-text');
  await expect(button).toHaveAttribute('data-tip', 'Copy text · G');
  await expect(button.locator('svg.ok-icon-scan-text')).toBeVisible();
  expect(await dockButtons(page)).toEqual(['Copy', 'Save']);

  await button.click();
  await expect(page.locator('#screenshot-text-summary')).toHaveText('3 lines · English');
  await expect(page.locator('#screenshot-text-hint')).toHaveText('Click lines or drag a box to choose · otherwise all text is copied');
  await expect(button).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#screenshot-text-overlay')).toBeVisible();
  expect(requests).toHaveLength(1);
  expect(requests[0]).toBeGreaterThan(100);
  // The editor is exempt from the three-button limit; Copy text adds one primary action and Save steps down.
  expect(await dockButtons(page)).toEqual(['Copy text', 'Copy', 'Save']);
  await expect(page.locator('#screenshot-copy-text-button')).toHaveClass(/btn-primary/);
  await expect(page.locator('#screenshot-export-button')).not.toHaveClass(/btn-primary/);

  await page.locator('#screenshot-copy-text-button').click();
  await expect.poll(() => page.evaluate(() => window.__copied.at(-1))).toBe(READ.text);
});

test('click, ⇧-click and ⌘C copy only the chosen lines, in reading order; Esc clears, then leaves', async ({ page }) => {
  await start(page);
  await openEditorImage(page);
  await page.keyboard.press('g');
  await expect(page.locator('#screenshot-text-summary')).toHaveText('3 lines · English');
  const third = await linePoint(page, 2);
  const first = await linePoint(page, 0);
  await page.mouse.click(third.x, third.y);
  await page.keyboard.down('Shift');
  await page.mouse.click(first.x, first.y);
  await page.keyboard.up('Shift');
  await expect(page.locator('#screenshot-copy-text-button')).toHaveText('Copy 2 lines');
  await expect(page.locator('#screenshot-dock-hint')).toHaveText('2 of 3 lines chosen');
  await page.keyboard.press('Meta+c');
  await expect.poll(() => page.evaluate(() => window.__copied.at(-1))).toBe('Invoice 2041\nTotal 1,250.00');
  // Choosing lines never edits the image.
  expect(await page.evaluate(() => officekitScreenshot.operations.length)).toBe(0);

  await page.keyboard.press('Escape');
  await expect(page.locator('#screenshot-copy-text-button')).toHaveText('Copy text');
  await page.keyboard.press('Escape');
  await expect(page.locator('#screenshot-tool-copy-text')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('#screenshot-text-actions')).toBeHidden();
  expect(await dockButtons(page)).toEqual(['Copy', 'Save']);
});

test('a drag box chooses the lines it touches, and choosing another tool leaves Copy text', async ({ page }) => {
  await start(page);
  await openEditorImage(page);
  await page.locator('#screenshot-tool-copy-text').click();
  await expect(page.locator('#screenshot-text-summary')).toHaveText('3 lines · English');
  const first = await linePoint(page, 0), second = await linePoint(page, 1);
  await page.mouse.move(first.x - 5, first.y - 5);
  await page.mouse.down();
  await page.mouse.move(second.x + 40, second.y + 5, { steps: 6 });
  await page.mouse.up();
  await expect(page.locator('#screenshot-copy-text-button')).toHaveText('Copy 2 lines');
  await page.locator('#screenshot-tool-copy-text').evaluate(() => officekitScreenshotSetTool('arrow'));
  await expect(page.locator('#screenshot-tool-copy-text')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('#screenshot-text-overlay')).toBeHidden();
});

test('when no reader is available the editor says so and leaves the tool', async ({ page }) => {
  await start(page, { reply: { status: 503, body: { detail: "Text reading isn't available on this Mac.", code: 'TEXT_READING_UNAVAILABLE' } } });
  await openEditorImage(page);
  await page.locator('#screenshot-tool-copy-text').click();
  await expect(page.locator('#screenshot-dock-hint')).toHaveText("Text reading isn't available on this Mac.");
  await expect(page.locator('#screenshot-tool-copy-text')).toHaveAttribute('aria-pressed', 'false');
});

const imagesButtons = page => page.locator('#tab-image-tools .image-tools__body').evaluate(root => [...root.querySelectorAll('button, label.btn')]
  .filter(node => node.getClientRects().length && !node.matches('.link'))
  .map(node => node.textContent.trim()));

const png = async page => Buffer.from(await page.evaluate(async () => {
  const canvas = document.createElement('canvas');
  canvas.width = 800; canvas.height = 600;
  canvas.getContext('2d').fillRect(0, 0, 800, 600);
  const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
  return btoa(String.fromCharCode(...new Uint8Array(await blob.arrayBuffer())));
}), 'base64');

test('Images › Image to text: Choose image, the text appears editable, Copy text and Download .txt', async ({ page }) => {
  await start(page);
  expect(await page.evaluate(() => selectSearchTool('image_text'))).toBe(true);
  await expect(page.locator('#tab-image-tools')).toBeVisible();
  await expect(page.locator('#image-tools-view-title')).toHaveText('Image to text');
  await expect(page.locator('.image-tools__rail a[data-slug="image-text"]')).toHaveAttribute('aria-current', 'page');
  expect(await imagesButtons(page)).toEqual(['Choose image']);

  await page.locator('#tab-image-tools input[type=file][data-slot=file]').setInputFiles({ name: 'invoice.png', mimeType: 'image/png', buffer: await png(page) });
  const output = page.locator('[data-role="image-text-output"]');
  await expect(output).toHaveValue(READ.text);
  await expect(output).not.toHaveAttribute('readonly', '');
  await expect(page.locator('#tab-image-tools .ok-action-dock__status')).toHaveText('3 lines · English · read on this Mac with Apple Vision');
  expect(await imagesButtons(page)).toEqual(['Download .txt', 'Copy text']);

  // The text is editable before copying.
  await output.fill('Invoice 2041 (edited)');
  await page.locator('[data-action="copy-text"]').click();
  await expect.poll(() => page.evaluate(() => window.__copied.at(-1))).toBe('Invoice 2041 (edited)');
});

test('Images › Image to text: a read that finishes after leaving the view says nothing in the next one', async ({ page }) => {
  await start(page);
  let release;
  const held = new Promise(resolve => { release = resolve; });
  await page.route('**/api/image-texts', async route => {
    await held;
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(READ) });
  });
  expect(await page.evaluate(() => selectSearchTool('image_text'))).toBe(true);
  await page.locator('#tab-image-tools input[type=file][data-slot=file]').setInputFiles({ name: 'invoice.png', mimeType: 'image/png', buffer: await png(page) });
  await expect(page.locator('#tab-image-tools .ok-action-dock__status')).toHaveText('Reading text…');
  expect(await page.evaluate(() => selectSearchTool('image_data_uri'))).toBe(true);
  await expect(page.locator('#image-tools-view-title')).not.toHaveText('Image to text');
  const status = page.locator('#tab-image-tools .ok-action-dock__status');
  const before = await status.textContent();
  release();
  // Let the late reply arrive and be handled before checking that nothing changed.
  await expect.poll(() => page.evaluate(() => performance.getEntriesByType('resource').filter(entry => entry.name.includes('/api/image-texts')).length)).toBeGreaterThan(0);
  await page.waitForTimeout(300);
  await expect(status).toHaveText(before ?? '');
  await expect(page.getByText('read on this Mac')).toHaveCount(0);
});

// The bar's status line can be seen, not only found in the DOM: the point it is drawn at hits it.
async function expectStatusVisible(page, expected) {
  const status = page.locator('#tab-image-tools .ok-action-dock__status');
  await expect(status).toHaveText(expected);
  const seen = await status.evaluate(element => {
    const box = element.getBoundingClientRect();
    const hit = document.elementFromPoint(box.left + 4, box.top + box.height / 2);
    return box.bottom <= innerHeight && box.top >= 0 && (hit === element || element.contains(hit));
  });
  expect(seen, `"${expected}" is drawn inside the window`).toBe(true);
}

test('Images › Image to text: when no reader is available the bar says so and both buttons stay off', async ({ page }) => {
  await start(page, { reply: { status: 503, body: { detail: "Text reading isn't available on this Mac.", code: 'TEXT_READING_UNAVAILABLE' } } });
  expect(await page.evaluate(() => selectSearchTool('image_text'))).toBe(true);
  await expect(page.locator('#image-tools-view-title')).toHaveText('Image to text');
  await page.locator('#tab-image-tools input[type=file][data-slot=file]').setInputFiles({ name: 'invoice.png', mimeType: 'image/png', buffer: await png(page) });
  await expectStatusVisible(page, "Text reading isn't available on this Mac.");
  await expect(page.locator('[data-action="copy-text"]')).toBeDisabled();
  await expect(page.locator('[data-action="save-text"]')).toBeDisabled();
});

test('at the 1100 x 760 minimum window every rail tool, Copy text last, fits above the dock without moving the page', async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 760 });
  await start(page);
  await openEditorImage(page);
  const fits = await page.evaluate(() => {
    const rail = document.getElementById('screenshot-toolbar').getBoundingClientRect();
    const dock = document.getElementById('screenshot-action-dock').getBoundingClientRect();
    const tools = [...document.querySelectorAll('#screenshot-toolbar .screenshot-tool')].filter(tool => tool.getClientRects().length);
    return { last: tools.at(-1).id, outside: tools.filter(tool => { const box = tool.getBoundingClientRect(); return box.bottom > rail.bottom + 1 || box.bottom > dock.top + 1; }).map(tool => tool.id) };
  });
  expect(fits.last).toBe('screenshot-tool-copy-text');
  expect(fits.outside).toEqual([]);
  const scrollBefore = await page.evaluate(() => [...document.querySelectorAll('*')].reduce((sum, node) => sum + node.scrollTop, 0));
  await page.locator('#screenshot-tool-copy-text').click();
  await expect(page.locator('#screenshot-text-summary')).toHaveText('3 lines · English');
  const scrollAfter = await page.evaluate(() => [...document.querySelectorAll('*')].reduce((sum, node) => sum + node.scrollTop, 0));
  expect(scrollAfter).toBe(scrollBefore);
  await expect(page.locator('#screenshot-tool-description')).toHaveText('Copy text');
  await expect(page.locator('#screenshot-toolbar [aria-pressed="true"]')).toHaveCount(1);
});

test('Images › Image to text: a pasted image with no name is read, and Download .txt names the file after it', async ({ page }) => {
  const requests = await start(page);
  expect(await page.evaluate(() => selectSearchTool('image_text'))).toBe(true);
  await expect(page.locator('#image-tools-view-title')).toHaveText('Image to text');
  await page.evaluate(() => {
    window.__saved = [];
    window.officekitDownloadResultBlob = async (blob, name) => { window.__saved.push(name); return { state: window.__saved.length > 1 ? 'cancelled' : 'saved' }; };
  });
  const bytes = [...await png(page)];
  await page.evaluate(data => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([new Uint8Array(data)], '', { type: 'image/png' }));
    document.dispatchEvent(new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true }));
  }, bytes);
  await expectStatusVisible(page, '3 lines · English · read on this Mac with Apple Vision');
  expect(requests).toHaveLength(1);
  await page.locator('[data-action="save-text"]').click();
  await expect.poll(() => page.evaluate(() => window.__saved.at(-1))).toBe('pasted-image-text.txt');
  await expectStatusVisible(page, 'Text saved.');
  await page.locator('[data-action="save-text"]').click();
  await expectStatusVisible(page, 'Save cancelled.');
});

test('Images › Image to text: a dropped image is read once', async ({ page }) => {
  const requests = await start(page);
  expect(await page.evaluate(() => selectSearchTool('image_text'))).toBe(true);
  await expect(page.locator('#image-tools-view-title')).toHaveText('Image to text');
  const bytes = [...await png(page)];
  await page.evaluate(data => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([new Uint8Array(data)], 'dropped.png', { type: 'image/png' }));
    const zone = document.querySelector('[data-role="image-text-drop"]');
    zone.dispatchEvent(new DragEvent('drop', { dataTransfer: transfer, bubbles: true, cancelable: true }));
  }, bytes);
  await expectStatusVisible(page, '3 lines · English · read on this Mac with Apple Vision');
  await expect(page.locator('[data-role="image-text-output"]')).toHaveValue(READ.text);
  expect(requests).toHaveLength(1);
});

test('Images › Image to text: a slow read of an earlier image never replaces the text of the one chosen after it', async ({ page }) => {
  await start(page);
  let release;
  const held = new Promise(resolve => { release = resolve; });
  let calls = 0;
  const second = { ...READ, text: 'Receipt 77', lines: [{ text: 'Receipt 77', x: 10, y: 10, width: 200, height: 30 }] };
  await page.route('**/api/image-texts', async route => {
    calls += 1;
    if (calls === 1) await held;
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(calls === 1 ? READ : second) });
  });
  expect(await page.evaluate(() => selectSearchTool('image_text'))).toBe(true);
  const input = page.locator('#tab-image-tools input[type=file][data-slot=file]');
  await input.setInputFiles({ name: 'first.png', mimeType: 'image/png', buffer: await png(page) });
  await expect.poll(() => calls).toBe(1);
  await page.locator('#tab-image-tools input[type=file][data-slot=file]').setInputFiles({ name: 'second.png', mimeType: 'image/png', buffer: await png(page) });
  await expect(page.locator('[data-role="image-text-output"]')).toHaveValue('Receipt 77');
  release();
  await page.waitForTimeout(400);
  await expect(page.locator('[data-role="image-text-output"]')).toHaveValue('Receipt 77');
  // The late reply must not take the cache either: coming back shows the second image's text without a new read.
  expect(await page.evaluate(() => selectSearchTool('image_data_uri'))).toBe(true);
  await expect(page.locator('#image-tools-view-title')).not.toHaveText('Image to text');
  expect(await page.evaluate(() => selectSearchTool('image_text'))).toBe(true);
  await expect(page.locator('[data-role="image-text-output"]')).toHaveValue('Receipt 77');
  expect(calls).toBe(2);
});

test('Images › Image to text: an image the reader cannot read is stated in the bar', async ({ page }) => {
  await start(page, { reply: { status: 422, body: { detail: 'This image could not be read.', code: 'INVALID_IMAGE' } } });
  expect(await page.evaluate(() => selectSearchTool('image_text'))).toBe(true);
  await expect(page.locator('#image-tools-view-title')).toHaveText('Image to text');
  await page.locator('#tab-image-tools input[type=file][data-slot=file]').setInputFiles({ name: 'broken.png', mimeType: 'image/png', buffer: await png(page) });
  await expectStatusVisible(page, 'This image could not be read.');
  await expect(page.locator('[data-action="copy-text"]')).toBeDisabled();
});

test('Images › Image to text: an image with no text says so in the bar, and Copy stays off', async ({ page }) => {
  await start(page, { reply: { status: 200, body: { ...READ, text: '', lines: [], language: null } } });
  expect(await page.evaluate(() => selectSearchTool('image_text'))).toBe(true);
  await expect(page.locator('#image-tools-view-title')).toHaveText('Image to text');
  await page.locator('#tab-image-tools input[type=file][data-slot=file]').setInputFiles({ name: 'blank.png', mimeType: 'image/png', buffer: await png(page) });
  await expectStatusVisible(page, 'No text found in this image.');
  await expect(page.locator('[data-action="copy-text"]')).toBeDisabled();
  await expect(page.locator('[data-action="save-text"]')).toBeDisabled();
});
