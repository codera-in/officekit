import { goTool } from './go-tool.mjs';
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
  await goTool(page, id);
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
  await expect(page.locator('#v-tool')).toContainText('About 155 bits');
  expect(problems).toEqual([]);
});

const pick = async (page, file) => { const fc = page.waitForEvent('filechooser'); await page.locator('#v-tool [data-mfpick], #v-tool [data-hdo="another"]').first().click(); await (await fc).setFiles(file); };

test('Hide personal details masks a table by default, blacks out on request and leaves the original as it was', async ({ page }) => {
  const dir = await mkdtemp(join(tmpdir(), 'officekit-pii-'));
  try {
    const csv = 'name,email,phone,note\nJordan Ellis,jordan.ellis@northwind.example,+44 20 7946 0958,ring Jordan Ellis at noon\n';
    const file = join(dir, 'customers.csv');
    await writeFile(file, csv);
    const problems = await start(page);
    await open(page, 'pii_redaction');
    await pick(page, file);
    // The name is known from its column, and hidden where the note says it too.
    await expect(page.locator('.hd-sum b')).toHaveText('4 details hidden', { timeout: 30_000 });
    await expect(page.locator('.hd-row', { hasText: 'Jordan Ellis' })).toContainText('2 places');
    await page.locator('#b-act').click();
    await expect(page.locator('.hd-done')).toContainText('customers-masked.csv', { timeout: 30_000 });
    expect(await savedText(page)).toBe('name,email,phone,note\nJ••••• E••••,j•••••••••••@northwind.example,+•• •• •••• 0958,ring J••••• E•••• at noon\n');
    await page.locator('[data-hdo="back"]').click();
    await page.locator('[data-hhow="redact"]').click();
    await page.locator('#b-act').click();
    await expect(page.locator('.hd-done')).toContainText('customers-redacted.csv', { timeout: 30_000 });
    expect(await savedText(page)).toBe('name,email,phone,note\n[REDACTED],[REDACTED],[REDACTED],ring [REDACTED] at noon\n');
    const { readFile } = await import('node:fs/promises');
    expect(await readFile(file, 'utf8')).toBe(csv);
    expect(problems).toEqual([]);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

// One page of Helvetica lines, 20 points apart.
function pdf(lines) {
  const text = `BT /F1 14 Tf 60 700 Td 20 TL ${lines.map(l => `(${l}) Tj T*`).join(' ')} ET`, out = ['%PDF-1.4\n'], at = [];
  ['<</Type/Catalog/Pages 2 0 R>>', '<</Type/Pages/Kids[3 0 R]/Count 1>>', '<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>',
    `<</Length ${text.length}>>stream\n${text}\nendstream`, '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>'].forEach((o, i) => { at.push(out.join('').length); out.push(`${i + 1} 0 obj${o}endobj\n`); });
  const xref = out.join('').length;
  return Buffer.from(`${out.join('')}xref\n0 6\n0000000000 65535 f \n${at.map(n => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}trailer<</Size 6/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF`, 'latin1');
}

// Linux container gap, not yet diagnosed; the macOS CI job runs this test.
test('a PDF is blacked out where its details sit, and a drag hides what was missed', { tag: '@linux-gap' }, async ({ page }) => {
  const problems = await start(page);
  await open(page, 'pii_redaction');
  await pick(page, { name: 'letter.pdf', mimeType: 'application/pdf', buffer: pdf(['Write to jordan.ellis@northwind.example', 'Project Kingfisher', 'Nothing else']) });
  const bar = page.locator('.hd-m').first(), sheet = page.locator('.hd-pg');
  await expect(bar).toHaveText('j•••••••••••@northwind.example', { timeout: 30_000 });
  await expect(sheet).toHaveClass(/\bin\b/, { timeout: 15_000 });
  // "Project Kingfisher" is on the second line: 60 to 200 points across, 90 to 118 down.
  const r = await sheet.boundingBox(), at = (x, y) => [r.x + r.width * x / 612, r.y + r.height * y / 792];
  await page.mouse.move(...at(55, 98)); await page.mouse.down(); await page.mouse.move(...at(120, 110), { steps: 4 }); await page.mouse.move(...at(200, 118), { steps: 4 }); await page.mouse.up();
  await expect(page.locator('.hd-own')).toContainText('Part of the page');
  await expect(page.locator('.hd-sum b')).toHaveText('2 details hidden');
  await page.locator('#b-act').click();
  await expect(page.locator('.hd-done')).toContainText('letter-masked.pdf', { timeout: 30_000 });
  await expect(page.locator('.hd-m')).toHaveCount(0);
  await expect(sheet).toHaveClass(/\bin\b/, { timeout: 15_000 });
  // The picture shown is the saved copy: black over both places, white under the last line.
  const dark = await page.evaluate(async () => { const im = document.querySelector('.hd-pg img'); await im.decode(); const c = document.createElement('canvas'); c.width = 612; c.height = 792; const x = c.getContext('2d'); x.drawImage(im, 0, 0, 612, 792); const px = (a, b) => x.getImageData(a, b, 1, 1).data[0]; return [px(62, 108), px(190, 116), px(300, 300)]; });
  expect(dark[0]).toBeLessThan(40); expect(dark[1]).toBeLessThan(40); expect(dark[2]).toBeGreaterThan(240);
  expect(problems).toEqual([]);
});
