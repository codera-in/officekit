import { readFile } from 'node:fs/promises';
import { inflateRawSync } from 'node:zlib';
import { expect } from '@playwright/test';
import { goTool } from './go-tool.mjs';
import { openApp, rec, serveCatalogue } from './catalogue-real.mjs';

// What the PDF parity spec shares: the shipped page on the real local API, PDFs made here, and readers for what is saved.
export const API = `http://127.0.0.1:${process.env.OFFICEKIT_UI_TEST_API_PORT || '19873'}`;
export const AUTH = { authorization: `Bearer ${process.env.OFFICEKIT_UI_TEST_TOKEN}` };

// A PDF whose pages hold the given lines of text (one array of lines per page); `stream` replaces a page's content.
export function textPdf(pages, { stream } = {}) {
  const font = 3 + pages.length * 2;
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>', `<< /Type /Pages /Kids [${pages.map((_, i) => `${3 + i * 2} 0 R`).join(' ')}] /Count ${pages.length} >>`];
  pages.forEach((lines, i) => {
    const text = stream || lines.map((t, n) => `BT /F1 12 Tf 1 0 0 1 40 ${740 - n * 18} Tm (${t}) Tj ET`).join('\n');
    objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 450 780] /Resources << /Font << /F1 ${font} 0 R >> >> /Contents ${4 + i * 2} 0 R >>`, `<< /Length ${text.length} >>\nstream\n${text}\nendstream`);
  });
  objs.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  let out = '%PDF-1.4\n'; const at = [];
  objs.forEach((o, i) => { at.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${at.map(n => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}
// One page with a ruled 3×3 table; one cell starts with "=" and one has leading zeros.
export function gridPdf() {
  const lines = ['0.6 w', '50 630 m 400 630 l S', '50 660 m 400 660 l S', '50 690 m 400 690 l S', '50 720 m 400 720 l S', '50 630 m 50 720 l S', '170 630 m 170 720 l S', '290 630 m 290 720 l S', '400 630 m 400 720 l S'];
  for (const [x, y, value] of [[60, 702, 'Reference'], [180, 702, 'Description'], [300, 702, 'Amount'], [60, 672, '000042'], [180, 672, 'Tea'], [300, 672, '12.50'], [60, 642, 'A-07'], [180, 642, '=1+1'], [300, 642, '2.00']]) lines.push(`BT /F1 10 Tf 1 0 0 1 ${x} ${y} Tm (${value}) Tj ET`);
  return textPdf([[]], { stream: lines.join('\n') });
}
export const fixture = name => readFile(new URL(`../tests/fixtures/${name}`, import.meta.url));
export const pdf = (name, buffer) => ({ name, mimeType: 'application/pdf', buffer });

export async function open(page, id) {
  await serveCatalogue(page, { tools: [rec(id, id, 'PDF & Documents'), rec('pdf_protect', 'Protect PDF', 'PDF & Documents')] });
  const problems = await openApp(page);
  await goTool(page, id);
  await expect(page.locator('#v-tool')).toBeVisible();
  return problems;
}
export async function choose(page, files) {
  const fc = page.waitForEvent('filechooser');
  await page.locator('#v-tool :is([data-tact="choose"],[data-pg="choose"])').first().click();
  await (await fc).setFiles(files);
}
export async function download(page, click) {
  const d = page.waitForEvent('download'); await click(); const got = await d;
  return { name: got.suggestedFilename(), bytes: await readFile(await got.path()) };
}
// The page count of a PDF, read by the API.
export async function pageCount(request, bytes) {
  const r = await request.post(`${API}/api/pdf/page-thumbnails`, { headers: AUTH, multipart: { file: { name: 'out.pdf', mimeType: 'application/pdf', buffer: bytes }, page_numbers: '1' } });
  expect(r.status()).toBe(200);
  return (await r.json()).page_count;
}
// The entries of a ZIP (stored or deflated), from its central directory.
export function unzip(buf) {
  const end = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06])), out = {};
  let at = buf.readUInt32LE(end + 16);
  for (let n = buf.readUInt16LE(end + 10); n > 0; n--) {
    const method = buf.readUInt16LE(at + 10), size = buf.readUInt32LE(at + 20), nameLen = buf.readUInt16LE(at + 28), local = buf.readUInt32LE(at + 42);
    const name = buf.subarray(at + 46, at + 46 + nameLen).toString(), from = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28), data = buf.subarray(from, from + size);
    out[name] = method === 8 ? inflateRawSync(data) : data;
    at += 46 + nameLen + buf.readUInt16LE(at + 30) + buf.readUInt16LE(at + 32);
  }
  return out;
}
