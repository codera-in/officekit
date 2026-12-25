import { goTool } from './go-tool.mjs';
import { expect, test } from '@playwright/test';
import { buttonCount, openApp, rec, serveCatalogue } from './catalogue-real.mjs';

// Bank Statement Extractor on a stubbed API (plan 2026-12-20-redesign-phase-d3b-editor-statements, Task D3b-2): the page
// opens empty, a chosen or dropped statement goes to /api/extract/statement with 1.0.190's form, the answer fills the
// banner, excluded rows and table, Review & correct re-reads and rechecks, and Copy and Download hold the real table.
const TOOL = rec('bank_statement', 'Bank Statement Extractor', 'Finance & Documents');
const DATA = {
  transactions: [
    { id: 1, date: '01/11/2026', description: 'Opening balance', debit: null, credit: null, balance: 100, status: 'baseline', raw: ['01/11/2026', 'Opening balance', '', '', '100.00'] },
    { id: 2, date: '03/11/2026', description: 'Card payment TESCO', debit: 23.1, credit: null, balance: 76.9, status: 'ok', raw: ['03/11/2026', 'Card payment TESCO', '23.10', '', '76.90'] },
    { id: 3, date: '04/11/2026', description: 'A very long description '.repeat(5), debit: null, credit: 10, balance: 90, status: 'reconciliation_warning', raw: ['04/11/2026', 'x', '', '10.00', '90.00'] },
  ],
  reconciliation: { status: 'discrepancy', checked_rows: 2, unverified_rows: 0, discrepancies_count: 1 },
  headers: ['Date', 'Details', 'Paid out', 'Paid in', 'Balance'],
  column_mapping: { date: 0, desc: 1, debit: 2, credit: 3, balance: 4 },
  raw_rows: [['Date', 'Details', 'Paid out', 'Paid in', 'Balance'], ['01/11/2026', 'Opening balance', '', '', '100.00'], ['03/11/2026', 'Card payment TESCO', '23.10', '', '76.90'], ['04/11/2026', 'x', '', '10.00', '90.00'], ['12/11/2026 13/11/2026', 'Cafe Nero', '3.00', '', '87.00']],
  excluded_rows: [{ reason: 'multiple_dates', row_index: 4 }],
};
const statement = (name = 'Statement-Nov.pdf') => ({ name, mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 statement') });

async function start(page, { lic = 'active', extract = { json: DATA }, routes = {} } = {}) {
  await page.addInitScript(lic => {
    Object.assign(window, { __lic: lic, __calls: [], __blobs: [] });
    // WebKit leaves file parts out of a routed request's body; the page's own form parts are read here instead.
    const append = FormData.prototype.append;
    FormData.prototype.append = function (k, v, ...rest) { if (v instanceof Blob) v.text().then(text => window.__blobs.push({ k, name: v.name, text })); return append.call(this, k, v, ...rest); };
    const exempt = new Set(['license_state', 'license_status', 'result_copy_text', 'result_save', 'result_reveal']);
    window.__TAURI__ = {
      core: { invoke: async (cmd, args) => {
        window.__calls.push({ command: cmd, args: args === undefined ? null : JSON.parse(JSON.stringify(args)) });
        if (cmd === 'license_state') return window.__lic;
        if (cmd === 'license_status') return { device_slots_used: 1, device_slots_allowed: 3 };
        if (!exempt.has(cmd) && window.__lic !== 'active') throw 'license_required';
        if (cmd === 'result_save') return { state: 'saved', name: args.suggestedName };
        if (cmd === 'file_intake_pending') return [];
        return null;
      } },
      event: { listen: async () => () => {} },
    };
  }, lic);
  await serveCatalogue(page, { tools: [TOOL] });
  const posts = [];
  const all = { '/api/extract/statement': extract, ...routes };
  for (const [path, answer] of Object.entries(all)) {
    await page.route(`**${path}`, async route => {
      const req = route.request(), body = req.postDataBuffer() ? req.postDataBuffer().toString('latin1') : '';
      posts.push({ path, body, type: req.headers()['content-type'] || '' });
      const a = typeof answer === 'function' ? await answer(body, posts.filter(p => p.path === path).length) : answer;
      if (a === 'down') return route.abort();
      return route.fulfill(a);
    });
  }
  const problems = await openApp(page);
  await goTool(page, 'bank_statement');
  await expect(page.locator('#v-tool')).toBeVisible();
  return { posts, problems };
}
const choose = async (page, file = statement()) => {
  const fc = page.waitForEvent('filechooser');
  await page.locator('#v-tool [data-mfpick="file"]').click();
  await (await fc).setFiles(file);
};
const field = (body, name) => (new RegExp(`name="${name}"\\r\\n\\r\\n([^\\r]*)`).exec(body) || [])[1];
const calls = (page, cmd) => page.evaluate(c => window.__calls.filter(x => x.command === c).map(x => x.args), cmd);

test('opens empty, extracts a chosen statement with 1.0.190\'s form, and shows the banner, excluded rows and table', async ({ page }) => {
  let release;
  const { posts, problems } = await start(page, { extract: async () => { await new Promise(r => { release = r; }); return { json: DATA }; } });
  await expect(page.locator('#v-tool')).not.toContainText('Statement-Nov-2026');
  await expect(page.locator('#v-tool .mf-demo')).toHaveCount(0);
  await expect(page.locator('#v-tool table')).toHaveCount(0);
  await page.locator('#v-tool select[data-mff="number_locale"]').selectOption('Germany · 1.234,56');
  await page.locator('#v-tool select[data-mff="date_order"]').selectOption('Day / Month / Year');
  await choose(page);
  await expect(page.locator('#v-tool .wk-t')).toHaveText('Reading Statement-Nov.pdf');
  await expect(page.locator('#v-tool')).toContainText('Finding the rows and checking the balances');
  release();
  await expect(page.locator('#v-tool .rhead b')).toHaveText('3 transactions · some balances do not add up');
  expect(field(posts[0].body, 'number_locale')).toBe('de-DE');
  expect(field(posts[0].body, 'date_order')).toBe('DMY');
  expect(posts[0].body).toContain('filename="Statement-Nov.pdf"');
  expect(posts[0].body).not.toContain('column_mapping');
  await expect(page.locator('#v-tool .rnote').filter({ hasText: '1 row does not add up' })).toContainText('It is marked below; compare it with your statement.');
  await expect(page.locator('#v-tool .rnote').filter({ hasText: 'left out' })).toContainText('1 source row was left out of the transaction list because the Date cell contains multiple dates.');
  await page.locator('#v-tool summary', { hasText: 'Review excluded rows' }).click();
  await expect(page.locator('#v-tool')).toContainText('Dates: 12/11/2026 13/11/2026 · Description: Cafe Nero');
  const rows = page.locator('#v-tool table tbody tr');
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(0)).toContainText('Starting balance');
  await expect(rows.nth(1)).toContainText('23.10');
  await expect(rows.nth(2)).toHaveClass(/mf-badrow/);
  await expect(rows.nth(2).locator('.stx-more')).toHaveText('Show full description');
  await expect(page.locator('#abar .btn:visible')).toHaveText(['Review & correct', 'Copy', 'Download']);
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  expect(problems).toEqual([]);
});

test('Copy gives 1.0.190\'s snapshot text and Download saves the chosen format from its export route', async ({ page }) => {
  const xlsx = { status: 200, headers: { 'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }, body: Buffer.from('PK xlsx') };
  const { posts } = await start(page, { routes: { '/api/export/excel': xlsx, '/api/export/csv': { status: 200, headers: { 'content-type': 'text/csv' }, body: 'Date\n' } } });
  await choose(page);
  await expect(page.locator('#v-tool .rhead b')).toContainText('3 transactions');
  await page.locator('#abar .btn', { hasText: 'Copy' }).click();
  await expect(page.locator('#status')).toContainText('Copied to clipboard.');
  const [copied] = await calls(page, 'result_copy_text');
  expect(copied.text.split('\n').slice(0, 7)).toEqual(['Bank statement extraction', '', 'Inputs', 'Reconciliation status: discrepancy', '', 'Results', 'Transactions']);
  expect(copied.text).toContain('Card payment TESCO');
  await page.locator('#abar .btn', { hasText: 'Download' }).click();
  await expect(page.locator('#sheet [data-stfmt]')).toHaveText(['Excel', 'CSVOpens in Numbers, Excel and most accounting apps', 'Excel 97–2004', 'Text with tabs', 'JSON']);
  await expect(page.locator('#sheet [data-stfmt="xlsx"]')).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('#stx-name')).toHaveText('Statement-Nov transactions.xlsx');
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  await page.locator('#sheet [data-stfmt="xlsx"]').click();
  await page.locator('#stx-dl').click();
  await expect(page.locator('#status')).toContainText('Saved Statement-Nov transactions.xlsx.');
  const ex = posts.find(p => p.path === '/api/export/excel');
  expect(ex.type).toContain('application/json');
  expect(JSON.parse(ex.body).transactions).toHaveLength(3);
  const [saved] = await calls(page, 'result_save');
  expect(saved.suggestedName).toBe('Statement-Nov transactions.xlsx');
  await page.locator('#abar .btn', { hasText: 'Download' }).click();
  await page.locator('#sheet summary', { hasText: 'Other formats' }).click();
  await page.locator('#sheet [data-stfmt="json"]').click();
  await expect(page.locator('#stx-name')).toHaveText('Statement-Nov transactions.json');
  await page.locator('#stx-dl').click();
  await expect(page.locator('#status')).toContainText('Saved Statement-Nov transactions.json.');
  const json = (await calls(page, 'result_save'))[1];
  expect(JSON.parse(Buffer.from(json.base64Data, 'base64').toString())[1].description).toBe('Card payment TESCO');
});

test('1.0.190\'s input errors, a server error and the API down show on the page; nothing else is shown', async ({ page }) => {
  const answers = [{ status: 415, json: { detail: 'Unsupported file type.' } }, { status: 422, json: { detail: 'The PDF could not be read. If it is password-protected, unlock it first.' } },
    { status: 413, json: { detail: 'Too large' } }, { status: 422, json: { detail: 'No extractable text or tables found in document.' } }, { status: 500, json: { detail: 'Parser exploded' } }, 'down'];
  const { problems } = await start(page, { extract: (_, n) => answers[n - 1] });
  const err = page.locator('#v-tool .errline');
  await choose(page, statement('a.doc'));
  await expect(err).toHaveText('This file type is not supported. Choose a PDF, image, CSV, or TSV statement.');
  await expect(page.locator('#v-tool [data-mfpick="file"]')).toHaveText('Choose another statement…');
  await choose(page, statement('locked.pdf'));
  await expect(err).toHaveText('Couldn’t read locked.pdf. Choose a readable PDF. If it is password-protected, unlock it first.');
  await choose(page, statement('huge.pdf'));
  await expect(err).toHaveText('huge.pdf is larger than OfficeKit’s 64 MB limit. Choose a smaller file.');
  await choose(page, statement('blank.pdf'));
  await expect(err).toHaveText('Couldn’t find transaction rows in blank.pdf. Choose a statement with readable rows.');
  await expect(err.locator('.ok-rb')).toHaveCount(0);
  await expect(page.locator('#sheet.on')).toHaveCount(0);
  await choose(page, statement('odd.pdf'));
  await expect(err).toContainText('Parser exploded');
  await expect(err.locator('.ok-rb')).toHaveText('Report bug');
  await expect(page.locator('#sheet.on h2')).toHaveText('This operation didn’t finish');
  await page.locator('#sheet.on [data-act="close"]').click();
  await choose(page, statement('down.pdf'));
  await expect(err).toContainText('OfficeKit’s local service didn’t answer. Try again.');
  await expect(page.locator('#sheet.on h2')).toHaveText('This operation didn’t finish');
  await expect(page.locator('#v-tool table')).toHaveCount(0);
  expect(problems).toEqual([]);
});

// 1.0.190 opened "This operation didn't finish" (showAppleCrashReport) when an extraction or an export failed for a
// reason other than the file: the summary is the error, Copy diagnostic details copies its report, Report bug prefills
// Help & feedback.
test('a failed extraction or export opens "This operation didn’t finish" with real details, Copy and Report bug', async ({ page }) => {
  const { problems } = await start(page, { extract: (_, n) => n === 1 ? { status: 500, json: { detail: 'Parser exploded' } } : { json: DATA },
    routes: { '/api/export/csv': { status: 500, json: { detail: 'Export engine stopped' } } } });
  await choose(page, statement('odd.pdf'));
  const dlg = page.locator('#sheet.on');
  await expect(dlg.locator('h2')).toHaveText('This operation didn’t finish');
  await expect(dlg.locator('.ok-errsum')).toContainText('Parser exploded');
  await expect(dlg).not.toContainText('Compress PDF');
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  await dlg.locator('[data-ok-copydiag]').click();
  await expect(dlg.locator('#ok-cmsg')).toHaveText('Copied to clipboard. No report was sent.');
  const [copied] = await calls(page, 'result_copy_text');
  expect(copied.text).toBe('OfficeKit diagnostic report\nError: Parser exploded\nTechnical details:\nNo raw stack trace captured.');
  await dlg.locator('[data-ok-bug]').click();
  await expect(page.locator('#sheet.on h2')).toHaveText('Help & feedback');
  await expect(page.locator('#fb-title')).toHaveValue('This operation didn’t finish');
  await expect(page.locator('#fb-desc')).toHaveValue(/Parser exploded/);
  await page.locator('#sheet.on [data-act="close"]').first().click();
  await choose(page, statement('good.pdf'));
  await expect(page.locator('#v-tool .rhead b')).toContainText('3 transactions');
  await page.locator('#abar .btn', { hasText: 'Download' }).click();
  await page.locator('#sheet [data-stfmt="csv"]').click();
  await page.locator('#stx-dl').click();
  await expect(page.locator('#sheet.on h2')).toHaveText('This operation didn’t finish');
  await expect(page.locator('#sheet.on .ok-errsum')).toContainText('Export engine stopped');
  expect(problems).toEqual([]);
});

test('locked: choosing a statement asks to activate and sends nothing', async ({ page }) => {
  const { posts } = await start(page, { lic: 'locked' });
  await expect(page.locator('#v-tool .freeline')).toContainText('part of the full version');
  await page.locator('#v-tool [data-mfpick="file"]').click();
  await expect(page.locator('#v-activate, #sheet.on, .activate')).not.toHaveCount(0);
  expect(posts).toHaveLength(0);
});

test('a drop on the zone extracts; Choose another statement empties the page', async ({ page }) => {
  const { posts } = await start(page);
  await page.locator('#v-tool [data-drop]').evaluate(z => {
    const dt = new DataTransfer(); dt.items.add(new File(['a,b'], 'dropped.csv', { type: 'text/csv' }));
    z.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
  });
  await expect(page.locator('#v-tool .rhead b')).toContainText('3 transactions');
  expect(posts[0].body).toContain('filename="dropped.csv"');
  await page.locator('#v-tool [data-mfpick="again"]').click();
  await expect(page.locator('#v-tool table')).toHaveCount(0);
  await expect(page.locator('#v-tool [data-mfpick="file"]')).toHaveText('Choose statement file…');
});

test('Review & correct: corrections are rechecked as 1.0.190\'s CSV, and a column re-read sends the mapping', async ({ page }) => {
  const corrected = { ...DATA, transactions: DATA.transactions.slice(0, 2), excluded_rows: [], reconciliation: { status: 'verified', checked_rows: 1, unverified_rows: 0, discrepancies_count: 0 } };
  const remapped = { ...DATA, column_mapping: { date: 0, desc: 1, debit: 2, credit: 3 } };
  const { posts } = await start(page, { extract: (body, n) => n === 1 ? { json: DATA } : body.includes('column_mapping') ? { json: n === 3 ? { ...DATA } : remapped } : { json: corrected } });
  await choose(page);
  await expect(page.locator('#v-tool .rhead b')).toContainText('3 transactions');
  await page.locator('#abar .btn', { hasText: 'Review & correct' }).click();
  await expect(page.locator('#sheet h2')).toHaveText('Correct extracted transactions');
  await expect(page.locator('#stc-unres')).toHaveText('1 source row still unresolved');
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  // Both a debit and a credit: 1.0.190's message, nothing sent.
  await page.locator('#stc-1-credit').fill('5');
  await page.locator('#stc-apply').click();
  await expect(page.locator('#stc-msg')).toHaveText('Enter a debit or a credit for a transaction, not both.');
  expect(posts).toHaveLength(1);
  await page.locator('#stc-1-credit').fill('');
  await page.locator('[data-stcrm="2"]').click();
  await page.locator('[data-stcnot="4"]').click();
  await expect(page.locator('#stc-unres')).toHaveText('0 source rows still unresolved');
  await page.locator('#stc-apply').click();
  await expect(page.locator('#v-tool .rhead b')).toHaveText('2 transactions · the balances add up');
  await expect(page.locator('#v-tool')).toContainText('Corrections applied. Review the recalculated balance checks below.');
  expect(posts[1].body).toContain('filename="statement-corrections.csv"');
  const sent = await page.evaluate(() => window.__blobs.find(b => b.name === 'statement-corrections.csv').text);
  expect(sent).toBe('Date,Description,Debit,Credit,Balance\r\n01/11/2026,Opening balance,,,100\r\n03/11/2026,Card payment TESCO,23.1,,76.9\r\n');
  // Column re-read: a mismatched answer stays in the sheet; a matching one updates the page.
  await page.locator('#abar .btn', { hasText: 'Review & correct' }).click();
  await page.locator('#stc-map summary').click();
  await expect(page.locator('#stc-map-date option')).toHaveText(['1. Date', '2. Details', '3. Paid out', '4. Paid in', '5. Balance']);
  await page.locator('#stc-map-balance').selectOption('');
  await page.locator('#stc-reread').click();
  await expect(page.locator('#stc-mapmsg')).toHaveText('The statement service returned a different column mapping.');
  expect(JSON.parse(field(posts[2].body, 'column_mapping'))).toEqual({ date: 0, desc: 1, debit: 2, credit: 3, amount: null, balance: null });
  await page.locator('#stc-reread').click();
  await expect(page.locator('#v-tool')).toContainText('Column mapping updated. Review the recalculated rows before exporting.');
  await expect(page.locator('#sheet')).not.toHaveClass(/on/);
});
