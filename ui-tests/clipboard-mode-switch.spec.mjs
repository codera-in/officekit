import { expect, test } from '@playwright/test';

// Owner report 2026-12-01: in the narrow boards column the History / Snippets / Dictation buttons did not fit and the
// icons ran into the labels. Approved mock clipboard-mode-tabs: a segmented toggle, icon above label, equal thirds.
test.beforeEach(async ({ page }) => {
  await page.route('**/api/**', route => {
    const url = new URL(route.request().url());
    return route.continue({
      url: `http://127.0.0.1:19873${url.pathname}${url.search}`,
      headers: { ...route.request().headers(), authorization: `Bearer ${process.env.OFFICEKIT_UI_TEST_TOKEN}` },
    });
  });
  await page.goto('/');
  await expect(page.locator('#tool-gallery-status')).not.toHaveText('Loading tools…');
  await page.evaluate(() => switchTab('clipboard'));
});

const options = page => page.locator('.ok-clip-modes button');

test('each view label is whole and sits below its icon without overlapping it', async ({ page }) => {
  await expect(options(page)).toHaveCount(3);
  await expect(options(page)).toHaveText(['History', 'Snippets', 'Dictation']);
  const layout = await options(page).evaluateAll(buttons => buttons.map(button => {
    const icon = button.querySelector('i').getBoundingClientRect();
    const label = button.querySelector('span');
    const box = label.getBoundingClientRect();
    return { clipped: label.scrollWidth > label.clientWidth + 1, iconAbove: icon.bottom <= box.top + 1, inside: box.left >= button.getBoundingClientRect().left - 1 && box.right <= button.getBoundingClientRect().right + 1 };
  }));
  expect(layout).toEqual([
    { clipped: false, iconAbove: true, inside: true },
    { clipped: false, iconAbove: true, inside: true },
    { clipped: false, iconAbove: true, inside: true },
  ]);
  const widths = await options(page).evaluateAll(buttons => buttons.map(button => Math.round(button.getBoundingClientRect().width)));
  expect(Math.max(...widths) - Math.min(...widths)).toBeLessThanOrEqual(1);
});

test('the switch is a segmented toggle: one option pressed, none counted as a button', async ({ page }) => {
  const group = page.getByRole('group', { name: 'Clipboard view' });
  await expect(group).toBeVisible();
  await expect(group.locator('.btn')).toHaveCount(0);
  await expect(options(page).nth(0)).toHaveAttribute('aria-pressed', 'true');
  await options(page).nth(1).click();
  await expect(page.locator('#clipboard-snippets-container')).toBeVisible();
  expect(await options(page).evaluateAll(buttons => buttons.map(button => button.getAttribute('aria-pressed')))).toEqual(['false', 'true', 'false']);
  await options(page).nth(2).click();
  expect(await options(page).evaluateAll(buttons => buttons.map(button => button.getAttribute('aria-pressed')))).toEqual(['false', 'false', 'true']);
  await options(page).nth(0).click();
  await expect(page.locator('#clipboard-clips-container')).toBeVisible();
  expect(await options(page).evaluateAll(buttons => buttons.map(button => button.getAttribute('aria-pressed')))).toEqual(['true', 'false', 'false']);
});
