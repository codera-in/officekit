import { expect, test } from '@playwright/test';
import { buttonCount } from './catalogue-real.mjs';
import { pick, png, saved, start } from './images-parity-kit.mjs';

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
