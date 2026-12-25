import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { goTool } from './go-tool.mjs';
import { buttonCount, openApp, rec, serveCatalogue } from './catalogue-real.mjs';

// What a PDF tool will do is on screen before it runs, and what it did after, with the real local API.
const TOOLS = ['pdf_metadata_strip', 'pdf_protect', 'pdf_restrict_permissions', 'pdf_compress', 'pdf_merge', 'pdf_delete_pages', 'pdf_delete_blank_pages', 'pdf_reverse_pages', 'pdf_table_extractor', 'pdf_text_extract',
  'pdf_from_documents', 'pdf_bates', 'pdf_date_stamp', 'pdf_compare', 'pdf_metadata_view', 'pdf_editor', 'pii_redaction'].map(id => rec(id, id, 'PDF & Documents'));
const pages = await readFile(new URL('../tests/fixtures/pdf-page-management-source.pdf', import.meta.url));

// A one-page PDF; `info` is its document information, `lines` its text.
function makePdf(lines = ['Hello'], info = '') {
  const text = `BT /F1 18 Tf 72 720 Td 24 TL ${lines.map(l => `(${l}) Tj T*`).join(' ')} ET`;
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [4 0 R] /Count 1 >>', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents 5 0 R >>', `<< /Length ${text.length} >>\nstream\n${text}\nendstream`, `<< ${info} >>`];
  let out = '%PDF-1.4\n'; const at = [];
  objs.forEach((o, i) => { at.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${at.map(n => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R${info ? ' /Info 6 0 R' : ''} >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}
const pdf = (name, buffer = makePdf()) => ({ name, mimeType: 'application/pdf', buffer });
async function open(page, id, files) {
  await serveCatalogue(page, { tools: TOOLS });
  const problems = await openApp(page);
  await goTool(page, id);
  if (files) { const fc = page.waitForEvent('filechooser'); await page.locator('#v-tool :is([data-tact="choose"],[data-pg="choose"])').first().click(); await (await fc).setFiles(files); }
  return problems;
}
const run = page => page.locator('#b-act').click();
const result = page => page.locator('#tresult .rcard');
const few = async page => expect(await buttonCount(page)).toBeLessThanOrEqual(3);

test('Remove details lists what this PDF holds, then strikes it through; a clean PDF says nothing is hidden', async ({ page }) => {
  const problems = await open(page, 'pdf_metadata_strip', pdf('letter.pdf', makePdf(['Hello'], '/Title (Rent letter) /Author (Asha Rao)')));
  const list = page.locator('#pcx .pd-info');
  await expect(list).toContainText('Stored in this PDF'); await expect(list).toContainText('AuthorAsha Rao'); await expect(list.locator('del')).toHaveCount(0);
  await run(page);
  await expect(result(page)).toBeVisible({ timeout: 20_000 });
  await expect(list.locator('del')).toHaveText(['Rent letter', 'Asha Rao']);
  await few(page); expect(problems).toEqual([]);
  await open(page, 'pdf_metadata_strip', pdf('clean.pdf'));
  await expect(list).toContainText('Nothing hidden in this PDF');
  await expect(page.locator('#b-act')).toBeDisabled();
});

test('A locked copy shows its first page under a lock and leaves no emptied password fields', async ({ page }) => {
  const problems = await open(page, 'pdf_protect', pdf('letter.pdf'));
  for (const i of await page.locator('#v-tool input[type=password]:visible').all()) await i.fill('Quiet-river-42');
  await run(page);
  await expect(page.locator('.pd-lock')).toContainText('Opens only with your password', { timeout: 20_000 });
  await expect(page.locator('.pd-lock img')).toHaveCount(1);
  await expect(page.locator('#v-tool input[type=password]:visible')).toHaveCount(0);
  await expect(page.locator('#v-tool')).not.toContainText('Matches');
  await few(page); expect(problems).toEqual([]);
});

test('Stop printing or copying starts with both off and its result says what is blocked and allowed', async ({ page }) => {
  await open(page, 'pdf_restrict_permissions', pdf('letter.pdf'));
  const allow = name => page.locator('#tfields').getByRole('switch', { name });
  await expect(allow(/Printing/)).toHaveAttribute('aria-checked', 'false'); await expect(allow(/Copying/)).toHaveAttribute('aria-checked', 'false');
  await allow(/Editing/).click();
  for (const i of await page.locator('#v-tool input[type=password]:visible').all()) await i.fill('Quiet-river-42');
  await run(page);
  await expect(page.locator('.pd-lock .row')).toHaveText(['BlockedPrinting, Copying text, Comments and forms', 'AllowedEditing'], { timeout: 20_000 });
});

test('Compress offers no copy that is not smaller', async ({ page }) => {
  await open(page, 'pdf_compress');
  await page.route('**/api/pdf/compress', r => r.fulfill({ status: 200, headers: { 'content-type': 'application/pdf', 'x-officekit-output-input-ratio': '1.02' }, body: Buffer.concat([pages, Buffer.alloc(50, 32)]) }));
  const fc = page.waitForEvent('filechooser'); await page.locator('#v-tool [data-tact="choose"]').first().click(); await (await fc).setFiles(pdf('book.pdf', pages));
  await expect(page.locator('#dk .dk-h')).toContainText('Quick can’t make this PDF any smaller.', { timeout: 20_000 });
  await expect(page.locator('#dk img').first()).toBeVisible(); // its own pages
  await expect(page.locator('#b-act')).toBeDisabled(); await expect(page.locator('#b-dl:visible')).toHaveCount(0);
  await page.locator('#tfields select').selectOption({ label: 'Smallest file' });
  await expect(page.locator('#dk .dk-h')).toContainText('already as small as it gets', { timeout: 20_000 });
});

// Stamp the date draws the file's pages and the new ones at every width, and nothing takes them away again. (Text from a
// PDF, which this test used, reads the file by itself as soon as it is chosen: its answer replaces the pages, and at one
// column it draws none, so the test passed only when the pages happened to come first.)
test('The pages show even when a request for them fails once', async ({ page }) => {
  await open(page, 'pdf_date_stamp');
  let asked = 0, refused = 0; // WebKit now and then sends a just-picked file empty: one request for the pages is refused as an unreadable PDF
  await page.route('**/api/pdf/page-thumbnails', r => ++asked === 2 ? (refused++, r.fulfill({ status: 422, contentType: 'application/json', body: '{"detail":"The PDF file is invalid."}' })) : r.fallback());
  const fc = page.waitForEvent('filechooser'); await page.locator('#v-tool [data-tact="choose"]').first().click(); await (await fc).setFiles(pdf('book.pdf', pages));
  // Before and After are offered only once both the file's pages and the new pages have been read.
  await expect(page.locator('#dk .dk-h [data-dk]')).toHaveText(['Before', 'After'], { timeout: 20_000 });
  await expect(page.locator('#dk img')).toHaveCount(3); await expect(page.locator('#dk img').first()).toHaveAttribute('alt', 'New page 1');
  await page.locator('#dk [data-dk="before"]').click();
  await expect(page.locator('#dk img')).toHaveCount(3); await expect(page.locator('#dk img').first()).toHaveAttribute('alt', 'Page 1');
  expect(refused).toBe(1); expect(asked).toBeGreaterThan(2); // the refused request was asked again
  await expect(page.locator('#dk .dk-h [role=status]')).toContainText('book'); // and no error took the place of the new file's name
});

test('Merge says which file each page came from, before and after', async ({ page }) => {
  const problems = await open(page, 'pdf_merge', [pdf('one.pdf'), pdf('two.pdf')]);
  await expect(page.locator('#dk figcaption small')).toHaveText(['one.pdf', 'two.pdf'], { timeout: 20_000 });
  await run(page);
  await expect(page.locator('#tresult figcaption small')).toHaveText(['one.pdf', 'two.pdf'], { timeout: 20_000 });
  await few(page); expect(problems).toEqual([]);
});

test('Text to PDF makes its new pages before the button is pressed, and hides the paste box once a file is chosen', async ({ page }) => {
  const problems = await open(page, 'pdf_from_documents');
  await expect(page.locator('#f-text')).toBeVisible();
  const fc = page.waitForEvent('filechooser'); await page.locator('#v-tool [data-tact="choose"]').first().click();
  await (await fc).setFiles({ name: 'prices.md', mimeType: 'text/markdown', buffer: Buffer.from('# Prices\n\n| Item | Price |\n| --- | ---: |\n| Tea | 2 |\n') });
  await expect(page.locator('#dk img')).toHaveCount(1, { timeout: 20_000 });
  await expect(page.locator('#dk .dk-h')).toContainText('prices.pdf');
  await expect(page.locator('#f-text')).toBeHidden();
  expect(problems).toEqual([]);
});

test('Page tools keep their shortcuts folded away, and an unmarked page has no cross under the pointer', async ({ page }) => {
  await open(page, 'pdf_delete_pages', pdf('book.pdf', pages));
  await expect(page.locator('.pb-c img').first()).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('.pb-keys p')).toBeHidden();
  await page.locator('.pb-keys summary').click(); await expect(page.locator('.pb-keys p')).toContainText('Hold ⇧');
  await expect(page.locator('#v-tool')).not.toContainText(/redaction/i);
  const x = page.locator('#pb-2 .pb-x'), seen = () => x.evaluate(e => +getComputedStyle(e).opacity);
  await page.locator('#pb-2').hover(); await page.waitForTimeout(400); expect(await seen()).toBe(0);
  await page.locator('#pb-2').click(); await expect.poll(seen).toBe(1);
});

test('No tables: the pages stay, the button is off and Text from a PDF is one press away, with the same file', async ({ page }) => {
  await open(page, 'pdf_table_extractor', pdf('letter.pdf'));
  await expect(page.locator('#dk .dk-h')).toContainText('No tables found in this PDF.', { timeout: 20_000 });
  await expect(page.locator('#dk img')).toHaveCount(1); await expect(page.locator('#b-act')).toBeDisabled();
  await page.locator('#dk .dk-h a').click();
  await expect(page.locator('#toolhead h1')).toContainText('Text from a PDF');
  await expect(page.locator('#v-tool')).toContainText('letter.pdf');
});

test('Bates: the numbers per file stay beside the numbered pages', async ({ page }) => {
  await open(page, 'pdf_bates', [pdf('one.pdf'), pdf('two.pdf')]);
  await run(page);
  await expect(page.locator('#tresult .dk-g img')).toHaveCount(2, { timeout: 20_000 });
  await expect(page.locator('#pcx')).toContainText('1. one.pdf'); await expect(page.locator('#pcx')).toContainText('000002');
});

test('Stamp the date says how many pages got it, and the whole result card is in view', async ({ page }) => {
  await open(page, 'pdf_date_stamp', pdf('letter.pdf'));
  await run(page);
  await expect(result(page)).toContainText('Date added to 1 page', { timeout: 20_000 });
  await expect(page.locator('#tresult .dk-g img')).toHaveCount(1);
  await expect.poll(() => result(page).evaluate(c => c.getBoundingClientRect().top - document.querySelector('#path').getBoundingClientRect().bottom)).toBeGreaterThanOrEqual(0); // clear of the bar over the page
});

test('Stamp the date still says how many pages when the button is pressed before the page count is read', async ({ page }) => {
  await open(page, 'pdf_date_stamp');
  await page.route('**/api/pdf/inspections', r => r.fulfill({ status: 503, contentType: 'application/json', body: '{"detail":"Busy."}' }));
  const fc = page.waitForEvent('filechooser'); await page.locator('#v-tool [data-tact="choose"]').first().click(); await (await fc).setFiles(pdf('letter.pdf'));
  await run(page);
  await expect(result(page)).toContainText('Date added to 1 page', { timeout: 20_000 });
});

test('Compare names both files over the list and puts the old lines of a change before the new ones', async ({ page }) => {
  await open(page, 'pdf_compare', [pdf('old.pdf', makePdf(['Same', 'Rent 900', 'Due May'])), pdf('new.pdf', makePdf(['Same', 'Rent 950', 'Due June']))]);
  await expect(page.locator('.pd-vs span')).toHaveText(['− old.pdf', '+ new.pdf'], { timeout: 20_000 });
  const text = await page.locator('#tresult .diff').innerText(), at = s => text.indexOf(s);
  expect(at('Rent 900')).toBeGreaterThan(-1); expect(at('Due May')).toBeGreaterThan(at('Rent 900')); expect(at('Rent 950')).toBeGreaterThan(at('Due May')); expect(at('Due June')).toBeGreaterThan(at('Rent 950'));
  await few(page);
});

test('Inspect uses the full width when there is nothing to choose', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page, 'pdf_metadata_view', pdf('letter.pdf'));
  await expect(result(page)).toBeVisible({ timeout: 20_000 });
  await expect.poll(() => page.evaluate(() => document.querySelector('#tresult .rcard').getBoundingClientRect().width / document.querySelector('#v-tool .tool').getBoundingClientRect().width)).toBeGreaterThan(.95);
});

test('A drop the editor can’t take: said once, quietly, with nothing popping up', async ({ page }) => {
  await open(page, 'pdf_editor');
  await page.locator('#v-tool [data-drop]').evaluate(z => { const dt = new DataTransfer(); dt.items.add(new File(['%PDF-1.4'], 'a.pdf', { type: 'application/pdf' })); z.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true })); });
  await expect(page.locator('#status')).toContainText('Choose the original PDF');
  await expect(page.locator('#status')).not.toHaveClass(/bad/); await expect(page.locator('.toast.on')).toHaveCount(0);
});

test('The picture that glides in as a tool opens never catches a press meant for the page', async ({ page }) => {
  await open(page, 'pdf_date_stamp');
  const drop = page.locator('#v-tool [data-tact="choose"]').first(), art = page.locator('#toolhead .art, #v-tool .art').filter({ visible: true }).first();
  await expect(drop).toBeVisible();
  const under = await art.evaluate(a => { a.classList.add('gliding'); const r = a.getBoundingClientRect(); return !!document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2).closest('.art'); });
  expect(under).toBe(false);
});
