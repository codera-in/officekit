import { expect, test } from '@playwright/test';
import { routeAuthenticatedApi, waitForAppReady } from './authenticated-app.mjs';

const selectionId = '53535353-5353-4353-8353-535353535353';
const imageId = '54545454-5454-4454-8454-545454545454';
const capability = (id, formats) => ({ id, label: id, available: true, formats, reason: null });

test('the bottom action bar carries the media Run button instead of floating empty over the form', async ({ page }) => {
  await routeAuthenticatedApi(page);
  await page.addInitScript(({ selectionId }) => {
    window.__TAURI__ = { core: { invoke: async (command) => (command === 'file_selection_open' ? { id: selectionId } : null) }, event: { listen: async () => () => {} } };
  }, { selectionId });
  await page.route('**/api/media-capabilities', route => route.fulfill({ json: { version: 1, maxInputBytes: 67108864, maxBatchItems: 30, media: [
    { id: 'image', label: 'Images', operations: [capability('image-optimize', ['jpeg', 'webp'])] },
  ] } }));
  await page.route(`**/api/file-selections/${selectionId}`, route => route.fulfill({ json: { id: selectionId, access: 'read', hasMore: false, files: [{ id: imageId, name: 'IMG_7469.HEIC', size_bytes: 2400000 }] } }));
  await page.route('**/api/media-pipelines', route => route.fulfill({ json: [] }));
  await page.route('**/api/media-operation-defaults', route => route.fulfill({ json: {} }));
  await page.route('**/api/media-folder-watches', route => route.fulfill({ json: [] }));
  await page.goto('/'); await waitForAppReady(page);
  expect(await page.evaluate(() => selectSearchTool('media_toolkit'))).toBe(true);
  // Nothing selected: the drop zone is the whole screen, Choose files… is a real button inside it and the run button waits as "Prepare".
  const countedButtons = () => page.locator('#media-toolkit-panel button.btn').evaluateAll(buttons => buttons.filter(button => button.getClientRects().length &&
    !button.matches('[aria-pressed],.link,.ok-text-link,.row-act,.tl,.ok-row-remove,[role=tab]') && !button.closest('[hidden],.hidden,dialog:not([open]),details:not([open])')).map(button => button.textContent.trim().replace(/\s+/g, ' ')));
  await expect(page.locator('#media-toolkit-run')).toHaveText('Prepare');
  await expect(page.locator('#media-toolkit-run')).toBeDisabled();
  await expect(page.locator('#media-toolkit-dropzone')).toBeVisible();
  await expect(page.locator('#media-toolkit-work')).toBeHidden();
  await expect(page.locator('#media-toolkit-strip')).toBeHidden();
  await expect(page.locator('#media-toolkit-select')).toHaveText('Choose files…');
  expect(await page.locator('#media-toolkit-select').evaluate(node => node.tagName)).toBe('BUTTON');
  await expect(page.locator('#media-toolkit-dropzone #media-toolkit-select')).toBeVisible();
  await expect(page.locator('#media-toolkit-action-dock #media-toolkit-select')).toHaveCount(0);
  const empty = await countedButtons();
  expect(empty.length, empty.join(' | ')).toBeLessThanOrEqual(3);
  await page.locator('#media-toolkit-select').click();
  await expect(page.locator('#media-toolkit-file-list')).toContainText('IMG_7469.HEIC');
  // The type comes from the file, so the task tiles show image tasks without a manual type pick.
  await expect(page.locator('#media-toolkit-kind')).toHaveValue('image');
  await expect(page.locator('#media-toolkit-kind-tabs')).toBeHidden();
  await expect(page.locator('#media-toolkit-tiles button[data-operation-id="image-optimize"]')).toBeEnabled();
  await expect(page.locator('#media-toolkit-tiles button[data-operation-id="image-optimize"]')).toHaveAttribute('aria-pressed', 'true');
  // One file ready: the drop zone gives way to the file strip and the run button names the file count and the task.
  await expect(page.locator('#media-toolkit-dropzone')).toBeHidden();
  await expect(page.locator('#media-toolkit-strip')).toBeVisible();
  await expect(page.locator('#media-toolkit-strip-summary')).toContainText('1 file');
  await expect(page.locator('#media-toolkit-edit-files')).toBeVisible();
  await expect(page.locator('#media-toolkit-run')).toHaveText('Compress 1 image');
  await expect(page.locator('#media-toolkit-run')).toBeEnabled();
  await expect(page.locator('#media-toolkit-steps')).toHaveCount(0);
  await expect(page.locator('#media-toolkit-next')).toHaveCount(0);
  // Link import, results and coverage start collapsed.
  expect(await page.locator('#media-toolkit-url-panel').evaluate(node => node.open)).toBe(false);
  expect(await page.locator('#media-toolkit-results-panel').evaluate(node => node.open)).toBe(false);

  const bar = page.locator('#officekit-tool-actions');
  await expect(bar).toBeVisible();
  const run = page.locator('#media-toolkit-run');
  await expect(run).toBeVisible();
  await expect.poll(async () => {
    const [barBox, runBox] = [await bar.boundingBox(), await run.boundingBox()];
    return Boolean(barBox && runBox && runBox.y >= barBox.y - 1 && runBox.y + runBox.height <= barBox.y + barBox.height + 1);
  }).toBe(true);
  // A switch sits clear of its label instead of touching it.
  const caption = page.locator('#media-toolkit-settings-fields label', { hasText: 'Keep metadata' }).locator('span').first();
  const toggle = page.locator('#media-toolkit-settings-fields [data-option-key="preserveMetadata"]');
  const [captionBox, toggleBox] = [await caption.boundingBox(), await toggle.boundingBox()];
  expect(toggleBox.x - (captionBox.x + captionBox.width)).toBeGreaterThanOrEqual(8);
  // The converter's own empty action bar stays hidden instead of showing as a stray band above this one.
  expect(await page.locator('#converter-action-dock').evaluate(node => getComputedStyle(node).display)).toBe('none');
  // At most three buttons at once: ready shows only the named action; Cancel, Save and Start over appear only when they apply.
  const shown = () => page.evaluate(() => [...document.querySelectorAll('#media-toolkit-action-dock button')].filter(button => button.getClientRects().length).map(button => button.textContent.trim()));
  const ready = await shown();
  expect(ready).toHaveLength(1);
  expect(ready[0]).toMatch(/\b1\b/);
  expect(ready[0]).not.toMatch(/copies/i);
  const counted = await countedButtons();
  expect(counted.length, counted.join(' | ')).toBeLessThanOrEqual(3);
  await expect(page.locator('#media-toolkit-cancel')).toBeHidden();
  await expect(page.locator('#media-toolkit-reset')).toBeHidden();
  await expect(page.locator('#media-toolkit-save')).toBeHidden();
  // Opening the file list swaps the strip for the list; it adds no counted button either (x and checkboxes are not buttons.btn).
  await page.locator('#media-toolkit-edit-files').click();
  await expect(page.locator('#media-toolkit-file-panel')).toBeVisible();
  await expect(page.locator('#media-toolkit-add-files')).toHaveText('Add files…');
  const withList = await countedButtons();
  expect(withList.length, withList.join(' | ')).toBeLessThanOrEqual(3);
  await page.locator('#media-toolkit-files-done').click();
  await expect(page.locator('#media-toolkit-strip')).toBeVisible();
});
