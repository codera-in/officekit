import { goTool } from './go-tool.mjs';
import { expect, test } from '@playwright/test';
import { buttonCount, openApp, rec, serveCatalogue } from './catalogue-real.mjs';

// Hide personal details on a stubbed API: a very large file is scanned without its column names and the review answer
// says so (`column_values_skipped`, API-CONTRACT.md 1.141.0). The page says it under the list, in the paragraph that
// already says what the search can miss, and only then.
const TOOLS = [rec('pii_redaction', 'Find & Mask Personal Information', 'Privacy & Security')];
const CSV = 'name,email\nJordan Ellis,jordan@example.com\n';
const REPORT = { filename: 'people.csv', format: 'CSV', pages: null, sheets: null, more: false, blocks: [{ id: 'text', where: 'Text', text: CSV }], matches: [
  { id: 'a'.repeat(24), type: 'email', label: 'Email address', confidence: 'high', value: 'jordan@example.com', location: 'Text', hidden: 'j•••••@example.com', suggested: true, block: 'text', start: 24, end: 42 }] };
const SAID = 'Names in columns were not searched in a file this large.';

async function start(page, report) {
  await page.addInitScript(() => {
    const invoke = async cmd => cmd === 'license_state' ? 'active' : cmd === 'license_status' ? { device_slots_used: 1, device_slots_allowed: 3 } : cmd === 'file_intake_pending' ? [] : null;
    window.__TAURI__ = { core: { invoke }, event: { listen: async () => () => {} } };
  });
  await serveCatalogue(page, { tools: TOOLS });
  await page.route('**/api/privacy/pii/review**', route => route.fulfill({ json: report() }));
  const problems = await openApp(page);
  await goTool(page, 'pii_redaction');
  return problems;
}
const pickFile = async page => {
  const fc = page.waitForEvent('filechooser');
  await page.locator('#v-tool [data-mfpick], #v-tool [data-hdo="another"]').first().click();
  await (await fc).setFiles({ name: 'people.csv', mimeType: 'text/csv', buffer: Buffer.from(CSV) });
};

test('a file scanned without its column names says so under the list; any other file does not', async ({ page }) => {
  let skipped = true;
  const problems = await start(page, () => ({ ...REPORT, column_values_skipped: skipped }));
  await pickFile(page);
  await expect(page.locator('.hd-sum b')).toHaveText('1 detail hidden');
  const tail = page.locator('#v-tool .hd-tail');
  await expect(tail).toHaveCount(1);
  await expect(tail).toHaveText(`The search can miss things, so read the page once. Select any other words to hide them. ${SAID}`);
  // It is words in that paragraph: no new element, and no button.
  expect(await tail.evaluate(e => e.children.length)).toBe(0);
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  const buttons = await buttonCount(page);
  // The next file was searched whole: the sentence is gone.
  skipped = false;
  await pickFile(page);
  await expect(tail).toHaveText('The search can miss things, so read the page once. Select any other words to hide them.');
  await expect(page.locator('#v-tool')).not.toContainText('Names in columns');
  expect(await buttonCount(page)).toBe(buttons);
  expect(problems).toEqual([]);
});

test('an engine that does not send the field is a file searched whole', async ({ page }) => {
  await start(page, () => REPORT);
  await pickFile(page);
  await expect(page.locator('.hd-sum b')).toHaveText('1 detail hidden');
  await expect(page.locator('#v-tool .hd-tail')).toHaveText('The search can miss things, so read the page once. Select any other words to hide them.');
});
