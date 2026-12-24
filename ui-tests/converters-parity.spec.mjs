import { expect, test } from '@playwright/test';
import { buttonCount } from './catalogue-real.mjs';
import { calls, copied, last, open, startReal } from './developer-parity.mjs';

// What 1.0.190's converter and live-result browser tests asserted (legacy/ui-tests/converters.spec.mjs and
// live-results.spec.mjs), against the new window and the real local API. The ledger is
// docs/parity/test-migration/browser-calculators-data-files.md.
const row = (page, k) => page.locator(`#v-tool [data-cp="fmt"][data-k="${k}"] b`);
const formats = page => page.locator('#v-tool [data-cp="fmt"] b');

test('Color converter: every format at once for the color it opens on, one button, and no Convert or Clear', async ({ page }) => {
  const { problems } = await startReal(page);
  await open(page, 'color_converter');
  await expect(page.locator('#cpin')).toHaveValue('#1f6feb80');
  await expect(page.locator('#v-tool .chip-ok')).toHaveText('✓ HEX with alpha');
  await expect(formats(page)).toHaveText(['#1F6FEB80', 'rgb(31 111 235 / 50%)', 'hsl(216 84% 52% / 50%)', 'hsv(216 87% 92% / 50%)', 'Color(red: 0.122, green: 0.435, blue: 0.922, opacity: 0.5)']);
  await expect(page.locator('#v-tool')).toContainText('50% opaque');
  await expect(page.locator('#status')).toHaveText('Click a format to make it the one Copy uses');
  await expect(page.locator('#b-act')).toHaveText('Copy HEX');
  await expect(page.locator('#v-tool [data-cp="panel"]')).toBeVisible();
  await expect(page.getByRole('button', { name: /^(Convert|Clear)/ })).toHaveCount(0);
  expect(await buttonCount(page)).toBe(1);
  expect(problems).toEqual([]);
});

test('Color converter: rgb(), hsl() and hsv() are noticed as they are typed, Copy uses the format pressed last, and the copy is kept in Recent', async ({ page }) => {
  await startReal(page);
  await open(page, 'color_converter');
  const input = page.locator('#cpin'), chip = page.locator('#v-tool .chip-ok');
  await input.fill('rgb(229, 72, 77)');
  await expect(chip).toHaveText('✓ RGB');
  await expect(row(page, 'HEX')).toHaveText('#E5484D');
  await input.fill('hsl(150 55% 41%)');
  await expect(chip).toHaveText('✓ HSL');
  await input.fill('hsv(270 60% 78% / 0.25)');
  await expect(chip).toHaveText('✓ HSV with alpha');
  await expect(row(page, 'RGB')).toHaveText('rgb(139 80 199 / 25%)');

  await page.locator('#v-tool [data-cp="fmt"][data-k="HSL"] span').click();
  await expect(page.locator('#b-act')).toHaveText(/Copy HSL$/);
  await page.locator('#b-act').click();
  await page.locator('#v-tool [data-cp="copyrow"][data-k="Swift"]').click();
  await expect.poll(() => copied(page)).toEqual(['hsl(270 52% 55% / 25%)', 'Color(red: 0.545, green: 0.314, blue: 0.78, opacity: 0.25)']);
  await expect(page.locator('#v-tool [data-cp="recent"]')).toHaveCount(1);
  await expect(page.locator('#v-tool [data-cp="recent"]').first()).toHaveAttribute('data-c', /^#8B50C7/); // 1.0.190 kept the opacity too (#8B50C740): a gap in the ledger
});

test('Color converter: a value that is not a color is explained in place and the last color stays, ready to copy', async ({ page }) => {
  await startReal(page);
  await open(page, 'color_converter');
  await page.locator('#cpin').fill('#1f6feg');
  await expect(page.locator('#v-tool .help')).toContainText("#1f6feg: g isn't a hex digit");
  await expect(page.locator('#v-tool .help')).toContainText('The last valid color stays shown.');
  await expect(row(page, 'HEX')).toHaveText('#1F6FEB80');
  await expect(page.locator('#b-act')).toBeEnabled();
  await page.locator('#cpin').fill('#fff');
  await expect(page.locator('#v-tool .chip-ok')).toHaveText('✓ HEX');
  await expect(page.locator('#v-tool .pair .card').first()).toContainText('1.0');
});

test('Color converter: the opacity slider rewrites the value, and a copy of that color goes first in Recent', async ({ page }) => {
  await startReal(page);
  await open(page, 'color_converter');
  await page.locator('#cpin').fill('#e5484d');
  await page.locator('#cpin').blur();
  await page.locator('#cp-alpha').fill('25');
  await expect(page.locator('#cpin')).toHaveValue('#e5484d40');
  await expect(page.locator('label[for="cp-alpha"]')).toContainText('25%');
  await page.locator('#b-act').click();
  await expect(page.locator('#v-tool [data-cp="recent"]').first()).toHaveAttribute('data-c', /^#E5484D/);
});

test('Color converter: Pick from screen asks the Mac for a color and uses the one it returns', async ({ page }) => {
  await startReal(page, { native: { color_sample_screen: { red: 48, green: 164, blue: 108, alpha: 1 } } });
  await open(page, 'color_converter');
  await page.locator('#v-tool [data-cp="pick"]').click();
  await expect(row(page, 'HEX')).toHaveText('#30A46C');
  await expect(page.locator('#status')).toContainText('Picked #30A46C from the screen.');
  expect(await calls(page, 'color_sample_screen')).toHaveLength(1);
  await expect(page.locator('#v-tool [data-cp="recent"]').first()).toHaveAttribute('data-c', '#30A46C');
});

test('Unit converter: 72°F and 3.5 GB are read as a temperature and a data size, with the API\'s ten-digit values to copy', async ({ page }) => {
  const { posts } = await startReal(page);
  await open(page, 'units_convert');
  const out = page.locator('#tresult');
  await expect(out.locator('.hero [data-pccopy]')).toHaveAttribute('data-pccopy', '3.106855961 mi');
  await expect(out.locator('.ug button')).toHaveCount(7);
  await expect(page.locator('#b-act')).toBeHidden(); // no Convert button: it converts as it is typed
  expect(await buttonCount(page)).toBe(0);
  await out.locator('.hero [data-pccopy]').click();
  await expect.poll(() => copied(page)).toEqual(['3.106855961 mi']);
  await expect(page.locator('#status')).toContainText('Copied 3.106855961 mi');

  await page.locator('#v-tool [data-unset="72°F"]').click();
  await expect(page.locator('#un-cat')).toHaveValue('temperature');
  await expect(out.locator('.hero [data-pccopy]')).toHaveAttribute('data-pccopy', /^22\.22222222 /);
  await expect(out.locator('.ug [data-pccopy^="295.3722222 "]')).toHaveCount(1);
  expect(last(posts, '/api/units/conversions')).toEqual({ query: '72 °F' });
  await page.locator('#v-tool [data-unset="3.5 GB"]').click();
  await expect(page.locator('#un-cat')).toHaveValue('digital_storage');
  await expect(out.locator('.ug [data-pccopy^="3337.860107 "]')).toHaveCount(1);
  await page.locator('#un-amt').fill('5 furlongs');
  await expect(out.locator('.errline')).toHaveText('"furlongs" isn\'t a unit this converter knows.');
});

test('a calculator works its answer out again as keys are pressed, with no Calculate button, and takes it away while a field is empty', async ({ page }) => {
  const { posts } = await startReal(page);
  await open(page, 'cagr');
  const out = page.locator('#tresult');
  await page.locator('#f-start').fill('10000');
  await page.locator('#f-end').fill('16000');
  await page.locator('#f-years').fill('5');
  await expect(out).toContainText('9.86%');
  await expect(page.locator('#b-act')).toBeHidden();
  await expect(page.getByRole('button', { name: /^Calculate/ })).toHaveCount(0);
  await page.locator('#f-end').fill('20000');
  await expect(out).toContainText('14.87%');
  expect(last(posts, '/api/calculator/cagr')).toEqual({ start_value: 10000, end_value: 20000, years: 5 });
  await page.locator('#f-end').fill('');
  await expect(out).toContainText('Fill in every field to see the result.');
  await expect(page.locator('#b-copy')).toBeHidden();
  await page.locator('#f-end').fill('16000');
  await expect(out).toContainText('9.86%');
  await expect(page.locator('#b-copy')).toBeVisible();
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
});

test('System overview keeps reading the Mac while it is open, with no Refresh, Load or Show button', async ({ page }) => {
  await startReal(page);
  let reads = 0;
  await page.route('**/api/system/metrics**', route => { reads += 1; return route.fulfill({ json: { cpu_percent: 10 + reads } }); });
  await open(page, 'system_resources');
  await expect.poll(() => reads).toBeGreaterThan(0);
  const first = reads;
  await expect.poll(() => reads, { timeout: 8000 }).toBeGreaterThan(first);
  await expect(page.locator('#v-tool')).toContainText('Updates every 2 s while open');
  await expect(page.getByRole('button', { name: /^(Refresh|Load|Show)/ })).toHaveCount(0);
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
});

test('a switch that is on is filled, in the light theme and in the dark one', async ({ page }) => {
  await startReal(page);
  await open(page, 'vat_salestax');
  const sw = page.locator('#v-tool [data-tog="inclusive"]');
  for (const theme of ['light', 'dark']) {
    await page.evaluate(value => { document.documentElement.dataset.theme = value; }, theme);
    if (await sw.getAttribute('aria-checked') === 'true') await sw.click();
    await expect(sw).toHaveAttribute('aria-checked', 'false');
    const off = await sw.locator('.sw').evaluate(e => getComputedStyle(e).backgroundColor);
    await sw.click();
    await expect(sw).toHaveAttribute('aria-checked', 'true');
    await expect.poll(() => sw.locator('.sw').evaluate(e => getComputedStyle(e).backgroundColor)).not.toBe(off);
    expect(await sw.locator('.sw').evaluate(e => getComputedStyle(e).backgroundColor)).not.toBe('rgba(0, 0, 0, 0)');
  }
});
