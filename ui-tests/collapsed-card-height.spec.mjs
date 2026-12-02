import { expect, test } from '@playwright/test';

// Owner report 2026-12-01: the Redacted system summary was closed (Show) but its card stretched to the height
// of the System resources card beside it, leaving a tall empty box.
async function openSystem(page) {
  await page.route('**/api/**', route => {
    const url = new URL(route.request().url());
    return route.continue({
      url: `http://127.0.0.1:19873${url.pathname}${url.search}`,
      headers: { ...route.request().headers(), authorization: `Bearer ${process.env.OFFICEKIT_UI_TEST_TOKEN}` },
    });
  });
  await page.goto('/');
  await page.evaluate(() => switchTab('system'));
}

test('a closed Show card is only as tall as its heading, even beside a taller card', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await openSystem(page);
  const card = page.locator('section[aria-labelledby="system-info-heading"]');
  const neighbour = page.locator('section[aria-labelledby="system-resources-heading"]');
  await expect(card.locator('details.ok-on-demand')).not.toHaveAttribute('open', '');
  await expect(neighbour.locator('[data-stat-card="cpu"]')).toBeVisible({ timeout: 8000 });
  const [cardBox, neighbourBox] = [await card.boundingBox(), await neighbour.boundingBox()];
  // Side by side in one row, and the neighbour is the taller one.
  expect(Math.abs(cardBox.y - neighbourBox.y)).toBeLessThan(2);
  expect(neighbourBox.height).toBeGreaterThan(300);
  // Heading, one line of description and padding.
  expect(cardBox.height).toBeLessThan(140);
});

test('opening the card shows its content and the card grows with it', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await openSystem(page);
  const card = page.locator('section[aria-labelledby="system-info-heading"]');
  const closed = (await card.boundingBox()).height;
  await card.locator('summary').click();
  await expect(card.locator('details.ok-on-demand')).toHaveAttribute('open', '');
  await expect.poll(async () => (await card.boundingBox()).height).toBeGreaterThan(closed);
});
