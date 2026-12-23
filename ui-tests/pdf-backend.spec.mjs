import { goTool } from './go-tool.mjs';
import { readFile } from 'node:fs/promises';
import { inflateRawSync } from 'node:zlib';
import { expect, test } from '@playwright/test';
import { buttonCount, openApp, rec, serveCatalogue } from './catalogue-real.mjs';

// PDF tools against the real local API (plan 2026-12-20-redesign-phase-d3-pdf, Task D3-4), with small PDFs made here:
// merge two, extract pages (split groups and delete pages), protect then unlock, compress and PDF to images. Each output
// is checked for its page count through the API's own page reader.
const API = `http://127.0.0.1:${process.env.OFFICEKIT_UI_TEST_API_PORT || '19873'}`;
const AUTH = { authorization: `Bearer ${process.env.OFFICEKIT_UI_TEST_TOKEN}` };
const TOOLS = [['pdf_merge', 'Merge PDFs'], ['pdf_split', 'Split PDF'], ['pdf_delete_pages', 'Delete pages'], ['pdf_reorder_pages', 'Reorder pages'], ['pdf_protect', 'Protect PDF'],
  ['pdf_unlock', 'Unlock PDF'], ['pdf_compress', 'Compress PDF'], ['pdf_to_images', 'PDF to images'], ['pdf_from_images', 'Images to PDF'],
  ['pdf_from_documents', 'Documents to PDF'], ['pdf_watermark', 'Watermark PDF'], ['pdf_bates', 'Bates numbers'], ['pdf_text_extract', 'Text from a PDF'], ['pdf_odd_even_pages', 'Odd pages'], ['pdf_rotate_pages', 'Rotate pages'], ['pdf_header_footer', 'Header and footer'], ['pdf_restrict_permissions', 'Restrict PDF permissions']].map(([id, n]) => rec(id, n, 'PDF & Documents'));

// A plain PDF with `pages` pages, each saying its number; the cross-reference offsets are exact.
function makePdf(pages) {
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>', `<< /Type /Pages /Kids [${Array.from({ length: pages }, (_, i) => `${4 + i * 2} 0 R`).join(' ')}] /Count ${pages} >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  for (let i = 0; i < pages; i++) {
    const text = `BT /F1 24 Tf 72 720 Td (Page ${i + 1}) Tj ET`;
    objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`,
      `<< /Length ${text.length} >>\nstream\n${text}\nendstream`);
  }
  let out = '%PDF-1.4\n'; const at = [];
  objs.forEach((o, i) => { at.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${at.map(n => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}
const pdf = (name, pages) => ({ name, mimeType: 'application/pdf', buffer: makePdf(pages) });
// The page count of a PDF, read by the API (/api/pdf/page-thumbnails answers with page_count).
async function pageCount(request, bytes) {
  const r = await request.post(`${API}/api/pdf/page-thumbnails`, { headers: AUTH, multipart: { file: { name: 'out.pdf', mimeType: 'application/pdf', buffer: bytes }, page_numbers: '1' } });
  expect(r.status()).toBe(200);
  return (await r.json()).page_count;
}
// The entries of a ZIP (stored or deflated), from its local headers.
function unzip(buf) {
  const out = {}; let i = 0;
  while (buf.readUInt32LE(i) === 0x04034b50) {
    const method = buf.readUInt16LE(i + 8), flags = buf.readUInt16LE(i + 6), size = buf.readUInt32LE(i + 18), nameLen = buf.readUInt16LE(i + 26), extra = buf.readUInt16LE(i + 28);
    if (flags & 8) throw new Error('streamed ZIP entries are not read here');
    const name = buf.subarray(i + 30, i + 30 + nameLen).toString(), start = i + 30 + nameLen + extra, data = buf.subarray(start, start + size);
    out[name] = method === 8 ? inflateRawSync(data) : data; i = start + size;
  }
  return out;
}
async function open(page, id) {
  await serveCatalogue(page, { tools: TOOLS.filter(t => t.id === id) });
  const problems = await openApp(page);
  await goTool(page, id);
  await expect(page.locator('#v-tool')).toBeVisible();
  return problems;
}
async function choose(page, files, selector = '#v-tool [data-tact="choose"]') {
  const fc = page.waitForEvent('filechooser');
  await page.locator(selector).first().click();
  await (await fc).setFiles(files);
}
const download = async (page, click) => { const d = page.waitForEvent('download'); await click(); const got = await d; return { name: got.suggestedFilename(), bytes: await readFile(await got.path()) }; };

test('Merge: two PDFs (2 and 3 pages) become one 5-page PDF', async ({ page, request }) => {
  const problems = await open(page, 'pdf_merge');
  await choose(page, [pdf('first.pdf', 2), pdf('second.pdf', 3)]);
  await expect(page.locator('#tinput .frow')).toHaveCount(2);
  await page.locator('#b-act').click();
  await expect(page.locator('#tresult .rhead b')).toHaveText('first_merged.pdf', { timeout: 30_000 });
  const out = await download(page, () => page.locator('#b-dl').click());
  expect(out.name).toBe('first_merged.pdf');
  expect(await pageCount(request, out.bytes)).toBe(5);
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  expect(problems).toEqual([]);
});

test('A finished PDF shows its own new pages under the name it was promised, not a drawing', async ({ page }) => {
  const problems = await open(page, 'pdf_rotate_pages');
  await choose(page, pdf('plan.pdf', 10));
  await expect(page.locator('#pcx .wyg b')).toHaveText('plan-rotated.pdf');
  await expect(page.locator('#dk img')).toHaveCount(8);
  await page.locator('#b-act').click();
  await expect(page.locator('#tresult .rhead b')).toHaveText('plan-rotated.pdf', { timeout: 30_000 });
  const shown = page.locator('#tresult .dk-g img');
  await expect(shown).toHaveCount(8);
  await expect(page.locator('#tresult .nl-file')).toHaveCount(0);
  await expect(page.locator('#tresult .rbody')).toContainText('The first 8 of 10 pages');
  await expect.poll(() => shown.first().evaluate(i => i.naturalWidth > i.naturalHeight)).toBe(true); // the page is on its side now
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  expect(problems).toEqual([]);
});

test('In a narrow window the result comes into view, not left under a long list of options', async ({ page }) => {
  await page.setViewportSize({ width: 960, height: 700 });
  await open(page, 'pdf_header_footer');
  await choose(page, pdf('plan.pdf', 3));
  await page.locator('#b-act').click();
  await expect(page.locator('#tresult .dk-g img')).toHaveCount(3, { timeout: 30_000 });
  await expect.poll(() => page.locator('#tresult .rcard').evaluate(c => Math.round(c.getBoundingClientRect().top))).toBeLessThan(350);
});

test('Extract pages: split groups make a ZIP of the chosen pages, and Delete pages keeps the rest', async ({ page, request }) => {
  let problems = await open(page, 'pdf_split');
  await choose(page, [pdf('report.pdf', 4)]);
  await page.locator('#f-g1name').fill('cover.pdf');
  await page.locator('#f-g1pages').fill('1-2');
  await page.locator('#f-g2name').fill('end.pdf');
  await expect(page.locator('#f-g2pages')).toHaveValue('3-4'); // where it starts
  await page.locator('#pb-3').click(); // a page of the PDF itself, out of the part being edited
  await expect(page.locator('#f-g2pages')).toHaveValue('4');
  await page.locator('#b-act').click();
  await expect(page.locator('#tresult .rhead b')).toHaveText('report_split-pages.zip', { timeout: 30_000 });
  const zip = unzip((await download(page, () => page.locator('#b-dl').click())).bytes);
  expect(Object.keys(zip).sort()).toEqual(['cover.pdf', 'end.pdf']);
  expect(await pageCount(request, zip['cover.pdf'])).toBe(2);
  expect(await pageCount(request, zip['end.pdf'])).toBe(1);
  expect(problems).toEqual([]);

  problems = await open(page, 'pdf_delete_pages');
  await choose(page, [pdf('deck.pdf', 4)], '#v-tool [data-pg="choose"]');
  await expect(page.locator('#v-tool .pb-c img')).toHaveCount(4, { timeout: 30_000 });
  await page.locator('#pb-2').click();
  await page.locator('#b-act').click();
  await expect(page.locator('#v-tool .rhead b')).toHaveText('Page deleted', { timeout: 30_000 });
  const out = await download(page, () => page.locator('#b-act').click());
  expect(out.name).toBe('deck_pages-removed.pdf');
  expect(await pageCount(request, out.bytes)).toBe(3);
  expect(problems).toEqual([]);

  problems = await open(page, 'pdf_reorder_pages');
  await choose(page, [pdf('deck.pdf', 4)], '#v-tool [data-pg="choose"]');
  await page.locator('#pb-4').click();
  await page.keyboard.press('r');
  await page.keyboard.press('Alt+ArrowLeft');
  await page.locator('#pb-1').click();
  await page.keyboard.press('Backspace');
  await page.locator('#b-act').click();
  await expect(page.locator('#v-tool .rhead .m')).toHaveText('3 pages · new order · 1 turned · 1 taken out', { timeout: 30_000 });
  const moved = await download(page, () => page.locator('#b-act').click());
  expect(await pageCount(request, moved.bytes)).toBe(3);
  expect(problems).toEqual([]);
});

test('Protect then unlock: the protected copy needs its password; a wrong one is refused and the right one opens it', async ({ page, request }) => {
  const secret = 'correct-horse-7';
  let problems = await open(page, 'pdf_protect');
  await choose(page, [pdf('payroll.pdf', 3)]);
  await page.locator('#f-password').fill(secret);
  await page.locator('#f-confirm').fill(secret);
  await page.locator('#b-act').click();
  await expect(page.locator('#tresult .rhead b')).toHaveText('payroll_protected.pdf', { timeout: 30_000 });
  const locked = await download(page, () => page.locator('#b-dl').click());
  const check = await request.post(`${API}/api/pdf/password-checks`, { headers: AUTH, multipart: { file: { name: 'p.pdf', mimeType: 'application/pdf', buffer: locked.bytes } } });
  expect(await check.json()).toMatchObject({ encrypted: true, password_required: true });
  expect(problems).toEqual([]);

  problems = await open(page, 'pdf_unlock');
  await choose(page, [{ name: 'payroll_protected.pdf', mimeType: 'application/pdf', buffer: locked.bytes }]);
  await expect(page.locator('#status')).toHaveText('Type the password to unlock it', { timeout: 30_000 });
  await page.locator('#f-password').fill('not-it');
  await page.locator('#f-password').press('Enter');
  await expect(page.locator('.pdf-uerr')).toBeVisible({ timeout: 30_000 });
  await page.locator('#f-password').fill(secret);
  await page.locator('#f-password').press('Enter');
  await expect(page.locator('#tresult .rhead b')).toHaveText('payroll_protected_unlocked.pdf', { timeout: 30_000 });
  const open_ = await download(page, () => page.locator('#b-dl').click());
  expect(await pageCount(request, open_.bytes)).toBe(3);
  expect(problems).toEqual([]);
});

test('Compress: the output exists and keeps its pages', async ({ page, request }) => {
  const problems = await open(page, 'pdf_compress');
  await choose(page, [pdf('lease.pdf', 3)]);
  await page.locator('#b-act').click();
  await expect(page.locator('#tresult .rhead b')).toHaveText('lease_compressed.pdf', { timeout: 30_000 });
  const out = await download(page, () => page.locator('#b-dl').click());
  expect(out.bytes.subarray(0, 5).toString()).toBe('%PDF-');
  expect(await pageCount(request, out.bytes)).toBe(3);
  expect(problems).toEqual([]);
});

test('PDF to images: one PNG per page in a ZIP', async ({ page }) => {
  const problems = await open(page, 'pdf_to_images');
  await choose(page, [pdf('slides.pdf', 3)]);
  await page.locator('#b-act').click();
  await expect(page.locator('#tresult .rhead b')).toHaveText('slides_pages.zip', { timeout: 30_000 });
  await expect(page.locator('#tresult .rhead .m')).toContainText('3 pages saved as images');
  const zip = unzip((await download(page, () => page.locator('#b-dl').click())).bytes);
  const names = Object.keys(zip);
  expect(names).toHaveLength(3);
  for (const n of names) expect([...zip[n].subarray(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47]);
  expect(problems).toEqual([]);
});

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

test('Images to PDF: two images become a 2-page PDF', async ({ page, request }) => {
  const problems = await open(page, 'pdf_from_images');
  await choose(page, [{ name: 'a.png', mimeType: 'image/png', buffer: PNG }, { name: 'b.png', mimeType: 'image/png', buffer: PNG }]);
  await expect(page.locator('#tinput .frow')).toHaveCount(2);
  await page.locator('#b-act').click();
  await expect(page.locator('#tresult .rcard')).toBeVisible({ timeout: 30_000 });
  const out = await download(page, () => page.locator('#b-dl').click());
  expect(out.name).toMatch(/\.pdf$/);
  expect(await pageCount(request, out.bytes)).toBe(2);
  expect(problems).toEqual([]);
});

test('Documents to PDF: pasted Markdown with no file becomes a PDF', async ({ page, request }) => {
  const problems = await open(page, 'pdf_from_documents');
  await page.locator('#f-text').fill('# Minutes\n\nThe meeting **started** on time.\n');
  await page.locator('#b-act').click();
  await expect(page.locator('#tresult .rcard')).toBeVisible({ timeout: 30_000 });
  const out = await download(page, () => page.locator('#b-dl').click());
  expect(out.name).toMatch(/\.pdf$/);
  expect(await pageCount(request, out.bytes)).toBeGreaterThanOrEqual(1);
  expect(problems).toEqual([]);
});

test('Odd pages keeps pages 1 and 3 of 4; Restrict permissions makes a copy that opens without a password but is encrypted', async ({ page, request }) => {
  let problems = await open(page, 'pdf_odd_even_pages');
  await choose(page, [pdf('book.pdf', 4)]);
  await page.locator('#b-act').click();
  await expect(page.locator('#tresult .rhead b')).toHaveText('book_odd-pages.pdf', { timeout: 30_000 });
  const odd = await download(page, () => page.locator('#b-dl').click());
  expect(await pageCount(request, odd.bytes)).toBe(2);
  expect(problems).toEqual([]);

  problems = await open(page, 'pdf_restrict_permissions');
  await choose(page, [pdf('terms.pdf', 2)]);
  await page.locator('#f-owner').fill('owner-secret-9');
  await page.locator('#f-ownerConfirm').fill('owner-secret-9');
  await page.locator('#b-act').click();
  await expect(page.locator('#tresult .rhead b')).toHaveText('terms_protected.pdf', { timeout: 30_000 });
  const locked = await download(page, () => page.locator('#b-dl').click());
  const check = await request.post(`${API}/api/pdf/password-checks`, { headers: AUTH, multipart: { file: { name: 'p.pdf', mimeType: 'application/pdf', buffer: locked.bytes } } });
  expect(await check.json()).toMatchObject({ encrypted: true, password_required: false });
  expect(await pageCount(request, locked.bytes)).toBe(2);
  expect(problems).toEqual([]);
});

test('Split every few pages: the parts follow from the page count, and too few parts is said', async ({ page, request }) => {
  const problems = await open(page, 'pdf_split');
  await choose(page, [pdf('report.pdf', 5)]);
  await page.locator('#f-parity').selectOption('Every few pages');
  await page.locator('#f-every').fill('5');
  await expect(page.locator('#status')).toHaveText('This PDF has 5 pages. Use a smaller number to get at least 2 PDFs.');
  await expect(page.locator('#b-act')).toBeDisabled();
  await page.locator('#f-every').fill('2');
  await expect(page.locator('#b-act')).toContainText('Create 3 PDFs');
  await page.locator('#b-act').click();
  await expect(page.locator('#tresult .rhead b')).toHaveText('report_split-pages.zip', { timeout: 30_000 });
  const zip = unzip((await download(page, () => page.locator('#b-dl').click())).bytes);
  expect(Object.keys(zip).sort()).toEqual(['pages-1-2.pdf', 'pages-3-4.pdf', 'pages-5.pdf']);
  expect(await pageCount(request, zip['pages-5.pdf'])).toBe(1);
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  expect(problems).toEqual([]);
});

test('Pages are chosen from a list: even pages go to the API as numbers, and boxes and typing follow each other', async ({ page }) => {
  const bodies = []; page.on('request', r => { if (r.url().includes('/api/pdf/page-rotations')) bodies.push(r.postData() || ''); });
  await open(page, 'pdf_rotate_pages');
  await choose(page, [pdf('scan.pdf', 5)]);
  await page.locator('#pg-way').selectOption('pick');
  await page.locator('[data-pgpick="2"]').check(); await page.locator('[data-pgpick="3"]').check();
  await expect(page.locator('#f-pages')).toHaveValue('2-3');
  await page.locator('#f-pages').fill(''); await page.locator('#f-pages').pressSequentially('1, 5');
  await expect(page.locator('[data-pgpick="5"]')).toBeChecked(); await expect(page.locator('[data-pgpick="2"]')).not.toBeChecked();
  await page.locator('#pg-way').selectOption('even');
  await page.locator('#b-act').click();
  await expect(page.locator('#tresult .rhead .m')).toContainText('2 pages turned', { timeout: 30_000 });
  expect(bodies.at(-1)).toMatch(/"page_ranges":"2, ?4"/);
});

test('Header and footer parts are chosen by name; own text shows words and sends the codes', async ({ page }) => {
  const bodies = []; page.on('request', r => { if (r.method() === 'POST' && r.url().includes('header')) bodies.push(r.postData() || ''); });
  await open(page, 'pdf_header_footer');
  await choose(page, [pdf('report.pdf', 3)]);
  await expect(page.locator('#tfields')).not.toContainText(/\{n\}|\{total\}/);
  await page.locator('#sl-fRight').selectOption('*');
  await page.locator('#own-fRight').fill('Draft ');
  await page.locator('[data-plto="own-fRight"]', { hasText: 'File name' }).click();
  await expect(page.locator('#own-fRight')).toHaveValue('Draft [File name]');
  await expect(page.locator('#f-dateFormat')).toHaveCount(0); // asked only when a date is printed
  await page.locator('[data-plto="own-fRight"]', { hasText: 'Date' }).click();
  await expect(page.locator('#f-dateFormat')).toHaveCount(1);
  await expect(page.locator('#own-fRight')).toBeFocused();
  await page.locator('#b-act').click();
  await expect(page.locator('#tresult .rhead')).toBeVisible({ timeout: 30_000 });
  expect(bodies.at(-1)).toContain('Draft {file}{date}');
});

test('The new pages show while the options change, and the button saves exactly those; a ZIP shows its PDFs; text is read at once', async ({ page, request }) => {
  let runs = 0; page.on('request', r => { if (r.url().endsWith('/api/pdf/watermarks')) runs += 1; });
  const problems = await open(page, 'pdf_watermark');
  await choose(page, [pdf('plan.pdf', 2)]);
  const head = page.locator('#dk .dk-h'), first = page.locator('#dk img').first(), act = page.locator('#b-act');
  await expect(head).toContainText('plan-watermarked.pdf'); await expect(first).toHaveAttribute('alt', 'New page 1');
  await expect(act).toContainText('Save new PDF');
  const was = await first.getAttribute('src');
  await page.locator('#f-text').fill('DRAFT');
  await expect.poll(() => first.getAttribute('src')).not.toBe(was);
  await expect(head).toContainText('plan-watermarked.pdf');
  // Something missing is said where the pages are, and the last pages stay.
  await page.locator('#f-text').fill(''); await expect(head).not.toContainText('plan-watermarked.pdf'); await expect(page.locator('#dk img')).toHaveCount(2);
  await page.locator('#f-text').fill('FINAL'); await expect(head).toContainText('plan-watermarked.pdf');
  const before = runs, out = await download(page, () => act.click());
  expect(out.name).toBe('plan-watermarked.pdf'); expect(runs).toBe(before); expect(await pageCount(request, out.bytes)).toBe(2);
  await expect(page.locator('#tresult .rhead b')).toHaveText('plan-watermarked.pdf');
  // Another option after that: the finished card goes and the new pages are back.
  await page.locator('#f-text').fill('AGAIN'); await expect(head).toContainText('plan-watermarked.pdf'); await expect(page.locator('#tresult .rcard')).toHaveCount(0);
  await open(page, 'pdf_bates');
  await choose(page, [pdf('a.pdf', 2), pdf('b.pdf', 1)]);
  await expect(page.locator('#dk figcaption')).toHaveText(['a-bates.pdf', 'b-bates.pdf']); await expect(act).toContainText('Save ZIP');
  await open(page, 'pdf_text_extract');
  await choose(page, [pdf('words.pdf', 2)]);
  await expect(page.locator('#tresult')).toContainText('Page 2'); await expect(page.locator('#b-copy')).toBeVisible();
  expect(await buttonCount(page)).toBeLessThanOrEqual(3); expect(problems).toEqual([]);
});
