import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const element = () => ({ addEventListener() {}, classList: { add() {}, remove() {} } });
function loadIntake() {
  const window = { fetch: async () => ({ ok: false }), addEventListener() {} };
  const document = { getElementById: element, addEventListener() {}, querySelector: () => null };
  const context = vm.createContext({ window, document, requestAnimationFrame() {}, console });
  // The page loads the shared catalogue first, then the intake script that reads it.
  for (const name of ['file-intake-catalogue.js', 'file-intake-capabilities.js']) {
    vm.runInContext(readFileSync(new URL(`../assets/${name}`, import.meta.url), 'utf8'), context);
  }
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

test('an empty query lists every compatible tool and no files list none', () => {
  const intake = loadIntake();
  assert.equal(ids(intake, ['a.pdf'], '').length, ids(intake, ['a.pdf'], '   ').length);
  assert.ok(ids(intake, ['a.pdf'], '').length > 10);
  assert.deepEqual(ids(intake, [], 'remove'), []);
  assert.deepEqual(ids(intake, ['a.pdf'], 'no-such-tool-xyz'), []);
});

test('a tool chosen in the launcher for the Finder selection opens only while it still takes the files', () => {
  const intake = loadIntake();
  const pdfs = [{ name: 'invoice.pdf', size_bytes: 1000 }, { name: 'scan.pdf', size_bytes: 1000 }];
  assert.equal(intake.requestedTool(pdfs, 'pdf_merge')?.id, 'pdf_merge');
  assert.equal(intake.requestedTool(pdfs, 'zip_create')?.id, 'zip_create', 'the File utilities take any file');
  assert.equal(intake.requestedTool(pdfs, 'pdf_compress'), null, 'Compress takes one file: the usual choice shows');
  assert.equal(intake.requestedTool([pdfs[0]], 'pdf_merge'), null, 'Merge needs two');
  assert.equal(intake.requestedTool(pdfs, 'data_converter'), null, 'a tool for other types never opens');
  assert.equal(intake.requestedTool(pdfs, 'no_such_tool'), null);
  assert.equal(intake.requestedTool([{ name: 'big.pdf', size_bytes: 65 * 1024 * 1024 }], 'pdf_compress'), null, 'the 64 MiB upload limit holds');
});

test('the catalogue the window reads is the shared file the launcher reads too', () => {
  const source = readFileSync(new URL('../assets/file-intake-catalogue.js', import.meta.url), 'utf8');
  const json = source.slice(source.indexOf('/* catalogue-json-start */') + 26, source.indexOf('/* catalogue-json-end */'));
  const { groups } = JSON.parse(json);
  const tools = groups.flatMap((group) => group.tools.map(([id]) => id));
  assert.equal(tools.length, 32, 'src-tauri/src/file_intake_catalogue.rs expects the same count');
  assert.equal(new Set(tools).size, tools.length, 'tool ids are unique');
  const page = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.ok(page.indexOf('assets/file-intake-catalogue.js') < page.indexOf('assets/file-intake-capabilities.js'), 'the catalogue loads first');
  assert.ok(page.includes('<script src="./assets/file-intake-catalogue.js">'));
});
