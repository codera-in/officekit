import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { csvFormulaGuardSource, fileToolsCodeSource } from '../scripts/build-app-ui.mjs';
import { loadToolCatalog } from '../scripts/tool-catalog.mjs';

// UI item 19: fifteen file tools became six. The pure halves of 1.0.190's file tools (assets/officekit-file-tools.js)
// run unchanged in the new window as OfficeKitFileCode: these tests load them the way the bundle does (the cut from
// scripts/build-app-ui.mjs, with the real CSV formula guard), so what they pin is what ui/wire/files.js calls.
// Moved back from legacy/tests/file-tools.mjs; the cases about the old page's markup are in the migration ledger.
const read = file => fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
const plain = value => JSON.parse(JSON.stringify(value));

const OLD_IDS = ['file_hash', 'file_type', 'file_info', 'symlink_inspector', 'file_age_finder', 'empty_file_finder', 'empty_folder_finder', 'file_compare', 'zip_create', 'zip_extract', 'archive_inspector'];
const BROWSABLE = ['archive_manager', 'batch_rename', 'file_inspector', 'file_split_join', 'find_files', 'folder_compare'];

// OfficeKitFileCode, as scripts/build-app-ui.mjs writes it into the bundle.
function loadFileCode() {
  const names = /const FILE_TOOL_NAMES = '([^']+)'/.exec(read('scripts/build-app-ui.mjs'))[1];
  return vm.runInNewContext(`(() => {
${csvFormulaGuardSource(read('assets/officekit-results.js'))}
const global={officekitCsvFormulaGuard:csvFormulaGuard};
${fileToolsCodeSource(read('assets/officekit-file-tools.js'))}
return Object.freeze({${names}});
})()`, { Number, Math, Date, String, Object, Array, Set, Error, Intl });
}

test('the catalogue has the six browsable file tools and every old name is a search-only entry', () => {
  const tools = loadToolCatalog().tools;
  const ids = new Set(tools.map(tool => tool.id));
  for (const id of [...BROWSABLE, ...OLD_IDS]) assert.ok(ids.has(id), `${id} stays in the catalogue`);
  const hidden = new Set(tools.filter(tool => tool.search_only).map(tool => tool.id));
  for (const id of OLD_IDS) assert.ok(hidden.has(id), `${id} is hidden from browsing`);
  for (const id of BROWSABLE) assert.equal(hidden.has(id), false, `${id} stays browsable`);
  const categories = tools.filter(tool => BROWSABLE.includes(tool.id)).map(tool => tool.category);
  assert.equal(new Set(categories).size, 1, 'the six tools share one category');
});

test('a pasted checksum is matched against SHA-256, SHA-512 and MD5, and bad input is explained', () => {
  const fileTools = loadFileCode();
  const row = { sha256: 'a'.repeat(64), sha512: 'b'.repeat(128), md5: 'c'.repeat(32) };
  assert.deepEqual(plain(fileTools.checksumMatch(row, '')), null);
  assert.equal(fileTools.checksumMatch(row, 'A'.repeat(64)).text, '✓ matches SHA-256');
  assert.equal(fileTools.checksumMatch(row, ` ${'b'.repeat(128)}\n`).text, '✓ matches SHA-512');
  assert.match(fileTools.checksumMatch(row, 'cc:'.repeat(16).slice(0, -1)).text, /MD5 \(not for security\)/);
  assert.equal(fileTools.checksumMatch(row, 'd'.repeat(64)).ok, false);
  assert.match(fileTools.checksumMatch(row, 'xyz').text, /doesn’t look like a checksum/);
});

test('the compare CSV quotes cells and neutralises formulas', () => {
  const fileTools = loadFileCode();
  const report = { files: [
    { name: '=HYPERLINK("x")', status: 'different', left: { size_bytes: 1, modified_at: 'a' }, right: { size_bytes: 2, modified_at: 'b' } },
    { name: 'a, "b".txt', status: 'only-left', left: { size_bytes: 3, modified_at: 'c' }, right: null },
    { name: '@sum', status: 'equal', left: { size_bytes: 4, modified_at: 'd' }, right: { size_bytes: 4, modified_at: 'd' } },
  ] };
  const lines = fileTools.compareCsv(report).split('\r\n');
  assert.equal(lines[0], 'File,Status,Left size (bytes),Left modified,Right size (bytes),Right modified');
  assert.equal(lines[1], '"\'=HYPERLINK(""x"")",Different,1,a,2,b');
  assert.equal(lines[2], '"a, ""b"".txt",Only left,3,c,,');
  assert.equal(lines[3], "'@sum,Same,4,d,4,d");
  assert.equal(lines[4], '');
  // The shared guard also catches names led by whitespace, format characters or control characters.
  const guarded = fileTools.compareCsv({ files: [' =1', '​+1', '\tx', '-'].map(name => ({ name, status: 'equal', left: null, right: null })) }).split('\r\n');
  assert.deepEqual(guarded.slice(1, 5).map(line => line.split(',')[0]), ["' =1", "'​+1", "'\tx", '-']);
});

test('rename modes build the engine options and number templates clamp their values', () => {
  const fileTools = loadFileCode();
  assert.ok(fileTools.rename, 'the rename state is part of the cut');
  // Number starts with a three digit counter.
  assert.deepEqual(plain(fileTools.renameOptions('number')), { pattern_type: 'sequence', prefix: '', suffix: '', start_num: 1, digits: 3 });
  // A counter wider than twelve digits is clamped, and a start below zero is not sent.
  Object.assign(fileTools.rename, { template: 'IMG-{n:40}', start: '-5' });
  const clamped = plain(fileTools.renameOptions('number'));
  assert.equal(clamped.digits, 12);
  assert.equal(clamped.start_num, 0, 'the start number is never negative');
});

test('By content is the first rename mode and says in words what the scan left alone', () => {
  const fileTools = loadFileCode();
  assert.deepEqual(plain(fileTools.RENAME_MODES.slice(0, 2).map(mode => mode[0])), ['content', 'number']);
  assert.equal(fileTools.RENAME_MODES[0][1], 'By content');
  assert.deepEqual(plain(fileTools.contentSummary({ skipped: { media: 9, password: 3, cloud: 2 }, nothing: 0, overLimit: 0 })),
    ['14 skipped: 9 audio and video, 3 password-protected, 2 only in iCloud']);
  assert.deepEqual(plain(fileTools.contentSummary({ skipped: { odd: 1 }, nothing: 1, overLimit: 2 })), [
    '1 skipped: 1 other types', '1 file had nothing to name it by and was left alone',
    '2 more files could be renamed. Rename these first, then choose the folder again.']);
  assert.deepEqual(plain(fileTools.contentSummary({ skipped: {}, nothing: 0, overLimit: 0 })), []);
});
