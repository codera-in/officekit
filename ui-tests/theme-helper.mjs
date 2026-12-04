/** Drives the Appearance choice in the ? menu: 'light', 'dark' or 'system' (shown as Auto). */
export async function setTheme(page, theme) {
  const choice = page.locator(`#officekit-help-menu [data-theme-choice="${theme}"]`);
  if (!(await page.locator('#officekit-help-menu').isVisible())) await page.locator('#officekit-help-button').click();
  await choice.click();
  await page.keyboard.press('Escape');
  if (theme === 'system') return;
  await page.waitForFunction(value => document.documentElement.dataset.theme === value, theme);
}
