import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { buttonCount } from './catalogue-real.mjs';
import { pick, png, saved, select, start } from './images-parity-kit.mjs';
import * as editor from './screenshot-parity-kit.mjs';

// Behaviours 1.0.190 had and the redesign lost in Images and the Image editor, restored: what the user sees, on the
// shipped page. The image pages run on the real local API. Each test names its entry in the "Gaps" sections of
// docs/parity/test-migration/node-media-images-dictation.md and browser-pdf-images-screenshots.md.
test.setTimeout(90_000);
const few = async page => expect(await buttonCount(page)).toBeLessThanOrEqual(3);
const image = (name, buffer) => ({ name, mimeType: 'image/png', buffer });

// node-media-images-dictation.md › Compare images no longer says where the change is.
test('Compare images: a small change in a larger picture is placed by the line under the counts', async ({ page }) => {
  const problems = await start(page, 'image_compare');
  const white = [255, 255, 255];
  await pick(page, '#v-tool [data-fi="pick"][data-k="a"]', image('before.png', png(40, 30, () => white)));
  await pick(page, '#v-tool [data-fi="pick"][data-k="b"]', image('after.png', png(40, 30, (x, y) => (x >= 10 && x < 20 && y >= 5 && y < 12 ? [0, 0, 0] : white))));
  await page.getByRole('tab', { name: 'Difference' }).click({ timeout: 30_000 });
  await expect(page.locator('#v-tool .stats')).toContainText('dots changed, of 1,200');
  await expect(page.locator('#v-tool .stats b').nth(1)).toHaveText('70');
  const region = page.locator('#v-tool .stats + p');
  await expect(region).toHaveText('All the changes fit in an area of 10 × 7, starting 10 from the left and 5 from the top.');
  await expect(region).toBeVisible();
  await few(page);
  expect(problems).toEqual([]);
});

// The known failure of images-real.spec.mjs › Compare images shows the size mismatch… on compact-webkit: at 1100 px the
// link wrapped onto two lines, so the middle of its box was on the sentence and a click there missed it.
test('Compare images: “Make the second fit the first” stays on one line at every window width, so a click on it lands', async ({ page }) => {
  const problems = await start(page, 'image_compare');
  await pick(page, '#v-tool [data-fi="pick"][data-k="a"]', image('before.png', png(2, 2, () => [0, 0, 0])));
  await pick(page, '#v-tool [data-fi="pick"][data-k="b"]', image('after.png', png(4, 4, () => [0, 0, 0])));
  const link = page.locator('#v-tool .errline [data-fi="scale"]');
  await expect(link).toHaveText('Make the second fit the first', { timeout: 30_000 });
  const middle = () => link.evaluate(node => { const box = node.getBoundingClientRect(), hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2); return { lines: node.getClientRects().length, onIt: hit === node }; });
  expect(await middle()).toEqual({ lines: 1, onIt: true });
  // Narrower still (a split view): the sentence wraps around the link, never through it.
  await page.setViewportSize({ width: 900, height: 800 });
  expect(await middle()).toEqual({ lines: 1, onIt: true });
  await link.click({ timeout: 5_000 });
  await expect(page.getByRole('tab', { name: 'Difference' })).toBeVisible({ timeout: 30_000 });
  await expect(link).toHaveCount(0);
  expect(problems).toEqual([]);
});

// browser-pdf-images-screenshots.md › Gap 2. Image ↔ data URI: text the server refuses still reads as fine
// (1.0.190: image-data-uri-recovery.spec.mjs).
test('Image ↔ data URI: text the service refuses marks the box invalid and says why under it, with no Report bug; mended text saves', async ({ page }) => {
  const source = png(2, 2, () => [102, 51, 153]), uri = `data:image/png;base64,${source.toString('base64')}`;
  const problems = await start(page, 'image_data_uri');
  await page.locator('#v-tool select[data-fk="dir"]').selectOption('decode');
  const field = page.locator('#fi-uri'), hint = page.locator('#v-tool .fi-chk'), save = page.locator('#abar .btn', { hasText: 'Save image' });
  await field.fill('data:image/png;base64,aGVsbG8='); // well formed, but the bytes are not a PNG
  await expect(hint).toHaveText('Looks like an image data URI.');
  const refused = page.waitForResponse(r => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/data-uri-images');
  await save.click();
  expect((await refused).status()).toBe(422);
  await expect(field).toHaveAttribute('aria-invalid', 'true');
  await expect(hint).toHaveText('The file contents do not match its image type.');
  await expect(hint).toHaveAttribute('data-tone', 'bad');
  await expect(page.getByLabel('Paste the image’s text (a data URI)')).toHaveValue('data:image/png;base64,aGVsbG8=');
  await expect(page.locator('#v-tool')).not.toContainText('Looks like an image data URI.');
  // A mistake in the pasted text is not a bug of the app: no alert line, and nothing offers a report.
  await expect(page.locator('#v-tool .errline, #v-tool [role="alert"]')).toHaveCount(0);
  await expect(page.locator('#win')).not.toContainText('Report bug');
  await expect(page.locator('#status')).not.toContainText('saved');
  await expect(save).toBeEnabled();
  await few(page);
  await field.fill(uri);
  await expect(field).not.toHaveAttribute('aria-invalid', 'true');
  await expect(hint).toHaveText('Looks like an image data URI.');
  await expect(hint).toHaveAttribute('data-tone', 'ok');
  await save.click();
  await expect.poll(async () => (await saved(page)).map(f => f.name), { timeout: 30_000 }).toEqual(['decoded-image.png']);
  expect((await saved(page))[0].bytes.equals(source)).toBe(true);
  await expect(field).not.toHaveAttribute('aria-invalid', 'true');
  expect(problems.filter(p => !/422/.test(p))).toEqual([]);
});

// browser-pdf-images-screenshots.md › Gap 3. Resize, convert & compress: a broken picture offers Report bug
// (1.0.190: image-conversion.spec.mjs › image converter reports malformed image input…, approved 2026-12-01).
async function photos(files) {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'officekit-gaps-img-'))), src = join(dir, 'Photos');
  await mkdir(src);
  for (const [name, data] of Object.entries(files)) await writeFile(join(src, name), data);
  return { dir, src };
}
test('Resize, convert & compress: a file that is no picture says so in the preview with no Report bug; the picture beside it previews', async ({ page, request }) => {
  const { dir, src } = await photos({ 'broken.png': 'definitely not a png', 'whole.png': png(40, 30, () => [20, 120, 200]) });
  try {
    const problems = await start(page, 'image_converter', await select(request, [src]));
    await page.locator('#v-tool [data-fi="files"]').first().click();
    await expect(page.locator('#v-tool .fi-pi')).toHaveText(['broken.png', 'whole.png'], { timeout: 30_000 });
    const line = page.locator('#fi-prevbox .errline');
    await expect(line).toHaveText('This image could not be processed.', { timeout: 30_000 });
    // Said to a screen reader at once, but not as an alert: a damaged file is not a defect of the app.
    await expect(line).toHaveAttribute('role', 'status');
    await expect(line).toHaveAttribute('aria-live', 'assertive');
    await expect(page.locator('#v-tool [role="alert"]')).toHaveCount(0);
    await expect(page.locator('#win')).not.toContainText('Report bug');
    await few(page);
    await page.locator('#v-tool .fi-pi', { hasText: 'whole.png' }).click();
    await expect(page.locator('#fi-prevbox img')).toHaveCount(2, { timeout: 30_000 });
    await expect(page.locator('#fi-prevbox .errline')).toHaveCount(0);
    expect(problems).toEqual([]);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

// The other half of the rule: when the service itself fails, the preview's line is an alert and offers a report.
test('Resize, convert & compress: a preview the service cannot make at all is an alert with Report bug', async ({ page, request }) => {
  const { dir, src } = await photos({ 'whole.png': png(40, 30, () => [20, 120, 200]) });
  try {
    await start(page, 'image_converter', await select(request, [src]));
    await page.route('**/api/file-jobs', route => (route.request().method() === 'POST' ? route.fulfill({ status: 500, json: { detail: 'The preview could not be started.' } }) : route.fallback()));
    await page.locator('#v-tool [data-fi="files"]').first().click();
    const line = page.locator('#fi-prevbox .errline');
    await expect(line).toContainText('The preview could not be started.', { timeout: 30_000 });
    await expect(line).toHaveAttribute('role', 'alert');
    await expect(line.locator('.ok-rb')).toHaveText('Report bug');
  } finally { await rm(dir, { recursive: true, force: true }); }
});

// ── Image editor (the shell and /api/screenshot/edit stood in for, as ui-tests/screenshot-parity.spec.mjs does) ──

// node-media-images-dictation.md › Screenshot editor: a failed Copy is a plain toast, without Report bug.
test('Image editor: a Copy the clipboard refuses says why in a toast that stays and offers Report bug; a Copy that works offers none', async ({ page }) => {
  const { problems } = await editor.start(page);
  await editor.openImage(page);
  const toast = page.locator('#toast'), copy = page.locator('#screenshot-copy-button');
  await copy.click();
  await expect(page.locator('#screenshot-dock-hint')).toHaveText('Edited image copied to the clipboard.');
  await expect(page.locator('#win .ok-rb, #toast .ok-rb')).toHaveCount(0);
  await page.evaluate(() => { window.__clipFail = 'Clipboard access denied.'; });
  await copy.click();
  await expect(page.locator('#toastt')).toHaveText('Clipboard access denied. Report bug');
  await expect(page.locator('#screenshot-dock-hint')).toHaveText('Clipboard access denied.');
  // A success toast goes after 2.2 s; this one is still up after 4 s (1.0.190 kept it 9 s).
  await page.waitForTimeout(4_000);
  await expect(toast).toHaveClass(/\bon\b/);
  const report = toast.getByText('Report bug');
  await expect(report).toBeVisible();
  await report.click();
  // Report bug opens Help & feedback with what happened already written.
  await expect(page.locator('#sheet')).toHaveClass(/\bon\b/);
  await expect(page.locator('#sheet textarea').first()).toHaveValue(/Clipboard access denied\./);
  await expect(toast).not.toHaveClass(/\bon\b/);
  expect(problems).toEqual([]);
});

// browser-pdf-images-screenshots.md › Gap 4. Image editor › Copy text: Save does not step down
// (1.0.190: image-text.spec.mjs › Copy text is the last rail tool…).
test('Image editor › Copy text: while it is on, Copy text is the one filled button and Save steps down; leaving it makes Save primary again', async ({ page }) => {
  const { problems } = await editor.start(page);
  await page.route('**/api/image-texts', route => route.fulfill({ json: { text: 'Invoice 42', engine: 'vision', language: 'en', width: 120, height: 80, lines: [{ text: 'Invoice 42', x: 10, y: 10, width: 80, height: 14 }] } }));
  await editor.openImage(page);
  const save = page.locator('#screenshot-export-button'), copyText = page.locator('#screenshot-copy-text-button'), copy = page.locator('#screenshot-copy-button');
  const fill = locator => locator.evaluate(node => getComputedStyle(node).backgroundColor);
  const primary = await fill(save);
  await expect(save).toHaveClass(/\bprimary\b/);
  expect(primary).not.toBe(await fill(copy));
  await page.locator('#screenshot-canvas').focus();
  await page.keyboard.press('g');
  await expect(copyText).toBeEnabled();
  await expect(copyText).toHaveClass(/\bprimary\b/);
  await expect(save).not.toHaveClass(/\bprimary\b/);
  await expect(save).toBeVisible();
  // One filled button: Copy text has the primary fill, and Save now looks like Copy beside it.
  await expect.poll(() => fill(save)).toBe(await fill(copy));
  expect(await fill(copyText)).toBe(primary);
  expect(await page.locator('#screenshot-action-dock .btn.primary:visible').count()).toBe(1);
  await page.keyboard.press('v');
  await expect(page.locator('#screenshot-text-actions')).toBeHidden();
  await expect(save).toHaveClass(/\bprimary\b/);
  await expect.poll(() => fill(save)).toBe(primary);
  expect(await page.locator('#screenshot-action-dock .btn.primary:visible').count()).toBe(1);
  expect(problems).toEqual([]);
});

// browser-pdf-images-screenshots.md › Gap 5. Image editor: the empty editor has no way to the capture bar's settings
// (1.0.190: screenshot-capture-bar.spec.mjs › the Screenshot editor holds no capture bar settings, only a link…).
test('Image editor: the empty editor has a Capture bar settings link that opens Settings › Screenshots, by click and by key', async ({ page }) => {
  const { problems } = await editor.start(page, { natives: { capture_bar_screenshot_folder: { displayPath: '~/Desktop' },
    capture_bar_settings: { version: 1, enabled: true, sources: { shortcut: true, folder: true, clipboard: false }, autoAction: { kind: 'off' }, closeAfterSeconds: 60, keepOriginalsDays: 7, corner: 'bottom-right', trimCopiedText: false } } });
  await editor.openEditor(page);
  const link = page.locator('#screenshot-source-actions #screenshot-capture-bar-link');
  await expect(link).toBeVisible();
  await expect(link).toHaveText('Capture bar settings');
  await expect(link).toHaveClass(/\blink\b/);
  // The editor holds none of the settings themselves, and the link is not a counted button.
  await expect(page.locator('#tab-screenshot [data-sk^="cb."]')).toHaveCount(0);
  expect(await editor.counted(page)).toEqual(['screenshot-capture-button', 'screenshot-select-button']);
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  await editor.takesPointer(link);
  await link.click();
  await expect(page.locator('#v-settings')).toBeVisible();
  await expect(page.locator('#v-settings h1')).toHaveText('Screenshots');
  await expect(page.locator('#v-settings [data-sk="cb.enabled"]')).toBeVisible(); // the Capture bar card
  // Back in the editor, the keyboard reaches it too.
  await editor.openEditor(page);
  await link.focus();
  await expect(link).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('#v-settings h1')).toHaveText('Screenshots');
  expect(problems).toEqual([]);
});

// node-media-images-dictation.md › Screenshot editor: the reason Remove background is unavailable is no longer shown
// on hover (1.0.190: screenshot-editor.spec.mjs › screenshot editor controls expose hover tooltips…).
const hoverRemoveBackground = async page => {
  const box = await page.locator('#screenshot-tool-remove-bg').boundingBox();
  await page.mouse.move(box.x + box.width / 2 - 4, box.y + box.height / 2 - 4);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 3 });
};
test('Image editor: where Remove background is off, hovering it says why, and neither tooltip still offers ⇧R', async ({ page }) => {
  const reason = 'Needs macOS 14 <b>or later</b>';
  const { problems } = await editor.start(page, { natives: { remove_background_status: { available: false, reason } } });
  await editor.openImage(page);
  const button = page.locator('#screenshot-tool-remove-bg');
  await expect(button).toBeDisabled();
  await expect(button).toHaveAttribute('title', `Remove background · ${reason}`);
  await expect(button).toHaveAttribute('aria-label', `Remove background, unavailable: ${reason}`);
  await hoverRemoveBackground(page);
  const tip = page.locator('#nl-tip');
  await expect(tip).toHaveClass(/\bon\b/);
  await expect(tip).toHaveText(`Remove background · ${reason}`);
  await expect(tip).toBeVisible();
  await expect(tip.locator('b b')).toHaveCount(0); // the shell's reason is written as text
  expect(await button.evaluate(node => [node.title, node.dataset.tip, node.getAttribute('aria-label')].filter(text => text.includes('⇧R')))).toEqual([]);
  expect(problems).toEqual([]);
});

test('Image editor: where Remove background is available its tooltip names the key, and the button is on', async ({ page }) => {
  const { problems } = await editor.start(page, { natives: { remove_background_status: { available: true } } });
  await editor.openImage(page);
  const button = page.locator('#screenshot-tool-remove-bg');
  await expect(button).toBeEnabled();
  await expect(button).toHaveAttribute('title', 'Remove background · ⇧R');
  await expect(button).toHaveAttribute('aria-label', 'Remove background');
  await hoverRemoveBackground(page);
  await expect(page.locator('#nl-tip')).toHaveText('Remove background · ⇧R');
  expect(problems).toEqual([]);
});
