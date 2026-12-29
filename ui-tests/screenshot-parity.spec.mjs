import { expect, test } from '@playwright/test';
import { at, clickAt, counted, drag, kinds, marks, openEditor, openImage, png, saved, shot, SHOT, start, stripOverlaps, takesPointer, tool, windowDrag } from './screenshot-parity-kit.mjs';

// What the 1.0.190 window's Screenshot Editor browser specs asserted, against the editor as the new window ships it
// (docs/parity/test-migration/browser-pdf-images-screenshots.md says which parked test each one answers). The editor is
// exempt from the three-button limit (AGENTS.md); its counted buttons are still asserted state by state.
const hint = page => page.locator('#screenshot-dock-hint');
const noteBox = page => page.getByRole('textbox', { name: /Annotation text/ });
const LOADED = ['screenshot-copy-button', 'screenshot-export-button'];
const selectedBox = page => page.locator('#screenshot-selection').boundingBox();
// Draws a rectangle and selects it.
async function selectedRectangle(page) {
  await page.keyboard.press('r');
  await drag(page, 10, 10, 60, 40);
  await page.keyboard.press('v');
  await clickAt(page, 40, 30);
  await expect(page.locator('#screenshot-strip-marklinks')).toBeVisible();
}

test('a rectangle is drawn by dragging and a text note by clicking, and Save saves both', async ({ page }) => {
  const { api } = await start(page);
  await openEditor(page);
  await expect(page.locator('#screenshot-action-dock')).toBeHidden();
  await expect(page.locator('#screenshot-source-actions')).toBeVisible();
  await page.locator('#screenshot-file-input').setInputFiles(shot('annotation.png'));
  await expect(page.locator('#screenshot-canvas')).toBeVisible();
  await expect(page.locator('#screenshot-action-dock')).toBeVisible();
  await page.locator('#screenshot-shape-picker summary').click();
  await page.getByRole('button', { name: 'Rectangle', exact: true }).click();
  await drag(page, 5, 5, 30, 20);
  await expect.poll(() => kinds(api)).toEqual(['rectangle']);
  await page.getByRole('button', { name: 'Text', exact: true }).click();
  await clickAt(page, 36, 48);
  await noteBox(page).fill('Review');
  await noteBox(page).press('Escape');
  await expect.poll(() => kinds(api)).toEqual(['rectangle', 'text']);
  expect(marks(api)[1].text).toBe('Review');
  await page.locator('#screenshot-export-button').click();
  await expect(hint(page)).toContainText('Saved ✓');
  expect((await saved(page)).map(f => f.name)).toEqual(['screenshot-edited.png']);
  expect(api.edits.at(-1)).toMatchObject({ format: 'png', operations: [{ type: 'rectangle' }, { type: 'text', text: 'Review' }] });
  await expect(page.locator('#screenshot-copy-button')).toBeEnabled();
});

test('placing text returns to Select, so another press moves the note instead of adding a second one', async ({ page }) => {
  const { api } = await start(page);
  await openImage(page);
  await page.locator('#screenshot-tool-text').click();
  await clickAt(page, 12, 12);
  await noteBox(page).fill('Move');
  await noteBox(page).press('Escape');
  await expect(page.locator('#screenshot-tool-select')).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => kinds(api)).toEqual(['text']);
  await clickAt(page, 14, 13);
  const before = await selectedBox(page), from = await at(page, 14, 13), to = await at(page, 30, 24);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 3 });
  await page.mouse.up();
  await expect(page.locator('#screenshot-tool-hint')).toContainText('Double-click to edit');
  const after = await selectedBox(page);
  expect(after.x).toBeGreaterThan(before.x + 10);
  expect(after.y).toBeGreaterThan(before.y + 10);
  await expect.poll(() => marks(api).length).toBe(1);
  await expect.poll(() => marks(api)[0].x).toBeGreaterThan(20); // the one note, moved
});

test('a new text box starts empty, and an empty one saves nothing', async ({ page }) => {
  const { api } = await start(page);
  await openImage(page);
  await page.locator('#screenshot-tool-text').click();
  await clickAt(page, 12, 12);
  await noteBox(page).fill('Fd');
  await noteBox(page).press('Escape');
  await expect.poll(() => kinds(api)).toEqual(['text']);
  await page.locator('#screenshot-tool-text').click();
  await clickAt(page, 100, 60);
  await expect(noteBox(page)).toHaveCount(1);
  await expect(noteBox(page)).toHaveValue('');
  // A click elsewhere finishes the open (empty) box and opens no second one on top of it.
  await clickAt(page, 90, 20);
  await expect(noteBox(page)).toHaveCount(0);
  await page.locator('#screenshot-export-button').click();
  await expect(hint(page)).toContainText('Saved ✓');
  expect(api.edits.at(-1).operations.map(op => op.text)).toEqual(['Fd']);
});

test('Enter in the text box adds a line, and Escape keeps both lines as one note', async ({ page }) => {
  const { api } = await start(page);
  await openImage(page);
  await page.locator('#screenshot-tool-text').click();
  await clickAt(page, 12, 12);
  await noteBox(page).fill('First');
  await noteBox(page).press('Enter');
  await expect(noteBox(page)).toBeVisible();
  await noteBox(page).pressSequentially('Second');
  await expect(noteBox(page)).toHaveValue('First\nSecond');
  await noteBox(page).press('Escape');
  await expect(noteBox(page)).toHaveCount(0);
  await expect(hint(page)).toContainText('Text saved');
  await expect.poll(() => marks(api).map(op => op.text)).toEqual(['First\nSecond']);
});

test('a one-line text box stays one line tall and inside the picture', async ({ page }) => {
  await start(page);
  await openImage(page);
  await page.keyboard.press('t');
  await clickAt(page, 60, 70);
  const input = page.locator('#screenshot-canvas-stage textarea');
  await input.fill('Then press Save');
  const box = await input.boundingBox(), canvas = await page.locator('#screenshot-canvas').boundingBox();
  expect(box.height).toBeLessThan(60);
  expect(box.y + box.height).toBeLessThanOrEqual(canvas.y + canvas.height + 1);
});

test('Pen draws the pointer’s path while it moves, not a box', async ({ page }) => {
  const { api } = await start(page);
  await openImage(page);
  await page.locator('#screenshot-tool-freehand').click();
  const start_ = await at(page, 10, 10);
  await page.mouse.move(start_.x, start_.y);
  await page.mouse.down();
  for (const [x, y] of [[20, 30], [40, 15], [70, 60]]) { const next = await at(page, x, y); await page.mouse.move(next.x, next.y); }
  const preview = page.locator('#screenshot-canvas-stage svg[aria-hidden="true"] polyline').last();
  await expect(preview).toBeVisible();
  await expect(page.locator('#screenshot-selection')).toBeHidden();
  expect((await preview.getAttribute('points')).split(' ')).toHaveLength(4);
  await page.mouse.up();
  await expect(hint(page)).toContainText('1 mark selected');
  await expect.poll(() => kinds(api)).toEqual(['freehand']);
});

test('while a rectangle is dragged it is drawn as a shape over the picture', async ({ page }) => {
  await start(page);
  await openImage(page);
  await page.keyboard.press('r');
  const box = await page.locator('#screenshot-canvas').boundingBox();
  await page.mouse.move(box.x + 20, box.y + 15);
  await page.mouse.down();
  await page.mouse.move(box.x + 70, box.y + 50, { steps: 4 });
  await expect(page.locator('#screenshot-canvas-stage svg rect').first()).toBeAttached();
  await page.mouse.up();
  await expect(page.locator('#screenshot-canvas-stage svg rect')).toHaveCount(0);
});

test('a stamp, a quarter turn, a pixelated area and the eraser are each one edit, and Undo brings the erased one back', async ({ page }) => {
  const { api } = await start(page);
  await openImage(page);
  await page.locator('#screenshot-stamp-picker summary').click();
  await page.locator('[data-stamp="check"]').click();
  await expect(page.locator('#screenshot-stamp-picker')).not.toHaveAttribute('open');
  await drag(page, 12, 12, 32, 24);
  await expect.poll(() => kinds(api)).toEqual(['stamp']);
  await page.locator('#screenshot-image-menu summary').click();
  await page.locator('#screenshot-rotate').click();
  await expect(page.locator('#screenshot-dimensions')).toContainText('80 × 120');
  await page.locator('#screenshot-tool-pixelate').click();
  await drag(page, 4, 4, 20, 18);
  await expect.poll(() => kinds(api)).toEqual(['stamp', 'rotate', 'pixelate']);
  await page.locator('#screenshot-tool-eraser').click();
  await drag(page, 35, 40, 10, 10);
  await expect(hint(page)).toContainText('annotation erased');
  await expect.poll(() => kinds(api)).toHaveLength(2);
  await page.locator('#screenshot-undo-button').click();
  await expect.poll(() => kinds(api)).toEqual(['stamp', 'rotate', 'pixelate']);
});

test('a click with Stamp places one stamp, a second click another, and the tool stays on Stamp', async ({ page }) => {
  const { api } = await start(page);
  await openImage(page);
  await page.keyboard.press('n');
  await expect(page.locator('#screenshot-strip-stampsize')).toBeVisible();
  await clickAt(page, 40, 30);
  await expect.poll(() => kinds(api)).toEqual(['stamp']);
  await clickAt(page, 80, 50);
  await expect.poll(() => kinds(api)).toEqual(['stamp', 'stamp']);
  expect(marks(api).map(op => op.points.length)).toEqual([1, 1]);
  expect(marks(api).every(op => op.size >= 12 && op.size <= 256)).toBe(true);
  await expect(page.locator('#screenshot-tool-description')).toContainText('Stamp');
  expect(await counted(page)).toEqual(LOADED);
});

test('⌘= zooms in by a fifth, ⌘− back and ⌘0 fits; a large fitted picture grows by one step, not to its full size', async ({ page }) => {
  await start(page);
  await openImage(page);
  const level = page.locator('#screenshot-zoom-level');
  await expect(level).toHaveText('100%');
  await page.keyboard.press('ControlOrMeta+=');
  await expect(level).toHaveText('120%');
  await page.keyboard.press('ControlOrMeta+-');
  await expect(level).toHaveText('100%');
  await page.keyboard.press('ControlOrMeta+=');
  await page.keyboard.press('ControlOrMeta+0');
  await expect(level).toHaveText('100%');
  await page.locator('#screenshot-file-input').setInputFiles(shot('large-image.png', png(2400, 1600)));
  await expect(page.locator('#screenshot-dimensions')).toContainText('2400 × 1600');
  const canvas = page.locator('#screenshot-canvas'), width = () => canvas.evaluate(node => node.getBoundingClientRect().width);
  const before = await width();
  await canvas.focus();
  await page.keyboard.press('ControlOrMeta+=');
  await expect.poll(async () => (await width()) / before).toBeGreaterThan(1.18);
  expect((await width()) / before).toBeLessThan(1.22);
});

test('the Save menu offers four formats, Escape closes it, and Save writes the chosen WebP', async ({ page }) => {
  const { api } = await start(page);
  await openImage(page);
  const menu = page.locator('#screenshot-save-menu');
  await menu.locator('> summary').click();
  await expect(menu).toHaveAttribute('open', '');
  await page.keyboard.press('Escape');
  await expect(menu).not.toHaveAttribute('open', '');
  await menu.locator('> summary').click();
  await expect(menu.locator('[data-save-format]')).toHaveCount(4);
  await expect(menu.locator('[data-save-format]')).toHaveText(['PNG · lossless', 'PNG · optimized', 'JPEG', 'WebP']);
  await expect(menu.locator('[role="menuitemradio"][aria-checked="true"]')).toHaveText('PNG · lossless');
  await menu.locator('[data-save-format]', { hasText: 'WebP' }).click();
  await expect(menu).not.toHaveAttribute('open', '');
  await expect(page.locator('#screenshot-save-format-label')).toHaveText('WebP');
  await expect(page.locator('#screenshot-copy-button')).toBeEnabled();
  await page.locator('#screenshot-export-button').click();
  await expect.poll(async () => (await saved(page)).map(f => f.name)).toEqual(['screenshot-edited.webp']);
  expect(api.edits.at(-1).format).toBe('webp');
  const [file] = await saved(page);
  expect(file.bytes.subarray(0, 4).toString('latin1')).toBe('RIFF');
  expect(file.bytes.subarray(8, 12).toString('latin1')).toBe('WEBP');
});

test('⌘S saves in the chosen format without another click', async ({ page }) => {
  const { api } = await start(page);
  await openImage(page);
  await page.locator('#screenshot-save-menu > summary').click();
  await page.getByRole('menuitemradio', { name: 'JPEG', exact: true }).click();
  await expect(page.locator('#screenshot-save-format-label')).toHaveText('JPEG');
  await page.keyboard.press('ControlOrMeta+s');
  await expect.poll(async () => (await saved(page)).map(f => f.name)).toEqual(['screenshot-edited.jpg']);
  expect(api.edits.at(-1).format).toBe('jpeg');
});

test('Copy puts the edited picture on the clipboard and says so; a clipboard that refuses is said too', async ({ page }) => {
  await start(page);
  await openImage(page);
  await page.locator('#screenshot-copy-button').click();
  await expect(hint(page)).toHaveText('Edited image copied to the clipboard.');
  expect(await page.evaluate(() => window.__clipWrites)).toEqual(['image']);
  await page.evaluate(() => { window.__clipFail = 'Clipboard access denied.'; });
  await page.locator('#screenshot-copy-button').click();
  await expect(page.locator('#toastt')).toHaveText('Clipboard access denied. Report bug'); // 1.0.190's error toast (ui-tests/gaps-images.spec.mjs)
  expect(await page.evaluate(() => window.__clipWrites)).toEqual(['image']);
});

test('a pasted picture opens without the service being asked, and Clear image empties the editor', async ({ page }) => {
  const { api } = await start(page);
  await openEditor(page);
  await expect(page.locator('#screenshot-source-actions')).toBeVisible();
  await expect(page.locator('#screenshot-toolbar')).toBeHidden();
  await page.evaluate(base64 => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([Uint8Array.from(atob(base64), c => c.charCodeAt(0))], 'pasted-screenshot.png', { type: 'image/png' }));
    document.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: transfer }));
  }, SHOT.toString('base64'));
  await expect(page.locator('#screenshot-canvas')).toBeVisible();
  await expect(hint(page)).toContainText('Image ready');
  await expect(page.locator('#screenshot-export-button')).toBeEnabled();
  await expect(page.locator('#screenshot-dimensions')).toContainText('120 × 80');
  await expect(page.locator('#screenshot-file-name')).toHaveText('pasted-screenshot.png');
  await expect(page.locator('#screenshot-source-actions')).toBeHidden();
  for (const id of ['#screenshot-filebar', '#screenshot-toolbar']) await expect(page.locator(id)).toBeVisible();
  expect(api.edits).toEqual([]);
  await page.locator('#screenshot-image-menu summary').click();
  await page.getByRole('menuitem', { name: 'Clear image' }).click();
  await expect(page.locator('#screenshot-canvas')).toBeHidden();
  await expect(page.locator('#screenshot-source-actions')).toBeVisible();
  for (const id of ['#screenshot-filebar', '#screenshot-toolbar', '#screenshot-action-dock']) await expect(page.locator(id)).toBeHidden();
  await expect(page.locator('#screenshot-status')).toContainText('Clipboard contents were not changed');
  expect(api.edits).toEqual([]);
});

test('Paste from clipboard reads the picture the Mac’s clipboard holds', async ({ page }) => {
  await start(page, { clip: { width: 3, height: 2 } });
  await openEditor(page);
  await page.locator('#screenshot-paste-button').click();
  await expect(page.locator('#screenshot-canvas')).toBeVisible();
  await expect(page.locator('#screenshot-dimensions')).toContainText('3 × 2');
  await expect(hint(page)).toContainText('Image ready');
});

// Linux container gap, not yet diagnosed; the macOS CI job runs this test.
test('at the 1100 × 800 window the picture stays above the bar, the rail keeps its width and the file name is set to end in an ellipsis', { tag: '@linux-gap' }, async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 800 });
  await start(page);
  await openImage(page, shot('a-very-long-screenshot-file-name-that-must-truncate-in-the-top-row-at-the-minimum-window-width.png'));
  const box = id => page.locator(id).boundingBox();
  const stage = await box('#screenshot-canvas-stage'), dock = await box('#screenshot-action-dock'), rail = await box('#screenshot-toolbar'), top = await box('#screenshot-filebar');
  expect(stage.y + stage.height).toBeLessThanOrEqual(dock.y + 1);
  expect(stage.height).toBeGreaterThan(200);
  expect(top.height).toBeLessThanOrEqual(48);
  expect(rail.width).toBeLessThanOrEqual(56);
  await expect(page.locator('#screenshot-file-name')).toHaveCSS('text-overflow', 'ellipsis');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
});

test('blur, undo and redo, a crop applied with Enter and a mask in a chosen color are saved as PNG, then as JPEG', async ({ page }) => {
  const { api } = await start(page);
  await openImage(page, shot('synthetic-screen.png'));
  await expect(page.locator('#screenshot-dimensions')).toContainText('120 × 80');
  await page.getByRole('button', { name: 'Blur', exact: true }).click();
  await drag(page, 5, 5, 20, 20);
  await expect.poll(() => kinds(api)).toEqual(['blur']);
  const undo = page.locator('#screenshot-undo-button'), redo = page.locator('#screenshot-redo-button');
  await expect(undo).toBeEnabled();
  await undo.click();
  await expect(undo).toBeDisabled();
  await expect(redo).toBeEnabled();
  await redo.click();
  await expect(undo).toBeEnabled();
  await page.getByRole('button', { name: 'Crop', exact: true }).click();
  await drag(page, 10, 10, 100, 60);
  await expect(page.locator('#screenshot-crop-apply')).toBeVisible();
  await expect(page.locator('#screenshot-dimensions')).toContainText('120 × 80');
  await page.keyboard.press('Enter');
  await expect(page.locator('#screenshot-dimensions')).toContainText('100 × 60');
  await page.getByRole('button', { name: 'Mask', exact: true }).click();
  await page.locator('#screenshot-colour').evaluate(input => { input.value = '#ff00ff'; input.dispatchEvent(new Event('change', { bubbles: true })); });
  await drag(page, 10, 10, 15, 15);
  await expect.poll(() => kinds(api)).toEqual(['blur', 'crop', 'mask']);
  expect(marks(api)[1]).toMatchObject({ type: 'crop', width: 100, height: 60 });
  expect(marks(api)[2].color.toLowerCase()).toBe('#ff00ff');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect.poll(async () => (await saved(page)).map(f => f.name)).toEqual(['screenshot-edited.png']);
  expect(api.edits.at(-1)).toMatchObject({ format: 'png', operations: [{ type: 'blur' }, { type: 'crop' }, { type: 'mask' }] });
  await expect(page.locator('#screenshot-copy-button')).toBeEnabled();
  await page.locator('#screenshot-save-menu > summary').click();
  await page.getByRole('menuitemradio', { name: 'JPEG', exact: true }).click();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect.poll(async () => (await saved(page)).map(f => f.name)).toEqual(['screenshot-edited.png', 'screenshot-edited.jpg']);
  expect([...(await saved(page))[1].bytes.subarray(0, 3)]).toEqual([0xff, 0xd8, 0xff]);
  await expect(hint(page)).toContainText('Saved ✓');
});

test('a pending crop shows Apply crop and Cancel in place of Copy and Save; Esc, or Enter on Cancel, drops it; Apply makes the picture smaller', async ({ page }) => {
  const { api } = await start(page);
  await openImage(page);
  const crop = page.getByRole('button', { name: 'Crop', exact: true }), apply = page.locator('#screenshot-crop-apply');
  await crop.click();
  await drag(page, 10, 10, 60, 40);
  await expect(apply).toBeVisible();
  await expect(page.locator('#screenshot-crop-cancel')).toBeVisible();
  await expect(page.locator('#screenshot-copy-button')).toBeHidden();
  await expect(page.locator('#screenshot-export-button')).toBeHidden();
  await expect(page.locator('#screenshot-crop-size')).toContainText(' × ');
  await expect(page.locator('#screenshot-dimensions')).toContainText('120 × 80');
  expect(await counted(page)).toEqual(['screenshot-crop-apply']);
  await page.keyboard.press('Escape');
  await expect(page.locator('#screenshot-copy-button')).toBeVisible();
  await expect(page.locator('#screenshot-export-button')).toBeVisible();
  await expect(apply).toBeHidden();
  await crop.click();
  await drag(page, 10, 10, 60, 40);
  await page.locator('#screenshot-crop-cancel').focus();
  await page.keyboard.press('Enter');
  await expect(apply).toBeHidden();
  await expect(page.locator('#screenshot-dimensions')).toContainText('120 × 80');
  await crop.click();
  await drag(page, 10, 10, 100, 60);
  await apply.click();
  await expect(page.locator('#screenshot-dimensions')).toContainText('100 × 60');
  await expect(page.locator('#screenshot-copy-button')).toBeVisible();
  await expect.poll(() => kinds(api)).toEqual(['crop']);
});

test('holding Space pans, and letting go gives the tool back', async ({ page }) => {
  await start(page);
  await openImage(page);
  await page.locator('#screenshot-tool-freehand').click();
  const name = page.locator('#screenshot-tool-description');
  await expect(name).toHaveText('Pen');
  await page.keyboard.down('Space');
  await expect(name).toHaveText('Pan');
  await page.keyboard.up('Space');
  await expect(name).toHaveText('Pen');
  expect(await tool(page)).toBe('freehand');
});

test('? opens the shortcut sheet and Escape closes it', async ({ page }) => {
  await start(page);
  await openImage(page);
  await page.keyboard.press('?');
  await expect(page.locator('#screenshot-shortcuts')).toBeVisible();
  await expect(page.locator('#screenshot-shortcuts')).toContainText('Keyboard shortcuts');
  expect(await counted(page)).toEqual(LOADED);
  // In the middle of the window, clear of the traffic lights, with every action on one line (P-296).
  const box = await page.locator('#screenshot-shortcuts').evaluate(node => { const r = node.getBoundingClientRect(); return { dx: Math.abs(r.left - (innerWidth - r.right)), dy: Math.abs(r.top - (innerHeight - r.bottom)), top: r.top, tall: [...node.querySelectorAll('.se-keys-rows dd')].filter(dd => dd.getBoundingClientRect().height > 28).map(dd => dd.textContent), sideways: node.querySelector('.se-keys-body').scrollWidth > node.querySelector('.se-keys-body').clientWidth }; });
  expect(box.dx).toBeLessThanOrEqual(1); expect(box.dy).toBeLessThanOrEqual(1); expect(box.top).toBeGreaterThanOrEqual(24);
  expect(box.tall).toEqual([]); expect(box.sideways).toBe(false);
  await page.setViewportSize({ width: 1100, height: 420 });
  await expect(page.locator('#screenshot-shortcuts-close')).toBeInViewport({ ratio: 1 });
  await expect(page.locator('#screenshot-shortcuts-title')).toBeInViewport({ ratio: 1 });
  await page.keyboard.press('Escape');
  await expect(page.locator('#screenshot-shortcuts')).toBeHidden();
  // Only the sheet closes: Esc once also left the editor (P-296).
  await expect(page.locator('#v-tool #tab-screenshot')).toBeVisible();
  await expect(page.locator('#screenshot-canvas')).toBeVisible();
});

test('Undo and Redo say so, and cover the frame as well as the marks, in the order they were made', async ({ page }) => {
  const { api } = await start(page);
  await openImage(page);
  const undo = page.locator('#screenshot-undo-button'), redo = page.locator('#screenshot-redo-button'), size = page.locator('#screenshot-dimensions');
  await page.keyboard.press('x');
  await drag(page, 10, 10, 60, 40);
  await expect(hint(page)).toHaveText('Pixelate added.');
  await undo.click();
  await expect(hint(page)).toHaveText('Undone.');
  await redo.click();
  await expect(hint(page)).toHaveText('Redone.');
  await page.locator('#screenshot-tool-frame').click();
  await expect(size).toContainText('framed');
  const drawn = api.edits.length;
  await undo.click();
  await expect(hint(page)).toHaveText('Undone.');
  await expect(size).not.toContainText('framed');
  expect(kinds(api)).toEqual(['pixelate']);
  expect(api.edits.length).toBe(drawn); // a frame step does not draw the image again
  await expect(undo).toBeEnabled();
  await undo.click();
  await expect(undo).toBeDisabled();
  await redo.click();
  await expect(hint(page)).toHaveText('Redone.');
  await expect(size).not.toContainText('framed');
  await redo.click();
  await expect(size).toContainText('framed');
  await expect(redo).toBeDisabled();
});

for (const [mark, key, chosen, answer] of [['Pixelate', 'x', 'pixelate', 200], ['Pixelate whose picture fails', 'x', 'pixelate', 500], ['Highlight', 'h', 'highlight', 200]]) test(`Undo while the mark is still being drawn: nothing is said or chosen when its picture comes late · ${mark}`, async ({ page }) => {
  await start(page);
  await openImage(page);
  let release;
  const held = new Promise(resolve => { release = resolve; });
  await page.route('**/api/screenshot/edit', async route => { await held; if (answer === 200) await route.fallback(); else await route.fulfill({ status: answer, json: { detail: 'late failure' } }); });
  await page.keyboard.press(key);
  const sent = page.waitForRequest('**/api/screenshot/edit'), answered = page.waitForResponse('**/api/screenshot/edit');
  await drag(page, 10, 10, 60, 40);
  await sent;
  await page.keyboard.press('ControlOrMeta+z');
  await expect(hint(page)).toHaveText('Undone.');
  await page.evaluate(() => { const node = document.querySelector('#screenshot-dock-hint'); window.__said = []; new MutationObserver(() => window.__said.push(node.textContent)).observe(node, { childList: true, characterData: true, subtree: true }); });
  release();
  await answered;
  await expect(page.locator('#screenshot-undo-button')).toBeDisabled();
  await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 300)));
  expect((await page.evaluate(() => window.__said)).filter(text => text !== 'Undone.')).toEqual([]);
  expect(await tool(page)).toBe(chosen);
});

for (const undone of [true, false]) test(`a mark whose picture fails is told and comes off the image, when a frame was ${undone ? 'put on and undone' : 'put on'} meanwhile`, async ({ page }) => {
  const { api } = await start(page);
  await openImage(page);
  const undo = page.locator('#screenshot-undo-button'), size = page.locator('#screenshot-dimensions');
  let release, failing = true;
  const held = new Promise(resolve => { release = resolve; });
  await page.route('**/api/screenshot/edit', async route => { if (!failing) return route.fallback(); await held; return route.fulfill({ status: 500, json: { detail: 'late failure' } }); });
  await page.keyboard.press('x');
  const sent = page.waitForRequest('**/api/screenshot/edit');
  await drag(page, 10, 10, 60, 40);
  await sent;
  await page.locator('#screenshot-tool-frame').click();
  await expect(size).toContainText('framed');
  if (undone) { await page.keyboard.press('ControlOrMeta+z'); await expect(hint(page)).toHaveText('Undone.'); }
  release();
  // The words of the failure: "Undone." goes away by itself, so its absence would prove nothing.
  await expect(hint(page)).toHaveText(/late failure/);
  if (!undone) { await expect(undo).toBeEnabled(); await undo.click(); await expect(size).not.toContainText('framed'); }
  await expect(undo).toBeDisabled();
  failing = false;
  await page.keyboard.press('h');
  await drag(page, 20, 20, 40, 30);
  await expect(hint(page)).toHaveText('Highlight added.');
  expect(kinds(api)).toEqual(['highlight']); // the failed mark is not sent again
});

test('with Copy text on, Esc closes only the sheet, and no key reaches the image behind it', async ({ page }) => {
  const { api } = await start(page);
  await page.route('**/api/image-texts', route => route.fulfill({ json: { text: 'Invoice 42', engine: 'vision', language: 'en', width: 120, height: 80, lines: [{ text: 'Invoice 42', x: 10, y: 10, width: 80, height: 14 }] } }));
  await openImage(page);
  await page.keyboard.press('x');
  await drag(page, 10, 10, 60, 40);
  await expect.poll(() => kinds(api)).toEqual(['pixelate']);
  await page.keyboard.press('g');
  const copyText = page.locator('#screenshot-tool-copy-text'), sheet = page.locator('#screenshot-shortcuts');
  await expect(copyText).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('?');
  await expect(sheet).toBeVisible();
  for (const key of ['ControlOrMeta+z', 'Shift+C', 'Shift+R', 'g']) await page.keyboard.press(key);
  await expect(page.locator('#screenshot-undo-button')).toBeEnabled();
  await expect(copyText).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
  await expect(copyText).toHaveAttribute('aria-pressed', 'true');
});

test('⌘Z and the tool letters work right after the Width slider was used, and the arrows still move the slider', async ({ page }) => {
  const { api } = await start(page);
  await openImage(page);
  await selectedRectangle(page);
  const slider = page.locator('#screenshot-width-slider'), undo = page.locator('#screenshot-undo-button');
  const before = await slider.inputValue(), x = marks(api)[0].x;
  await slider.focus();
  await page.keyboard.press('ArrowRight');
  await expect(slider).not.toHaveValue(before);
  await expect.poll(() => marks(api)[0].stroke_width).toBe(Number(await slider.inputValue()));
  expect(marks(api)[0].x).toBe(x);
  await expect(slider).toBeFocused();
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => marks(api)[0].stroke_width).toBe(Number(before));
  await slider.focus();
  await page.keyboard.press('ControlOrMeta+z');
  await expect(undo).toBeDisabled();
  await slider.evaluate(node => node.focus());
  await page.keyboard.press('x');
  expect(await tool(page)).toBe('pixelate');
});

test('the rail’s tools are one size on one vertical line, and each says its key', async ({ page }) => {
  await start(page);
  await openImage(page);
  const tools = await page.locator('#screenshot-toolbar > button, #screenshot-toolbar > details > summary').evaluateAll(nodes => nodes.map(node => {
    const box = node.getBoundingClientRect();
    return { id: node.id || node.getAttribute('aria-label'), size: [Math.round(box.width), Math.round(box.height)], middle: Math.round(box.left + box.width / 2), tip: node.title || node.dataset.tip || '' };
  }));
  expect(tools.length).toBeGreaterThanOrEqual(12);
  for (const t of tools) expect(t.size, t.id).toEqual(tools[0].size);
  expect(tools[0].size[0]).toBe(tools[0].size[1]);
  const middles = tools.map(t => t.middle);
  expect(Math.max(...middles) - Math.min(...middles)).toBeLessThanOrEqual(1);
  const tip = id => tools.find(t => t.id === id).tip;
  expect(tip('screenshot-tool-freehand')).toMatch(/· P$/);
  expect(tip('screenshot-tool-text')).toMatch(/· T$/);
  await expect(page.locator('#screenshot-tool-pan')).toHaveCount(0);
});

test('the options strip shows only the chosen tool’s controls, on one line', async ({ page }) => {
  await start(page);
  await openImage(page);
  const all = ['colour', 'fill', 'outline', 'border', 'width', 'size', 'block', 'note', 'marklinks'];
  for (const { name, shown } of [{ name: 'rectangle', shown: ['colour', 'outline', 'width'] }, { name: 'mask', shown: ['colour'] }, { name: 'blur', shown: ['note'] }]) {
    if (name === 'rectangle') { await page.locator('#screenshot-shape-picker summary').click(); await page.locator('#screenshot-tool-rectangle').click(); }
    else await page.getByRole('button', { name: name === 'mask' ? 'Mask' : 'Blur', exact: true }).click();
    for (const control of all) {
      const slot = page.locator(`#screenshot-strip-${control}`);
      if (!shown.includes(control)) { await expect(slot, `${name}: ${control} is hidden`).toBeHidden(); continue; }
      await expect(slot, `${name}: ${control} is shown`).toBeVisible();
      const box = await slot.boundingBox();
      expect(Math.min(box.width, box.height), `${name}: ${control} has a size`).toBeGreaterThan(0);
    }
    if (name !== 'rectangle') continue;
    // The tool's name, Width and Outline share the strip's line.
    const middles = await page.evaluate(() => ['screenshot-tool-description', 'screenshot-strip-width', 'screenshot-strip-outline'].map(id => { const box = document.getElementById(id).getBoundingClientRect(); return box.top + box.height / 2; }));
    expect(Math.max(...middles) - Math.min(...middles)).toBeLessThanOrEqual(2);
  }
});

test('the counted buttons are exactly the ones each editor state shows', async ({ page }) => {
  await start(page);
  await openEditor(page);
  await expect(page.locator('#screenshot-source-actions')).toBeVisible();
  expect(await counted(page)).toEqual(['screenshot-capture-button', 'screenshot-select-button']);
  await openImage(page);
  expect(await counted(page)).toEqual(LOADED);
  // A selected mark: Position… and Delete are text links.
  await selectedRectangle(page);
  expect(await counted(page)).toEqual(LOADED);
  await page.keyboard.press('Escape');
  // A text box open for typing.
  await page.keyboard.press('t');
  await clickAt(page, 80, 60);
  await expect(page.locator('#screenshot-canvas-stage textarea')).toBeVisible();
  expect(await counted(page)).toEqual(LOADED);
  await page.keyboard.press('Escape');
  // A pending crop: Apply is the one button; Cancel is a text link.
  await page.getByRole('button', { name: 'Crop', exact: true }).click();
  await drag(page, 10, 10, 60, 40);
  await expect(page.locator('#screenshot-crop-apply')).toBeVisible();
  expect(await counted(page)).toEqual(['screenshot-crop-apply']);
});

test('the Shapes list, the Outline and Border popovers and Position… take the pointer', async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 800 });
  await start(page);
  await openImage(page);
  await page.locator('#screenshot-shape-picker > summary').click();
  for (const name of ['Rectangle', 'Rounded rectangle', 'Circle', 'Line']) await takesPointer(page.locator(`#screenshot-shape-picker [aria-label="${name}"]`));
  await expect(page.locator('#screenshot-shape-picker [aria-label="Rounded rectangle"] svg')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.locator('#screenshot-tool-freehand').click();
  await page.locator('#screenshot-strip-outline > summary').click();
  await takesPointer(page.locator('#screenshot-outline-width'));
  await page.locator('#screenshot-tool-highlight').click();
  await page.locator('#screenshot-strip-border > summary').click();
  await takesPointer(page.locator('#screenshot-border-width'));
  await page.keyboard.press('Escape');
  await selectedRectangle(page);
  await page.locator('#screenshot-position-link').click();
  await expect(page.locator('#screenshot-position-popover')).toBeVisible();
  await takesPointer(page.locator('#screenshot-region-x'));
  await takesPointer(page.locator('#screenshot-region-height'));
});

test('at 1100 × 800 with a mark selected the strip fits: nothing overlaps, and Position… and Delete can be pressed', async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 800 });
  await start(page);
  await openImage(page);
  await selectedRectangle(page);
  await expect(page.locator('#screenshot-delete-link')).toBeVisible();
  expect(await page.locator('#screenshot-options-bar').evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
  expect(await page.locator('#screenshot-tool-description').evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
  await takesPointer(page.locator('#screenshot-position-link'));
  await takesPointer(page.locator('#screenshot-delete-link'));
  expect(await stripOverlaps(page)).toEqual([]);
});

test('a file dragged over the empty editor lights the drop zone and is accepted; dragged text is neither; a dropped picture opens', async ({ page }) => {
  await start(page);
  await openEditor(page);
  const zone = page.locator('#screenshot-source-actions'), file = { name: 'dropped.png', type: 'image/png', buffer: SHOT };
  await windowDrag(page, 'dragenter', { text: 'some words' });
  await expect(zone).not.toHaveAttribute('data-drop-active');
  expect(await windowDrag(page, 'dragover', { text: 'some words' })).toBe(false);
  await windowDrag(page, 'dragenter', { files: [file] });
  await expect(zone).toHaveAttribute('data-drop-active', 'true');
  expect(await windowDrag(page, 'dragover', { files: [file] })).toBe(true);
  await windowDrag(page, 'dragleave', { files: [file] });
  await expect(zone).not.toHaveAttribute('data-drop-active');
  await windowDrag(page, 'drop', { files: [file] });
  await expect(page.locator('#screenshot-file-name')).toHaveText('dropped.png');
  await expect(page.locator('#screenshot-dimensions')).toContainText('120 × 80');
});

test('a picture dropped on a loaded editor, or while another is still opening, does not replace it; a dropped text file names the formats taken', async ({ page }) => {
  await start(page);
  await openEditor(page);
  await windowDrag(page, 'drop', { files: [{ name: 'notes.txt', type: 'text/plain', buffer: Buffer.from('not an image\n') }] });
  await expect(page.locator('#screenshot-status')).toContainText('Drop a PNG, JPEG, WebP or TIFF image.');
  // Two drops in one task: the second arrives while the first is still being read.
  await page.evaluate(([a, b]) => {
    for (const [name, base64] of [['first.png', a], ['second.png', b]]) {
      const transfer = new DataTransfer(); transfer.items.add(new File([Uint8Array.from(atob(base64), c => c.charCodeAt(0))], name, { type: 'image/png' }));
      window.dispatchEvent(new DragEvent('drop', { dataTransfer: transfer, bubbles: true, cancelable: true }));
    }
  }, [SHOT.toString('base64'), png(40, 30).toString('base64')]);
  await expect(page.locator('#screenshot-file-name')).toHaveText('first.png');
  await expect(page.locator('#screenshot-dimensions')).toContainText('120 × 80');
  await windowDrag(page, 'drop', { files: [{ name: 'other.png', type: 'image/png', buffer: png(40, 30) }] });
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  expect(await page.evaluate(() => window.officekitScreenshotAcceptsDrop())).toBe(false);
  await expect(page.locator('#screenshot-file-name')).toHaveText('first.png');
  await expect(page.locator('#screenshot-dimensions')).toContainText('120 × 80');
});

test('Frame: the swatches are 18 px and all show at the window minimum, and the Shadow switch sits on the strip’s line', async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 900 });
  await start(page);
  await openImage(page);
  await page.keyboard.press('f');
  await expect(page.locator('#screenshot-strip-frame')).toBeVisible();
  const swatches = page.locator('#screenshot-frame-swatches [role="radio"]');
  const sizes = await swatches.evaluateAll(nodes => nodes.map(node => [Math.round(node.getBoundingClientRect().width), Math.round(node.getBoundingClientRect().height)]));
  expect(sizes).toHaveLength(9); // None and the eight gradients
  for (const size of sizes) expect(size).toEqual([18, 18]);
  for (let i = 0; i < 9; i += 1) await expect(swatches.nth(i)).toBeInViewport();
  await expect(page.getByRole('radio', { name: 'No frame' })).toBeVisible();
  const shadow = page.locator('#screenshot-frame-shadow');
  await expect(shadow).toBeVisible();
  const box = await shadow.boundingBox(), padding = await page.locator('[data-frame-padding="M"]').boundingBox();
  expect(Math.abs((box.y + box.height / 2) - (padding.y + padding.height / 2))).toBeLessThanOrEqual(1.5);
  await expect(shadow).toBeChecked();
  await shadow.click();
  await expect(shadow).not.toBeChecked();
});

test('Frame shows the backdrop, reads "framed" in the file bar, and Save and Copy send it as the last edit; No frame removes it', async ({ page }) => {
  const { api } = await start(page);
  await openImage(page);
  await page.keyboard.press('f');
  await expect(page.locator('#screenshot-strip-frame')).toBeVisible();
  await page.getByRole('radio', { name: 'Ocean' }).click();
  await expect(page.locator('#screenshot-frame-backdrop')).toBeVisible();
  await expect(page.locator('#screenshot-dimensions')).toContainText('framed');
  expect(await counted(page)).toEqual(LOADED);
  const frame = { type: 'frame', preset: 'ocean', padding: 'M', corners: 12, shadow: true };
  await page.locator('#screenshot-export-button').click();
  await expect.poll(async () => (await saved(page)).length).toBe(1);
  expect(marks(api).at(-1)).toEqual(frame);
  await page.locator('#screenshot-copy-button').click();
  await expect(hint(page)).toHaveText('Edited image copied to the clipboard.');
  expect(marks(api).at(-1)).toEqual(frame);
  await page.getByRole('radio', { name: 'No frame' }).click();
  await expect(page.locator('#screenshot-frame-backdrop')).toBeHidden();
  await expect(page.locator('#screenshot-dimensions')).not.toContainText('framed');
});

test('⇧C finds the edges of a plain margin and proposes them as the pending crop; Esc leaves the picture as it was', async ({ page }) => {
  const { api } = await start(page);
  await openImage(page);
  await page.keyboard.press('Shift+C');
  await expect(page.locator('#screenshot-crop-apply')).toBeVisible();
  await expect(page.locator('#screenshot-crop-auto')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#screenshot-crop-size')).toHaveText('45 × 35');
  await expect(hint(page)).toContainText('trimmed a plain border');
  expect(await tool(page)).toBe('crop');
  expect(await counted(page)).toEqual(['screenshot-crop-apply']);
  await expect(page.locator('#screenshot-undo-button')).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(page.locator('#screenshot-crop-auto')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('#screenshot-dimensions')).toContainText('120 × 80');
  await expect(page.locator('#screenshot-undo-button')).toBeDisabled();
  // Proposed again and applied, the crop is the block.
  await page.keyboard.press('Shift+C');
  await expect(page.locator('#screenshot-crop-apply')).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(page.locator('#screenshot-dimensions')).toContainText('45 × 35');
  await expect.poll(() => marks(api)).toEqual([{ type: 'crop', x: 25, y: 20, width: 45, height: 35 }]);
});

// An 800 × 600 screenshot: a dim page with rows of grey text and a black card with light text on it.
const CARD = { x: 200, y: 120, width: 420, height: 260 };
const PAGE_SHOT = png(800, 600, (x, y) => {
  if (x >= CARD.x && x < CARD.x + CARD.width && y >= CARD.y && y < CARD.y + CARD.height) {
    const tx = x - CARD.x, ty = y - CARD.y;
    // Two lines of "text": thin strokes of uneven height, as letters are, not solid bars.
    const line = (ty >= 48 && ty < 62) || (ty >= 78 && ty < 92), stroke = tx >= 30 && tx < 300 && tx % 9 < 2 && (ty % 30) % 14 >= (tx % 5);
    return line && stroke ? [231, 233, 234] : [0, 0, 0];
  }
  return x >= 20 && x < 720 && y >= 20 && (y - 20) % 30 < 8 ? [120, 130, 140] : [60, 70, 80];
});

test('Crop › Panel sits beside Auto; a click on the card’s text proposes the card, and Enter keeps only the card', async ({ page }) => {
  const { api } = await start(page);
  await openImage(page, shot('tweet.png', PAGE_SHOT));
  await page.keyboard.press('c');
  await expect(page.locator('#screenshot-strip-crop')).toBeVisible();
  const auto = await page.locator('#screenshot-crop-auto').boundingBox(), panel = await page.locator('#screenshot-crop-panel').boundingBox();
  expect(panel.x).toBeGreaterThan(auto.x);
  expect(Math.round(panel.y)).toBe(Math.round(auto.y));
  await page.locator('#screenshot-crop-panel').click();
  await expect(page.locator('#screenshot-crop-panel')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#screenshot-crop-panel-hint')).toHaveText('Click a card or window to crop to it');
  await clickAt(page, CARD.x + 60, CARD.y + 55);
  await expect(hint(page)).toHaveText(`Found the panel · ${CARD.width} × ${CARD.height} px · Enter applies`);
  await expect(page.locator('#screenshot-crop-size')).toHaveText(`${CARD.width} × ${CARD.height}`);
  await page.locator('#screenshot-canvas').focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#screenshot-dimensions')).toContainText(`${CARD.width} × ${CARD.height}`);
  await expect.poll(() => marks(api).at(-1)).toEqual({ type: 'crop', ...CARD });
});

test('Crop › Panel (⇧P): a click on the page itself says there is no separate panel and proposes nothing; a drag still crops', async ({ page }) => {
  await start(page);
  await openImage(page, shot('tweet.png', PAGE_SHOT));
  await page.keyboard.press('Shift+P');
  await expect(page.locator('#screenshot-crop-panel')).toHaveAttribute('aria-pressed', 'true');
  await clickAt(page, 100, 500);
  await expect(hint(page)).toHaveText('No separate panel here · click inside a card, dialog or window');
  await expect(page.locator('#screenshot-crop-apply')).toBeHidden();
  await drag(page, 50, 50, 250, 200);
  await expect(page.locator('#screenshot-crop-apply')).toBeVisible();
  const [width, height] = (await page.locator('#screenshot-crop-size').textContent()).split(' × ').map(Number);
  expect(width).toBeGreaterThan(200);
  expect([width, height]).not.toEqual([CARD.width, CARD.height]);
});

// AGENTS.md › Approved Privacy and Image Annotation Behavior: Highlight and Circle sit beside Text and Rectangle, and
// a dragged stamp is a callout.
test('Highlight and Circle are drawn by dragging, and a stamp that is dragged becomes a callout', async ({ page }) => {
  const { api } = await start(page);
  await openImage(page);
  await page.keyboard.press('h');
  await expect(page.locator('#screenshot-tool-highlight')).toHaveAttribute('aria-pressed', 'true');
  await drag(page, 10, 8, 50, 12);
  await expect.poll(() => kinds(api)).toEqual(['highlight']);
  await page.locator('#screenshot-shape-picker summary').click();
  await page.getByRole('button', { name: 'Circle', exact: true }).click();
  await drag(page, 20, 30, 40, 40);
  await expect.poll(() => kinds(api)).toEqual(['highlight', 'circle']);
  await expect(page.locator('#screenshot-tool-select')).toHaveAttribute('aria-pressed', 'true'); // a drawn shape hands the pointer back to Select
  await page.keyboard.press('n');
  await expect(page.locator('#screenshot-strip-stampsize')).toBeVisible();
  await drag(page, 85, 15, 25, 40);
  await expect(hint(page)).toContainText('Stamp callout added');
  await expect.poll(() => kinds(api)).toEqual(['highlight', 'circle', 'stamp']);
  expect(marks(api)[2].points.length).toBeGreaterThan(1);
});
