import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { openApp, rec, serveCatalogue } from './catalogue-real.mjs';

// Privacy & security against the real local API (plan 2026-12-20-redesign-phase-d5-files-storage-privacy, D5-1): the
// generator's length and character-set bounds, and Find & mask on a small CSV written to a temp folder this test makes.
const API = `http://127.0.0.1:${process.env.OFFICEKIT_UI_TEST_API_PORT || '19873'}`;
const AUTH = { authorization: `Bearer ${process.env.OFFICEKIT_UI_TEST_TOKEN}` };
const TOOLS = [rec('password_generator', 'Password & Passphrase Generator', 'Privacy & Security'), rec('pii_redaction', 'Find & Mask Personal Information', 'Privacy & Security')];

async function start(page) {
  await page.addInitScript(() => {
    window.__calls = [];
    window.__TAURI__ = { core: { invoke: async (cmd, args) => {
      window.__calls.push({ command: cmd, args: args ?? null });
      if (cmd === 'license_state') return 'active';
      if (cmd === 'license_status') return { device_slots_used: 1, device_slots_allowed: 3 };
      if (cmd === 'file_intake_pending') return [];
      if (cmd === 'result_save') return { state: 'saved', name: args.suggestedName };
      return null;
    } }, event: { listen: async () => () => {} } };
  }, null);
  await serveCatalogue(page, { tools: TOOLS });
  return openApp(page);
}
const open = async (page, id) => {
  await page.locator('.ni[data-nav="tools"]').click();
  await page.locator(`#v-tools .tl[data-tool="${id}"]`).first().click();
  await expect(page.locator('#v-tool')).toBeVisible();
};
const savedText = page => page.evaluate(() => { const c = window.__calls.filter(x => x.command === 'result_save').at(-1); return new TextDecoder().decode(Uint8Array.from(atob(c.args.base64Data), ch => ch.charCodeAt(0))); });

test.setTimeout(90_000);

test('the generator’s length and character-set bounds hold on the real API', async ({ page, request }) => {
  // The route itself refuses lengths outside 12–256.
  for (const n of [11, 257]) expect((await request.post(`${API}/api/crypto/password?length=${n}&include_symbols=true`, { headers: AUTH })).status()).toBe(422);
  const problems = await start(page);
  await open(page, 'password_generator');
  const field = page.locator('#v-tool input[type="number"][data-pf="length"]');
  for (const [n, symbols] of [[12, true], [256, true], [12, false], [40, false]]) {
    await field.fill(String(n)); await field.blur();
    const sym = page.locator('#v-tool [data-sym]');
    if ((await sym.getAttribute('aria-checked')) !== String(symbols)) await sym.click();
    await page.locator('#b-act').click();
    await expect(page.locator('#abar')).toContainText('Generated on this device. It has not been saved.');
    const pw = await page.locator('#v-tool .pw').innerText();
    expect(pw).toHaveLength(n);
    expect(pw).toMatch(/[a-z]/); expect(pw).toMatch(/[A-Z]/); expect(pw).toMatch(/[0-9]/);
    if (symbols) expect(pw).toMatch(/[!@#$%^&*()\-_=+[\]{}<>?]/); else expect(pw).toMatch(/^[a-zA-Z0-9]+$/);
  }
  await field.fill('11'); await field.blur();
  await page.locator('#b-act').click();
  await expect(page.locator('#abar')).toContainText('Password length must be between 12 and 256 characters.');
  await page.locator('#v-tool [data-pt="Passphrase"]').click();
  await page.locator('#v-tool select[data-pf="words"]').selectOption('12');
  await page.locator('#b-act').click();
  await expect(page.locator('#abar')).toContainText('Generated on this device. It has not been saved.');
  expect((await page.locator('#v-tool .pw').innerText()).split(' ')).toHaveLength(12);
  await expect(page.locator('#v-tool')).toContainText('155.1 bits');
  expect(problems).toEqual([]);
});

test('Find & mask masks a CSV by default and redacts on request, leaving the original unchanged', async ({ page }) => {
  const dir = await mkdtemp(join(tmpdir(), 'officekit-pii-'));
  try {
    const csv = 'name,email,phone\nJordan Ellis,jordan.ellis@northwind.example,+44 20 7946 0958\n';
    const file = join(dir, 'customers.csv');
    await writeFile(file, csv);
    const problems = await start(page);
    await open(page, 'pii_redaction');
    const fc = page.waitForEvent('filechooser');
    await page.locator('#v-tool [data-mfpick]').first().click();
    await (await fc).setFiles(file);
    await page.locator('#b-act').click();
    await expect(page.locator('#v-tool')).toContainText('Review detected information', { timeout: 30_000 });
    await expect(page.locator('#v-tool')).toContainText('jordan.ellis@northwind.example');
    await page.locator('#b-act').click();
    await expect(page.locator('#v-tool')).toContainText('Masked copy created', { timeout: 30_000 });
    await expect(page.locator('#v-tool')).toContainText('customers-masked.csv');
    await page.locator('#abar .btn', { hasText: 'Download' }).click();
    await expect(page.locator('#abar')).toContainText('Show in Finder');
    const masked = await savedText(page);
    expect(masked).not.toContain('jordan.ellis@northwind.example');
    expect(masked).toContain('@northwind.example');
    expect(masked).toContain('•');
    await page.locator('#b-act').click();
    await page.locator('#v-tool [data-how="redact"]').click();
    await page.locator('#b-act').click();
    await expect(page.locator('#v-tool')).toContainText('Redacted copy created', { timeout: 30_000 });
    await page.locator('#abar .btn', { hasText: 'Download' }).click();
    await expect(page.locator('#abar')).toContainText('Show in Finder');
    const redacted = await savedText(page);
    expect(redacted).toContain('[REDACTED]');
    expect(redacted).not.toContain('northwind');
    const { readFile } = await import('node:fs/promises');
    expect(await readFile(file, 'utf8')).toBe(csv);
    expect(problems).toEqual([]);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
