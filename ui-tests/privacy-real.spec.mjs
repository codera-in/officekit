import { goTool } from './go-tool.mjs';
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
const REPORT = { filename: 'notes.csv', format: 'CSV', pages: null, sheets: null, more: false, blocks: [{ id: 'text', where: 'Text', text: CSV }], matches: [
  { id: 'a'.repeat(24), type: 'email', label: 'Email address', confidence: 'high', value: 'jordan@example.com', location: 'Text', hidden: 'j•••••@example.com', suggested: true, block: 'text', start: 24, end: 42 },
  { id: 'b'.repeat(24), type: 'person', label: 'Part of a name', confidence: 'possible', value: 'Jordan', location: 'Text', hidden: 'J•••••', suggested: false, block: 'text', start: 11, end: 17 }] };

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
  await goTool(page, id);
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
  await expect(page.locator('#v-tool')).toContainText('About 127 bits');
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

const pickFile = async (page, name = 'notes.csv', body = CSV) => {
  const fc = page.waitForEvent('filechooser');
  await page.locator('#v-tool [data-mfpick], #v-tool [data-hdo="another"]').first().click();
  await (await fc).setFiles({ name, mimeType: 'text/csv', buffer: Buffer.from(body) });
};
const mark = (page, k) => page.locator(`.hd-doc [data-hd="${k.repeat(24)}"]`);

test('Hide personal details reads the file at once and shows in it what the copy will say', async ({ page }) => {
  const forms = [];
  const { posts, problems } = await start(page, { routes: {
    '/api/privacy/pii/review': { json: REPORT },
    '/api/privacy/pii/redact': req => { forms.push(req.postData() || ''); return { status: 200, headers: { 'Content-Type': 'text/csv', 'Content-Disposition': 'attachment; filename="notes-masked.csv"' }, body: 'name,email\nJordan Ellis,j•••••@example.com\n' }; } } });
  await open(page, 'pii_redaction');
  await pickFile(page, 'notes.exe');
  await expect(page.locator('#v-tool [role="alert"]')).toContainText('can’t read this kind of file');
  expect(posts).toEqual([]);
  await pickFile(page);
  await expect(page.locator('.hd-sum b')).toHaveText('1 detail hidden');
  await expect(mark(page, 'a')).toHaveText('j•••••@example.com');
  await expect(mark(page, 'b')).toHaveText('Jordan');
  await expect(page.locator('.hd-g', { hasText: 'Have a look at these' })).toContainText('Stays visible');
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  // The page, its list and the keyboard all switch the same detail; ⌘Z takes it back.
  await mark(page, 'b').click();
  await expect(mark(page, 'b')).toHaveText('J•••••');
  await expect(page.locator('.hd-row[data-hr="1"]').locator('.hd-i')).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('.hd-sum b')).toHaveText('2 details hidden');
  await page.keyboard.press('Meta+z');
  await expect(mark(page, 'b')).toHaveText('Jordan');
  await mark(page, 'b').focus();
  await page.keyboard.press('Space');
  await expect(mark(page, 'b')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('.hd-row[data-hr="1"]').locator('.hd-i').click();
  await expect(mark(page, 'b')).toHaveAttribute('aria-pressed', 'false');
  // Words the search missed are hidden by selecting them.
  await page.evaluate(() => { const n = [...document.querySelectorAll('.hd-doc [data-s]')].find(x => x.textContent.includes('Ellis')).firstChild, at = n.data.indexOf('Ellis'); getSelection().setBaseAndExtent(n, at, n, at + 5); });
  await page.locator('.hd-doc p').dispatchEvent('pointerdown', { button: 0 });
  await page.locator('.hd-doc p').dispatchEvent('pointerup', { button: 0, bubbles: true });
  await expect(page.locator('.hd-own')).toContainText('Ellis');
  await expect(page.locator('.hd-doc')).toContainText('E••••');
  await page.locator('#b-act').click();
  await expect(page.locator('.hd-done')).toContainText('Copy saved');
  await expect(page.locator('.hd-done')).toContainText('notes-masked.csv');
  expect(forms[0]).toMatch(/name="selected_ids"\r\n\r\n\["a{24}"\]/);
  expect(forms[0]).toMatch(/name="mode"\r\n\r\nmask/);
  expect(forms[0]).toContain('[{"block":"text","start":18,"end":23}]');
  await expect(page.locator('#b-act')).toHaveText('Show in Finder');
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  await page.locator('#b-act').click();
  expect((await calls(page, 'result_reveal')).length).toBe(1);
  // Change something: black out says so in the page, and the next copy asks for it.
  await page.locator('[data-hdo="back"]').click();
  await page.locator('[data-hhow="redact"]').click();
  await expect(mark(page, 'a')).toHaveText('[REDACTED]');
  await page.locator('#b-act').click();
  await expect(page.locator('.hd-done')).toBeVisible();
  expect(forms[1]).toMatch(/name="mode"\r\n\r\nredact/);
  expect(problems).toEqual([]);
});

test('Hide personal details says why a file can’t be read, and draws no answer that fails its check', async ({ page }) => {
  let bad = false;
  await start(page, { routes: { '/api/privacy/pii/review': () => bad ? { json: { ...REPORT, matches: [{ ...REPORT.matches[0], end: 900 }] } } : { status: 422, json: { detail: 'This file could not be read.' } } } });
  await open(page, 'pii_redaction');
  await pickFile(page);
  await expect(page.locator('#v-tool [role="alert"]')).toContainText('This file could not be read.');
  bad = true;
  await page.locator('#b-act').click();
  await expect(page.locator('#v-tool [role="alert"]')).toContainText('could not read its own answer');
  await expect(page.locator('.hd-doc')).toHaveCount(0);
});

test('Hide personal details can be stopped while it looks', async ({ page }) => {
  await start(page, { routes: { '/api/privacy/pii/review': async () => { await new Promise(r => setTimeout(r, 1500)); return { json: REPORT }; } } });
  await open(page, 'pii_redaction');
  await pickFile(page);
  await expect(page.locator('.hd-side .wk')).toContainText('Looking for personal details');
  await page.locator('#b-act').click();
  await expect(page.locator('#v-tool [data-drop]')).toBeVisible();
  await page.waitForTimeout(1700);
  await expect(page.locator('.hd-doc')).toHaveCount(0);
});

test('a locked Mac asks to activate before generating or scanning, and sends nothing', async ({ page }) => {
  const { posts } = await start(page, { lic: 'locked', routes: { '/api/crypto/password': { json: {} }, '/api/privacy/pii/review': { json: {} } } });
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
