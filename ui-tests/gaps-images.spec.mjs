import { expect, test } from '@playwright/test';
import { buttonCount } from './catalogue-real.mjs';
import { pick, png, start } from './images-parity-kit.mjs';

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
