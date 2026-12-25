import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import * as audio from './audio-shell.mjs';
import { buttonCount } from './catalogue-real.mjs';
import { copied, open as openData, saved, startReal } from './developer-parity.mjs';
import * as images from './images-parity-kit.mjs';
import { API, AUTH, choose, fixture, open, pdf, textPdf } from './pdf-parity-kit.mjs';

// The gaps recorded for PDF, files and data while the 1.0.190 specs were migrated (docs/parity/test-migration/
// node-pdf-files-data.md, browser-calculators-data-files.md and browser-pdf-images-screenshots.md, "Gaps"), closed:
// the shipped page on the real local API, with one answer replaced where a failure is needed.
test.setTimeout(90_000);
const few = async page => expect(await buttonCount(page)).toBeLessThanOrEqual(3);
const answer = (page, path, status, detail) => page.route(`**${path}`, route => route.fulfill({ status, json: { detail } }));

test('a PDF tool that fails: a failure of the app offers Report bug, a file the app refuses does not', async ({ page }) => {
  const problems = await open(page, 'pdf_text_extract');
  await choose(page, pdf('notes.pdf', textPdf([['One']])));
  await answer(page, '/api/pdf/text', 500, 'PDF processing failed.');
  await page.locator('#b-act').click();
  const line = page.locator('#tresult .errline');
  await expect(line).toContainText('PDF processing failed.', { timeout: 30_000 });
  await expect(line).toHaveAttribute('role', 'alert');
  await expect(line.locator('a.ok-rb')).toHaveText('Report bug');
  await few(page);
  // The link opens Help & feedback with what failed.
  await line.locator('a.ok-rb').click();
  await expect(page.locator('#sheet.on')).toContainText('PDF processing failed.');
  await page.keyboard.press('Escape');
  await expect(page.locator('#sheet.on')).toHaveCount(0);

  await page.unroute('**/api/pdf/text');
  await answer(page, '/api/pdf/text', 422, 'The PDF could not be read. Choose another PDF.');
  await page.locator('#b-act').click();
  await expect(line).toContainText('The PDF could not be read. Choose another PDF.', { timeout: 30_000 });
  await expect(line).toHaveAttribute('role', 'status');
  await expect(page.locator('#v-tool .ok-rb')).toHaveCount(0);
  expect(problems).toEqual([]);
});

test('Delete pages that fails: a failure of the app opens the popup with Report bug, a refused file stays a line', async ({ page }) => {
  const problems = await open(page, 'pdf_delete_pages');
  await choose(page, pdf('two.pdf', textPdf([['One'], ['Two']])));
  await page.locator('#pb-1').click();
  await expect(page.locator('#b-act')).toHaveText('Delete 1 page');
  await answer(page, '/api/pdf/pages/delete', 422, 'The PDF could not be read. Choose another PDF.');
  await page.locator('#b-act').click();
  await expect(page.locator('#status')).toHaveText('The PDF could not be read. Choose another PDF.');
  await expect(page.locator('#sheet.on')).toHaveCount(0);

  await page.unroute('**/api/pdf/pages/delete');
  await answer(page, '/api/pdf/pages/delete', 500, 'PDF processing failed.');
  await page.locator('#b-act').click();
  const sheet = page.locator('#sheet.on');
  await expect(sheet.locator('[data-ok-operr]')).toHaveText('This operation didn’t finish');
  await expect(sheet).toContainText('PDF processing failed.');
  await expect(sheet.locator('[data-ok-bug]')).toHaveText('Report bug');
  await few(page);
  expect(problems).toEqual([]);
});

test('a password too long for a PDF is said under its box in bytes while it is typed, the run waits, and it is no bug to report', async ({ page }) => {
  const sent = []; page.on('request', r => { if (/\/api\/pdf\/(protect|unlock)$/.test(r.url())) sent.push(r.url()); });
  const problems = await open(page, 'pdf_protect');
  await choose(page, pdf('source.pdf', await fixture('pdf-protect-source.pdf')));
  const run = page.locator('#b-act'), line = page.locator('#tfields .pdf-plen');
  // 64 letters, well under 127 characters: 128 bytes.
  await page.locator('#f-password').fill('é'.repeat(64));
  await page.locator('#f-confirm').fill('é'.repeat(64));
  await expect(line).toHaveText('That password is too long for a PDF (127 bytes at most; this one is 128).');
  await expect(line).toHaveAttribute('role', 'status');
  await expect(run).toBeDisabled();
  await expect(page.locator('#status')).toHaveText('That password is too long for a PDF (127 bytes at most; this one is 128).');
  await expect(page.locator('#v-tool')).not.toContainText('127 characters');
  await expect(page.locator('#v-tool .ok-rb')).toHaveCount(0);
  await page.locator('#f-confirm').press('Enter');
  expect(sent).toEqual([]);
  await few(page);
  // One letter fewer fits: the line goes and the run may start.
  await page.locator('#f-password').fill('é'.repeat(63));
  await page.locator('#f-confirm').fill('é'.repeat(63));
  await expect(line).toHaveCount(0);
  await expect(run).toBeEnabled();

  // The owner password of Restrict only has the same limit.
  await page.locator('#f-mode').selectOption('Restrict only');
  await page.locator('#f-owner').fill('😀'.repeat(32));
  await page.locator('#f-ownerConfirm').fill('😀'.repeat(32));
  await expect(line).toHaveText('That password is too long for a PDF (127 bytes at most; this one is 128).');
  await expect(run).toBeDisabled();
  expect(sent).toEqual([]);
  expect(problems).toEqual([]);
});

test('Unlock says a password too long for a PDF only once it is, and waits', async ({ page, request }) => {
  const made = await request.post(`${API}/api/pdf/protect`, { headers: AUTH, multipart: { file: pdf('contract.pdf', await fixture('pdf-protect-source.pdf')), password: 'correct horse' } });
  expect(made.status()).toBe(200);
  const sent = []; page.on('request', r => { if (r.url().endsWith('/api/pdf/unlock')) sent.push(r.url()); });
  const problems = await open(page, 'pdf_unlock');
  await choose(page, pdf('contract.pdf', Buffer.from(await made.body())));
  await expect(page.locator('#pcx')).toContainText('password protected', { timeout: 30_000 });
  const password = page.locator('#f-password'), line = page.locator('#tfields .pdf-plen');
  await password.fill('incorrect password');
  await expect(line).toHaveCount(0);
  await expect(page.locator('#b-act')).toBeEnabled();
  await password.fill('😀'.repeat(32));
  await expect(line).toHaveText('That password is too long for a PDF (127 bytes at most; this one is 128).');
  await expect(page.locator('#b-act')).toBeDisabled();
  await password.press('Enter');
  expect(sent).toEqual([]);
  await expect(page.locator('#v-tool .ok-rb')).toHaveCount(0);
  await password.fill('correct horse');
  await expect(line).toHaveCount(0);
  await expect(page.locator('#b-act')).toBeEnabled();
  expect(problems).toEqual([]);
});

test('Protect marks the password and confirmation boxes invalid while they need fixing, and no password leaves its box', async ({ page }) => {
  const said = []; page.on('console', m => said.push(m.text()));
  const problems = await open(page, 'pdf_protect');
  await choose(page, pdf('source.pdf', await fixture('pdf-protect-source.pdf')));
  const password = page.locator('#f-password'), confirm = page.locator('#f-confirm'), run = page.locator('#b-act');
  await expect(password).not.toHaveAttribute('aria-invalid', 'true');
  await expect(confirm).not.toHaveAttribute('aria-invalid', 'true');
  // Too long: both boxes.
  await password.fill('😀'.repeat(32));
  await confirm.fill('😀'.repeat(32));
  await expect(password).toHaveAttribute('aria-invalid', 'true');
  await expect(confirm).toHaveAttribute('aria-invalid', 'true');
  await expect(run).toBeDisabled();
  // A confirmation that differs: the confirmation only.
  await confirm.fill('');
  await password.fill('correct horse battery');
  await expect(password).not.toHaveAttribute('aria-invalid', 'true');
  await confirm.fill('correct horse battery staple');
  await expect(confirm).toHaveAttribute('aria-invalid', 'true');
  await expect(page.locator('#status')).toHaveText('Passwords do not match.');
  await expect(run).toBeDisabled();
  // They match: neither.
  await confirm.fill('correct horse battery');
  await expect(confirm).not.toHaveAttribute('aria-invalid', 'true');
  await expect(password).not.toHaveAttribute('aria-invalid', 'true');
  await expect(run).toBeEnabled();
  // The owner pair of Restrict only is marked the same way.
  await page.locator('#f-mode').selectOption('Restrict only');
  await page.locator('#f-owner').fill('owner-secret-77');
  await page.locator('#f-ownerConfirm').fill('owner-secret-78');
  await expect(page.locator('#f-ownerConfirm')).toHaveAttribute('aria-invalid', 'true');
  await expect(page.locator('#f-owner')).not.toHaveAttribute('aria-invalid', 'true');
  // Nothing typed is written anywhere but its own box, and nothing is logged.
  const outside = await page.evaluate(() => { const w = document.querySelector('#win').cloneNode(true); w.querySelectorAll('input').forEach(i => i.remove()); return w.outerHTML; });
  for (const secret of ['correct horse battery', 'owner-secret-7', '😀😀']) {
    expect(outside).not.toContain(secret);
    expect(said.join('\n')).not.toContain(secret);
  }
  await few(page);
  expect(problems).toEqual([]);
});

test('Delete pages says that deleting is not secure redaction, in both ways of choosing', async ({ page }) => {
  const says = 'Deleting pages creates a new PDF. It is not secure redaction; removed information may still exist in other copies or files.';
  const problems = await open(page, 'pdf_delete_pages');
  await choose(page, pdf('two.pdf', textPdf([['One'], ['Two']])));
  await expect(page.locator('#pb-1')).toBeVisible();
  await expect(page.locator('#v-tool .pb-warn')).toHaveText(says);
  await expect(page.locator('#v-tool .pb-warn')).toBeVisible();
  await page.locator('#v-tool [data-pgm="blank"]').click();
  await expect(page.locator('#v-tool .pb-warn')).toHaveText(says);
  await few(page);
  expect(problems).toEqual([]);
});

/* ── Spreadsheet & Data Converter ── */
const chooseData = async (page, file) => {
  const fc = page.waitForEvent('filechooser');
  await page.locator('#v-tool [data-dc="choose"]').click();
  await (await fc).setFiles(file);
};
const field = (request, name) => ((request.postData() || '').match(new RegExp(`name="${name}"\\r\\n\\r\\n([^\\r\\n]*)`)) || [])[1] ?? null;

test('Convert: "Keep null values distinct from empty text" sends the null marker, and the real converter writes it', async ({ page }) => {
  const sent = []; page.on('request', r => { if (r.url().endsWith('/api/convert/data')) sent.push(field(r, 'null_token')); });
  const { problems } = await startReal(page);
  await openData(page, 'data_converter');
  await page.locator('#dc-in').fill('[{"name":"Ada","city":null},{"name":"Bo","city":""}]');
  await page.locator('[data-dcsel="to"]').selectOption('CSV');
  await expect(page.locator('#dc-prev table')).toContainText('Ada');
  expect(sent.length).toBeGreaterThan(0);
  expect(sent.every(token => token === null)).toBe(true); // off by default, as in 1.0.190
  const box = page.locator('#v-tool [data-dvck="nulls"]');
  await expect(box).toHaveText('Keep null values distinct from empty text');
  await expect(box).toHaveAttribute('aria-checked', 'false');
  await expect(page.locator('#dc-null')).toHaveCount(0);
  await box.click();
  await expect(page.locator('#v-tool [data-dvck="nulls"]')).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('#dc-null')).toHaveValue('\\N');
  await expect(page.locator('#dc-null')).toHaveAttribute('maxlength', '64');
  await expect.poll(() => sent.at(-1)).toBe('\\N');
  // The null became the marker; the empty text stayed empty.
  await page.locator('#b-dl').click();
  await expect.poll(async () => (await copied(page)).at(-1)).toMatch(/Ada,\\N\r?\nBo,(""|)\r?\n?$/);
  // A marker of the person's own; one a spreadsheet would run is refused with 1.0.190's words, and nothing is offered.
  await page.locator('#dc-null').fill('NULL');
  await expect.poll(() => sent.at(-1)).toBe('NULL');
  const before = sent.length;
  await page.locator('#dc-null').fill('=NULL');
  await expect(page.locator('#dc-prev')).toContainText('Choose a null marker that does not begin with =, +, -, or @, even after whitespace.');
  await expect(page.locator('#b-act')).toBeDisabled();
  await expect(page.locator('#v-tool .ok-rb')).toHaveCount(0);
  expect(sent.length).toBe(before);
  expect(await buttonCount(page)).toBe(2);
  expect(problems).toEqual([]);
});

test('Convert: a workbook whose worksheet names cannot be read is not converted; the page says so and Retry recovers', async ({ page }) => {
  // legacy/ui-tests/data-conversion.spec.mjs › XLSX conversion stays disabled when worksheet lookup fails and retry recovers.
  const { problems } = await startReal(page);
  let lookups = 0; const asked = [];
  await page.route('**/api/convert/data/sheets', route => { lookups += 1; return route.fulfill(lookups === 1 ? { status: 503, json: { detail: 'unavailable' } } : { json: { sheets: ['Transactions', 'Summary <b>'] } }); });
  await page.route('**/api/convert/data', route => { asked.push(field(route.request(), 'sheet_name')); return route.fulfill({ contentType: 'application/json', body: '[{"code":"000045"}]' }); });
  await openData(page, 'data_converter');
  await chooseData(page, { name: 'ledger.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from('mock xlsx payload') });
  const line = page.locator('#dc-inpane .dc-sheeterr');
  await expect(line).toContainText('Could not read worksheet names. Retry or select the workbook again.');
  await expect(line).toHaveAttribute('role', 'alert'); // the lookup itself failed: the app's failure, so it can be reported
  await expect(line.locator('a.ok-rb')).toHaveText('Report bug');
  await expect(page.locator('#b-act')).toBeDisabled();
  await expect(page.locator('#b-dl')).toBeDisabled();
  await expect(page.locator('[data-dcsel="sheet"]')).toHaveCount(0);
  await expect(page.locator('#dc-prev')).toHaveText('The converted result appears here.');
  expect(asked).toEqual([]); // not converted with the first worksheet
  // Retry is a link in the work area, so the page keeps its two buttons.
  expect(await buttonCount(page)).toBe(2);
  const retry = line.locator('a[data-dc="sheets"]');
  await expect(retry).toHaveText('Retry');
  await retry.focus(); await page.keyboard.press('Enter');
  await expect(line).toHaveCount(0);
  await expect(page.locator('[data-dcsel="sheet"] option')).toHaveText(['Transactions', 'Summary <b>']);
  await expect(page.locator('#dc-prev')).toContainText('000045');
  await expect(page.locator('#b-act')).toBeEnabled();
  expect(lookups).toBe(2);
  expect(asked[0]).toBe('Transactions');
  expect(problems).toEqual([]);
});

test('Convert: a workbook the app cannot read says the same without Report bug, and another file clears it', async ({ page }) => {
  const { problems } = await startReal(page);
  await page.route('**/api/convert/data/sheets', route => route.fulfill({ status: 422, json: { detail: 'The workbook could not be read.' } }));
  await openData(page, 'data_converter');
  await chooseData(page, { name: 'broken.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from('not a workbook') });
  const line = page.locator('#dc-inpane .dc-sheeterr');
  await expect(line).toContainText('Could not read worksheet names. Retry or select the workbook again.');
  await expect(line).toHaveAttribute('role', 'status');
  await expect(page.locator('#v-tool .ok-rb')).toHaveCount(0);
  await expect(page.locator('#b-act')).toBeDisabled();
  await chooseData(page, { name: 'people.json', mimeType: 'application/json', buffer: Buffer.from('[{"name":"Ada"}]') });
  await expect(line).toHaveCount(0);
  await expect(page.locator('#dc-prev table')).toContainText('Ada');
  expect(problems).toEqual([]);
});

test('Hide personal details draws the real engine\'s answer for the chosen file, and refuses one that names another file', async ({ page, request }) => {
  let other = false;
  const NOTE = { name: 'note.txt', mimeType: 'text/plain', buffer: Buffer.from('Write to maya@example.com about the lease.\n') };
  // What the real engine answers for this file; the second time it is handed back naming another file.
  const real = await request.post(`${API}/api/privacy/pii/review`, { headers: AUTH, multipart: { file: NOTE } });
  expect(real.status()).toBe(200);
  const answer = await real.json();
  expect(answer.filename).toBe('note.txt');
  const problems = await open(page, 'pii_redaction');
  await page.route('**/api/privacy/pii/review', route => (other ? route.fulfill({ json: { ...answer, filename: 'someone-else.txt' } }) : route.fallback()));
  const pick = async () => {
    const fc = page.waitForEvent('filechooser');
    await page.locator('#v-tool [data-mfpick], #v-tool [data-hdo="another"]').first().click();
    await (await fc).setFiles(NOTE);
  };
  await pick();
  await expect(page.locator('#v-tool .hd-doc')).toContainText('about the lease', { timeout: 30_000 });
  await expect(page.locator('.hd-sum b')).toHaveText('1 detail hidden');
  // The same file again, and the answer says it is for another file: nothing of it is drawn.
  other = true;
  await pick();
  await expect(page.locator('#v-tool [role="alert"]')).toContainText('OfficeKit could not read its own answer. Try the file again.', { timeout: 30_000 });
  await expect(page.locator('#v-tool .hd-doc')).toHaveCount(0);
  await expect(page.locator('#v-tool')).not.toContainText('maya@example.com');
  await few(page);
  expect(problems).toEqual([]);
});

/* ── Meeting Notes (the stubbed shell of ui-tests/audio-shell.mjs) ── */
const TALK = '[00:04] You: Morning all.\n[00:12] Others: We decided to ship on Friday.\n[00:31] Others: Support has read it.';
test('meeting notes that do not fit in the store say why: the store is full', async ({ page }) => {
  await audio.start(page);
  await audio.open(page, 'Meeting Notes');
  await audio.record(page);
  await audio.fire(page, 'dictation-meeting-stopped', { duration_seconds: 1980, text: TALK, recording_id: 'rec-1', failed_seconds: 0, can_retry: true, owner: 'meeting' });
  const v = audio.v(page);
  await expect(v.locator('.pg-msg')).toHaveText('Meeting notes are ready. Review or edit them before sharing.');
  const stored = () => page.evaluate(() => JSON.parse(localStorage.getItem('officekit.records.v1')).savedResults);
  await expect.poll(async () => (await stored()).length).toBe(1);
  // Seven long saved meetings and a little more: the store (2 MB) has room for nothing else.
  await page.evaluate(() => {
    const KEY = 'officekit.records.v1', state = JSON.parse(localStorage.getItem(KEY)), base = state.savedResults[0];
    const meeting = (i, text) => ({ ...base, id: `0000000${i}-0000-4000-8000-000000000000`, result: { markdown: text } });
    for (let i = 1; i <= 7; i += 1) state.savedResults.push(meeting(i, 'x'.repeat(262144)));
    state.savedResults.push(meeting(8, 'x'));
    state.savedResults.at(-1).result.markdown = 'x'.repeat(1_999_990 - JSON.stringify(state).length);
    localStorage.setItem(KEY, JSON.stringify(state));
  });
  expect(await stored()).toHaveLength(9);
  const line = v.locator('.nt[data-s="Decisions"] [data-nt]').first();
  await line.fill('Ship on Friday, and keep the old page for a month');
  await line.press('Enter');
  await expect(page.locator('#ok-corner')).toContainText('Could not save this preference on this device (storage-full). The tool is still available.');
  // What was saved is still there, and the edit is still on the page.
  expect((await stored())[0].result.markdown).not.toContain('keep the old page for a month');
  await expect(v.locator('[data-notes]')).toContainText('keep the old page for a month');
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
});

/* ── The tool choice (real selections, registered with the test's native grant as the shell does) ── */
async function chosen(page, request, paths) {
  const made = await request.post(`${API}/api/file-selections`, { headers: { ...AUTH, 'x-officekit-native-grant': process.env.OFFICEKIT_UI_TEST_NATIVE_GRANT_TOKEN }, data: { paths, access: 'read' } });
  expect(made.status()).toBe(201);
  const selection = await made.json();
  const { problems } = await startReal(page, { native: { file_selection_open: selection, file_intake_pending: [] } });
  await page.locator('#tray [data-act="choose"]').click();
  await expect(page.locator('#v-intake')).toBeVisible();
  return { selection, problems };
}
const held = async (request, selection) => (await request.get(`${API}/api/file-selections/${selection.id}`, { headers: AUTH })).status();

test('files handed to a tool from the tool choice are let go when another page opens, not before', async ({ page, request }) => {
  const { selection, problems } = await chosen(page, request, [path.resolve('tests/fixtures/pdf-protect-source.pdf')]);
  const tile = page.locator('#v-intake [data-ok-pick="pdf_text_extract"]');
  if (!(await tile.isVisible())) await page.locator('#v-intake summary').click();
  await tile.click();
  await expect(page.locator('#v-tool')).toContainText('pdf-protect-source.pdf', { timeout: 30_000 });
  await expect(page.locator('#v-tool [data-ok-iback]')).toContainText('Back to tool choice');
  // On the tool, with the way back to the choice: still held.
  expect(await held(request, selection)).toBe(200);
  await page.locator('.tbar [data-nav="tools"]').click();
  await expect(page.locator('#v-tools')).toBeVisible();
  await expect.poll(() => held(request, selection)).toBe(404);
  // Back leads to the tool, which has its file, and from there no longer to a choice whose files are gone.
  await page.keyboard.press('Meta+[');
  await expect(page.locator('#v-tool')).toContainText('pdf-protect-source.pdf');
  await expect(page.locator('#v-tool [data-ok-iback]')).toHaveCount(0);
  await page.keyboard.press('Meta+[');
  await expect(page.locator('#v-start')).toBeVisible();
  await expect(page.locator('#v-intake')).toBeHidden();
  await few(page);
  expect(problems).toEqual([]);
});

test('the tool choice gives a 3-byte file its size in bytes', async ({ page, request }) => {
  const dir = await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()), 'officekit-gap-size-'));
  try {
    const small = path.join(dir, 'tiny.txt'), other = path.join(dir, 'one.txt');
    await fs.writeFile(small, 'abc');
    await fs.writeFile(other, 'x');
    const { problems } = await chosen(page, request, [small, other]);
    const rows = page.locator('#v-intake .ok-ifile');
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(0)).toContainText('3 bytes');
    await expect(rows.nth(1)).toContainText('1 byte');
    await expect(rows.nth(1)).not.toContainText('1 bytes');
    await expect(page.locator('#v-intake .ok-isum')).toHaveText('2 files, 4 bytes');
    await expect(page.locator('#v-intake')).not.toContainText('1 KB');
    await few(page);
    expect(problems).toEqual([]);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

/* ── Images › Image to text (the reader stood in for, as ui-tests/images-parity.spec.mjs does) ── */
test('Image to text: a Download .txt that fails after one that worked says so, not "Saved"', async ({ page }) => {
  const lines = ['Invoice 2041', 'Due 15 January'].map((text, i) => ({ text, x: 40, y: 40 + i * 80, width: 300, height: 40 }));
  await page.addInitScript(() => { window.__saveStates = ['saved']; });
  await images.start(page, 'image_text');
  await page.route('**/api/image-texts', route => route.fulfill({ json: { text: lines.map(l => l.text).join('\n'), lines, width: 800, height: 600, language: 'en', engine: 'vision' } }));
  await page.evaluate(b64 => {
    const dt = new DataTransfer(); dt.items.add(new File([Uint8Array.from(atob(b64), c => c.charCodeAt(0))], 'scan.png', { type: 'image/png' }));
    document.querySelector('#v-tool [data-drop]').dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
  }, images.solid(8, 8, [255, 255, 255]).toString('base64'));
  await expect(page.locator('#fi-ocrt')).toHaveValue('Invoice 2041\nDue 15 January', { timeout: 30_000 });
  await page.locator('#b-dl').click();
  await expect(page.locator('#status')).toContainText('Saved scan-text.txt.');
  // The next save fails in the shell (a destination that cannot be written).
  await page.evaluate(() => { const invoke = window.__TAURI__.core.invoke; window.__TAURI__.core.invoke = (cmd, args) => (cmd === 'result_save' ? Promise.reject(new Error('disk')) : invoke(cmd, args)); });
  await page.locator('#b-dl').click();
  await expect(page.locator('#status')).toHaveText('The result could not be saved. Try another destination.');
  await expect(page.locator('#status')).not.toContainText('Saved');
  // The text is still there to copy or save again.
  await expect(page.locator('#fi-ocrt')).toHaveValue('Invoice 2041\nDue 15 January');
  await expect(page.locator('#b-dl')).toBeEnabled();
  await few(page);
});
