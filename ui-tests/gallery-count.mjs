export async function expectGalleryMatchesCatalog(page, expect) {
  const catalog = await page.evaluate(async () => {
    const response = await fetch('/api/tools/search?q=');
    const body = await response.json();
    // Search-only entries (the ergonomics reminders, UI item 18) are found by search but not listed when browsing.
    const browsable = Array.isArray(body.tools) ? officekitBrowsableTools(body.tools).length : 0;
    // A tool listed under a second category (also_in, UI item 21) shows one more card there.
    const extra = Array.isArray(body.tools) ? officekitBrowsableTools(body.tools).reduce((n, tool) => n + officekitToolCategories(tool).length - 1, 0) : 0;
    return { status: response.status, body, browsable, extra };
  });

  expect(catalog.status).toBe(200);
  expect(Array.isArray(catalog.body.tools)).toBe(true);
  const count = catalog.browsable;
  await expect(page.locator('#tool-gallery-status')).toHaveText(`${count} tools`);
  // Every tool, the image workbench tools included, is one card from the shared tool-card component.
  await expect(page.locator('#tool-gallery-results article')).toHaveCount(count + catalog.extra);
  await expect(page.locator('#tool-gallery-results [data-image-tools-card]')).toHaveCount(0);
  return count;
}

// Types a gallery search and waits until the list shows it. The search applies 180 ms after typing and redraws
// the list, so a tile picked before that is replaced or hidden under the click.
export async function searchGallery(page, expect, text) {
  await expect(page.locator('#tool-gallery-status')).toHaveText(/^\d+ tools?$/);
  await page.locator('#tool-gallery-search').fill(text);
  // The "at a glance" row shows only without a search.
  await expect(page.locator('#tools-glance')).toBeHidden();
}
