import { goTool } from './go-tool.mjs';
import { expect, test } from '@playwright/test';
import { buttonCount, openApp, rec, serveCatalogue } from './catalogue-real.mjs';

// PDF tools on a stubbed API (plan 2026-12-20-redesign-phase-d3-pdf, Task D3-2): pages open empty, files come from the
// picker, a drop or the intake, the 1.0.190 bounds and messages hold, the multipart requests are 1.0.190's, and Download,
// Show in Finder and Copy hold the real result. Passwords never reach a toast, the status line or a run record.
const TOOLS = [['pdf_merge', 'Merge PDFs'], ['pdf_compress', 'Compress PDF'], ['pdf_protect', 'Protect PDF'], ['pdf_unlock', 'Unlock PDF'],
  ['pdf_rotate_pages', 'Rotate pages'], ['pdf_text_extract', 'Extract PDF text'], ['pdf_metadata_view', 'Inspect PDF'], ['pdf_to_images', 'PDF to images'],
  ['pdf_table_extractor', 'Extract PDF tables'], ['pdf_compare', 'Compare PDFs'], ['pdf_split', 'Split PDF'], ['pdf_delete_pages', 'Delete pages'], ['pdf_reorder_pages', 'Reorder pages'],
  ['pdf_reverse_pages', 'Reverse pages'], ['pdf_delete_blank_pages', 'Delete blank pages'], ['pdf_restrict_permissions', 'Restrict PDF permissions']].map(([id, n]) => rec(id, n, 'PDF & Documents'));
const PDF = { status: 200, headers: { 'content-type': 'application/pdf' }, body: '%PDF-1.7\n1 0 obj<<>>endobj\n%%EOF' };
const ZIP = { status: 200, headers: { 'content-type': 'application/zip', 'x-officekit-page-count': '3' }, body: Buffer.from('PK\u0003\u0004rest-of-zip') };
// Bigger than PDF above: a compressed copy that is no smaller than its original is not offered.
const pdfFile = (name, text = '%PDF-1.4 sample'.padEnd(200)) => ({ name, mimeType: 'application/pdf', buffer: Buffer.from(text) });

async function start(page, { tool, lic = 'active', routes = {}, queue = [], selections = {} } = {}) {
  await page.addInitScript(([lic, queue]) => {
    Object.assign(window, { __lic: lic, __calls: [], __queue: queue });
    const exempt = new Set(['license_state', 'license_status', 'result_copy_text', 'result_save', 'result_reveal']);
    window.__TAURI__ = {
      core: { invoke: async (cmd, args) => {
        window.__calls.push({ command: cmd, args: args === undefined ? null : JSON.parse(JSON.stringify(args)) });
        if (cmd === 'license_state') return window.__lic;
        if (cmd === 'license_status') return { device_slots_used: 1, device_slots_allowed: 3 };
        if (!exempt.has(cmd) && window.__lic !== 'active') throw 'license_required';
        if (cmd === 'result_save') return { state: 'saved', name: args.suggestedName };
        if (cmd === 'file_intake_pending') { const q = window.__queue; window.__queue = []; return q; }
        return null;
      } },
      event: { listen: async () => () => {} },
    };
  }, [lic, queue]);
  await serveCatalogue(page, { tools: TOOLS.filter(t => [].concat(tool).includes(t.id)) });
  const posts = [];
  for (const [path, answer] of Object.entries(routes)) {
    await page.route(`**${path}`, async route => {
      const req = route.request();
      posts.push({ path, body: req.postData() || '' });
      const a = typeof answer === 'function' ? await answer(req.postData() || '', posts.filter(p => p.path === path).length) : answer;
      if (a === 'down') return route.abort();
      return route.fulfill(a);
    });
  }
  for (const [id, files] of Object.entries(selections)) {
    await page.route(`**/api/file-selections/${id}**`, route => {
      const url = new URL(route.request().url());
      if (route.request().method() === 'DELETE') return route.fulfill({ status: 204 });
      if (url.pathname.endsWith('/content')) return route.fulfill({ status: 200, headers: { 'content-type': 'application/pdf' }, body: '%PDF-1.4 from Finder'.padEnd(200) });
      return route.fulfill({ json: { id, displayNames: [], access: 'read', expiresAt: 0, files, offset: 0, hasMore: false } });
    });
  }
  const problems = await openApp(page);
  return { posts, problems };
}
const open = async (page, id) => {
  await goTool(page, id);
  await expect(page.locator('#v-tool')).toBeVisible();
};
const choose = async (page, files) => {
  const fc = page.waitForEvent('filechooser');
  await page.locator('#v-tool [data-tact="choose"]').first().click();
  await (await fc).setFiles(files);
};
const calls = (page, cmd) => page.evaluate(c => window.__calls.filter(x => x.command === c).map(x => x.args), cmd);
const fileNames = page => page.locator('#tinput .frow .fn b').allTextContents();

test('Merge opens empty, takes 2–20 PDFs in the order shown, and Download saves the merged file, then Show in Finder', async ({ page }) => {
  const { posts, problems } = await start(page, { tool: 'pdf_merge', routes: { '/api/pdf/merge': PDF } });
  await open(page, 'pdf_merge');
  await expect(page.locator('#tinput .frow')).toHaveCount(0);
  await expect(page.locator('#b-act')).toBeDisabled();
  await expect(page.locator('#status')).toHaveText('Choose 2 PDFs to begin.');
  await choose(page, [{ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('x') }]);
  await expect(page.locator('#status')).toHaveText('Select non-empty PDF files only.');
  await choose(page, [pdfFile('a.pdf')]);
  await expect(page.locator('#b-act')).toBeDisabled();
  await choose(page, [pdfFile('b.pdf')]);
  expect(await fileNames(page)).toEqual(['a.pdf', 'b.pdf']);
  await page.locator('#tinput [data-pdf-mv="0"][data-d="1"]').click();
  expect(await fileNames(page)).toEqual(['b.pdf', 'a.pdf']);
  await page.locator('#tinput .frow').nth(1).focus();
  await page.keyboard.press('Alt+ArrowUp');
  expect(await fileNames(page)).toEqual(['a.pdf', 'b.pdf']);
  await expect(page.locator('#b-act')).toBeEnabled();
  await page.locator('#b-act').click();
  await expect(page.locator('#tresult .rcard')).toBeVisible({ timeout: 10_000 });
  await expect(page.locator('#tresult .rhead b')).toHaveText('a_merged.pdf');
  expect(await fileNames(page)).toEqual(['a.pdf', 'b.pdf']); // the rows stay readable once it is done
  await expect(page.locator('#tresult .rhead .m')).toContainText('2 PDFs merged into 1 · In the order shown');
  await expect(page.locator('#tresult .rfoot')).not.toContainText('1.4 s');
  const body = posts.find(p => p.path === '/api/pdf/merge').body;
  expect(body.indexOf('filename="a.pdf"')).toBeGreaterThan(-1);
  expect(body.indexOf('filename="a.pdf"')).toBeLessThan(body.indexOf('filename="b.pdf"'));
  await expect(page.locator('#tresult [data-tact="reveal"]')).toHaveCount(0);
  await page.locator('#b-dl').click();
  await expect.poll(() => calls(page, 'result_save')).toHaveLength(1);
  const [saved] = await calls(page, 'result_save');
  expect(saved.suggestedName).toBe('a_merged.pdf');
  expect(Buffer.from(saved.base64Data, 'base64').toString()).toContain('%PDF-1.7');
  // Saved once, said once: the filled button now opens Finder, and a change makes it save again.
  const main = page.locator('#abar .btn.primary:visible');
  await expect(main).toHaveText('Show in Finder');
  await expect(page.locator('#toast')).not.toHaveClass(/on/);
  await expect(page.locator('#tresult [data-tact="reveal"]')).toBeHidden();
  await main.click();
  await expect.poll(() => calls(page, 'result_reveal')).toHaveLength(1);
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  const runs = await page.evaluate(() => window.OfficeKitPdfRuns.list());
  expect(runs[0]).toMatchObject({ tool: 'pdf_merge', state: 'done', output: 'a_merged.pdf' });
  expect(problems).toEqual([]);
});

test('A drop on the page and files from the intake reach the tool; other pages keep their own drops', async ({ page }) => {
  const { posts, problems } = await start(page, { tool: 'pdf_compress', routes: { '/api/pdf/compress': { ...PDF, headers: { ...PDF.headers, 'x-officekit-output-input-ratio': '0.5' } } },
    queue: [{ id: 'sel-finder', intakeSource: 'launcher', intakeTool: 'pdf_compress' }], selections: { 'sel-finder': [{ id: 'f3', name: 'Lease.pdf', size_bytes: 20 }] } });
  await expect(page.locator('#v-tool')).toBeVisible();
  await expect(page.locator('#tinput .frow .fn b')).toHaveText(['Lease.pdf']);
  await page.locator('#b-act').click();
  await expect(page.locator('#tresult .rhead b')).toHaveText('Lease_compressed.pdf', { timeout: 10_000 });
  // The page says it finished, so nothing pops up over it; the bell keeps it.
  await expect(page.locator('#bellbtn .bdot')).toBeVisible();
  await expect(page.locator('.nb, #inote.on')).toHaveCount(0);
  expect(posts.find(p => p.path === '/api/pdf/compress').body).toMatch(/name="preset"\r\n\r\nfast/);
  await page.locator('#tresult [data-tact="again"]').click();
  await expect(page.locator('#tinput .frow')).toHaveCount(0);
  await page.locator('#v-tool [data-drop]').evaluate(z => {
    const dt = new DataTransfer(); dt.items.add(new File(['%PDF-1.4 dropped'], 'dropped.pdf', { type: 'application/pdf' }));
    z.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
  });
  await expect(page.locator('#tinput .frow .fn b')).toHaveText(['dropped.pdf']);
  expect(problems).toEqual([]);
});

test('Back to tool choice: the next tool, and the same one again, still has the file', async ({ page }) => {
  const { problems } = await start(page, { tool: ['pdf_compress', 'pdf_protect'], queue: [{ id: 'sel-finder', intakeSource: 'pick' }], selections: { 'sel-finder': [{ id: 'f3', name: 'Lease.pdf', size_bytes: 20 }] } });
  for (const tool of ['pdf_compress', 'pdf_protect', 'pdf_compress']) {
    await page.locator(`#v-intake [data-ok-pick="${tool}"]`).first().click();
    await expect(page.locator('#tinput .frow .fn b'), tool).toHaveText(['Lease.pdf']);
    await page.locator('#v-tool [data-ok-iback]').click();
    await expect(page.locator('#v-intake')).toBeVisible();
  }
  expect(problems).toEqual([]);
});

test('A job that finishes while you are elsewhere shows one small card under the top bar', async ({ page }) => {
  let done; const wait = new Promise(r => { done = r; });
  await start(page, { tool: 'pdf_compress', routes: { '/api/pdf/compress': async () => { await wait; return { ...PDF, headers: { ...PDF.headers, 'x-officekit-output-input-ratio': '0.5' } }; } },
    queue: [{ id: 'sel-finder', intakeSource: 'launcher', intakeTool: 'pdf_compress' }], selections: { 'sel-finder': [{ id: 'f3', name: 'self-improve-quarterly-report-final.pdf', size_bytes: 20 }] } });
  await expect(page.locator('#tinput .frow')).toHaveCount(1);
  await page.locator('#b-act').click();
  await page.locator('.ni[data-nav="tools"]').click();
  done();
  const note = page.locator('#win .nb');
  await expect(note).toHaveCount(1);
  await expect(note.locator('.nb-tx')).toHaveText('Compress PDF finishedself-improve-quarterly-report-final_compressed.pdf');
  await page.waitForTimeout(600); // it slides in
  const [card, bar] = [await note.boundingBox(), await page.locator('.tbar').boundingBox()];
  expect(card.y).toBeGreaterThanOrEqual(bar.y + bar.height + 8);
  expect(card.x + card.width).toBeLessThanOrEqual(page.viewportSize().width - 12);
  expect(card.height).toBeLessThan(90);
  await expect(page.locator('#inote.on')).toHaveCount(0);
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  await note.locator('.nb-tx').click();
  await expect(page.locator('#tresult')).toContainText('_compressed.pdf');
  await expect(note).toHaveCount(0);
});

test('Protect: the confirm checks block the run; the password goes in the form once and is cleared everywhere after', async ({ page }) => {
  const secret = 'Tr0ub4dor&3-zebra';
  const { posts, problems } = await start(page, { tool: 'pdf_protect', routes: { '/api/pdf/protect': PDF } });
  await open(page, 'pdf_protect');
  await choose(page, [pdfFile('payroll.pdf')]);
  await page.locator('#f-password').fill(secret);
  await page.locator('#f-confirm').fill('different');
  await expect(page.locator('#b-act')).toBeDisabled();
  await expect(page.locator('#status')).toHaveText('Passwords do not match.');
  await page.locator('#f-confirm').fill(secret);
  await page.locator('#b-act').click();
  await expect(page.locator('#tresult .rhead b')).toHaveText('payroll_protected.pdf', { timeout: 10_000 });
  await expect(page.locator('#tresult .rhead .m')).toContainText('PDF protected · Keep the password safe');
  expect(posts[0].body).toContain(`name="password"\r\n\r\n${secret}`);
  for (const id of ['#f-password', '#f-confirm']) await expect(page.locator(id)).toHaveValue('');
  await expect(page.locator('#tfields')).not.toContainText('Matches'); // nothing is said about a password that is gone
  const visible = await page.evaluate(() => [document.querySelector('#status').textContent, document.querySelector('#toastt').textContent, JSON.stringify(window.OfficeKitPdfRuns.list()), document.querySelector('#v-tool').innerHTML]);
  for (const text of visible) expect(text).not.toContain(secret);
  expect(problems).toEqual([]);
});

test('Restrict permissions opens on Restrict only; Protection switches mode with Protect\'s fields, so Both can run', async ({ page }) => {
  const { posts, problems } = await start(page, { tool: 'pdf_restrict_permissions', routes: { '/api/pdf/protect': PDF } });
  await open(page, 'pdf_restrict_permissions');
  await choose(page, [pdfFile('terms.pdf')]);
  await expect(page.locator('#f-mode')).toHaveValue('Restrict only');
  await expect(page.locator('#v-tool [data-ttab]')).toHaveCount(0); // one control for one setting
  await expect(page.locator('#f-password')).toHaveCount(0);
  await page.locator('#f-mode').selectOption('Both');
  await page.locator('#f-passwordBoth').fill('open-secret-1');
  await page.locator('#f-confirmBoth').fill('open-secret-1');
  await page.locator('#f-ownerBoth').fill('owner-secret-2');
  await page.locator('#f-ownerConfirmBoth').fill('owner-secret-2');
  await page.locator('#f-mode').selectOption('Password to open');
  await expect(page.locator('#f-passwordBoth')).toHaveCount(0);
  await page.locator('#f-mode').selectOption('Both');
  await page.locator('#b-act').click();
  await expect(page.locator('#tresult .rhead b')).toHaveText('terms_protected.pdf', { timeout: 10_000 });
  expect(posts[0].body).toContain('name="mode"\r\n\r\nboth');
  expect(posts[0].body).toContain('name="password"\r\n\r\nopen-secret-1');
  expect(posts[0].body).toContain('name="owner_password"\r\n\r\nowner-secret-2');
  for (const id of ['#f-passwordBoth', '#f-ownerBoth']) await expect(page.locator(id)).toHaveValue('');
  expect(problems).toEqual([]);
});

test('Unlock: a wrong password is said under the field and nothing is saved; a PDF with no password has nothing to unlock', async ({ page }) => {
  let check = { encrypted: true, password_required: true };
  const { problems } = await start(page, { tool: 'pdf_unlock', routes: {
    '/api/pdf/password-checks': () => ({ json: check }),
    '/api/pdf/unlock': { status: 422, json: { detail: 'Incorrect password. Please enter the valid password provided by your bank or institution.' } } } });
  await open(page, 'pdf_unlock');
  await choose(page, [pdfFile('statement.pdf')]);
  await expect(page.locator('#status')).toHaveText('Type the password to unlock it');
  await page.locator('#f-password').fill('wrong-one');
  await page.locator('#f-password').press('Enter');
  await expect(page.locator('.pdf-uerr')).toHaveText('That password didn’t open this PDF. Check caps lock and try again.');
  await expect(page.locator('#status')).toHaveText('Nothing was saved');
  // As 1.0.190: the wrong password stays selected so it can be typed over; it never reaches the status or a toast.
  await expect(page.locator('#f-password')).toHaveValue('wrong-one');
  expect(await page.locator('#f-password').evaluate(i => [i.selectionStart, i.selectionEnd, document.activeElement === i])).toEqual([0, 9, true]);
  expect(await page.locator('#toastt').textContent()).not.toContain('wrong-one');
  check = { encrypted: false, password_required: false };
  await page.locator('#tinput .x').click();
  await choose(page, [pdfFile('open.pdf')]);
  await expect(page.locator('#status')).toHaveText('Nothing to unlock');
  await expect(page.locator('#b-act')).toBeHidden();
  await expect(page.locator('#pcx')).toContainText('This PDF already opens without a password');
  expect(problems).toEqual([]);
});

test('Rotate runs the slice: its checks first, then its options and done line', async ({ page }) => {
  const { posts, problems } = await start(page, { tool: 'pdf_rotate_pages', routes: { '/api/pdf/page-rotations': async () => { await new Promise(r => setTimeout(r, 900)); return { ...PDF, headers: { ...PDF.headers, 'x-officekit-affected-pages': '2' } }; } } });
  await open(page, 'pdf_rotate_pages');
  await choose(page, [pdfFile('scan.pdf')]);
  await page.locator('#f-angle').selectOption('90° left');
  await page.locator('#pg-way').selectOption('pick');
  await page.locator('#f-pages').fill('5, 1-3');
  const before = posts.length; // the new pages may have been made for the choices before this one
  await page.locator('#b-act').click();
  await expect(page.locator('#status')).toHaveText('Enter pages such as 1-3, 5. Ranges must be ascending and not overlap.');
  expect(posts).toHaveLength(before);
  await page.locator('#f-pages').fill('1-2');
  await page.locator('#b-act').click();
  await expect(page.locator('#tresult .wk-t')).toHaveText('Rotating…');
  await expect(page.locator('#tresult .rhead b')).toHaveText('scan-rotated.pdf', { timeout: 10_000 });
  await expect(page.locator('#tresult .rhead .m')).toContainText('Pages rotated · 2 pages turned');
  expect(JSON.parse(/name="options"\r\n\r\n(.*)\r\n/.exec(posts.at(-1).body)[1])).toEqual({ angle: 270, page_ranges: '1-2' });
  expect(problems).toEqual([]);
});

test('Extract text: Copy copies the whole text and Download saves the .txt', async ({ page }) => {
  const text = 'Invoice 42\nTotal 10.00\n';
  const { problems } = await start(page, { tool: 'pdf_text_extract', routes: { '/api/pdf/text': { status: 200, headers: { 'content-type': 'text/plain', 'x-officekit-page-count': '2', 'x-officekit-extracted-characters': String(text.length),
    'x-officekit-selected-pages': '1,2', 'x-officekit-missing-text-pages': '2' }, body: text } } });
  await open(page, 'pdf_text_extract');
  await choose(page, [pdfFile('bill.pdf')]); // it reads the file by itself
  await expect(page.locator('#tresult pre.out')).toHaveText(text.trimEnd(), { timeout: 10_000 });
  await expect(page.locator('#tresult .rhead .m')).toContainText('no text to copy on page 2');
  await page.locator('#b-copy').click();
  await expect.poll(() => calls(page, 'result_copy_text')).toEqual([{ text }]);
  await page.locator('#b-dl').click();
  await expect.poll(async () => (await calls(page, 'result_save')).map(a => a.suggestedName)).toEqual(['bill_text.txt']);
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  expect(problems).toEqual([]);
});

test('Inspect shows the real report on each tab, and an API error is the API\'s', async ({ page }) => {
  const report = { pdf_version: '1.7', page_count: 3, encrypted: false, docinfo: [{ label: 'Title', standard: true, present: true, value: 'Real title', truncated: false }, { label: 'CreationDate', standard: true, present: true, value: "D:20260317093000+00'00'", truncated: false }, { label: 'Trapped', standard: true, present: true, value: '/False', truncated: false }, { label: 'Author', standard: true, present: false, value: null, truncated: false }],
    dates: { CreationDate: '2026-03-17T09:30:00+00:00', ModDate: null },
    page_sizes: [{ count: 3, width_pt: 595, height_pt: 842, rotate: 0 }], other_count: 0, xmp: { present: false, entries: [] },
    forms: { fields: 0, signed: false, signature_fields: 0, xfa: false }, annotations: 1, fonts: [{ name: 'Inter', subtype: 'TrueType', embedded: true, subset: true, pages: '1-3' }],
    attachments: [], javascript: false, permissions: null, truncated: false };
  let fail = true;
  const { problems } = await start(page, { tool: 'pdf_metadata_view', routes: { '/api/pdf/inspections': () => (fail ? { status: 422, json: { detail: { code: 'pdf_invalid', message: 'The PDF file is invalid or the requested operation is unsupported.' } } } : { json: report }) } });
  await open(page, 'pdf_metadata_view');
  await choose(page, [pdfFile('report.pdf')]); // it reads the file by itself; the button is for trying again
  await expect(page.locator('#tresult .errline')).toHaveText('The PDF file is invalid or the requested operation is unsupported.', { timeout: 10_000 });
  fail = false;
  await page.locator('#b-act').click();
  await expect(page.locator('#tresult .rbody')).toContainText('Real title', { timeout: 10_000 });
  await expect(page.locator('#tresult .rbody')).toContainText('Created17 March 2026');
  // Reading is not a job: no tick and no "Done", and the note about attached files is only where they are.
  await expect(page.locator('#status')).toHaveText('Read on this Mac. Nothing was changed.');
  await expect(page.locator('#tresult .rhead .ok')).toHaveCount(0);
  await expect(page.locator('#tresult')).not.toContainText('never opens them');
  await page.locator('[data-ttab="Attachments"]').click();
  await expect(page.locator('#tresult')).toContainText('OfficeKit never opens them.');
  await page.locator('[data-ttab="Document"]').click();
  for (const code of ['D:2026', 'CreationDate', 'Trapped', 'XMP']) await expect(page.locator('#tresult')).not.toContainText(code);
  await expect(page.locator('#b-copy')).not.toHaveClass(/primary/);
  await expect(page.locator('#tresult')).not.toContainText('Quarterly report Q3 2026');
  await expect(page.locator('#tresult')).not.toContainText('JavaScript'); // this report has none
  await page.locator('[data-ttab="Fonts"]').click();
  await expect(page.locator('#tresult')).toContainText('TrueType · embedded subset · pages 1-3');
  await page.locator('#b-copy').click();
  await expect.poll(async () => (await calls(page, 'result_copy_text'))[0]?.text || '').toContain('Title: Real title');
  expect(problems).toEqual([]);
});

test('Compare: two scans with no text say so and open on Visual', async ({ page }) => {
  await start(page, { tool: 'pdf_compare', routes: { '/api/pdf/comparisons': { status: 422, json: { detail: { code: 'no_text', message: 'These PDFs have no selectable text to compare. Use the Visual tab instead.' } } } } });
  await open(page, 'pdf_compare');
  await choose(page, [pdfFile('a.pdf'), pdfFile('b.pdf')]);
  await page.locator('#b-act').click();
  await expect(page.locator('#tresult .errline')).toBeVisible({ timeout: 10_000 });
  await expect(page.locator('#tresult .errline')).toHaveText(/no selectable text to compare\. The pages are side by side below\.$/);
  await expect(page.locator('[data-ttab="Visual"]')).toHaveAttribute('aria-selected', 'true');
});

test('Find tables lists the real tables; Copy table and the export use the chosen one', async ({ page }) => {
  const preview = { page_count: 2, tables: [
    { page_number: 1, table_number: 1, row_count: 3, column_count: 2, preview_rows: [['Item', 'Price'], ['Tea', '2'], ['=SUM(1)', '3']] },
    { page_number: 2, table_number: 1, row_count: 2, column_count: 2, preview_rows: [['A', 'B'], ['1', '2']] }] };
  const { posts, problems } = await start(page, { tool: 'pdf_table_extractor', routes: { '/api/pdf/tables': { json: preview },
    '/api/pdf/tables/export': body => (/name="format"\r\n\r\ncsv/.test(body) ? { status: 200, headers: { 'content-type': 'text/csv' }, body: '\ufeffA,B\n1,2\n' }
      : { status: 200, headers: { 'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }, body: Buffer.from('PK\u0003\u0004xlsx') }) } });
  await open(page, 'pdf_table_extractor');
  await choose(page, [pdfFile('prices.pdf')]); // it looks for them by itself
  await expect(page.locator('#pcx [data-pdf-table]')).toHaveCount(2, { timeout: 10_000 });
  await expect(page.locator('#tresult table')).toContainText('Tea');
  await page.locator('#pcx [data-pdf-table="1"]').click();
  await expect(page.locator('#tresult .rhead b')).toContainText('Page 2 · Table 1');
  await page.locator('#b-copy').click();
  await expect.poll(() => calls(page, 'result_copy_text')).toEqual([{ text: 'A\tB\n1\t2' }]);
  expect(posts.filter(p => p.path === '/api/pdf/tables/export').at(-1).body).toMatch(/name="page_number"\r\n\r\n2/);
  await page.locator('#pcx [data-pcfmt="XLSX"]').click();
  await page.locator('#b-dl').click();
  await expect.poll(async () => (await calls(page, 'result_save')).map(a => a.suggestedName), { timeout: 15_000 }).toEqual(['prices_page_02_table_01.xlsx']);
  expect(problems).toEqual([]);
});

test('PDF to images sends format, DPI and quality; an unreachable API says so and nothing is saved', async ({ page }) => {
  let down = true;
  const { posts, problems } = await start(page, { tool: 'pdf_to_images', routes: { '/api/pdf/images': () => (down ? 'down' : ZIP) } });
  await open(page, 'pdf_to_images');
  await choose(page, [pdfFile('deck.pdf')]);
  await page.locator('#f-format').selectOption('JPEG');
  await page.locator('#f-dpi').selectOption('150 DPI');
  await page.locator('#b-act').click();
  await expect(page.locator('#tresult .errline')).toBeVisible({ timeout: 10_000 });
  expect(await calls(page, 'result_save')).toEqual([]);
  down = false;
  await page.locator('#b-act').click();
  await expect(page.locator('#tresult .rhead b')).toHaveText('deck_pages.zip', { timeout: 10_000 });
  await expect(page.locator('#tresult .rhead .m')).toContainText('3 pages saved as images · JPEG · 150 DPI · in one ZIP file');
  const body = posts.at(-1).body;
  expect(body).toMatch(/name="target_format"\r\n\r\njpeg/); expect(body).toMatch(/name="dpi"\r\n\r\n150/); expect(body).toMatch(/name="quality"\r\n\r\n90/);
  expect(problems.filter(p => !/Load failed|network/i.test(p))).toEqual([]);
});

test('A locked Mac can look at a PDF tool but running it asks to activate and sends nothing', async ({ page }) => {
  const { posts, problems } = await start(page, { tool: 'pdf_compress', lic: 'locked', routes: { '/api/pdf/compress': PDF } });
  await open(page, 'pdf_compress');
  await expect(page.locator('#v-tool .freeline')).toContainText('part of the full version');
  await choose(page, [pdfFile('a.pdf')]);
  await page.locator('#b-act').click();
  await expect(page.locator('#v-activate, #sheet.on, .activate')).not.toHaveCount(0);
  expect(posts).toHaveLength(0);
  expect(problems).toEqual([]);
});

test('A locked Mac sends a chosen PDF nowhere: Unlock skips its password check', async ({ page }) => {
  const { posts } = await start(page, { tool: 'pdf_unlock', lic: 'locked', routes: { '/api/pdf/password-checks': { json: { encrypted: true, password_required: true } } } });
  await open(page, 'pdf_unlock');
  await choose(page, [pdfFile('a.pdf')]);
  await expect(page.locator('#tinput .frow')).toHaveCount(1);
  await page.waitForTimeout(300);
  expect(posts).toEqual([]);
});

test('A locked Mac sends a chosen PDF nowhere: the page tools ask to activate before reading pages', async ({ page }) => {
  const { posts } = await start(page, { tool: 'pdf_delete_pages', lic: 'locked', routes: { '/api/pdf/page-thumbnails': { json: {} } } });
  await open(page, 'pdf_delete_pages');
  await page.locator('#v-tool [data-pg="choose"]').click();
  await expect(page.locator('#v-activate')).toBeVisible();
  expect(posts).toEqual([]);
});

// Page management (Task D3-3): one PDF, its real page count and page images 24 at a time, then 1.0.190's delete and
// reorder requests.
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const field = (body, name) => (new RegExp(`name="${name}"\\r\\n\\r\\n(.*)\\r\\n`).exec(body) || [])[1];
const thumbs = count => body => ({ status: 200, contentType: 'application/json',
  body: JSON.stringify({ page_count: count, pages: field(body, 'page_numbers').split(',').map(Number).map(n => ({ page_number: n, width_points: 612, height_points: 792, data_base64: PNG })) }) });
const choosePdf = async (page, files) => {
  const fc = page.waitForEvent('filechooser');
  await page.locator('#v-tool [data-pg="choose"]').click();
  await (await fc).setFiles(files);
};
// The board's pages in the order they stand, as a screen reader hears them.
const boardPages = page => page.locator('#v-tool .pb').evaluate(b => (b.getAttribute('aria-owns') || '').split(' ').map(id => +id.slice(3)));
const tile = (page, n) => page.locator(`#pb-${n}`);
const reads = posts => posts.filter(p => p.path === '/api/pdf/page-thumbnails').map(p => field(p.body, 'page_numbers').split(',').map(Number));
const settled = page => page.waitForFunction(() => document.getAnimations().every(a => a.playState !== 'running'));
async function drag(page, from, to) {
  await settled(page);
  const a = await tile(page, from).boundingBox(), b = await tile(page, to).boundingBox();
  await page.mouse.move(a.x + a.width / 2, a.y + 40); await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2, b.y + 40, { steps: 8 });
}

test('Delete pages: pressing marks real pages, ⇧ marks a run, the new numbers show, and ⌘Z brings them back', async ({ page }) => {
  const { posts, problems } = await start(page, { tool: 'pdf_delete_pages', routes: { '/api/pdf/page-thumbnails': thumbs(30), '/api/pdf/pages/delete': PDF } });
  await open(page, 'pdf_delete_pages');
  await expect(page.locator('#status')).toHaveText('Choose a PDF to see its pages.');
  await page.locator('#v-tool [data-drop]').evaluate(z => {
    const dt = new DataTransfer(); ['a.pdf', 'b.pdf'].forEach(n => dt.items.add(new File(['%PDF-1.4'], n, { type: 'application/pdf' })));
    z.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
  });
  await expect(page.locator('#status')).toHaveText('This task accepts one PDF. Choose a single file.');
  await choosePdf(page, [pdfFile('report.pdf')]);
  await expect(page.locator('#v-tool .pb-head')).toContainText('30 pages');
  await expect(page.locator('#b-act')).toBeDisabled();
  await tile(page, 2).click(); await tile(page, 5).click({ modifiers: ['Shift'] }); await tile(page, 4).click();
  await expect(page.locator('#b-act')).toHaveText('Delete 3 pages');
  await expect(page.locator('#status')).toHaveText('27 pages will stay.');
  await expect(tile(page, 4).locator('.pb-n')).toHaveText('4→2');
  await expect(tile(page, 5)).toHaveAttribute('aria-label', 'Page 5, goes');
  await page.keyboard.press('Meta+z');
  await expect(page.locator('#b-act')).toHaveText('Delete 4 pages');
  await page.keyboard.press('Meta+Shift+z');
  await expect(page.locator('#b-act')).toHaveText('Delete 3 pages');
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  await page.locator('#b-act').click();
  await expect(page.locator('#v-tool .rhead b')).toHaveText('Pages deleted', { timeout: 10_000 });
  await expect(page.locator('#v-tool .rhead .m')).toHaveText('3 pages removed · 27 pages left.');
  await expect(page.locator('#v-tool .pb-strip figcaption').nth(1)).toHaveText('4→2');
  expect(field(posts.find(p => p.path === '/api/pdf/pages/delete').body, 'page_ranges')).toBe('2-3,5');
  await expect(page.locator('#v-tool .rbody')).toContainText('report_pages-removed.pdf');
  await page.locator('#b-act').click();
  await expect.poll(() => calls(page, 'result_save')).toHaveLength(1);
  expect((await calls(page, 'result_save'))[0].suggestedName).toBe('report_pages-removed.pdf');
  await expect(page.locator('#b-act')).toHaveText('Show in Finder');
  await page.locator('#b-act').click();
  await expect.poll(() => calls(page, 'result_reveal')).toHaveLength(1);
  expect((await page.evaluate(() => window.OfficeKitPdfRuns.list()))[0]).toMatchObject({ tool: 'pdf_delete_pages', state: 'done', output: 'report_pages-removed.pdf' });
  await page.locator('#v-tool [data-pg="back"]').click(); // the pages are still marked as they were
  await expect(page.locator('#b-act')).toHaveText('Delete 3 pages');
  expect(problems).toEqual([]);
});

test('Reorder pages: drag one or several, Escape puts them back, turn, take out, undo; the request is the board', async ({ page }) => {
  const { posts, problems } = await start(page, { tool: 'pdf_reorder_pages', routes: { '/api/pdf/page-thumbnails': thumbs(6), '/api/pdf/pages/reorder': PDF } });
  await open(page, 'pdf_reorder_pages');
  await choosePdf(page, [pdfFile('deck.pdf')]);
  await expect.poll(() => boardPages(page)).toEqual([1, 2, 3, 4, 5, 6]);
  await expect(page.locator('#b-act')).toBeDisabled(); // nothing has changed yet
  await drag(page, 1, 3);
  await expect.poll(() => boardPages(page)).toEqual([2, 3, 1, 4, 5, 6]); // the others make room before the drop
  await page.keyboard.press('Escape'); await page.mouse.up();
  await expect.poll(() => boardPages(page)).toEqual([1, 2, 3, 4, 5, 6]);
  await drag(page, 1, 3); await page.mouse.up();
  await expect.poll(() => boardPages(page)).toEqual([2, 3, 1, 4, 5, 6]);
  await expect(tile(page, 1).locator('.pb-n')).toHaveText('1→3');
  await settled(page);
  await tile(page, 5).click(); await tile(page, 6).click({ modifiers: ['Meta'] });
  await expect(page.locator('#v-tool .pb-do')).toContainText('2 selected');
  await drag(page, 6, 2); await page.mouse.up();
  await expect.poll(() => boardPages(page)).toEqual([5, 6, 2, 3, 1, 4]);
  await page.locator('#v-tool [data-pg="right"]').click(); // both that are selected
  await settled(page);
  await tile(page, 3).hover(); await tile(page, 3).locator('[data-pbt="out"]').click();
  await expect.poll(() => boardPages(page)).toEqual([5, 6, 2, 1, 4]);
  await page.locator('#v-tool .pb').press('Meta+z');
  await expect.poll(() => boardPages(page)).toEqual([5, 6, 2, 3, 1, 4]);
  await page.keyboard.press('Meta+Shift+z');
  await expect.poll(() => boardPages(page)).toEqual([5, 6, 2, 1, 4]);
  await expect(page.locator('#status')).toHaveText('5 pages · new order · 2 turned · 1 taken out');
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  await page.locator('#b-act').click();
  await expect(page.locator('#v-tool .rhead b')).toHaveText('New PDF ready', { timeout: 10_000 });
  const sent = posts.find(p => p.path === '/api/pdf/pages/reorder').body;
  expect(['page_order', 'removed', 'rotations'].map(n => field(sent, n))).toEqual(['5-6,2,1,4', '3', '{"5":90,"6":90}']);
  expect(problems).toEqual([]);
});

test('Reorder pages by keyboard: arrows walk, ⌥ arrows move, R turns, ⌫ takes out, and focus stays on the page', async ({ page }) => {
  const { problems } = await start(page, { tool: 'pdf_reorder_pages', routes: { '/api/pdf/page-thumbnails': thumbs(4) } });
  await open(page, 'pdf_reorder_pages');
  await choosePdf(page, [pdfFile('deck.pdf')]);
  await tile(page, 1).focus();
  await page.keyboard.press('ArrowRight'); await expect(tile(page, 2)).toBeFocused();
  await page.keyboard.press('Alt+ArrowRight');
  await expect.poll(() => boardPages(page)).toEqual([1, 3, 2, 4]);
  await expect(tile(page, 2)).toBeFocused();
  await page.keyboard.press('r');
  await expect(tile(page, 2)).toHaveAttribute('aria-label', 'Page 2, becomes page 3, turned right');
  await page.keyboard.press('Backspace');
  await expect.poll(() => boardPages(page)).toEqual([1, 3, 4]);
  await expect(tile(page, 4)).toBeFocused();
  await page.locator('#v-tool [data-pg="rev"]').click();
  await expect.poll(() => boardPages(page)).toEqual([4, 3, 1]);
  await page.locator('#v-tool [data-pg="reset"]').click();
  await expect.poll(() => boardPages(page)).toEqual([1, 2, 3, 4]);
  for (let i = 0; i < 4; i++) { await tile(page, (await boardPages(page))[0]).focus(); await page.keyboard.press('Backspace'); }
  await expect(page.locator('#status')).toHaveText('Keep at least one page.');
  expect(await boardPages(page)).toHaveLength(1);
  expect(problems).toEqual([]);
});

for (const [width, height] of [[960, 700], [1440, 900], [3440, 1440]]) test(`The page board fits ${width} px with 3 pages and with 300, and reads pictures only as they come near`, async ({ page }) => {
  await page.setViewportSize({ width, height });
  let count = 3;
  const { posts, problems } = await start(page, { tool: 'pdf_reorder_pages', routes: { '/api/pdf/page-thumbnails': body => thumbs(count)(body) } });
  await open(page, 'pdf_reorder_pages');
  await choosePdf(page, [pdfFile('three.pdf')]);
  await expect(page.locator('#v-tool .pb-c img')).toHaveCount(3);
  await settled(page);
  const last = await tile(page, 3).boundingBox();
  expect(last.x + last.width).toBeLessThanOrEqual(width);
  expect(last.height).toBeLessThan(height * 0.85);
  count = 300; const before = reads(posts).length;
  const fc = page.waitForEvent('filechooser');
  await page.locator('#v-tool [data-pg="change"]').click();
  await (await fc).setFiles([pdfFile('long.pdf')]);
  await expect.poll(() => boardPages(page).then(p => p.length)).toBe(300);
  await expect(tile(page, 1).locator('img')).toBeVisible();
  await page.waitForTimeout(500);
  const early = reads(posts).slice(before).flat();
  expect(Math.max(...early)).toBeLessThan(150);
  await tile(page, 300).scrollIntoViewIfNeeded();
  await expect(tile(page, 300).locator('img')).toBeVisible();
  expect(await page.evaluate(() => { const s = document.querySelector('#scroll'); return s.scrollWidth <= s.clientWidth + 1; })).toBe(true);
  await page.locator('#v-tool [data-pg="rev"]').click();
  await expect.poll(() => boardPages(page).then(p => p[0])).toBe(300);
  expect(problems).toEqual([]);
});

test('Reverse pages opens the real pages in reverse; a preview error is said and nothing runs', async ({ page }) => {
  let fail = false;
  const { posts } = await start(page, { tool: 'pdf_reverse_pages', routes: { '/api/pdf/page-thumbnails': body => (fail ? { status: 422, contentType: 'application/json', body: JSON.stringify({ detail: 'This PDF is damaged.' }) } : thumbs(3)(body)) } });
  await open(page, 'pdf_reverse_pages');
  await choosePdf(page, [pdfFile('scan.pdf')]);
  await expect.poll(() => boardPages(page)).toEqual([3, 2, 1]);
  await expect(page.locator('#b-act')).toHaveText('Create new PDF');
  await expect(page.locator('#b-act')).toBeEnabled();
  fail = true;
  const fc = page.waitForEvent('filechooser');
  await page.locator('#v-tool [data-pg="change"]').click();
  await (await fc).setFiles([pdfFile('broken.pdf')]);
  await expect(page.locator('#v-tool [role="alert"]')).toContainText('This PDF is damaged.');
  await expect(page.locator('#b-act')).toBeDisabled();
  expect(posts.filter(p => p.path !== '/api/pdf/page-thumbnails')).toEqual([]);
});

test('A file WebKit first sends empty is asked for again, not called unreadable', async ({ page }) => {
  let asked = 0;
  await start(page, { tool: 'pdf_reorder_pages', routes: { '/api/pdf/page-thumbnails': body => (asked++ ? thumbs(3)(body) : { status: 422, contentType: 'application/json', body: '{"detail":"The PDF file is invalid."}' }) } });
  await open(page, 'pdf_reorder_pages');
  await choosePdf(page, [pdfFile('scan.pdf')]);
  await expect.poll(() => boardPages(page)).toEqual([1, 2, 3]);
});

test('Delete blank pages: the found pages come marked on the board, pressing keeps one, and the level asks again', async ({ page }) => {
  const reports = [];
  const { posts, problems } = await start(page, { tool: 'pdf_delete_blank_pages', routes: {
    '/api/pdf/page-thumbnails': thumbs(5),
    '/api/pdf/blank-page-reports': body => { reports.push(JSON.parse(field(body, 'options'))); return { status: 200, contentType: 'application/json', body: JSON.stringify({ page_count: 5, blank_pages: [{ page: 2 }, { page: 4 }] }) }; },
    '/api/pdf/pages/delete': PDF } });
  await open(page, 'pdf_delete_blank_pages');
  await choosePdf(page, [pdfFile('scan.pdf')]);
  await expect(page.locator('#v-tool .pb-line')).toHaveText('2 blank pages found: 2, 4. Press a page to keep it.');
  await expect(page.locator('#b-act')).toHaveText('Delete 2 pages');
  await tile(page, 4).click();
  await expect(page.locator('#b-act')).toHaveText('Delete 1 page');
  await page.locator('#v-tool #pc-blank').selectOption('white');
  await expect.poll(() => reports).toEqual([{ blank: 'near_white' }, { blank: 'white' }]);
  await expect(page.locator('#b-act')).toHaveText('Delete 2 pages');
  await tile(page, 2).click();
  await page.locator('#b-act').click();
  await expect(page.locator('#v-tool .rhead b')).toHaveText('Page deleted', { timeout: 10_000 });
  expect(field(posts.find(p => p.path === '/api/pdf/pages/delete').body, 'page_ranges')).toBe('4');
  expect(problems).toEqual([]);
});

test('Split: pressing pages on the board fills the chosen part, a page is in one part only, and the result lists each PDF', async ({ page }) => {
  const { problems } = await start(page, { tool: 'pdf_split', routes: { '/api/pdf/page-thumbnails': thumbs(6), '/api/pdf/split/groups': { status: 200, headers: { 'content-type': 'application/zip' }, body: 'PK\u0003\u0004zip' } } });
  await open(page, 'pdf_split');
  await choose(page, [pdfFile('book.pdf')]);
  // It starts cut in two, each page saying its part, and the sentence and the button agree.
  await expect(page.locator('#f-g1pages')).toHaveValue('1-3');
  await expect(page.locator('#f-g2pages')).toHaveValue('4-6');
  await expect(tile(page, 6)).toHaveAttribute('aria-label', 'Page 6, in part-2');
  await expect(page.locator('#b-act')).toContainText('Create 2 PDFs');
  await expect(page.locator('#pcx')).toContainText('You get 2 PDFs, together in one ZIP file.');
  await tile(page, 4).click(); await tile(page, 5).click({ modifiers: ['Shift'] });
  await expect(page.locator('#f-g1pages')).toHaveValue('1-5');
  await page.locator('#f-g2name').focus(); // the part being edited is the part being filled
  await expect(page.locator('#sb-to')).toHaveValue('g2');
  await tile(page, 4).click(); await tile(page, 5).click(); await tile(page, 5).click();
  await expect(page.locator('#f-g1pages')).toHaveValue('1-3');
  await expect(page.locator('#f-g2pages')).toHaveValue('4, 6');
  await expect(page.locator('#sb .pb-line')).toContainText('1 page left out so far.');
  await expect(tile(page, 4)).toHaveAttribute('aria-label', 'Page 4, in part-2');
  await page.locator('#b-act').click();
  await expect(page.locator('#tresult .pb-parts .li')).toHaveText([/part-1\.pdf\s*pages 1-3/, /part-2\.pdf\s*pages 4, 6/], { timeout: 10_000 });
  await expect(page.locator('#sb')).toHaveCount(0);
  expect(problems).toEqual([]);
});

test('a wide window shows the chosen PDF’s own first pages, read once; a PDF that can’t be read shows none', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 1000 });
  const read = thumbs(3), answer = body => body.includes('locked.pdf') ? { status: 422, contentType: 'application/json', body: '{"detail":"This PDF needs a password."}' } : read(body);
  const { posts, problems } = await start(page, { tool: 'pdf_compress', routes: { '/api/pdf/page-thumbnails': answer, '/api/pdf/compress': { ...PDF, headers: { ...PDF.headers, 'x-officekit-output-input-ratio': '0.5' } } } });
  await open(page, 'pdf_compress');
  await choose(page, [pdfFile('report.pdf')]);
  await expect(page.locator('#dk img')).toHaveCount(3);
  // The new pages take their place, with what the new file is; Before brings the originals back.
  await expect(page.locator('#dk .dk-h')).toContainText('report_compressed.pdf');
  await expect(page.locator('#dk img').first()).toHaveAttribute('alt', 'New page 1');
  await page.locator('#dk').getByRole('button', { name: 'Before' }).click();
  await expect(page.locator('#dk img').first()).toHaveAttribute('alt', 'Page 1');
  await page.locator('#dk').getByRole('button', { name: 'After' }).click();
  const reads = posts.filter(p => p.path.endsWith('thumbnails')).length;
  expect(reads).toBeLessThanOrEqual(4);
  await page.waitForTimeout(600);
  expect(posts.filter(p => p.path.endsWith('thumbnails')).length).toBe(reads);
  await page.locator('#b-act').click();
  await expect(page.locator('#tresult .rcard')).toBeVisible({ timeout: 10_000 });
  await expect(page.locator('#dk')).toHaveCount(0); // the result takes its place
  await page.locator('#tresult [data-tact="again"]').click();
  await choose(page, [pdfFile('locked.pdf', '%PDF-1.4 locked')]);
  await expect(page.locator('#tinput .frow')).toHaveCount(1);
  await expect(page.locator('#b-act')).toBeEnabled();
  expect(problems).toEqual([]);
});

test('a result that needs the room lands on its own edge: nothing of the card above it shows', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 520 });
  await start(page, { tool: 'pdf_merge', routes: { '/api/pdf/merge': PDF } });
  await open(page, 'pdf_merge');
  await choose(page, ['a.pdf', 'b.pdf', 'c.pdf', 'd.pdf'].map(n => pdfFile(n)));
  await page.locator('#b-act').click();
  await expect(page.locator('#v-tool .rcard')).toBeVisible({ timeout: 10_000 });
  await expect.poll(() => page.evaluate(() => { const c = document.querySelector('#v-tool .rcard').getBoundingClientRect(), s = document.querySelector('#scroll').getBoundingClientRect(); return Math.round(c.top - s.top); })).toBe(12);
});
