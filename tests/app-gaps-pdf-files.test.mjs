import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

// The gaps recorded for PDF, files and data while the 1.0.190 tests were migrated (docs/parity/test-migration/
// node-pdf-files-data.md, browser-calculators-data-files.md and browser-pdf-images-screenshots.md, "Gaps"), closed:
// the pure half of each fix runs here as it ships. What a person sees is ui-tests/gaps-pdf-files.spec.mjs.
const read = p => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const plain = x => JSON.parse(JSON.stringify(x));

const pdfWindow = {};
vm.runInNewContext(read('ui/data/pdf.js'), { window: pdfWindow, Object, Number, String, Array, Error, parseInt, Math, TextEncoder });
const P = pdfWindow.OfficeKitPdf;

test('a failed PDF tool offers Report bug for a failure of the app, and not for a mistake the person fixes', () => {
  // 1.0.190 pdfFailureShouldReport (legacy/tests/pdf-workbench-ui.mjs, pdf-unlock-bundle.mjs).
  assert.equal(P.failureReports('unlock', 'Incorrect password. Please try again.', 422), false);
  assert.equal(P.failureReports('unlock', 'PDF processing failed.', 500), true);
  assert.equal(P.failureReports('protect', 'Incorrect password.', 500), true);
  // The request itself failed, or an answer that is no PDF: the app's failure.
  assert.equal(P.failureReports('compress', 'Load failed', -1), true);
  assert.equal(P.failureReports('compress', 'The PDF response was invalid.', 200), true);
  assert.equal(P.failureReports('compress', 'OfficeKit request failed (503)', 503), true);
  // Refused before any request, or refused by the local API as input (DESIGN_SYSTEM.md, Input mistake, 2026-12-01).
  assert.equal(P.failureReports('merge', 'Select between 2 and 20 PDF files to merge.', 0), false);
  for (const status of [400, 403, 409, 413, 415, 422]) assert.equal(P.failureReports('compress', 'The PDF could not be read. Choose another PDF.', status), false, `status ${status}`);
});

test('a PDF password over 127 bytes is refused in bytes, counted as the 1.0.190 client counts it', async () => {
  const { pdfClientSource } = await import('../scripts/build-app-ui.mjs');
  const client = vm.runInNewContext(`${pdfClientSource(read('legacy/index.html'))};officekitPdfPasswordValidationMessage`, { TextEncoder, Array, String, Error, Object, Number, JSON, Set, Math });
  assert.equal(P.passwordTooLong(''), '');
  assert.equal(P.passwordTooLong('x'.repeat(127)), '');
  assert.equal(P.passwordTooLong('x'.repeat(128)), 'That password is too long for a PDF (127 bytes at most; this one is 128).');
  // Well under 127 characters, and still too long: the limit is bytes.
  assert.equal(P.passwordTooLong('é'.repeat(63)), '');
  assert.equal(P.passwordTooLong('é'.repeat(64)), 'That password is too long for a PDF (127 bytes at most; this one is 128).');
  assert.equal(P.passwordTooLong('😀'.repeat(32)), 'That password is too long for a PDF (127 bytes at most; this one is 128).');
  // 16 characters that grow when normalized (legacy/tests/pdf-workbench-ui.mjs).
  assert.match(P.passwordTooLong('ﷺ'.repeat(16)), /this one is \d{3,}\)\.$/);
  for (const value of ['', 'correct horse battery', 'x'.repeat(127), 'x'.repeat(128), 'é'.repeat(63), 'é'.repeat(64), '😀'.repeat(31), '😀'.repeat(32), 'ﷺ'.repeat(16), 'ﷺ'.repeat(3)])
    assert.equal(!!P.passwordTooLong(value), /127/.test(client(value)), `agrees with the client for ${value.slice(0, 4)}… × ${value.length}`);
  // The wrong unit is gone from the page code.
  assert.doesNotMatch(read('ui/proto/parity-fix-pdfcalc.js'), /127 characters/);
});
