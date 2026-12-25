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
