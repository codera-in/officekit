import { goTool } from './go-tool.mjs';
import { expect, test } from '@playwright/test';
import { buttonCount, openApp, rec, serveCatalogue } from './catalogue-real.mjs';
import { stubNativeLicense } from './license-state.mjs';

// The gaps recorded for the calculators and developer tools, closed (docs/parity/test-migration/
// node-calculators-developer.md and browser-calculators-data-files.md, "Gaps"): what 1.0.190 showed, marked and said,
// in the new window on the real local API.
const C = 'Calculators', D = 'Developer & network', U = 'Unit Converters';
const TOOLS = [rec('roi', 'Return on investment', C), rec('weighted_average', 'Average', C), rec('business_days', 'Business days', C), rec('work_hours', 'Work hours', C),
  rec('time_zone_converter', 'Time zones', C), rec('math_eval', 'Scientific', C), rec('vat_salestax', 'VAT', C), rec('loan_emi', 'Loan EMI', C), rec('cagr', 'Growth rate', C),
  rec('fractions_ratios', 'Fractions', C), rec('gcd_lcm', 'GCD and LCM', C), rec('descriptive_statistics', 'Statistics', C), rec('date_difference', 'Date difference', C),
  rec('age_calculator', 'Age', C), rec('quadratic_solver', 'Quadratic', C), rec('geometry', 'Geometry', C), rec('freelance_rate', 'Freelance rate', C),
  rec('units_convert', 'Units', U), rec('color_converter', 'Color converter', U),
  rec('devtools_format', 'JSON & YAML', D), rec('jwt_inspector', 'JWT', D), rec('url_codec', 'URL', D), rec('developer_utilities', 'Base64 and hashes', D), rec('text_diff', 'Compare', D), rec('data_converter', 'Convert data', D)];

// The app with a native bridge (an active licence; copies and saves are kept in window.__copied / window.__saved).
async function start(page, { tools = TOOLS, native = {} } = {}) {
  await stubNativeLicense(page, 'active');
  await page.addInitScript(native => {
    const invoke = window.__TAURI__.core.invoke; window.__copied = []; window.__saved = [];
    window.__TAURI__.core.invoke = (c, a) => c in native ? Promise.resolve(native[c]) : c === 'officekit_api_token' ? Promise.resolve('0123456789abcdef0123456789abcdef') : c === 'officekit_api_origin' ? Promise.resolve('http://127.0.0.1:8000')
      : c === 'result_copy_text' ? (window.__copied.push(a.text), Promise.resolve(null))
      : c === 'result_save' ? (window.__saved.push(a.suggestedName), Promise.resolve({ state: 'saved', name: a.suggestedName })) : invoke(c, a);
  }, native);
  await serveCatalogue(page, { tools });
  const posts = []; page.on('request', r => { if (r.method() === 'POST' && /\/api\/(calculator|export|math|units)\//.test(r.url())) posts.push({ path: new URL(r.url()).pathname, body: r.postDataJSON() }); });
  const problems = await openApp(page);
  return { posts, problems };
}
const out = page => page.locator('#tresult');
const alertLine = page => page.locator('#tresult #calc-err');
const marked = page => page.locator('#tfields [aria-invalid="true"]');
const focusedId = page => page.evaluate(() => document.activeElement && document.activeElement.id);

/* ── Gap 1 (node ledger): a calculator's message is tied to its field and spoken ── */
test('ROI: a zero investment marks that field, ties it to the message, speaks the message, and clears when corrected', async ({ page }) => {
  const { problems } = await start(page);
  await goTool(page, 'roi');
  await expect(out(page).locator('.hero')).toBeVisible();
  await expect(marked(page)).toHaveCount(0);
  await page.locator('#f-invested').fill('0');
  await expect(alertLine(page)).toHaveAttribute('role', 'alert');
  await expect(alertLine(page)).toContainText('Initial investment must be greater than $0.');
  await expect(page.locator('#f-invested')).toHaveAttribute('aria-invalid', 'true');
  await expect(page.locator('#f-invested')).toHaveAttribute('aria-describedby', 'calc-err');
  await expect(marked(page)).toHaveCount(1);
  // An input to correct is not a bug to report (1.0.190 data-officekit-no-bug-report).
  await page.waitForTimeout(200);
  await expect(alertLine(page).locator('.ok-rb')).toHaveCount(0);
  // The old page left the caret where it was for this calculator.
  expect(await focusedId(page)).toBe('f-invested');
  await page.locator('#f-returned').fill('1300');
  await expect(page.locator('#f-invested')).toHaveAttribute('aria-invalid', 'true');
  expect(await focusedId(page)).toBe('f-returned');
  // The red edge shows while the caret is elsewhere, as [aria-invalid="true"]:not(:focus) did.
  expect(await page.locator('#f-invested').evaluate(i => getComputedStyle(i.closest('.input')).boxShadow)).not.toBe('none');
  await page.locator('#f-invested').fill('1000');
  await expect(out(page).locator('.hero')).toBeVisible();
  await expect(marked(page)).toHaveCount(0);
  await expect(page.locator('#f-invested')).not.toHaveAttribute('aria-describedby');
  await expect(alertLine(page)).toHaveCount(0);
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  expect(problems).toEqual([]);
});

test('ROI: a request that fails is spoken too, marks no field, and can be reported as a bug', async ({ page }) => {
  await start(page);
  await page.route('**/api/calculator/roi', route => route.fulfill({ status: 500, json: { detail: 'boom' } }));
  await goTool(page, 'roi');
  await expect(alertLine(page)).toContainText('Your inputs are kept. Check that OfficeKit is running and try again.');
  await expect(alertLine(page)).toHaveAttribute('role', 'alert');
  await expect(marked(page)).toHaveCount(0);
  await expect(alertLine(page).locator('.ok-rb')).toHaveText('Report bug');
});

test('Average: weights that do not match the values are marked and get the caret once; correcting them clears it', async ({ page }) => {
  await start(page);
  await goTool(page, 'weighted_average');
  await page.locator('#f-weights').fill('1\n2\n3');
  await expect(out(page).locator('.hero')).toBeVisible();
  // A fourth value is typed: the weights are now one short, and the caret goes to them (1.0.190 showFieldError).
  await page.locator('#f-values').fill('12\n15\n9\n4');
  await expect(alertLine(page)).toContainText('Add one weight for each value, or clear Weights to use a simple average.');
  await expect(page.locator('#f-weights')).toHaveAttribute('aria-invalid', 'true');
  await expect(page.locator('#f-weights')).toHaveAttribute('aria-describedby', 'calc-err');
  await expect(page.locator('#f-values')).not.toHaveAttribute('aria-invalid');
  await expect.poll(() => focusedId(page)).toBe('f-weights');
  // Going back to the values does not pull the caret away again while the same message stands.
  await page.locator('#f-values').focus();
  await page.locator('#f-missing').selectOption('Skip them');
  await expect(alertLine(page)).toBeVisible();
  await page.waitForTimeout(500);
  expect(await focusedId(page)).not.toBe('f-weights');
  await page.locator('#f-weights').fill('1\n2\n3\n4');
  await expect(out(page).locator('.hero')).toBeVisible();
  await expect(marked(page)).toHaveCount(0);
});

test('Average: the caret is not taken from the finder when the weights go wrong behind it', async ({ page }) => {
  await start(page);
  await goTool(page, 'weighted_average');
  await page.locator('#f-weights').fill('1\n2\n3');
  await expect(out(page).locator('.hero')).toBeVisible();
  await page.locator('#f-values').focus();
  await page.evaluate(() => { const i = document.querySelector('#f-values'); i.value = '12\n15\n9\n4'; i.dispatchEvent(new Event('input', { bubbles: true })); });
  await page.keyboard.press('Meta+k');
  await expect(page.locator('#pal')).toHaveClass(/\bon\b/);
  await expect(page.locator('#f-weights')).toHaveAttribute('aria-invalid', 'true');
  await page.waitForTimeout(400);
  expect(await focusedId(page)).toBe('pin');
});

test('Business days: a holiday outside the calendar marks the date box and puts the caret in it', async ({ page }) => {
  await start(page);
  await goTool(page, 'business_days');
  await expect(out(page).locator('.hero')).toBeVisible();
  await page.locator('#pl-day').fill('1500-01-01');
  await page.locator('[data-pladd="day"]').click();
  await expect(alertLine(page)).toContainText('Enter real dates as YYYY-MM-DD between 1600-01-01 and 2400-12-31.');
  await expect(page.locator('#pl-day')).toHaveAttribute('aria-invalid', 'true');
  await expect(page.locator('#pl-day')).toHaveAttribute('aria-describedby', 'calc-err');
  await expect.poll(() => focusedId(page)).toBe('pl-day');
  await page.locator('.pl-dates [data-plx="0"]').click();
  await expect(out(page).locator('.hero')).toBeVisible();
  await expect(marked(page)).toHaveCount(0);
});

test('Work hours: the shift a message names is the one marked', async ({ page }) => {
  await start(page);
  await goTool(page, 'work_hours');
  await expect(out(page).locator('.hero')).toBeVisible();
  const second = page.locator('.pl-shift').nth(1);
  await second.locator('[data-plk="rest"]').fill('600'); // an eight-hour shift with a ten-hour break
  await expect(alertLine(page)).toContainText(/^Fix the marked shift row\. Your entries are kept\.Shift 2: /);
  await expect(alertLine(page).locator('.ok-rb')).toHaveCount(0);
  await expect(second.locator('[aria-invalid="true"]')).toHaveCount(4);
  await expect(page.locator('.pl-shift').first().locator('[aria-invalid="true"]')).toHaveCount(0);
  await expect(second.locator('[data-plk="rest"]')).toHaveAttribute('aria-describedby', 'calc-err');
  await second.locator('[data-plk="rest"]').fill('30');
  await expect(out(page).locator('.hero')).toBeVisible();
  await expect(marked(page)).toHaveCount(0);
});

test('Time zones: a time the clocks skip is marked at the time field, which gets the caret, and never shows the engine code', async ({ page }) => {
  await start(page);
  await goTool(page, 'time_zone_converter');
  await page.locator('#tresult [data-tzedit="0"]').click();
  await page.locator('#tzq').fill('new york');
  await page.keyboard.press('Enter');
  await page.locator('#f-time').fill('02:30');
  await page.locator('#f-date').fill('2026-03-08');
  await expect(alertLine(page)).toContainText('02:30 does not exist on this date in this zone because clocks go forward. Choose another time.');
  await expect(alertLine(page)).toHaveAttribute('role', 'alert');
  await expect(out(page)).not.toContainText('NONEXISTENT_TIME');
  await expect(page.locator('#f-time')).toHaveAttribute('aria-invalid', 'true');
  await expect(page.locator('#f-time')).toHaveAttribute('aria-describedby', 'calc-err');
  await expect.poll(() => focusedId(page)).toBe('f-time');
  // A time to correct is not a bug to report.
  await expect(out(page)).not.toContainText('Report bug');
  await page.locator('#f-time').fill('03:30');
  await expect(marked(page)).toHaveCount(0);
  await expect(alertLine(page)).toBeHidden();
});

test('Scientific: an expression that cannot be read is marked and said politely, not as an alert', async ({ page }) => {
  await start(page);
  await goTool(page, 'math_eval');
  await page.locator('#f-expr').fill('2 +');
  await expect(alertLine(page)).toContainText('Check the expression syntax');
  await expect(alertLine(page)).toHaveAttribute('role', 'status');
  await expect(page.locator('#f-expr')).toHaveAttribute('aria-invalid', 'true');
  await expect(page.locator('#f-expr')).toHaveAttribute('aria-describedby', 'calc-err');
  await page.locator('#f-expr').fill('2 + 2');
  await expect(out(page)).toContainText('4');
  await expect(marked(page)).toHaveCount(0);
});

test('VAT: the amount and the rate are each marked for their own message', async ({ page }) => {
  await start(page);
  await goTool(page, 'vat_salestax');
  await page.locator('#f-rate').fill('1001');
  await expect(alertLine(page)).toContainText('Enter a rate from 0% to 1,000%.');
  await expect(page.locator('#f-rate')).toHaveAttribute('aria-invalid', 'true');
  await expect(page.locator('#f-amount')).not.toHaveAttribute('aria-invalid');
  await page.locator('#f-amount').fill('2000000000000');
  await expect(alertLine(page)).toContainText('Enter an amount from 0 to 1,000,000,000,000.');
  await expect(page.locator('#f-amount')).toHaveAttribute('aria-invalid', 'true');
  await expect(page.locator('#f-rate')).not.toHaveAttribute('aria-invalid');
  // Emptying a field is a prompt to fill it in, not an error: nothing is marked or spoken.
  await page.locator('#f-amount').fill('');
  await expect(out(page)).toContainText('Fill in every field to see the result.');
  await expect(marked(page)).toHaveCount(0);
  await expect(alertLine(page)).toHaveCount(0);
});

/* ── Gap 6 (browser ledger): developer, color and unit fields are marked while their value is refused ── */
const badField = async (page, field, message) => {
  await expect(page.locator(field)).toHaveAttribute('aria-invalid', 'true');
  await expect(page.locator(field)).toHaveAttribute('aria-describedby', message.replace(/^#/, ''));
};
const goodField = async (page, field) => { await expect(page.locator(field)).not.toHaveAttribute('aria-invalid'); };

test('JSON & YAML: the input is marked while it does not parse, its message is spoken, and an input mistake offers no bug report', async ({ page }) => {
  const { problems } = await start(page);
  await goTool(page, 'devtools_format');
  await page.locator('#dvj-in').fill('{"a": 1}');
  await expect(page.locator('#dvj-out')).toContainText('"a": 1');
  await goodField(page, '#dvj-in');
  await page.locator('#dvj-in').fill('{"a": 1,}');
  await expect(page.locator('#dvj-err .dv-ecard')).toContainText('Line 1');
  await badField(page, '#dvj-in', '#dvj-err');
  await expect(page.locator('#dvj-err')).toHaveAttribute('role', 'alert');
  await page.waitForTimeout(300);
  await expect(page.locator('#dvj-err .ok-rb')).toHaveCount(0);
  await page.locator('#dvj-in').fill('{"a": 2}');
  await expect(page.locator('#dvj-out')).toContainText('"a": 2');
  await goodField(page, '#dvj-in');
  await expect(page.locator('#dvj-in')).not.toHaveAttribute('aria-describedby');
  expect(problems).toEqual([]);
});

test('JWT: a token that cannot be decoded marks the token field and speaks why', async ({ page }) => {
  await start(page);
  await goTool(page, 'jwt_inspector');
  await page.locator('#dvw-in').fill('a.b');
  await expect(page.locator('#dvw-err')).toContainText('three parts');
  await expect(page.locator('#dvw-err')).toHaveAttribute('role', 'alert');
  await badField(page, '#dvw-in', '#dvw-err');
  await page.waitForTimeout(300);
  await expect(page.locator('#dvw-err .ok-rb')).toHaveCount(0);
  const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
  await page.locator('#dvw-in').fill(`${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: 'user-1' })}.c2ln`);
  await expect(page.locator('#dvw-out')).toContainText('user-1');
  await goodField(page, '#dvw-in');
  await page.locator('#dvw-in').fill('');
  await goodField(page, '#dvw-in');
});

test('URL: an escape that cannot be decoded marks the encoded side, and typing on the plain side clears it', async ({ page }) => {
  await start(page);
  await goTool(page, 'url_codec');
  await page.locator('#dvu-enc').fill('name%3');
  await expect(page.locator('#dvu-err .errline')).toBeVisible();
  await expect(page.locator('#dvu-err')).toHaveAttribute('role', 'alert');
  await badField(page, '#dvu-enc', '#dvu-err');
  await goodField(page, '#dvu-plain');
  await page.locator('#dvu-plain').fill('name=Ada');
  await expect(page.locator('#dvu-enc')).toHaveValue('name%3DAda');
  await goodField(page, '#dvu-enc');
  await expect(page.locator('#dvu-err .errline')).toHaveCount(0);
});

test('Hash: an HMAC key over 4,096 bytes marks the key field, not the text', async ({ page }) => {
  await start(page);
  await goTool(page, 'developer_utilities');
  await page.locator('#v-tool [data-dvtab="Hash"]').click();
  await page.locator('#dvb-in').fill('sample');
  await expect(page.locator('#dvb-res')).toContainText('SHA-256');
  await page.locator('#dvb-key').fill('€'.repeat(2000)); // 2,000 characters, 6,000 bytes
  await expect(page.locator('#dvb-err')).toContainText('4,096');
  await badField(page, '#dvb-key', '#dvb-err');
  await goodField(page, '#dvb-in');
  await page.locator('#dvb-key').fill('s3cret');
  await expect(page.locator('#dvb-res')).toContainText('HMAC-SHA256');
  await goodField(page, '#dvb-key');
});

test('Color converter: a value that is not a color marks the field and speaks the reason beside it', async ({ page }) => {
  await start(page);
  await goTool(page, 'color_converter');
  await page.locator('#cpin').fill('#1F6FEB');
  await expect(page.locator('#cp-hint')).toContainText('Paste or type any format');
  await goodField(page, '#cpin');
  await expect(page.locator('#cpin')).toHaveAttribute('aria-describedby', 'cp-hint');
  await page.locator('#cpin').fill('not a color');
  await expect(page.locator('#cp-hint')).toContainText('The last valid color stays shown.');
  await expect(page.locator('#cp-hint')).toHaveAttribute('role', 'alert');
  await badField(page, '#cpin', '#cp-hint');
  await page.locator('#cpin').fill('#10B981');
  await expect(page.locator('#cp-hint')).toContainText('Paste or type any format');
  await goodField(page, '#cpin');
});

test('Units: an amount that cannot be converted marks the amount field', async ({ page }) => {
  await start(page);
  await goTool(page, 'units_convert');
  await expect(page.locator('#tresult .hero')).toBeVisible();
  await goodField(page, '#un-amt');
  await page.locator('#un-amt').fill('5 furlongs');
  await expect(page.locator('#un-err')).toHaveText('OfficeKit does not know this unit. Pick one below.');
  await badField(page, '#un-amt', '#un-err');
  await page.locator('#un-amt').fill('12');
  await expect(page.locator('#tresult .hero')).toBeVisible();
  await goodField(page, '#un-amt');
});

/* ── Gap 2 (node ledger): the unit converter keeps its last list, dimmed, while the amount cannot be read ── */
test('Units: an amount that cannot be converted keeps the last list on screen, dimmed, with the reason; a good amount replaces it', async ({ page }) => {
  const { problems } = await start(page);
  await goTool(page, 'units_convert');
  const out = page.locator('#tresult');
  await page.locator('#v-tool [data-unset="3.5 GB"]').click();
  await expect(out.locator('.ug [data-pccopy^="3337.860107 "]')).toHaveCount(1);
  const rows = await out.locator('.ug button').count(), hero = await out.locator('.hero b').innerText();
  expect(rows).toBeGreaterThan(3);
  await expect(out).not.toHaveAttribute('data-stale');

  await page.locator('#un-amt').fill('5 furlongs');
  await expect(out.locator('.errline')).toHaveText('"furlongs" isn\'t a unit this converter knows.');
  await expect(out).toHaveAttribute('data-stale', 'true');
  await expect(out.locator('.ug button')).toHaveCount(rows);
  await expect(out.locator('.ug [data-pccopy^="3337.860107 "]')).toBeVisible();
  await expect(out.locator('.hero b')).toHaveText(hero);
  await expect(out.locator('.rcard')).toHaveCount(1);
  await expect(out.locator('.rcard')).toHaveCSS('opacity', '0.55');
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);

  // Still refused on the next key: one list, not two.
  await page.locator('#un-amt').fill('5 furlong');
  await expect(out.locator('.errline')).toHaveText('"furlong" isn\'t a unit this converter knows.');
  await expect(out.locator('.rcard')).toHaveCount(1);
  await expect(out).toHaveAttribute('data-stale', 'true');

  await page.locator('#un-amt').fill('12');
  await expect(out).not.toHaveAttribute('data-stale');
  await expect(out.locator('.errline')).toHaveCount(0);
  await expect(out.locator('.rcard')).toHaveCount(1);
  await expect(out.locator('.rcard')).toHaveCSS('opacity', '1');
  await expect(out.locator('.hero')).toContainText('12 ');
  expect(problems).toEqual([]);
});

test('Units: an emptied amount keeps the last list too, and a page opened on a refused amount shows no old list', async ({ page }) => {
  await start(page);
  await goTool(page, 'units_convert');
  const out = page.locator('#tresult');
  await page.locator('#v-tool [data-unset="3.5 GB"]').click();
  await expect(out.locator('.ug [data-pccopy^="3337.860107 "]')).toHaveCount(1);
  await page.locator('#un-amt').fill('');
  await expect(out).toHaveAttribute('data-stale', 'true');
  await expect(out).toContainText('Type an amount to convert it.');
  await expect(out.locator('.ug [data-pccopy^="3337.860107 "]')).toBeVisible();

  // Leave on a refused amount and come back: there is no list from before to hold, so none is shown.
  await page.locator('#un-amt').fill('5 furlongs');
  await expect(out.locator('.errline')).toBeVisible();
  await goTool(page, 'roi');
  await expect(page.locator('#f-invested')).toBeVisible();
  await goTool(page, 'units_convert');
  await expect(page.locator('#tresult .errline')).toHaveText('"furlongs" isn\'t a unit this converter knows.');
  await expect(page.locator('#tresult .rcard')).toHaveCount(0);
  await expect(page.locator('#tresult')).not.toHaveAttribute('data-stale');
});

/* ── Gap 2 (browser ledger): the color converter's format help and Clear recent can be reached; Recent keeps the opacity ── */
const recent = page => page.locator('#v-tool [data-cp="recent"]');
const storedRecent = page => page.evaluate(() => JSON.parse(localStorage.getItem('officekit.colorConverter.recent') || '[]'));

test('Color converter: the ⓘ beside Color value opens the accepted formats, and Clear recent there empties Recent', async ({ page }) => {
  const { problems } = await start(page);
  await goTool(page, 'color_converter');
  await page.locator('#cpin').fill('#e5484d');
  await page.locator('#cpin').blur();
  await page.locator('#cp-alpha').fill('25');
  await expect(page.locator('#cpin')).toHaveValue('#e5484d40');
  await page.locator('#b-act').click();
  // Leaving the field kept #E5484D; the copy keeps the see-through #E5484D40, newest first (1.0.190).
  await expect(recent(page)).toHaveCount(2);
  await expect(recent(page).nth(0)).toHaveAttribute('data-c', '#E5484D40');
  await expect(recent(page).nth(1)).toHaveAttribute('data-c', '#E5484D');
  expect(await storedRecent(page)).toEqual(['#E5484D40', '#E5484D']);

  const info = page.locator('#v-tool [data-cp="info"]');
  await expect(info).toBeVisible();
  await expect(info).toHaveCount(1);
  await expect(info).toHaveAttribute('aria-expanded', 'false');
  await expect(info).toHaveAttribute('aria-label', 'About the Color converter');
  await expect(page.locator('#v-tool .pcx-info')).toHaveCount(0);
  await info.click();
  await expect(page.locator('#v-tool .pcx-info')).toBeVisible();
  await expect(page.locator('#v-tool .pcx-info')).toContainText('#RRGGBBAA');
  await expect(info).toHaveAttribute('aria-expanded', 'true');
  expect(await buttonCount(page)).toBe(1);

  await page.locator('#v-tool [data-cp="clear"]').click();
  await expect(recent(page)).toHaveCount(0);
  await expect(page.locator('#v-tool')).toContainText('Colors you copy or pick appear here.');
  await expect(page.locator('#status')).toHaveText('Recent colors cleared.');
  expect(await storedRecent(page)).toEqual([]);
  // The tip closes on a second press, from the keyboard too, and the color in the field is untouched.
  await info.click();
  await expect(page.locator('#v-tool .pcx-info')).toHaveCount(0);
  await expect(info).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('#v-tool .pcx-info')).toBeVisible();
  await expect(info).toBeFocused();
  await page.keyboard.press('Space');
  await expect(page.locator('#v-tool .pcx-info')).toHaveCount(0);
  await expect(page.locator('#cpin')).toHaveValue('#e5484d40');
  expect(problems).toEqual([]);
});

test('Color converter: a see-through color in Recent comes back see-through when its swatch is pressed', async ({ page }) => {
  await start(page);
  await goTool(page, 'color_converter');
  await page.locator('#cpin').fill('hsv(270 60% 78% / 0.25)');
  await expect(page.locator('#v-tool .chip-ok')).toHaveText('✓ HSV with alpha');
  await page.locator('#b-act').click();
  await expect(recent(page)).toHaveCount(1);
  await expect(recent(page).first()).toHaveAttribute('data-c', '#8B50C740');
  await page.locator('#cpin').fill('#ffffff');
  await expect(page.locator('label[for="cp-alpha"]')).toContainText('100%');
  await recent(page).first().click();
  await expect(page.locator('#cpin')).toHaveValue('#8B50C740');
  await expect(page.locator('label[for="cp-alpha"]')).toContainText('25%');
  await expect(page.locator('#v-tool [data-cp="fmt"][data-k="HEX"] b')).toHaveText('#8B50C740');
});

test('Color converter: a color chosen in Colors… keeps the opacity in the field and in Recent', async ({ page }) => {
  await start(page);
  await goTool(page, 'color_converter');
  await page.locator('#cpin').fill('#e5484d40');
  await expect(page.locator('label[for="cp-alpha"]')).toContainText('25%');
  // The macOS panel cannot be driven here: its color well is caught and given a color, as the panel would.
  await page.evaluate(() => { const click = HTMLInputElement.prototype.click; HTMLInputElement.prototype.click = function () { if (this.type === 'color') { window.__well = this; return; } return click.call(this); }; });
  await page.locator('#v-tool [data-cp="panel"]').click();
  await page.evaluate(() => { const w = window.__well; w.value = '#10b981'; w.dispatchEvent(new Event('input', { bubbles: true })); w.dispatchEvent(new Event('change', { bubbles: true })); });
  await expect(page.locator('#cpin')).toHaveValue('#10B98140');
  await expect(recent(page).first()).toHaveAttribute('data-c', '#10B98140');
  expect(await storedRecent(page)).toEqual(['#10B98140']);
});

/* ── Gap 5 (browser ledger): a page puts the caret in its main field when it opens ── */
// Opens a tool as a search result does, whatever is on screen.
const openById = (page, id) => page.evaluate(tool => {
  const b = Object.assign(document.createElement('button'), { hidden: true });
  b.dataset.tool = tool; document.querySelector('#win').append(b); b.click(); b.remove();
}, id);

test('JSON & YAML and Convert data open with the caret in their input, each time they are opened', async ({ page }) => {
  const { problems } = await start(page);
  await goTool(page, 'devtools_format');
  await expect(page.locator('#dvj-in')).toBeFocused();
  await page.keyboard.insertText('{"a":1}');
  await expect(page.locator('#dvj-out')).toContainText('"a": 1');
  await goTool(page, 'data_converter');
  await expect(page.locator('#dc-in')).toBeFocused();
  await page.keyboard.insertText('a,b\n1,2');
  await expect(page.locator('#dc-in')).toHaveValue('a,b\n1,2');
  await goTool(page, 'devtools_format');
  await expect(page.locator('#dvj-in')).toBeFocused();
  await expect(page.locator('#dvj-in')).toHaveValue('{"a":1}');
  expect(problems).toEqual([]);
});

test('JSON & YAML opened from the finder gets the caret once the finder has closed', async ({ page }) => {
  await start(page);
  await goTool(page, 'roi');
  await page.keyboard.press('Meta+k');
  await expect(page.locator('#pal')).toHaveClass(/\bon\b/);
  await page.locator('#pin').fill('JSON');
  await page.keyboard.press('Enter');
  await expect(page.locator('#dvj-in')).toBeVisible();
  await expect(page.locator('#pal')).not.toHaveClass(/\bon\b/);
  await expect(page.locator('#dvj-in')).toBeFocused();
});

test('a page opened from under a sheet gets the caret once the sheet has closed', async ({ page }) => {
  await start(page);
  await goTool(page, 'roi');
  await expect(page.locator('#tresult .hero')).toBeVisible();
  await page.locator('#b-dl').click();
  await expect(page.locator('#sheet')).toHaveClass(/\bon\b/);
  await page.locator('#ok-xf').focus();
  await openById(page, 'devtools_format');
  await expect(page.locator('#sheet')).not.toHaveClass(/\bon\b/);
  await expect(page.locator('#dvj-in')).toBeFocused();
});

test('a page that opens while the tour is pointing at the window does not take the caret', async ({ page }) => {
  await start(page);
  await goTool(page, 'roi');
  // The tour bubble is raised by the app, not by a key or a press: it is put up here as the tour puts it up.
  await page.evaluate(() => document.querySelector('#tourtip').classList.add('on'));
  await openById(page, 'devtools_format');
  await expect(page.locator('#dvj-in')).toBeVisible();
  await page.waitForTimeout(1500);
  expect(await focusedId(page)).not.toBe('dvj-in');
  await page.evaluate(() => document.querySelector('#tourtip').classList.remove('on'));
  // Opened again with the tour gone, it takes the caret as usual.
  await openById(page, 'data_converter');
  await expect(page.locator('#dc-in')).toBeFocused();
});

test('arrow keys along the developer tabs keep the caret on the tabs when they reach JSON & YAML', async ({ page }) => {
  await start(page);
  await goTool(page, 'developer_utilities');
  await page.locator('#v-tool [data-dvtab="Base64"]').focus();
  await page.keyboard.press('ArrowLeft');
  await expect(page.locator('#dvj-in')).toBeVisible();
  await expect(page.locator('#v-tool [data-dvtab="JSON & YAML"]')).toBeFocused();
  await page.waitForTimeout(1500);
  await expect(page.locator('#v-tool [data-dvtab="JSON & YAML"]')).toBeFocused();
  // A press on the tab opens the page ready for a paste.
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#v-tool [data-dvtab="Base64"]')).toBeFocused();
  await page.locator('#v-tool [data-dvtab="JSON & YAML"]').click();
  await expect(page.locator('#dvj-in')).toBeFocused();
});

test('the tool choice opens with the caret in its search, so typing narrows the tools at once', async ({ page }) => {
  await start(page, { native: { file_selection_open: { id: 'sel-pick', displayNames: [], access: 'read', expiresAt: 0 }, file_intake_pending: [], file_intake_ack: null } });
  // The picker is stood in for: it hands back a selection, and the API lists the one file in it.
  await page.route('**/api/file-selections/**', route => route.request().method() === 'DELETE' ? route.fulfill({ status: 204 })
    : route.fulfill({ json: { id: 'sel-pick', displayNames: [], access: 'read', expiresAt: 0, files: [{ id: 'f1', name: 'Quarterly report.pdf', size_bytes: 2621440 }], offset: 0, hasMore: false } }));
  await page.locator('#tray [data-act="choose"]').click();
  await expect(page.locator('#v-intake')).toBeVisible();
  await expect(page.locator('#v-intake .ok-ifile')).toContainText('Quarterly report.pdf');
  await expect(page.locator('#ok-iq')).toBeFocused();
  await page.keyboard.insertText('report');
  await expect(page.locator('#ok-iq')).toHaveValue('report');
  await expect(page.locator('#ok-iq')).toBeFocused();
});

test('files that replace the ones on the tool choice leave the caret in its search, and the question before that keeps the keyboard', async ({ page }) => {
  await start(page, { native: { file_selection_open: { id: 'sel-pick', displayNames: [], access: 'read', expiresAt: 0 }, file_intake_pending: [], file_intake_ack: null } });
  await page.route('**/api/file-selections/**', route => route.request().method() === 'DELETE' ? route.fulfill({ status: 204 })
    : route.fulfill({ json: { id: 'sel-pick', displayNames: [], access: 'read', expiresAt: 0, files: [{ id: 'f1', name: 'Quarterly report.pdf', size_bytes: 2621440 }], offset: 0, hasMore: false } }));
  await page.locator('#tray [data-act="choose"]').click();
  await expect(page.locator('#ok-iq')).toBeFocused();
  await page.locator('#ok-iq').blur();
  await page.keyboard.press('Meta+o');
  await expect(page.locator('#sheet')).toContainText('Replace this file?');
  await page.waitForTimeout(400);
  expect(await focusedId(page)).not.toBe('ok-iq');
  await page.locator('#sheet [data-pgdo]').click();
  await expect(page.locator('#sheet')).not.toHaveClass(/\bon\b/);
  await expect(page.locator('#ok-iq')).toBeFocused();
});

/* ── Gap 1 (browser ledger): thirteen calculators save and download their result again ── */
const THIRTEEN = { roi: 'roi', cagr: 'cagr', weighted_average: 'averages', fractions_ratios: 'fractions', gcd_lcm: 'gcd-lcm', descriptive_statistics: 'statistics', date_difference: 'date-differences',
  age_calculator: 'ages', business_days: 'business-days', work_hours: 'work-hours', time_zone_converter: 'time-zone-conversions', quadratic_solver: 'quadratics', geometry: 'geometry' };
const KEY = 'officekit.records.v1';
const savedResults = page => page.evaluate(k => (JSON.parse(localStorage.getItem(k) || '{}').savedResults || []), KEY);
// What each calculator needs typed before it has an answer (the others answer on the values they open with).
const FILL = {
  age_calculator: async page => { await page.locator('#f-birth').fill('2000-02-29'); },
  time_zone_converter: async page => { await page.locator('#f-date').fill('2026-06-15'); await page.locator('#f-time').fill('09:30'); },
};
for (const [id, route] of Object.entries(THIRTEEN)) {
  test(`${id}: Save result keeps the 1.0.190 record in Activity, and Download… exports it`, async ({ page }) => {
    const { posts, problems } = await start(page);
    const answers = [];
    page.on('response', async r => { if (r.request().method() === 'POST' && r.url().endsWith(`/api/calculator/${route}`) && r.status() === 200) answers.push(await r.json()); });
    await goTool(page, id);
    if (FILL[id]) await FILL[id](page);
    const save = page.locator('#tresult [data-pcsave]');
    await expect(save).toBeVisible();
    await expect(save).toHaveText('Save result');
    await expect(page.locator('#b-dl')).toBeVisible();
    await expect(page.locator('#b-dl')).toHaveText('Download…');
    await expect(page.locator('#b-dl')).toBeEnabled();
    await expect(page.locator('#b-copy')).toBeVisible();
    expect(await buttonCount(page)).toBe(2); // Copy and Download…; Save result is a link in the answer
    await expect.poll(() => answers.length).toBeGreaterThan(0);
    const sent = posts.filter(p => p.path === `/api/calculator/${route}`).pop().body, got = answers.at(-1);

    await save.click();
    await expect(page.locator('#toastt')).toHaveText('Saved on this device. Find it in Activity → Saved results.');
    await expect(save).toHaveText('Saved');
    const records = await savedResults(page);
    expect(records).toHaveLength(1);
    expect(records[0].toolId).toBe(id);
    expect(records[0].inputs).toEqual(sent);
    expect(records[0].result).toEqual(got);
    // The same answer is kept once.
    await save.click();
    await expect(page.locator('#toastt')).toHaveText('This exact result is already saved in Activity.');
    expect(await savedResults(page)).toHaveLength(1);

    await page.locator('#b-dl').click();
    await expect(page.locator('#sheet')).toHaveClass(/\bon\b/);
    expect(await buttonCount(page)).toBeLessThanOrEqual(3);
    await page.locator('#ok-xf').selectOption('csv');
    await page.locator('[data-ok-xgo]').click();
    await expect.poll(() => page.evaluate(() => window.__saved)).toEqual([`${id}-result.csv`]);
    const exported = posts.filter(p => p.path === '/api/export/result').pop().body;
    expect(exported.tool_id).toBe(id);
    expect(exported.format).toBe('csv');
    expect(problems).toEqual([]);
  });
}

test('a saved ROI result opens from Activity and Reuse inputs fills the form again', async ({ page }) => {
  await start(page);
  await goTool(page, 'roi');
  await page.locator('#f-invested').fill('2000');
  await page.locator('#f-returned').fill('2600');
  await page.locator('#f-fees').fill('40');
  await expect(page.locator('#tresult .hero')).toContainText('27.45%');
  await page.locator('#tresult [data-pcsave]').click();
  await expect(page.locator('#toastt')).toHaveText('Saved on this device. Find it in Activity → Saved results.');
  await page.locator('#f-invested').fill('1');
  await page.locator('.tbar [data-nav="activity"]').click();
  await page.locator('#v-activity [data-nav="history"]').click();
  await expect(page.locator('#v-history .ok-hrec')).toHaveCount(1);
  await expect(page.locator('#v-history .ok-hrec').first()).toContainText('Return on investment');
  await page.locator('#v-history .ok-hrec [data-ok-h="reuse"]').click();
  await expect(page.locator('#v-tool')).toBeVisible();
  await expect(page.locator('#f-invested')).toHaveValue('2,000');
  await expect(page.locator('#f-returned')).toHaveValue('2,600');
  await expect(page.locator('#f-fees')).toHaveValue('40');
  await expect(page.locator('#tresult .hero')).toContainText('27.45%');
});

test('a one-answer calculator still offers Copy alone: no Save result, no Download…', async ({ page }) => {
  await start(page);
  await goTool(page, 'freelance_rate');
  await expect(page.locator('#tresult .hero')).toBeVisible();
  await expect(page.locator('[data-pcsave]')).toHaveCount(0);
  await expect(page.locator('#b-dl')).toBeHidden();
  expect(await buttonCount(page)).toBe(1);
});

/* ── Gap 3 (node ledger): Compare › Text marks the changed characters of a changed line ── */
test('Compare › Side by side: the changed words of a changed line are marked on each side, an emoji stays whole, and nothing becomes markup', async ({ page }) => {
  const { problems } = await start(page);
  await goTool(page, 'text_diff');
  await page.locator('#ct-a').fill('Meeting moved to Thursday.\nBring the Q3 figures.\n<b>Room</b> 4B 👩‍👩‍👧\n');
  await page.locator('#ct-b').fill('Meeting moved to Thursday.\nBring the Q3 and Q4 figures.\n<b>Room</b> 5C 👩‍👩‍👧\n');
  const table = page.locator('#ct-out table.ct-side');
  // 1.0.190 marked characters in Side by side; the Changes list showed whole lines.
  await expect(page.locator('#ct-out .diff')).toContainText('Bring the Q3 and Q4 figures.');
  await expect(page.locator('#ct-out mark')).toHaveCount(0);
  await page.locator('[data-ct-view="Side by side"]').click();
  await expect(table.locator('tr')).toHaveCount(3);
  const second = table.locator('tr').nth(1), third = table.locator('tr').nth(2);
  await expect(second.locator('td.ct-a')).toHaveText('Bring the Q3 and Q4 figures.');
  await expect(second.locator('td.ct-a mark.ct-mi')).toHaveText([' and Q4']);
  await expect(second.locator('td.ct-d mark')).toHaveCount(0);
  await expect(third.locator('td.ct-d')).toHaveText('<b>Room</b> 4B 👩‍👩‍👧');
  expect((await third.locator('td.ct-d mark.ct-md').allTextContents()).join('')).toBe('4B');
  expect((await third.locator('td.ct-a mark.ct-mi').allTextContents()).join('')).toBe('5C');
  await expect(table.locator('b')).toHaveCount(0);
  // The first row is the same on both sides: nothing is marked there.
  await expect(table.locator('tr').first().locator('mark')).toHaveCount(0);
  // A mark is seen: it is tinted apart from the rest of its line.
  const tint = await second.locator('td.ct-a mark').evaluate(m => [getComputedStyle(m).backgroundColor, getComputedStyle(m).color, getComputedStyle(m.parentElement).color]);
  expect(tint[0]).not.toBe('rgba(0, 0, 0, 0)');
  expect(tint[1]).not.toBe(tint[2]);
  expect(await buttonCount(page)).toBe(1);
  expect(problems).toEqual([]);
});
