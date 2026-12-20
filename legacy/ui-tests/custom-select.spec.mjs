import { expect, test } from '@playwright/test';
import { setTheme } from './theme-helper.mjs';

async function authorizeApi(page) {
  await page.route('**/api/**', route => {
    const url = new URL(route.request().url());
    return route.continue({
      url: `http://127.0.0.1:19873${url.pathname}${url.search}`,
      headers: { ...route.request().headers(), authorization: `Bearer ${process.env.OFFICEKIT_UI_TEST_TOKEN}` },
    });
  });
}

// The Media Toolkit's type and task lists are hidden state now, so its Result format list (shown once a video is chosen) is the select to check.
const selectionId = '9b9b9b9b-9b9b-4b9b-8b9b-9b9b9b9b9b9b';
async function openMediaResultFormat(page) {
  await page.addInitScript(({ selectionId }) => {
    window.__TAURI__ = { core: { invoke: async command => (command === 'file_selection_open' ? { id: selectionId } : null) }, event: { listen: async () => () => {} } };
  }, { selectionId });
  await page.route('**/api/media-capabilities', route => route.fulfill({ json: { version: 1, maxInputBytes: 67108864, maxBatchItems: 30, media: [
    { id: 'video', label: 'Video', operations: [{ id: 'video-optimize', label: 'video-optimize', available: true, formats: ['m4v', 'mov', 'av1'], reason: null }] },
  ] } }));
  await page.route(`**/api/file-selections/${selectionId}`, route => route.fulfill({ json: { id: selectionId, access: 'read', hasMore: false, files: [{ id: '9c9c9c9c-9c9c-4c9c-8c9c-9c9c9c9c9c9c', name: 'clip.mov', size_bytes: 4096, media_type: 'video/quicktime' }] } }));
}

test('native select controls use daisyUI styles and retain normal selection behavior', async ({ page }) => {
  await authorizeApi(page);
  await openMediaResultFormat(page);
  await page.goto('/');
  // The ZIP tool's mode is a segmented control now (UI item 19); the Media Toolkit's result format is a plain select to check.
  await page.evaluate(() => selectSearchTool('media_toolkit'));
  await page.locator('#media-toolkit-select').click();
  const select = page.locator('#media-toolkit-result-format');
  await expect(select).toBeVisible();
  await expect(select).toHaveClass(/\bselect\b/);
  const values = await select.locator('option:not([disabled])').evaluateAll(options => options.map(option => option.value));
  expect(values.length).toBeGreaterThan(1);
  await select.selectOption(values[1]);
  await expect(select).toHaveValue(values[1]);
  await select.selectOption(values[0]);
  await expect(select).toHaveValue(values[0]);
});

test('native select styling follows the active dark theme', async ({ page }) => {
  await authorizeApi(page);
  await openMediaResultFormat(page);
  await page.goto('/');
  await setTheme(page, 'dark');
  await page.evaluate(() => selectSearchTool('media_toolkit'));
  await page.locator('#media-toolkit-select').click();
  const select = page.locator('#media-toolkit-result-format');
  await expect(select).toBeVisible();
  await expect(select).toHaveClass(/\bselect\b/);
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
});
