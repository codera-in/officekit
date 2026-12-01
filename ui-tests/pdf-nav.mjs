import { expect } from '@playwright/test';

// The PDF workbench has two tool navigations by design: grouped lists in `.pdf-nav-wide` at the
// lg breakpoint and up, and the `#pdf-compact-menu` dropdown (clones of the same buttons) below it.
// So `[data-pdf-tool="x"]` matches two buttons; tests go through the one the viewport shows.

async function wideNavVisible(page) {
  return page.locator('.pdf-nav-wide').isVisible();
}

export async function selectPdfNavTool(page, tool) {
  if (await wideNavVisible(page)) {
    const button = page.locator(`.pdf-nav-wide [data-pdf-tool="${tool}"]`);
    const group = button.locator('xpath=ancestor::details[1]');
    if (!(await group.evaluate(element => element.open))) await group.locator('summary').click();
    await button.click();
  } else {
    const menu = page.locator('#pdf-compact-menu');
    if (!(await menu.evaluate(element => element.open))) await menu.locator('summary').click();
    await page.locator(`#pdf-compact-list [data-pdf-tool="${tool}"]`).click();
  }
  await expectPdfNavToolSelected(page, tool);
}

export async function expectPdfNavToolSelected(page, tool) {
  if (await wideNavVisible(page)) {
    const button = page.locator(`.pdf-nav-wide [data-pdf-tool="${tool}"]`);
    await expect(button).toBeVisible();
    await expect(button).toHaveAttribute('aria-pressed', 'true');
  } else {
    await expect(page.locator(`#pdf-compact-list [data-pdf-tool="${tool}"]`)).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#pdf-compact-current')).toBeVisible();
    await expect(page.locator('#pdf-compact-current')).toHaveText(await page.locator('#pdf-task-title').textContent());
  }
}
