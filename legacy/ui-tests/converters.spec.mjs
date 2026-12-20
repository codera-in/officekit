import { expect, test } from '@playwright/test';
import { routeAuthenticatedApi, waitForAppReady } from './authenticated-app.mjs';

// Item 13 (approved mock color-converter, 2026-12-04): instant Color converter and Unit Converter.
const SHOTS = process.env.OFFICEKIT_UI_SHOTS_DIR;

async function openTool(page, toolId) {
  await routeAuthenticatedApi(page);
  await page.goto('/');
  await waitForAppReady(page);
  await page.evaluate(() => { window.__copied = []; window.officekitCopyResultText = async text => { window.__copied.push(text); }; });
  await page.evaluate(id => selectSearchTool(id), toolId);
}

// AGENTS.md Button Limit: in-text links, row actions, tabs and segmented toggles are not counted.
const countedButtons = (page, selector) => page.locator(selector).evaluate(root => [...root.querySelectorAll('button')]
  .filter(button => button.getClientRects().length && getComputedStyle(button).visibility !== 'hidden')
  .filter(button => !button.matches('.ok-text-link, .ok-segment, .ok-row-action, [role="tab"]'))
  .map(button => button.textContent.trim()));
const copied = page => page.evaluate(() => window.__copied);

test.describe('Color converter', () => {
  test('shows every format at once for the default colour, with one button and no Convert or Clear', async ({ page }) => {
    await openTool(page, 'color_converter');
    await expect(page.locator('#tab-color')).toBeVisible();
    await expect(page.locator('#color-detect')).toHaveText('✓ HEX with alpha');
    await expect(page.locator('#color-formats .ok-color-v')).toHaveText([
      '#1F6FEB80', 'rgb(31 111 235 / 50%)', 'hsl(216 84% 52% / 50%)', 'hsv(216 87% 92% / 50%)',
      'Color(red: 0.122, green: 0.435, blue: 0.922, opacity: 0.5)',
    ]);
    await expect(page.locator('#color-contrast-text [data-contrast-badge]')).toHaveText('4.6 · AA');
    await expect(page.locator('#color-contrast-white [data-contrast-badge]')).toHaveText('4.6 · AA');
    await expect(page.locator('#color-swatch-label')).toHaveText('50% opaque');
    await expect(page.locator('#color-status')).toHaveText('Click a format to make it the one Copy uses');
    // No native bridge in a browser, so Pick from screen is hidden; Colours… opens the system panel.
    await expect(page.locator('#color-pick-screen')).toBeHidden();
    await expect(page.locator('#color-open-panel')).toBeVisible();
    await expect(page.getByRole('button', { name: /^(Convert|Clear)/ })).toHaveCount(0);
    expect(await countedButtons(page, '#tab-color')).toEqual(['Copy HEX']);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/color-converter.png` });
  });

  test('detects rgb(), hsl() and hsv() as you type and Copy uses the format clicked last', async ({ page }) => {
    await openTool(page, 'color_converter');
    const input = page.locator('#color-input');
    await input.fill('rgb(229, 72, 77)');
    await expect(page.locator('#color-detect')).toHaveText('✓ RGB');
    await expect(page.locator('#color-value-hex')).toHaveText('#E5484D');
    await input.fill('hsl(150 55% 41%)');
    await expect(page.locator('#color-detect')).toHaveText('✓ HSL');
    await input.fill('hsv(270 60% 78% / 0.25)');
    await expect(page.locator('#color-detect')).toHaveText('✓ HSV with alpha');
    await expect(page.locator('#color-value-rgb')).toHaveText('rgb(139 80 199 / 25%)');

    await page.locator('[data-color-format="hsl"] .ok-color-k').click();
    await expect(page.locator('#color-copy-button')).toHaveText(/Copy HSL$/);
    await expect(page.locator('[data-color-format="hsl"]')).toHaveAttribute('data-selected', 'true');
    await page.locator('#color-copy-button').click();
    await page.getByRole('button', { name: 'Copy Swift' }).click();
    await expect(page.locator('#color-copy-button')).toHaveText(/Copy Swift$/);
    expect(await copied(page)).toEqual(['hsl(270 52% 55% / 25%)','Color(red: 0.545, green: 0.314, blue: 0.78, opacity: 0.25)']);
    await expect(page.locator('#color-status')).toContainText('Copied Swift');
    // Copying keeps the colour in Recent.
    await expect(page.locator('#color-recent [data-color-recent]')).toHaveCount(1);
    await expect(page.locator('#color-recent [data-color-recent]').first()).toHaveAttribute('data-color-recent', '#8B50C740');
  });

  test('invalid input is explained in place and the last valid colour stays shown', async ({ page }) => {
    await openTool(page, 'color_converter');
    await page.locator('#color-input').fill('#1f6feg');
    await expect(page.locator('#color-hint')).toHaveText("#1f6feg: g isn't a hex digit. The last valid colour stays shown.");
    await expect(page.locator('#color-input')).toHaveAttribute('aria-invalid', 'true');
    await expect(page.locator('#color-value-hex')).toHaveText('#1F6FEB80');
    await expect(page.locator('#color-copy-button')).toBeEnabled();
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/color-converter-invalid.png` });
    await page.locator('#color-input').fill('#fff');
    await expect(page.locator('#color-input')).not.toHaveAttribute('aria-invalid', 'true');
    await expect(page.locator('#color-contrast-text [data-contrast-badge]')).toHaveText('1.0 · Fail');
  });

  test('the opacity slider rewrites the value, and Clear recent in the info tip empties Recent', async ({ page }) => {
    await openTool(page, 'color_converter');
    await page.locator('#color-input').fill('#e5484d');
    await page.locator('#color-opacity').fill('25');
    await expect(page.locator('#color-input')).toHaveValue('#E5484D40');
    await expect(page.locator('#color-opacity-value')).toHaveText('25%');
    await page.locator('#color-copy-button').click();
    // Leaving the field keeps #E5484D; copying keeps the translucent #E5484D40, newest first.
    await expect(page.locator('#color-recent [data-color-recent]')).toHaveCount(2);
    await expect(page.locator('#color-recent [data-color-recent]').first()).toHaveAttribute('data-color-recent', '#E5484D40');
    await page.locator('.ok-color-about > summary').click();
    await expect(page.locator('.ok-color-pop')).toContainText('#RRGGBBAA');
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/color-converter-info.png` });
    await page.getByRole('button', { name: 'Clear recent' }).click();
    await expect(page.locator('#color-recent [data-color-recent]')).toHaveCount(0);
    await expect(page.locator('#color-recent-empty')).toBeVisible();
  });

  test('Pick from screen asks the native colour sampler and uses the colour it returns', async ({ page }) => {
    await openTool(page, 'color_converter');
    const calls = await page.evaluate(async () => {
      const seen = [];
      window.__TAURI__ = { core: { invoke: async command => { seen.push(command); return { red: 48, green: 164, blue: 108, alpha: 1 }; } } };
      const button = document.getElementById('color-pick-screen');
      button.hidden = false;
      button.click();
      await new Promise(resolve => setTimeout(resolve, 50));
      return seen;
    });
    expect(calls).toEqual(['color_sample_screen']);
    await expect(page.locator('#color-value-hex')).toHaveText('#30A46C');
    await expect(page.locator('#color-status')).toContainText('Picked #30A46C from the screen.');
    await expect(page.locator('#color-recent [data-color-recent]').first()).toHaveAttribute('data-color-recent', '#30A46C');
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/color-converter-picked.png` });
  });
});

test.describe('Unit Converter', () => {
  test('one field lists every related unit with Copy on each row and no Convert button', async ({ page }) => {
    await openTool(page, 'units_convert');
    await expect(page.locator('#unit-query')).toHaveValue('5 km');
    await expect(page.locator('#unit-detect')).toHaveText('✓ Length · kilometer');
    const mile = page.locator('#unit-result [data-unit="mile"]');
    await expect(mile).toContainText('3.106855961mimile');
    await expect(page.locator('#unit-result .ok-units-row')).toHaveCount(8);
    await expect(page.locator('#unit-run')).toBeHidden();
    expect(await countedButtons(page, '#calc-form-units')).toEqual([]);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/unit-converter.png` });

    await mile.getByRole('button', { name: 'Copy 3.106855961 mi' }).click();
    expect(await copied(page)).toEqual(['3.106855961 mi']);
    await expect(page.locator('#unit-status')).toContainText('Copied 3.106855961 mi');
  });

  test('temperature is detected from 72°F, and an unknown unit is explained while the last list stays', async ({ page }) => {
    await openTool(page, 'units_convert');
    const query = page.locator('#unit-query');
    await query.fill('72°F');
    await expect(page.locator('#unit-detect')).toHaveText('✓ Temperature · Fahrenheit');
    await expect(page.locator('#unit-result [data-unit="celsius"] .ok-units-v')).toHaveText('22.22222222');
    await expect(page.locator('#unit-result [data-unit="kelvin"] .ok-units-v')).toHaveText('295.3722222');
    await query.fill('3.5 GB');
    await expect(page.locator('#unit-detect')).toHaveText('✓ Digital storage · GB');
    await expect(page.locator('#unit-result [data-unit="MiB"] .ok-units-v')).toHaveText('3337.860107');
    await query.fill('5 furlongs');
    await expect(page.locator('#unit-hint')).toHaveText('"furlongs" isn\'t a unit this converter knows.');
    await expect(query).toHaveAttribute('aria-invalid', 'true');
    await expect(page.locator('#unit-result')).toHaveAttribute('data-stale', 'true');
    await expect(page.locator('#unit-result [data-unit="MiB"]')).toBeVisible();
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/unit-converter-invalid.png` });
  });
});
