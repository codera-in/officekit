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
