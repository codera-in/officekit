import { expect, test } from '@playwright/test';
import { buttonCount } from './catalogue-real.mjs';
import { API, AUTH, choose, download, fixture, gridPdf, open, pageCount, pdf, textPdf, unzip } from './pdf-parity-kit.mjs';

// What the 1.0.190 window's PDF browser specs asserted that no live spec did, against the real local API
// (docs/parity/test-migration/browser-pdf-images-screenshots.md says which parked test each one answers).
test.setTimeout(90_000);
const head = page => page.locator('#tresult .rhead');
const few = async page => expect(await buttonCount(page)).toBeLessThanOrEqual(3);

test('Compress says the size change it measured, and the saved copy is that size', async ({ page, request }) => {
  const source = textPdf([['One'], ['Two'], ['Three']]);
  const problems = await open(page, 'pdf_compress');
  await choose(page, pdf('statement.pdf', source));
  await expect(page.locator('#f-preset')).toHaveValue('Fast');
  await page.locator('#b-act').click();
  await expect(head(page).locator('b')).toHaveText('statement_compressed.pdf', { timeout: 30_000 });
  const out = await download(page, () => page.locator('#b-dl').click());
  expect(out.name).toBe('statement_compressed.pdf');
  expect(out.bytes.length).toBeLessThan(source.length);
  const kb = n => (n < 1000 ? `${n} bytes` : `${(n / 1000).toFixed(1)} KB`);
  await expect(head(page).locator('.m')).toContainText(`PDF compressed · ${kb(source.length)} → ${kb(out.bytes.length)}, ${Math.round((1 - out.bytes.length / source.length) * 100)}% smaller`);
  expect(await pageCount(request, out.bytes)).toBe(3);
  await few(page);
  expect(problems).toEqual([]);
});

test('Remove details saves a copy without the title that still opens, and says what may remain', async ({ page, request }) => {
  const source = await fixture('pdf-protect-source.pdf');
  expect(source.toString('latin1')).toContain('OfficeKit PDF test fixture');
  const problems = await open(page, 'pdf_metadata_strip');
  await choose(page, pdf('private.pdf', source));
  await page.locator('#b-act').click();
  await expect(head(page).locator('b')).toHaveText('private_metadata-removed.pdf', { timeout: 30_000 });
  await expect(head(page).locator('.m')).toContainText('Pictures or fonts inside may still carry their own');
  const out = await download(page, () => page.locator('#b-dl').click());
  expect(out.name).toBe('private_metadata-removed.pdf');
  expect(out.bytes.subarray(0, 5).toString()).toBe('%PDF-');
  expect(out.bytes.toString('latin1')).not.toContain('OfficeKit PDF test fixture');
  expect(await pageCount(request, out.bytes)).toBe(1);
  await few(page);
  expect(problems).toEqual([]);
});

test('PDF to images: JPEG at the chosen DPI and quality comes back as .jpg pages; a file that is no PDF says so and offers nothing', async ({ page }) => {
  const sent = []; page.on('request', r => { if (r.url().endsWith('/api/pdf/images')) sent.push(r.postData() || ''); });
  const problems = await open(page, 'pdf_to_images');
  await choose(page, pdf('statement.pdf', await fixture('pdf-protect-source.pdf')));
  await page.locator('#f-format').selectOption('JPEG');
  await page.locator('#f-dpi').selectOption('300 DPI');
  await page.locator('#f-quality').fill('82');
  await page.locator('#b-act').click();
  await expect(head(page).locator('b')).toHaveText('statement_pages.zip', { timeout: 30_000 });
  await expect(head(page).locator('.m')).toContainText('1 page saved as images · JPEG · 300 DPI');
  expect(sent).toHaveLength(1);
  for (const [name, value] of [['target_format', 'jpeg'], ['dpi', '300'], ['quality', '82']]) expect(sent[0]).toContain(`name="${name}"\r\n\r\n${value}\r\n`);
  const zip = unzip((await download(page, () => page.locator('#b-dl').click())).bytes);
  expect(Object.keys(zip)).toEqual(['page-001.jpg']);
  expect([...zip['page-001.jpg'].subarray(0, 3)]).toEqual([0xff, 0xd8, 0xff]);
  expect(problems).toEqual([]);

  await open(page, 'pdf_to_images');
  await choose(page, pdf('invalid.pdf', Buffer.from('not a PDF document')));
  await page.locator('#b-act').click();
  await expect(page.locator('#tresult .errline')).toHaveText('The PDF file is invalid or the requested operation is unsupported.', { timeout: 30_000 });
  await expect(page.locator('#b-dl')).toBeHidden();
  await expect(page.locator('#tresult .rcard')).toHaveCount(0);
});

test('Text from a PDF: the chosen pages in the order typed, saved as Markdown; a scan with no text says so and offers no copy or download', async ({ page }) => {
  const problems = await open(page, 'pdf_text_extract');
  await choose(page, pdf('report.pdf', textPdf([['First page text'], ['Second page text']])));
  const text = page.locator('#tresult pre.out');
  await expect(text).toContainText('First page text', { timeout: 30_000 });
  await page.locator('#pg-way').selectOption('pick');
  await page.locator('#f-pages').fill('2, 1');
  await page.locator('#f-format').selectOption('Markdown (.md)');
  const order = s => [s.indexOf('Second page text'), s.indexOf('First page text')];
  await expect.poll(async () => { const [second, first] = order(await text.innerText()); return second > -1 && second < first; }, { timeout: 30_000 }).toBe(true);
  await expect(head(page)).toContainText('report.pdf · 2 pages');
  await expect(page.locator('#b-dl')).toHaveText('Download .md');
  const out = await download(page, () => page.locator('#b-dl').click());
  expect(out.name).toBe('report_text.md');
  const [second, first] = order(out.bytes.toString());
  expect(second).toBeGreaterThan(-1);
  expect(second).toBeLessThan(first);
  await page.locator('#f-pages').fill('2');
  await expect(text).not.toContainText('First page text', { timeout: 30_000 });
  await expect(head(page)).toContainText('report.pdf · 1 page');
  await few(page);
  expect(problems).toEqual([]);

  await open(page, 'pdf_text_extract');
  await choose(page, pdf('scan.pdf', textPdf([[]])));
  await expect(page.locator('#tresult .errline')).toContainText('This may be a scanned image PDF', { timeout: 30_000 });
  await expect(page.locator('#b-dl')).toBeHidden();
  await expect(page.locator('#b-copy')).toBeHidden();
});

// CI run 51770131593: on a slow machine the format was changed while the pages were still being read, the old
// answer was shown under "Download .md", and the file saved was report_text.txt.
test('Text from a PDF: options changed while the text is still being read are the ones shown and saved', async ({ page }) => {
  const problems = await open(page, 'pdf_text_extract');
  let asked = 0;
  await page.route('**/api/pdf/text', async route => { asked += 1; await new Promise(r => setTimeout(r, asked === 2 ? 900 : 0)); await route.fallback(); });
  await choose(page, pdf('report.pdf', textPdf([['First page text'], ['Second page text']])));
  const text = page.locator('#tresult pre.out');
  await expect(text).toContainText('First page text', { timeout: 30_000 });
  await page.locator('#pg-way').selectOption('pick');
  await page.locator('#f-pages').fill('2');
  // The read for page 2 is on its way (held for 900 ms): the pages and the format change before it answers.
  await expect.poll(() => asked).toBe(2);
  await page.locator('#f-pages').fill('1');
  await page.locator('#f-format').selectOption('Markdown (.md)');
  await expect(page.locator('#b-dl')).toHaveText('Download .md');
  const out = await download(page, () => page.locator('#b-dl').click());
  expect(out.name).toBe('report_text.md');
  expect(out.bytes.toString()).toContain('First page text');
  expect(out.bytes.toString()).not.toContain('Second page text');
  // The answer for page 2 as plain text was never put on screen: what is shown is what was asked for last.
  await expect(text).toContainText('First page text');
  await expect(text).not.toContainText('Second page text');
  await expect(head(page)).toContainText('report.pdf · 1 page');
  expect(asked).toBe(3);
  await few(page);
  expect(problems).toEqual([]);
});

test('Find tables reads a ruled table and saves it as CSV, XLS and XLSX; a cell that starts with = is made safe in the CSV', async ({ page }) => {
  const problems = await open(page, 'pdf_table_extractor');
  await choose(page, pdf('inventory.pdf', gridPdf()));
  const table = page.locator('#tresult table');
  await expect(table).toContainText('000042', { timeout: 30_000 });
  await expect(table).toContainText('=1+1');
  await expect(head(page)).toContainText('1 table found · Page 1 · Table 1 · 3 rows · 3 columns');
  const save = async format => { await page.locator(`#pcx [data-pcfmt="${format}"]`).click(); await expect(page.locator('#b-dl')).toHaveText(`Download ${format}`); return download(page, () => page.locator('#b-dl').click()); };
  const csv = await save('CSV');
  expect(csv.name).toBe('inventory_page_01_table_01.csv');
  expect(csv.bytes.toString()).toContain('Reference,Description,Amount');
  expect(csv.bytes.toString()).toContain('000042,Tea,12.50');
  expect(csv.bytes.toString()).toContain("A-07,'=1+1,2.00");
  const xls = await save('XLS');
  expect(xls.name).toBe('inventory_page_01_table_01.xls');
  expect([...xls.bytes.subarray(0, 8)]).toEqual([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
  const xlsx = await save('XLSX');
  expect(xlsx.name).toBe('inventory_page_01_table_01.xlsx');
  expect(xlsx.bytes.subarray(0, 4).toString('hex')).toBe('504b0304');
  expect(xlsx.bytes.length).toBeGreaterThan(1000);
  await few(page);
  expect(problems).toEqual([]);
});

test('Split: a page typed into two parts is refused before anything is sent; the finished card drops “Add another PDF” and “Split another PDF” starts over', async ({ page, request }) => {
  const sent = []; page.on('request', r => { if (r.url().includes('/api/pdf/split/groups')) sent.push(r.url()); });
  const problems = await open(page, 'pdf_split');
  await choose(page, pdf('two-pages.pdf', textPdf([['Front'], ['Back']])));
  await expect(page.locator('#f-g2pages')).toHaveValue('2', { timeout: 30_000 }); // the page count is read: one page each to begin with
  await page.locator('#f-g1name').fill('front.pdf');
  await page.locator('#f-g1pages').fill('1');
  await page.locator('#f-g2name').fill('back.pdf');
  await page.locator('#f-g2pages').fill('1');
  await page.locator('#b-act').click();
  await expect(page.locator('#tresult .errline')).toHaveText('A page cannot be repeated or appear in overlapping groups.');
  expect(sent).toEqual([]);
  await page.locator('#f-g2pages').fill('2');
  await expect(page.locator('#pcx [data-pcsplit="add"]')).toBeVisible();
  await page.locator('#b-act').click();
  await expect(head(page).locator('b')).toHaveText('two-pages_split-pages.zip', { timeout: 30_000 });
  await expect(head(page).locator('.m')).toContainText('2 PDFs created');
  expect(sent).toHaveLength(1);
  await expect(page.locator('#pcx [data-pcsplit="add"]')).toHaveCount(0);
  await expect(page.locator('#b-copy')).toBeHidden();
  await expect(page.locator('#b-dl')).toHaveText('Download ZIP');
  await few(page);
  const zip = unzip((await download(page, () => page.locator('#b-dl').click())).bytes);
  expect(Object.keys(zip)).toEqual(['front.pdf', 'back.pdf']);
  for (const name of Object.keys(zip)) expect(await pageCount(request, zip[name])).toBe(1);
  await page.locator('#tresult [data-tact="again"]').click();
  await expect(page.locator('#tresult .rcard')).toHaveCount(0);
  await expect(page.locator('#tinput .frow')).toHaveCount(0);
  await expect(page.locator('#v-tool [data-tact="choose"]').first()).toBeVisible();
  expect(problems).toEqual([]);
});

test('Unlock: a wrong password marks the field until it is typed over, the button cannot be pressed twice while it works, the card says it is unlocked, and “Unlock another PDF” starts over', async ({ page, request }) => {
  const made = await request.post(`${API}/api/pdf/protect`, { headers: AUTH, multipart: { file: pdf('contract.pdf', await fixture('pdf-protect-source.pdf')), password: 'correct horse' } });
  expect(made.status()).toBe(200);
  const problems = await open(page, 'pdf_unlock');
  await choose(page, pdf('contract.pdf', Buffer.from(await made.body())));
  const password = page.locator('#f-password');
  await expect(page.locator('#pcx')).toContainText('password protected', { timeout: 30_000 });
  await expect(page.locator('#tfields')).toContainText('The password you use to open it. OfficeKit never guesses passwords.');
  await expect(page.locator('#b-act')).toBeDisabled(); // nothing typed yet
  await expect(password).toBeFocused();
  await password.fill('wrong guess');
  await password.press('Enter');
  await expect(page.locator('.pdf-uerr')).toHaveText('That password didn’t open this PDF. Check caps lock and try again.', { timeout: 30_000 });
  await expect(password).toHaveAttribute('aria-invalid', 'true');
  await expect(page.locator('#tresult .rcard')).toHaveCount(0);
  await password.fill('correct');
  await expect(page.locator('.pdf-uerr')).toHaveCount(0); // typing again takes the error away
  await expect(password).not.toHaveAttribute('aria-invalid', 'true');
  let release, asked = 0; const held = new Promise(r => { release = r; });
  await page.route('**/api/pdf/unlock', async route => { asked += 1; await held; await route.fallback(); });
  await password.fill('correct horse');
  await password.press('Enter');
  await expect(page.locator('#tresult .wk-t')).toHaveText('Unlocking…');
  await expect(page.locator('#b-act')).toHaveText('Cancel'); // the run button is gone while it works
  await password.press('Enter');
  release();
  await expect(head(page).locator('b')).toHaveText('contract_unlocked.pdf', { timeout: 30_000 });
  await expect(head(page).locator('.m')).toContainText('PDF unlocked · It now opens without a password');
  expect(asked).toBe(1);
  await expect(page.locator('#tresult .rfoot')).toContainText('your originals are unchanged');
  await expect(page.locator('#b-act')).toBeHidden();
  await expect(page.locator('#b-dl')).toHaveText('Download PDF');
  await few(page);
  const out = await download(page, () => page.locator('#b-dl').click());
  expect(out.name).toBe('contract_unlocked.pdf');
  expect(await pageCount(request, out.bytes)).toBe(1);
  await page.locator('#tresult [data-tact="again"]', { hasText: 'Unlock another PDF' }).click();
  await expect(page.locator('#tresult .rcard')).toHaveCount(0);
  await expect(page.locator('#tinput .frow')).toHaveCount(0);
  expect(problems).toEqual([]);
});

test('Unlock on a PDF with no password shows no button, and “Protect it instead” opens Protect PDF', async ({ page }) => {
  const problems = await open(page, 'pdf_unlock');
  await choose(page, pdf('plain.pdf', await fixture('pdf-protect-source.pdf')));
  await expect(page.locator('#pcx')).toContainText('not password protected', { timeout: 30_000 });
  await expect(page.locator('#pcx')).toContainText('nothing to unlock');
  await expect(page.locator('#b-act')).toBeHidden();
  expect(await buttonCount(page)).toBe(0);
  await page.locator('#pcx a', { hasText: 'Protect it instead' }).click();
  await expect(page.locator('#f-confirm')).toBeVisible();
  await expect(page.locator('#b-act')).toContainText('Protect PDF');
  expect(problems).toEqual([]);
});

test('Protect: a missing confirmation, then one that differs, each keeps the button off and says why; nothing is sent until they match', async ({ page }) => {
  const sent = []; page.on('request', r => { if (r.url().endsWith('/api/pdf/protect')) sent.push(r.url()); });
  const problems = await open(page, 'pdf_protect');
  await choose(page, pdf('source.pdf', await fixture('pdf-protect-source.pdf')));
  const run = page.locator('#b-act'), status = page.locator('#status');
  await page.locator('#f-confirm').fill('correct horse battery');
  await expect(status).toHaveText('Enter a new password above to match this confirmation.');
  await expect(run).toBeDisabled();
  await page.locator('#f-confirm').fill('');
  await page.locator('#f-password').fill('correct horse battery');
  await expect(status).toHaveText('Enter the password again to confirm.');
  await expect(run).toBeDisabled();
  await page.locator('#f-confirm').fill('correct horse battery staple');
  await expect(status).toHaveText('Passwords do not match.');
  await expect(page.locator('#tfields')).toContainText('Doesn’t match the password above');
  await expect(run).toBeDisabled();
  await page.locator('#f-confirm').press('Enter');
  expect(sent).toEqual([]);
  await page.locator('#f-confirm').fill('correct horse battery');
  await expect(run).toBeEnabled();
  await run.click();
  await expect(head(page).locator('b')).toHaveText('source_protected.pdf', { timeout: 30_000 });
  expect(sent).toHaveLength(1);
  await few(page);
  expect(problems).toEqual([]);
});
