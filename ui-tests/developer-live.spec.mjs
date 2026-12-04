import fs from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { routeAuthenticatedApi, waitForAppReady } from './authenticated-app.mjs';

// Item 11 (approved mock developer-tools, 2026-12-04): JSON & YAML, URL, JWT and Spreadsheet & Data are live,
// side by side, with no Run button and Copy as the main action.
const SHOTS = process.env.OFFICEKIT_UI_SHOTS_DIR;
let pageErrors;

async function openTool(page, toolId, theme = 'light') {
  pageErrors = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  await routeAuthenticatedApi(page);
  await page.goto('/');
  await waitForAppReady(page);
  await page.evaluate(value => {
    document.documentElement.dataset.theme = value;
    window.__copied = [];
    window.officekitCopyResultText = async text => { window.__copied.push(text); };
  }, theme);
  await page.evaluate(id => selectSearchTool(id), toolId);
}

test.afterEach(() => expect(pageErrors).toEqual([]));

// AGENTS.md Button Limit: in-text links, row actions, tabs and segmented toggles are not counted.
const countedButtons = (page, selector) => page.locator(selector).evaluate(root => [...root.querySelectorAll('button')]
  .filter(button => button.getClientRects().length && !button.closest('[hidden]'))
  .filter(button => !button.matches('.ok-text-link, .ok-segment, .ok-row-action, [role="tab"], [aria-pressed]'))
  .map(button => button.textContent.trim()));
const copied = page => page.evaluate(() => window.__copied);

test.describe('JSON & YAML Formatter', () => {
  test('formats as you type side by side, explains an error and fixes it in one click', async ({ page }) => {
    await openTool(page, 'devtools_format');
    await expect(page.locator('#devlive-json-input')).toBeFocused();
    expect(await countedButtons(page, '#devlive-json-formatter-panel')).toEqual(['Copy', 'Download .json']);
    const input = await page.locator('#devlive-json-input').boundingBox();
    const output = await page.locator('#devlive-json-out').boundingBox();
    expect(output.x).toBeGreaterThan(input.x + input.width - 1);

    await page.locator('#devlive-json-input').fill('{\n  "name": "OfficeKit",\n  "tags": ["a", "b",],\n  "count": 2\n}');
    await expect(page.locator('#devlive-json-error')).toContainText('Line 3, column 20: trailing comma');
    await expect(page.locator('#devlive-json-band')).toBeVisible();
    await expect(page.locator('#devlive-json-copy')).toBeDisabled();
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/json-error.png` });
    await page.locator('[data-json-fix="trailing_comma"]').click();
    await expect(page.locator('#devlive-json-valid')).toHaveText('✓ Valid JSON');
    await expect(page.locator('#devlive-json-output')).toContainText('"count": 2');
    await expect(page.locator('#devlive-json-output .k').first()).toHaveText('"name"');
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/json-valid.png` });

    await page.locator('[data-json-view="minify"]').click();
    await expect(page.locator('#devlive-json-output')).toHaveText('{"name":"OfficeKit","tags":["a","b"],"count":2}');
    await page.keyboard.press('Meta+Enter');
    expect(await copied(page)).toEqual(['{"name":"OfficeKit","tags":["a","b"],"count":2}']);
    await page.locator('[data-json-view="yaml"]').click();
    await expect(page.locator('#devlive-json-output')).toContainText('name: OfficeKit');
    expect(await countedButtons(page, '#devlive-json-formatter-panel')).toEqual(['Copy', 'Download .yaml']);
  });

  test('YAML input is detected, invalid YAML is reported, and an empty field resets the view', async ({ page }) => {
    await openTool(page, 'devtools_format');
    await page.locator('#devlive-json-input').fill('name: Ada\nskills:\n  - maths\n');
    await expect(page.locator('#devlive-json-detected')).toContainText('YAML detected');
    await expect(page.locator('#devlive-json-output')).toContainText('"skills": [');
    await page.locator('#devlive-json-input').fill('a: [1, 2\nb: }');
    await expect(page.locator('#devlive-json-valid')).toHaveText('✕ Not valid');
    await expect(page.locator('#devlive-json-error')).toContainText('Not valid JSON or YAML');
    await page.locator('#devlive-json-input').fill('');
    await expect(page.locator('#devlive-json-error')).toBeHidden();
    await expect(page.locator('#devlive-json-copy')).toBeDisabled();
  });
});

test.describe('URL Encoder & Decoder', () => {
  test('two linked fields update each other and list query parameters', async ({ page }) => {
    await openTool(page, 'url_codec');
    expect(await countedButtons(page, '#devlive-url-codec-panel')).toEqual(['Copy encoded']);
    await page.locator('#devlive-url-plain').fill('https://shop.example.com/search?q=red shoes&size=42');
    await expect(page.locator('#devlive-url-encoded')).toHaveValue('https%3A%2F%2Fshop.example.com%2Fsearch%3Fq%3Dred%20shoes%26size%3D42');
    await expect(page.locator('#devlive-url-parts-body')).toContainText('red shoes');
    await page.locator('[data-url-mode="url"]').click();
    await expect(page.locator('#devlive-url-encoded')).toHaveValue('https://shop.example.com/search?q=red%20shoes&size=42');
    await page.locator('#devlive-url-copy').click();
    expect(await copied(page)).toEqual(['https://shop.example.com/search?q=red%20shoes&size=42']);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/url-codec.png` });
  });
});

test.describe('Offline JWT Inspector', () => {
  const b64 = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  test('decodes on paste, says when the token expires and copies the payload', async ({ page }) => {
    await openTool(page, 'jwt_inspector');
    expect(await countedButtons(page, '#devlive-jwt-inspector-panel')).toEqual(['Copy payload']);
    const exp = Math.floor(Date.now() / 1000) + 2 * 3600;
    await page.locator('#devlive-jwt-input').fill(`Bearer ${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: 'user-7', exp })}.c2ln`);
    await expect(page.locator('#devlive-jwt-headline')).toContainText('Valid until');
    await expect(page.locator('#devlive-jwt-detail')).toContainText(/expires in (1 h 59 min|2 h)/);
    await expect(page.locator('#devlive-jwt-colored .ok-jwt-p')).toBeVisible();
    await page.locator('#devlive-jwt-copy').click();
    expect(JSON.parse((await copied(page))[0])).toEqual({ sub: 'user-7', exp });
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/jwt-valid.png` });
    await page.locator('#devlive-jwt-input').fill(`${b64({ alg: 'HS256' })}.${b64({ exp: 1000 })}.c2ln`);
    await expect(page.locator('#devlive-jwt-headline')).toContainText('Expired');
    await page.locator('#devlive-jwt-check').click();
    await page.locator('#devlive-jwt-key-input').fill('wrong-secret');
    await expect(page.locator('#devlive-jwt-sig-state')).toHaveText("Signature doesn't match this key.");
  });
});

test.describe('Spreadsheet & Data Converter', () => {
  test('pasted CSV converts as you type, previews as a table and downloads', async ({ page }) => {
    await openTool(page, 'data_converter');
    await expect(page.locator('#devlive-data-input')).toBeFocused();
    await page.locator('#devlive-data-input').fill('account,amount\n001234,25.50\n000045,0\n');
    await expect(page.locator('#devlive-data-detected')).toHaveText('CSV detected');
    await expect(page.locator('#devlive-data-preview')).toContainText('"account":"001234"');
    expect(await countedButtons(page, '#devlive-data-convert-panel')).toEqual(['Download .json', 'Copy']);
    await page.locator('#devlive-data-to').selectOption('tsv');
    await expect(page.locator('#devlive-data-preview table')).toContainText('001234');
    await page.locator('#devlive-data-copy').click();
    expect((await copied(page))[0]).toMatch(/^account\tamount/);
    const waiting = page.waitForEvent('download');
    await page.locator('#devlive-data-download').click();
    const download = await waiting;
    expect(download.suggestedFilename()).toBe('converted.tsv');
    expect(await fs.readFile(await download.path(), 'utf8')).toMatch(/000045\t0/);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/data-convert.png` });
  });

  test('a chosen file replaces the paste box, malformed input is reported, and Clear restores pasting', async ({ page }) => {
    await openTool(page, 'data_converter');
    const chooser = page.waitForEvent('filechooser');
    await page.locator('#devlive-data-open').click();
    await (await chooser).setFiles({ name: 'people.json', mimeType: 'application/json', buffer: Buffer.from('[{"name":"Ada","year":1815}]') });
    await expect(page.locator('#devlive-data-file-name')).toContainText('people.json');
    await expect(page.locator('#devlive-data-input')).toBeHidden();
    await expect(page.locator('#devlive-data-to option[value="json"]')).toBeDisabled();
    await expect(page.locator('#devlive-data-preview table')).toContainText('Ada');
    await page.locator('#devlive-data-clear-file').click();
    await expect(page.locator('#devlive-data-input')).toBeVisible();
    await page.locator('#devlive-data-from').selectOption('json');
    await page.locator('#devlive-data-input').fill('[{"a":');
    await expect(page.locator('#devlive-data-valid')).toHaveText('✕ Not converted');
    await expect(page.locator('#devlive-data-download')).toBeDisabled();
  });
});

test('dark theme keeps the live views readable', async ({ page }) => {
  await openTool(page, 'devtools_format', 'dark');
  await page.locator('#devlive-json-input').fill('{"name":"OfficeKit","n":1,"ok":true}');
  await expect(page.locator('#devlive-json-valid')).toHaveText('✓ Valid JSON');
  const colors = await page.locator('#devlive-json-output .k').first().evaluate(node => [getComputedStyle(node).color, getComputedStyle(node.closest('.ok-devlive-out')).backgroundColor]);
  expect(colors[0]).not.toBe(colors[1]);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/json-dark.png` });
});
