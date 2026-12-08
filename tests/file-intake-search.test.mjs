import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const element = () => ({ addEventListener() {}, classList: { add() {}, remove() {} } });
function loadIntake() {
  const window = { fetch: async () => ({ ok: false }), addEventListener() {} };
  const document = { getElementById: element, addEventListener() {}, querySelector: () => null };
  const source = readFileSync(new URL('../assets/file-intake-capabilities.js', import.meta.url), 'utf8');
  vm.runInNewContext(source, { window, document, requestAnimationFrame() {}, console });
  return window.OfficeKitFileIntake;
}
const ids = (intake, names, query) => [...intake.matchingTools(names, query)].map((tool) => tool.id);

test('searching "remove" on a PDF lists removing the password', () => {
  const found = ids(loadIntake(), ['statement.pdf'], 'remove');
  assert.ok(found.includes('pdf_unlock'), 'Unlock PDF is how a PDF password is removed');
  assert.ok(found.includes('pdf_delete_pages') && found.includes('pdf_metadata_strip'), 'the existing matches stay');
  assert.ok(!found.includes('pdf_protect'), 'adding a password is not a "remove" action');
});

test('password and decrypt find Unlock PDF, case and spacing do not matter', () => {
  const intake = loadIntake();
  for (const query of ['password', 'remove password', '  Decrypt ', 'unprotect']) {
    assert.ok(ids(intake, ['a.pdf'], query).includes('pdf_unlock'), query);
  }
  assert.ok(ids(intake, ['a.pdf'], 'add password').includes('pdf_protect'));
});

test('tools batch 1: selected PDFs and documents offer the new PDF tools in the launcher', () => {
  const intake = loadIntake();
  const forPdf = ids(intake, ['a.pdf'], '');
  for (const id of ['pdf_n_up', 'pdf_booklet', 'pdf_crop_margins', 'pdf_header_footer', 'pdf_bates', 'pdf_compare', 'pdf_interleave']) {
    assert.ok(forPdf.includes(id), id);
  }
  assert.ok(ids(intake, ['old.pdf', 'new.pdf'], 'compare').includes('pdf_compare'));
  assert.ok(ids(intake, ['a.pdf'], 'booklet').includes('pdf_booklet'));
  for (const name of ['notes.md', 'readme.markdown', 'page.html', 'plain.txt']) {
    assert.ok(ids(intake, [name], '').includes('pdf_from_documents'), name);
  }
  assert.ok(!forPdf.includes('pdf_from_documents'), 'a PDF is not a document source');
  assert.ok(!ids(intake, ['photo.png'], '').some(id => id.startsWith('pdf_') && id !== 'pdf_from_documents'), 'images do not offer PDF page tools');
});

test('an empty query lists every compatible tool and no files list none', () => {
  const intake = loadIntake();
  assert.equal(ids(intake, ['a.pdf'], '').length, ids(intake, ['a.pdf'], '   ').length);
  assert.ok(ids(intake, ['a.pdf'], '').length > 10);
  assert.deepEqual(ids(intake, [], 'remove'), []);
  assert.deepEqual(ids(intake, ['a.pdf'], 'no-such-tool-xyz'), []);
});

test('each upload tool names the file input it receives the files through', () => {
  const intake = loadIntake();
  const inputOf = (name, id) => [...intake.matchingTools([name], '')].find((tool) => tool.id === id)?.input;
  assert.equal(inputOf('a.pdf', 'pdf_split'), 'pdf-workbench-file-input');
  assert.equal(inputOf('a.pdf', 'pdf_bates'), 'pdf-workbench-file-input');
  assert.equal(inputOf('notes.md', 'pdf_from_documents'), 'pdf-workbench-file-input');
  assert.equal(inputOf('a.pdf', 'bank_statement'), 'statement-file-input', 'a statement PDF goes to the statement tool, not the PDF workbench');
  assert.equal(inputOf('a.png', 'screenshot_editor'), 'screenshot-file-input');
  assert.equal(inputOf('a.svg', 'image_converter'), 'generic-file-input');
  assert.equal(inputOf('a.csv', 'data_converter'), 'generic-file-input');
  assert.equal(inputOf('a.zip', 'zip_extract'), null, 'native tools take a selection, not an input');
});
