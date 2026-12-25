import { goTool } from './go-tool.mjs';
import { expect, test } from '@playwright/test';
import { buttonCount, openApp, rec, serveCatalogue } from './catalogue-real.mjs';
import { stubNativeLicense } from './license-state.mjs';

// Calculators and Unit converters on a stubbed API (plan 2026-12-20-redesign-phase-d1-calculators): each page posts the
// 1.0.190 body, shows the API's answer or its message, and copies, saves and downloads the result as 1.0.190 did.
const TOOLS = [rec('loan_emi', 'Loan EMI', 'Calculators'), rec('vat_salestax', 'VAT', 'Calculators'), rec('time_zone_converter', 'Time zones', 'Calculators'),
  rec('units_convert', 'Unit converter', 'Unit Converters'), rec('color_converter', 'Color converter', 'Unit Converters')];
const LOAN = 'real'; // the real API's answer, so the 1.0.190 schedule checks hold
const EMI = '$1,001.90'; // 50,000 at 7.5% over 5 years, as the API answers

// The app with a native bridge (licence state, copy and save logged), the catalogue, and calculator routes from `routes`.
async function start(page, { lic = 'active', routes = {} } = {}) {
  await stubNativeLicense(page, lic);
  await page.addInitScript(() => {
    const invoke = window.__TAURI__.core.invoke;
    window.__calls = [];
    window.__TAURI__.core.invoke = (command, args) => {
      if (command === 'officekit_api_token') return Promise.resolve('0123456789abcdef0123456789abcdef');
      if (command === 'officekit_api_origin') return Promise.resolve('http://127.0.0.1:8000');
      if (command === 'result_copy_text' || command === 'result_save' || command === 'color_sample_screen') {
        window.__calls.push({ command, args });
        if (command === 'result_save') return Promise.resolve({ state: 'saved', name: args.suggestedName });
        if (command === 'color_sample_screen') return Promise.resolve({ red: 255, green: 0, blue: 0, alpha: 1 });
        return Promise.resolve(null);
      }
      return invoke(command, args);
    };
  });
  await serveCatalogue(page, { tools: TOOLS });
  const posts = [];
  for (const [path, answer] of Object.entries(routes)) {
    await page.route(`**${path}`, async route => {
      const body = route.request().postDataJSON();
      posts.push({ path, body });
      const a = typeof answer === 'function' ? await answer(body, posts.length) : answer;
      if (a === 'down') return route.abort();
      if (a === 'real') return route.fallback();
      return route.fulfill(a.status ? a : { json: a });
    });
  }
  const problems = await openApp(page);
  return { posts, problems };
}
const open = async (page, id) => {
  await goTool(page, id);
  await expect(page.locator('#v-tool')).toBeVisible();
};
const calls = page => page.evaluate(() => window.__calls);

test('Loan EMI posts the 1.0.190 body and draws the answer with its whole schedule', async ({ page }) => {
  const { posts, problems } = await start(page, { routes: { '/api/calculator/loan-emi': LOAN } });
  await open(page, 'loan_emi');
  await expect(page.locator('#tresult')).toContainText(EMI);
  expect(posts[0].body).toEqual({ principal: 50000, annual_interest_rate: 7.5, tenure_years: 5 });
  await expect(page.locator('#tresult tbody tr')).toHaveCount(60);
  await expect(page.locator('#b-copy')).toBeEnabled();
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  expect(problems).toEqual([]);
});

test('while a new answer is awaited the old one steps back without a tick, and an unusable input takes it away at once', async ({ page }) => {
  let hold = null;
  await start(page, { routes: { '/api/calculator/loan-emi': async () => { if (hold) await hold; return LOAN; } } });
  await open(page, 'loan_emi');
  await expect(page.locator('#tresult')).toContainText(EMI);
  await expect(page.locator('#status')).toHaveClass(/ok/);
  let release; hold = new Promise(r => { release = r; });
  await page.locator('#f-principal').fill('50001');
  await expect(page.locator('#tresult')).toHaveClass(/calc-wait/);
  await expect(page.locator('#status')).toHaveText('Working it out…');
  await expect(page.locator('#status')).not.toHaveClass(/ok/);
  release(); hold = null;
  await expect(page.locator('#tresult')).not.toHaveClass(/calc-wait/);
  await expect(page.locator('#status')).toHaveClass(/ok/);
  // No waiting here: the page is read in the same moment the field is emptied.
  const seen = await page.evaluate(() => { const i = document.querySelector('#f-principal'); i.value = ''; i.dispatchEvent(new Event('input', { bubbles: true })); return { answer: document.querySelector('#tresult').textContent, status: document.querySelector('#status').className }; });
  expect(seen.answer).not.toContain('$'); expect(seen.status).not.toContain('ok');
});

test('a see-through color is scored as it looks on white', async ({ page }) => {
  await start(page);
  await open(page, 'color_converter');
  await page.locator('#cpin').fill('#1F6FEB');
  await expect(page.locator('#v-tool')).toContainText('Easy to read · 4.6');
  await page.locator('#cpin').fill('#1F6FEB80');
  await expect(page.locator('#v-tool')).toContainText('Hard to read · 2.0');
  await expect(page.locator('#v-tool')).toContainText('as it looks on a white page');
});

test('a client check shows its message and sends nothing; an API refusal shows the API\'s words', async ({ page }) => {
  const { posts } = await start(page, { routes: { '/api/calculator/loan-emi': b => b.tenure_years === 7 ? { status: 422, json: { detail: 'Loan tenure must resolve to a whole number of months' } } : LOAN } });
  await open(page, 'loan_emi');
  await expect(page.locator('#tresult')).toContainText(EMI);
  await page.locator('#f-principal').fill('');
  await expect(page.locator('#tresult')).toContainText('Fill in every field to see the result.');
  await expect(page.locator('#b-copy')).toBeHidden();
  await page.locator('#f-principal').fill('50000');
  await page.locator('#f-years').fill('7');
  await expect(page.locator('#tresult')).toContainText('Loan tenure must resolve to a whole number of months');
  await expect(page.locator('#f-years')).toHaveValue('7');
  expect(posts.every(p => p.body.principal !== '')).toBe(true);
});

test('API down: the operation message, and the inputs stay', async ({ page }) => {
  await start(page, { routes: { '/api/calculator/vat-sales-tax': 'down' } });
  await open(page, 'vat_salestax');
  await expect(page.locator('#tresult')).toContainText('Your inputs are kept. Check that OfficeKit is running and try again.');
  await expect(page.locator('#b-copy')).toBeHidden();
  await expect(page.locator('#f-amount')).not.toHaveValue('');
});

test('an answer that arrives late never replaces a newer one', async ({ page }) => {
  const { posts } = await start(page, { routes: { '/api/calculator/loan-emi': async b => {
    if (b.principal === 1000) await new Promise(r => setTimeout(r, 1500));
    return 'real';
  } } });
  await open(page, 'loan_emi');
  await expect(page.locator('#tresult')).toContainText(EMI);
  await page.locator('#f-principal').fill('1000');
  await page.waitForTimeout(400);
  await page.locator('#f-principal').fill('50000');
  await page.waitForTimeout(1800);
  await expect(page.locator('#tresult')).toContainText(EMI);
  expect(posts.map(p => p.body.principal)).toEqual([50000, 1000, 50000]);
});

test('Copy copies the result with its inputs; Save result keeps it once in History', async ({ page }) => {
  await start(page, { routes: { '/api/calculator/loan-emi': LOAN } });
  await open(page, 'loan_emi');
  await expect(page.locator('#tresult')).toContainText(EMI);
  await page.locator('#b-copy').click();
  await expect(page.locator('#b-copy')).toContainText('Copied');
  await expect.poll(async () => (await calls(page)).some(c => c.command === 'result_copy_text')).toBe(true);
  const copy = (await calls(page)).find(c => c.command === 'result_copy_text');
  expect(copy.args.text).toMatch(/^Loan EMI calculation\n\nInputs\nPrincipal: 50000 \$/);
  await page.locator('[data-pcsave]').click();
  await expect(page.locator('#toastt')).toHaveText('Saved on this device. Find it in Activity → Saved results.');
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('officekit.records.v1')).savedResults);
  expect(saved).toHaveLength(1);
  expect(saved[0].toolId).toBe('calculator.loan-emi');
  expect(saved[0].inputs).toEqual({ principal: 50000, annual_interest_rate: 7.5, tenure_years: 5, currency: 'USD' });
  await page.locator('[data-pcsave]').click();
  await expect(page.locator('#toastt')).toHaveText('This exact result is already saved in Activity.');
});

test('Download… exports through the API and saves the file on this Mac', async ({ page }) => {
  const { posts } = await start(page, { routes: { '/api/calculator/loan-emi': LOAN,
    '/api/export/result': { status: 200, contentType: 'text/csv; charset=utf-8', body: 'a,b\n1,2\n' } } });
  await open(page, 'loan_emi');
  await expect(page.locator('#tresult')).toContainText(EMI);
  await page.locator('#b-dl').click();
  await expect(page.locator('#sheet')).toContainText('Loan EMI calculation');
  await page.locator('#ok-xf').selectOption('csv');
  await page.locator('[data-ok-xgo]').click();
  await expect(page.locator('#toastt')).toHaveText('Saved calculator.loan-emi-result.csv.');
  const exp = posts.find(p => p.path === '/api/export/result').body;
  expect(exp.format).toBe('csv');
  expect(exp.tool_id).toBe('calculator.loan-emi');
  expect((await calls(page)).find(c => c.command === 'result_save').args.suggestedName).toBe('calculator.loan-emi-result.csv');
});

test('a failed export keeps the sheet open with the API\'s message', async ({ page }) => {
  await start(page, { routes: { '/api/calculator/loan-emi': LOAN, '/api/export/result': { status: 422, json: { detail: 'Export is too large.' } } } });
  await open(page, 'loan_emi');
  await expect(page.locator('#tresult')).toContainText(EMI);
  await page.locator('#b-dl').click();
  await page.locator('[data-ok-xgo]').click();
  await expect(page.locator('#ok-xmsg')).toHaveText('Export is too large.');
  await expect(page.locator('#sheet')).toHaveClass(/on/);
});

test('locked: the free calculator computes, and Copy, Save and Download… all work without a key', async ({ page }) => {
  const { posts } = await start(page, { lic: 'locked', routes: { '/api/calculator/loan-emi': LOAN,
    '/api/export/result': { status: 200, contentType: 'text/csv; charset=utf-8', body: 'a,b\n1,2\n' } } });
  await open(page, 'loan_emi');
  await expect(page.locator('#tresult')).toContainText(EMI);
  await page.locator('[data-pcsave]').click();
  await expect(page.locator('#toastt')).toHaveText('Saved on this device. Find it in Activity → Saved results.');
  await page.locator('#b-dl').click();
  await page.locator('#ok-xf').selectOption('csv');
  await page.locator('[data-ok-xgo]').click();
  await expect.poll(async () => (await calls(page)).some(c => c.command === 'result_save')).toBe(true);
  expect(posts.some(p => p.path === '/api/export/result')).toBe(true);
  await expect(page.locator('#v-activate')).toBeHidden();
});

test('VAT is answer-only: Copy, no Save result and no Download', async ({ page }) => {
  await start(page, { routes: { '/api/calculator/vat-sales-tax': { net_amount: 1000, tax_amount: 200, gross_amount: 1200, tax_rate_percent: 20, is_inclusive: false,
    assumptions: { rate_source: 'user_supplied', jurisdiction: 'not_specified', currency_precision: '0.01', rounding: 'half_up' } } } });
  await open(page, 'vat_salestax');
  await expect(page.locator('#tresult')).toContainText('With tax$1,200.00');
  await expect(page.locator('[data-pcsave]')).toHaveCount(0);
  await expect(page.locator('#b-dl:visible')).toHaveCount(0);
});

test('units: every row copies, and an unknown unit is said while the last list stays, dimmed', async ({ page }) => {
  const KM = { value: 5, category: 'length', category_label: 'Length', unit: 'kilometer', unit_label: 'kilometer', symbol: 'km',
    results: [{ unit: 'meter', label: 'meter', symbol: 'm', value: 5000 }, { unit: 'mile', label: 'mile', symbol: 'mi', value: 3.10685596118667 }] };
  const { posts } = await start(page, { routes: { '/api/units/conversions': b => b.query === '5 km' ? KM : { status: 422, json: { detail: '"xyz" isn\'t a unit this converter knows.' } } } });
  await open(page, 'units_convert');
  await expect(page.locator('#tresult .ug button')).toHaveCount(1);
  await expect(page.locator('#tresult .hero b')).toHaveText('3.107 miles');
  await page.locator('#tresult [data-pccopy="5000 m"]').click();
  await expect(page.locator('#status')).toHaveText('Copied 5000 m');
  expect((await calls(page)).find(c => c.command === 'result_copy_text').args.text).toBe('5000 m');
  await page.locator('#un-amt').fill('5 xyz');
  await expect(page.locator('#tresult .errline')).toContainText('"xyz" isn\'t a unit this converter knows.');
  // 1.0.190 held the last good list, marked stale, so the page never blanks mid-typing (node ledger Gap 2, closed).
  await expect(page.locator('#tresult')).toHaveAttribute('data-stale', 'true');
  await expect(page.locator('#tresult [data-pccopy="5000 m"]')).toBeVisible();
  await expect(page.locator('#tresult .hero b')).toHaveText('3.107 miles');
  expect(posts[0].body).toEqual({ query: '5 km' });
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
});

test('time zones: a repeated time asks which one, and the choice is sent as the fold', async ({ page }) => {
  const ANSWER = { source: { date: '2026-11-01', time: '01:30', zone: 'America/New_York', utc_offset: '-05:00', abbreviation: 'EST', utc: '2026-11-01T06:30:00Z' },
    conversions: [{ zone: 'Europe/London', date: '2026-11-01', time: '06:30', utc_offset: '+00:00', abbreviation: 'GMT', day_offset: 0 }] };
  const { posts } = await start(page, { routes: { '/api/calculator/time-zone-conversions': b => b.fold ? ANSWER : { status: 422, json: { detail: 'AMBIGUOUS_TIME: choose the earlier or later occurrence' } },
    '/api/calculator/time-zones': { zones: ['America/New_York', 'Europe/London'] } } });
  await open(page, 'time_zone_converter');
  await page.locator('#f-date').fill('2026-11-01');
  await page.locator('#f-time').fill('01:30');
  await page.locator('#tresult [data-tzedit="0"]').click();
  await page.locator('#tzq').fill('new york');
  await page.keyboard.press('Enter');
  await expect(page.locator('#tresult')).toContainText('happens twice');
  await page.locator('#f-fold').selectOption('Later');
  await expect.poll(() => posts.filter(p => p.body && p.body.fold).map(p => p.body.fold).pop()).toBe('later');
});

test('time zones: places are found by city or country, changed, removed and copied in plain words', async ({ page }) => {
  const zones = ['America/New_York', 'Europe/London', 'Asia/Kolkata', 'Asia/Tokyo'], off = { 'America/New_York': -5, 'Europe/London': 0, 'Asia/Kolkata': 5.5, 'Asia/Tokyo': 9 };
  const { posts } = await start(page, { routes: { '/api/calculator/time-zones': { zones }, '/api/calculator/time-zone-conversions': b => {
    const h = z => off[z] ?? 0, at = z => { const d = new Date(Date.parse(`${b.date}T${b.time}Z`) + (h(z) - h(b.from_zone)) * 36e5), o = Math.abs(h(z)); return { zone: z, local: d.toISOString().slice(0, 16), offset: `${h(z) < 0 ? '-' : '+'}${String(Math.floor(o)).padStart(2, '0')}:${o % 1 ? '30' : '00'}`, abbreviation: 'X', day_shift: 0 }; };
    return { utc: `${b.date}T00:00:00Z`, source: at(b.from_zone), targets: b.to_zones.map(at) }; } } });
  await open(page, 'time_zone_converter');
  const sent = () => posts.filter(p => p.body && p.body.to_zones).pop().body, find = async (i, q) => { await page.locator(`#tresult [data-tzedit="${i}"]`).click(); await page.locator('#tzq').fill(q); await page.keyboard.press('Enter'); };
  await find(0, 'new york');
  while (await page.locator('#tresult [data-tzx]').count()) await page.locator('#tresult [data-tzx]').last().click();
  await find(1, 'japan'); await find('add', 'mumbai');
  await page.locator('#f-date').fill('2026-12-01');
  await page.locator('#tzr').fill('600');
  await expect(page.locator('#f-time')).toHaveValue('10:00');
  await expect.poll(sent).toEqual({ date: '2026-12-01', time: '10:00', from_zone: 'America/New_York', to_zones: ['Asia/Tokyo', 'Asia/Kolkata'] });
  const rows = page.locator('#tresult .tzw li');
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(1)).toContainText('14 h ahead'); await expect(rows.nth(1).locator('.tzt')).toContainText(/12:00|00:00/);
  await expect(rows.nth(2)).toContainText('Mumbai'); await expect(rows.nth(2)).toContainText('10 h 30 min ahead');
  await expect(page.locator('#tresult')).not.toContainText('UTC');
  await expect(page.locator('#b-copy')).toBeEnabled(); await page.locator('#b-copy').click();
  await expect.poll(async () => (await calls(page)).find(c => c.command === 'result_copy_text')?.args.text).toMatch(/^New York: 10:00.*\nTokyo: .*\nMumbai: 8:30|20:30/);
  await page.locator('#tresult [data-tzedit="add"]').click(); await page.locator('#tzq').fill('a');
  await expect(page.locator('#tzhits [role="option"]').first()).toHaveAttribute('aria-selected', 'true'); // the list opened under the pointer
  await page.locator('#tzq').fill('zzzz');
  await expect(page.locator('#tzhits')).toContainText('No place called');
  await page.keyboard.press('Escape'); await expect(page.locator('#tzq')).toHaveCount(0); await expect(rows).toHaveCount(3);
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
});

test('Color converter: copying a format keeps it and the color in Recent on this Mac', async ({ page }) => {
  const { problems } = await start(page);
  await open(page, 'color_converter');
  await page.locator('#cpin').fill('#ff8800');
  await expect(page.locator('#v-tool')).toContainText('#FF8800');
  await page.locator('[data-cp="copyrow"][data-k="RGB"]').first().click();
  await expect.poll(async () => (await calls(page)).find(c => c.command === 'result_copy_text')?.args.text).toBe('rgb(255 136 0)');
  expect(await page.evaluate(() => localStorage.getItem('officekit.colorConverter.copyFormat'))).toBeTruthy();
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  expect(problems).toEqual([]);
});
