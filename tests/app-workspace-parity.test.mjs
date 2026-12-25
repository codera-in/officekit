import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { pdfClientSource } from '../scripts/build-app-ui.mjs';

// The old page's upload workspace (legacy/tests/workspace-ui.mjs: /api/workspaces, a browser-only fallback) is not in
// the new window, which works on native selections and file jobs. What it shared with the rest of the page still
// ships: the reader every cut-out 1.0.190 client uses for a refused request (officekitReadApiResponse, in
// OfficeKitPdfCode and OfficeKitPrivacyCode). This is the old "safe message from the standard error envelope" case,
// run on the reader the bundle gets.
const read = file => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
const legacy = read('legacy/index.html');
const reader = vm.runInNewContext(`${pdfClientSource(legacy)};officekitReadApiResponse`, { TextEncoder, Error, Array, Number, Set, Object, BigInt, String });
const refused = (status, body) => ({ ok: false, status, json: async () => { if (body === undefined) throw new SyntaxError('<html>trace</html>'); return body; } });
const message = async response => { try { await reader(response); } catch (error) { return error.message; } return assert.fail('a refused request must throw'); };

test('a refused request shows the service’s own safe message, whichever envelope carries it', async () => {
  assert.equal(await message(refused(422, { detail: 'Archive is malformed.' })), 'Archive is malformed.');
  assert.equal(await message(refused(422, { detail: { code: 'page_range', message: 'A selected page is outside this PDF.' } })), 'A selected page is outside this PDF.');
  assert.equal(await message(refused(500, { error: { code: 'internal_error', message: 'The operation could not be completed. Try again.' } })),
    'The operation could not be completed. Try again.');
});

test('a failure with no readable message says only the status, never the body', async () => {
  assert.equal(await message(refused(500)), 'OfficeKit request failed (500)');
  assert.equal(await message(refused(502, { detail: '' })), 'OfficeKit request failed (502)');
  assert.equal(await message(refused(500, { error: { code: 'internal_error' }, trace: '/Users/private/app.py line 7' })), 'OfficeKit request failed (500)');
  assert.equal(await message(refused(400, { detail: { code: 'x', message: 7 } })), 'OfficeKit request failed (400)');
});

test('an accepted request returns its JSON, and nothing for 204', async () => {
  assert.deepEqual(await reader({ ok: true, status: 200, json: async () => ({ id: 'a' }) }), { id: 'a' });
  assert.equal(await reader({ ok: true, status: 204, json: async () => { throw new Error('no body'); } }), null);
});
