import { goHistory } from './go-tool.mjs';
import { expect, test } from '@playwright/test';
import { buttonCount, noHorizontalOverflow, openApp, rec, serveCatalogue } from './catalogue-real.mjs';

// History on a stubbed API (plan 2026-12-20-redesign-phase-e-activity-history, Task E-4): 1.0.190's saved results, as
// saved; the prototype's sample records never show.
const KEY = 'officekit.records.v1';
const ID = n => `${String(n).repeat(8)}-1111-4111-8111-111111111111`;
const TOOLS = [rec('loan_emi', 'Loan EMI', 'Calculators'), rec('meeting_notes', 'Meeting Notes', 'Audio & Dictation'), rec('pdf_merge', 'Merge PDFs', 'PDF & Documents')];
const SAMPLE = /40,00,000|Team sync · 18 Dec|Percentage · 15% of 800|34,713/;
const LOAN = { id: ID(1), toolId: 'calculator.loan-emi', title: 'Loan EMI calculation', savedAt: '2026-12-19T10:12:00.000Z', createdAt: '2026-12-19T10:11:00.000Z',
  inputs: { principal: 1000, annual_interest_rate: 12, tenure_years: 5 },
  result: { monthly_emi: 22.24, total_interest: 334.67, total_payment: 1334.67, tenure_months: 60,
    schedule: Array.from({ length: 60 }, (_, i) => ({ month: i + 1, payment: 22.24, principal_paid: 12, interest_paid: 10.24, remaining_balance: 900 })),
    assumptions: { rate_basis: 'nominal_annual' } } };
const NOTES = { id: ID(2), kind: 'meeting-notes', toolId: 'dictate_stt', title: `Team planning ${'with a very long title '.repeat(4)}`.slice(0, 120), savedAt: '2026-12-18T15:40:00.000Z', createdAt: '2026-12-18T15:40:00.000Z', inputs: {}, result: { markdown: '# Notes\n- Ship Phase E' } };

async function start(page, { saved = [LOAN, NOTES], raw = null, lic = 'active' } = {}) {
  await page.addInitScript(([key, value, lic]) => {
    if (!sessionStorage.getItem('once')) { sessionStorage.setItem('once', '1'); localStorage.setItem(key, value); }
    window.__calls = [];
    const invoke = async (cmd, args) => {
      window.__calls.push({ cmd, args });
      if (cmd === 'license_state') return lic;
      if (cmd === 'license_status') return { device_slots_used: 1, device_slots_allowed: 3 };
      if (cmd === 'file_intake_pending') return [];
      if (cmd === 'result_save') return { state: 'saved', name: args.suggestedName };
      return null;
    };
    window.__TAURI__ = { core: { invoke }, event: { listen: async () => () => {} } };
  }, [KEY, raw ?? JSON.stringify({ version: 1, favorites: [], recents: [], savedResults: saved }), lic]);
  await serveCatalogue(page, { tools: TOOLS });
  const exports = [];
  await page.route('**/api/export/result', route => { exports.push(JSON.parse(route.request().postData())); return route.fulfill({ body: '{"ok":1}', contentType: 'application/json' }); });
  const problems = await openApp(page);
  await goHistory(page);
  return { exports, problems };
}
const v = page => page.locator('#v-history');
const saves = page => page.evaluate(() => window.__calls.filter(c => c.cmd === 'result_save').map(c => ({ name: c.args.suggestedName, text: atob(c.args.base64Data) })));

test('nothing saved: the empty line, no samples', async ({ page }) => {
  const { problems } = await start(page, { saved: [] });
  await expect(v(page)).toContainText('Results and meeting notes you save will appear here.');
  await expect(v(page)).not.toContainText(SAMPLE);
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  expect(problems).toEqual([]);
});

test('storage that cannot be read says so and changes nothing', async ({ page }) => {
  await start(page, { raw: '{not json' });
  await expect(v(page).locator('.amsg.err')).toContainText('Saved results are unavailable because local storage could not be read.');
  expect(await page.evaluate(k => localStorage.getItem(k), KEY)).toBe('{not json');
});

test('the list, a result opened exactly as saved, Copy and Export', async ({ page }) => {
  const { exports, problems } = await start(page);
  const recs = v(page).locator('.ok-hrec');
  await expect(recs).toHaveCount(2);
  await expect(recs.nth(0)).toContainText('Loan EMI calculation');
  await expect(recs.nth(0)).toContainText('Monthly payment $22.24');
  await expect(recs.nth(1)).toContainText('Markdown notes');
  await expect(recs.nth(1).locator('[data-ok-h="reuse"]')).toHaveCount(0);
  await expect(v(page)).not.toContainText(SAMPLE);
  await recs.nth(0).click();
  const det = v(page).locator('.ok-hdet');
  await expect(det).toContainText('Loan amount');
  await expect(det).toContainText('$1,000.00');
  await expect(det.locator('tbody tr')).toHaveCount(50);
  await expect(det).toContainText('Showing 50 of 60 rows.');
  await expect(det).toContainText('nominal annual');
  expect(await buttonCount(page)).toBe(3);
  expect(await noHorizontalOverflow(page)).toBe(true);
  await page.locator('.abar .btn', { hasText: 'Copy' }).click();
  await expect.poll(async () => (await page.evaluate(() => window.__calls.filter(c => c.cmd === 'result_copy_text').length))).toBe(1);
  await page.locator('.abar .btn', { hasText: 'Download' }).click();
  await expect(page.locator('#sheet')).toContainText('Export result');
  await page.locator('#ok-xf').selectOption('json');
  await page.locator('[data-ok-xgo]').click();
  await expect.poll(() => exports.length).toBe(1);
  expect(exports[0]).toMatchObject({ format: 'json', tool_id: 'calculator.loan-emi', title: 'Loan EMI calculation', created_at: LOAN.createdAt });
  expect(exports[0].tables[0].rows).toHaveLength(60);
  await expect.poll(async () => (await saves(page)).map(s => s.name)).toEqual(['calculator.loan-emi-result.json']);
  expect(problems).toEqual([]);
});

test('Reuse inputs fills the calculator with the saved inputs', async ({ page }) => {
  await start(page);
  await v(page).locator('.ok-hrec').nth(0).locator('[data-ok-h="reuse"]').click();
  await expect(page.locator('#v-tool')).toBeVisible();
  await expect(page.locator('#f-principal')).toHaveValue('1,000');
  await expect(page.locator('#f-rate')).toHaveValue('12');
  await expect(page.locator('#f-years')).toHaveValue('5');
});

test('meeting notes download as the Markdown saved; Delete removes a result', async ({ page }) => {
  await start(page);
  await v(page).locator('.ok-hrec').nth(1).locator('[data-ok-h="export"]').click();
  await expect.poll(() => saves(page)).toEqual([{ name: 'officekit-meeting-notes-2026-12-18.md', text: '# Notes\n- Ship Phase E' }]);
  await v(page).locator('.ok-hrec').nth(1).click();
  await expect(v(page).locator('.ok-pre')).toHaveText('# Notes\n- Ship Phase E');
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  await v(page).locator('.ok-hrec').nth(0).locator('[data-ok-h="del"]').click();
  await expect(v(page).locator('.ok-hrec')).toHaveCount(1);
  const stored = await page.evaluate(k => JSON.parse(localStorage.getItem(k)).savedResults.map(s => s.id), KEY);
  expect(stored).toEqual([ID(2)]);
});

test('a locked Mac exports a saved calculator result too: calculators are free', async ({ page }) => {
  const { exports } = await start(page, { lic: 'locked' });
  await v(page).locator('.ok-hrec').nth(0).locator('[data-ok-h="export"]').click();
  await page.locator('[data-ok-xgo]').click();
  await expect.poll(() => exports.length).toBe(1);
  await expect(page.locator('#v-activate')).toBeHidden();
});

test('Home lists the same saved results and opens them in History', async ({ page }) => {
  await start(page);
  await page.locator('.ni[data-nav="start"]').click();
  const rows = page.locator('#home-pick .hp-row');
  await expect(rows).toHaveCount(2);
  await expect(page.locator('#home-pick')).not.toContainText('Ship Phase E');
  await rows.nth(0).locator('[data-home-hist]').click();
  await expect(v(page).locator('.ok-hdet')).toContainText('Loan EMI calculation');
});
