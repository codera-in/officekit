import { expect, test } from '@playwright/test';
import { buttonCount, openApp, rec, serveCatalogue } from './catalogue-real.mjs';

// Privacy & security on a stubbed API (plan 2026-12-20-redesign-phase-d5-files-storage-privacy, D5-1): the generator
// and Find & mask open empty, call 1.0.190's routes with its bounds and checks, never keep a secret, and a locked Mac
// sends nothing before Run asks to activate.
const TOOLS = [rec('password_generator', 'Password & Passphrase Generator', 'Privacy & Security'), rec('pii_redaction', 'Find & Mask Personal Information', 'Privacy & Security'),
  rec('loan_emi', 'Loan EMI', 'Calculators')];
const PW = 'aB3$' + 'x'.repeat(16);
const ID = n => String(n).repeat(24).slice(0, 24);
const CSV = 'name,email\nJordan Ellis,jordan@example.com\n';
const REPORT = { filename: 'notes.csv', format: 'CSV', page_count: null, matches: [
  { id: 'a'.repeat(24), type: 'email', label: 'Email address', confidence: 'high', value: 'jordan@example.com', location: 'Row 2, column 2' },
  { id: 'b'.repeat(24), type: 'person', label: 'Person name · Context match', confidence: 'possible', value: 'Jordan Ellis', location: 'Row 2, column 1' }] };

async function start(page, { lic = 'active', routes = {} } = {}) {
  await page.addInitScript(lic => {
    Object.assign(window, { __lic: lic, __calls: [] });
    const invoke = async (cmd, args) => {
      window.__calls.push({ command: cmd, args: args === undefined ? null : JSON.parse(JSON.stringify(args)) });
      if (cmd === 'license_state') return window.__lic;
      if (cmd === 'license_status') return { device_slots_used: 1, device_slots_allowed: 3 };
      if (cmd === 'result_save') return { state: 'saved', name: args.suggestedName };
      if (cmd === 'file_intake_pending') return [];
      return null;
    };
    window.__TAURI__ = { core: { invoke }, event: { listen: async () => () => {} } };
  }, lic);
  await serveCatalogue(page, { tools: TOOLS });
  const posts = [];
  for (const [path, answer] of Object.entries(routes)) {
    await page.route(`**${path}**`, async route => {
      const req = route.request();
      posts.push({ path, url: req.url(), body: req.postData() || '' });
      const a = typeof answer === 'function' ? await answer(req) : answer;
      return route.fulfill(a);
    });
  }
  const problems = await openApp(page);
  return { posts, problems };
}
const open = async (page, id) => {
  await page.locator('.ni[data-nav="tools"]').click();
  await page.locator(`#v-tools .tl[data-tool="${id}"]`).first().click();
  await expect(page.locator('#v-tool')).toBeVisible();
};
const calls = (page, cmd) => page.evaluate(c => window.__calls.filter(x => x.command === c).map(x => x.args), cmd);
const bar = page => page.locator('#abar');
const stored = page => page.evaluate(() => JSON.stringify(Object.fromEntries(Object.keys(localStorage).map(k => [k, localStorage.getItem(k)]))) + JSON.stringify(Object.fromEntries(Object.keys(sessionStorage).map(k => [k, sessionStorage.getItem(k)]))));

test('the generator opens empty, generates through /api/crypto/password, copies only on Copy and keeps nothing', async ({ page }) => {
  const { posts, problems } = await start(page, { routes: {
    '/api/crypto/password': req => { const q = new URL(req.url()).searchParams; return { json: { password: q.get('include_symbols') === 'true' ? PW : 'aB3' + 'x'.repeat(Number(q.get('length')) - 3), theoretical_search_space_bits: 127.4 } }; },
    '/api/crypto/passphrase': req => { const b = JSON.parse(req.postData()); return { json: { passphrase: Array(b.word_count).fill('tingling').join(b.separator), separator: b.separator, word_count: b.word_count, theoretical_search_space_bits: 77.5 } }; } } });
  await open(page, 'password_generator');
  await expect(page.locator('#v-tool .pw')).toContainText('Generate to show your password here.');
  await expect(page.locator('#v-tool')).toContainText('127.4 bits');
  expect(posts).toEqual([]);
  await page.locator('#b-act').click();
  await expect(page.locator('#v-tool .pw')).toHaveText(PW);
  expect(new URL(posts[0].url).search).toBe('?length=20&include_symbols=true');
  await expect(bar(page)).toContainText('Generated on this device. It has not been saved.');
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  expect(await calls(page, 'result_copy_text')).toEqual([]);
  await page.locator('#abar .btn', { hasText: 'Copy password' }).click();
  await expect(bar(page)).toContainText('Copied to clipboard. OfficeKit did not save it.');
  expect(await calls(page, 'result_copy_text')).toEqual([{ text: PW }]);
  // A setting change forgets the password (1.0.190 officekitInvalidatePasswordSettings).
  await page.locator('#v-tool [data-sym]').click();
  await expect(page.locator('#v-tool .pw')).toContainText('Generate to show your password here.');
  await expect(bar(page)).toContainText('Settings changed. Generate again to use the selected options.');
  await page.locator('#b-act').click();
  await expect(page.locator('#v-tool .pw')).toHaveText('aB3' + 'x'.repeat(17));
  expect(new URL(posts[1].url).search).toBe('?length=20&include_symbols=false');
  // The secret never reached storage, a toast or a run record; leaving and coming back forgets it.
  expect(await stored(page)).not.toContain('aB3x');
  expect(await page.evaluate(() => [...document.querySelectorAll('body *')].filter(e => !e.closest('#v-tool .pw') && !e.children.length && e.textContent.includes('aB3x')).length)).toBe(0);
  await page.locator('.ni[data-nav="tools"]').click();
  await open(page, 'password_generator');
  await expect(page.locator('#v-tool .pw')).toContainText('Generate to show your password here.');
  expect(await page.evaluate(() => document.body.innerText.includes('aB3x'))).toBe(false);
  // Passphrase: 1.0.190's JSON body and bounds.
  await page.locator('#v-tool [data-pt="Passphrase"]').click();
  await page.locator('#v-tool select[data-pf="words"]').selectOption('8');
  await page.locator('#v-tool select[data-pf="separator"]').selectOption('_');
  await page.locator('#b-act').click();
  await expect(page.locator('#v-tool .pw')).toHaveText(Array(8).fill('tingling').join('_'));
  expect(JSON.parse(posts[2].body)).toEqual({ word_count: 8, separator: '_' });
  expect(problems).toEqual([]);
});

test('a length outside 12–256 is refused before any request, with 1.0.190’s message', async ({ page }) => {
  const { posts } = await start(page, { routes: { '/api/crypto/password': { json: { password: PW, theoretical_search_space_bits: 127.4 } } } });
  await open(page, 'password_generator');
  for (const n of ['11', '257', '20.5']) {
    await page.locator('#v-tool input[type="number"][data-pf="length"]').fill(n);
    await page.locator('#v-tool input[type="number"][data-pf="length"]').blur();
    await page.locator('#b-act').click();
    await expect(bar(page)).toContainText('Password length must be between 12 and 256 characters.');
  }
  expect(posts).toEqual([]);
  await page.locator('#v-tool input[type="number"][data-pf="length"]').fill('256');
  await page.locator('#v-tool input[type="number"][data-pf="length"]').blur();
  await expect(page.locator('#v-tool input[type="range"]')).toHaveValue('256');
});

test('a response that breaks 1.0.190’s check is not shown', async ({ page }) => {
  await start(page, { routes: { '/api/crypto/password': { json: { password: 'short', theoretical_search_space_bits: 127.4 } } } });
  await open(page, 'password_generator');
  await page.locator('#b-act').click();
  await expect(bar(page)).toContainText('The password generator returned an invalid response.');
  await expect(page.locator('#v-tool .pw')).not.toContainText('short');
});

test('Find & mask scans a chosen file, selects detected items, masks by default and redacts on request', async ({ page }) => {
  const forms = [];
  const { posts, problems } = await start(page, { routes: {
    '/api/privacy/pii/scan': { json: REPORT },
    '/api/privacy/pii/redact': req => { forms.push(req.postData() || ''); const redact = /name="mode"\r\n\r\nredact/.test(req.postData());
      return { status: 200, headers: { 'Content-Type': 'text/csv', 'Content-Disposition': `attachment; filename="notes-${redact ? 'redacted' : 'masked'}.csv"` }, body: redact ? 'name,email\nJordan Ellis,[REDACTED]\n' : 'name,email\nJordan Ellis,j•••••@example.com\n' }; } } });
  await open(page, 'pii_redaction');
  await expect(bar(page)).toContainText('Choose one file to begin.');
  await expect(page.locator('#b-act')).toBeDisabled();
  // Unsupported or empty files are refused with 1.0.190's message.
  let fc = page.waitForEvent('filechooser');
  await page.locator('#v-tool [data-mfpick]').first().click();
  await (await fc).setFiles({ name: 'notes.exe', mimeType: 'application/octet-stream', buffer: Buffer.from('x') });
  await expect(bar(page)).toContainText('Choose a supported file no larger than 64 MiB.');
  fc = page.waitForEvent('filechooser');
  await page.locator('#v-tool [data-mfpick]').first().click();
  await (await fc).setFiles({ name: 'notes.csv', mimeType: 'text/csv', buffer: Buffer.from(CSV) });
  await expect(page.locator('#v-tool .mf-chosen')).toContainText('notes.csv · CSV · 0.00 MiB');
  expect(posts).toEqual([]);
  await page.locator('#b-act').click();
  await expect(page.locator('#v-tool')).toContainText('Review detected information · 2 matches');
  await expect(page.locator('#v-tool [data-pid="' + 'a'.repeat(24) + '"]')).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('#v-tool [data-pid="' + 'b'.repeat(24) + '"]')).toHaveAttribute('aria-checked', 'false');
  await expect(page.locator('#v-tool')).toContainText('Context match · not selected');
  await expect(page.locator('#v-tool [data-how="mask"]')).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('#v-tool pre .pii-hit').first()).toBeVisible();
  await expect(page.locator('#b-act')).toHaveText('Create masked copy');
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  await page.locator('#b-act').click();
  await expect(page.locator('#v-tool')).toContainText('Masked copy created');
  await expect(page.locator('#v-tool')).toContainText('notes-masked.csv · The original file is unchanged.');
  await expect(page.locator('#v-tool pre')).toContainText('j•••••@example.com');
  expect(forms[0]).toMatch(/name="selected_ids"\r\n\r\n\["a{24}"\]/);
  expect(forms[0]).toMatch(/name="mode"\r\n\r\nmask/);
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  await page.locator('#abar .btn', { hasText: 'Download' }).click();
  await expect(bar(page)).toContainText('Show in Finder');
  expect((await calls(page, 'result_save'))[0].suggestedName).toBe('notes-masked.csv');
  // Redact replaces the selected values completely.
  await page.locator('#b-act').click();
  await page.locator('#v-tool [data-how="redact"]').click();
  await expect(page.locator('#b-act')).toHaveText('Update redacted copy');
  await page.locator('#b-act').click();
  await expect(page.locator('#v-tool')).toContainText('Redacted copy created');
  await expect(page.locator('#v-tool pre')).toContainText('[REDACTED]');
  expect(forms[1]).toMatch(/name="mode"\r\n\r\nredact/);
  expect(problems).toEqual([]);
});

test('Find & mask shows the engine’s refusal and a scan report that fails 1.0.190’s check', async ({ page }) => {
  let bad = false;
  await start(page, { routes: { '/api/privacy/pii/scan': () => bad ? { json: { ...REPORT, matches: [{ ...REPORT.matches[0], type: 'cloud' }] } } : { status: 422, json: { detail: 'This file could not be read.' } } } });
  await open(page, 'pii_redaction');
  const fc = page.waitForEvent('filechooser');
  await page.locator('#v-tool [data-mfpick]').first().click();
  await (await fc).setFiles({ name: 'notes.csv', mimeType: 'text/csv', buffer: Buffer.from(CSV) });
  await page.locator('#b-act').click();
  await expect(bar(page)).toContainText('This file could not be read.');
  bad = true;
  await page.locator('#b-act').click();
  await expect(bar(page)).toContainText('OfficeKit returned an invalid match list. Scan the file again.');
  await expect(page.locator('#v-tool')).not.toContainText('Review detected information');
});

test('a locked Mac asks to activate before generating or scanning, and sends nothing', async ({ page }) => {
  const { posts } = await start(page, { lic: 'locked', routes: { '/api/crypto/password': { json: {} }, '/api/privacy/pii/scan': { json: {} } } });
  await open(page, 'password_generator');
  await expect(page.locator('#v-tool .freeline')).toContainText('is part of the full version');
  await page.locator('#b-act').click();
  await expect(page.locator('#v-activate')).toBeVisible();
  await page.keyboard.press('Escape');
  await open(page, 'pii_redaction');
  const fc = page.waitForEvent('filechooser');
  await page.locator('#v-tool [data-mfpick]').first().click();
  await (await fc).setFiles({ name: 'notes.csv', mimeType: 'text/csv', buffer: Buffer.from(CSV) });
  await page.locator('#b-act').click();
  await expect(page.locator('#v-activate')).toBeVisible();
  expect(posts).toEqual([]);
});
