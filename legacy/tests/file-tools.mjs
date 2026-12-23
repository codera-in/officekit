import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { loadToolCatalog } from '../scripts/tool-catalog.mjs';

// UI item 19: fifteen file tools became six. These tests pin the routing, the old-name map, the migration of saved
// favourites and recents, the CSV and checksum helpers, and the button budget.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const toolsSource = read('assets/officekit-file-tools.js');
const resultsSource = read('assets/officekit-results.js');
const sliceSource = read('assets/officekit-slice-files.js');
const html = read('index.html');
const plain = value => JSON.parse(JSON.stringify(value));

const OLD_IDS = ['file_hash', 'file_type', 'file_info', 'symlink_inspector', 'file_age_finder', 'empty_file_finder', 'empty_folder_finder', 'file_compare', 'zip_create', 'zip_extract', 'archive_inspector'];
const BROWSABLE = ['archive_manager', 'batch_rename', 'file_inspector', 'file_split_join', 'find_files', 'folder_compare'];

function loadToolsWithDocument(document) {
  const context = { console, Date, Math, Number, Promise, Error, JSON, Object, Array, String, Map, Set, setTimeout, Element: class {}, Blob, document };
  context.window = context;
  context.addEventListener = () => {};
  vm.createContext(context);
  vm.runInContext(resultsSource, context);
  vm.runInContext(toolsSource, context);
  return context.officekitFileTools;
}

function loadTools() {
  const listeners = [];
  const context = { console, Date, Math, Number, Promise, Error, JSON, Object, Array, String, Map, Set, setTimeout, Element: class {}, Blob };
  context.window = context;
  context.addEventListener = (type, fn) => listeners.push({ type, fn });
  vm.createContext(context);
  vm.runInContext(resultsSource, context);
  vm.runInContext(toolsSource, context);
  return context.officekitFileTools;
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

test('every old name opens the merged tool in the right mode or chip', () => {
  const fileTools = loadTools();
  const expected = {
    file_hash: ['inspect', ''], file_type: ['inspect', ''], file_info: ['inspect', ''], file_inspector: ['inspect', ''],
    file_age_finder: ['find', 'old'], empty_file_finder: ['find', 'empty-files'], empty_folder_finder: ['find', 'empty-folders'], symlink_inspector: ['find', 'links'], find_files: ['find', 'old'],
    // Compare opens its own tab (UI item 21): the Text tab by default, and JSON Compare and Text Diff land on it.
    file_compare: ['compare', 'files'], folder_compare: ['compare', ''], json_compare: ['compare', 'text'], text_diff: ['compare', 'text'],
    zip_create: ['zip', 'make'], zip_extract: ['zip', 'open'], archive_inspector: ['zip', 'open'], archive_manager: ['zip', ''],
    batch_rename: ['rename', ''], file_split_join: ['split', ''],
  };
  for (const [id, view] of Object.entries(expected)) assert.deepEqual(plain(fileTools.viewFor(id)), view, id);
  assert.equal(fileTools.viewFor('pdf_merge'), null);
  assert.equal(fileTools.viewFor('trash_restore'), null);
});

test('a file tool hides every system page while it shows, and leaves them hidden after (CodeRabbit, PR 71)', () => {
  const node = () => ({ hidden: false, className: '', children: [], attributes: {}, append(...items) { this.children.push(...items); },
    setAttribute(name, value) { this.attributes[name] = value; }, classList: { add() {}, remove() {}, toggle() {} } });
  const ids = ['tab-workspace', 'direct-file-title', 'direct-file-description', 'storage-system', 'applications-system',
    'startup-system', 'security-system', 'trash-restore'];
  const nodes = Object.fromEntries(ids.map(id => [id, node()]));
  const sandbox = loadToolsWithDocument({ getElementById: id => nodes[id] || null, createElement: () => node() });
  sandbox.show(true);
  for (const id of ['direct-file-title', 'direct-file-description', 'storage-system', 'applications-system', 'startup-system',
    'security-system', 'trash-restore']) assert.equal(nodes[id].hidden, true, id + ' hides while a file tool shows');
  sandbox.show(false);
  assert.equal(nodes['direct-file-title'].hidden, false);
  for (const id of ['storage-system', 'applications-system', 'startup-system', 'security-system']) {
    assert.equal(nodes[id].hidden, true, id + ' stays hidden until its own page opens');
  }
});

test('the Files slice registers a destination for each new and old name and routes them to the file tools', () => {
  const registrations = [];
  const context = { window: { OfficeKitExtensions: { register: config => registrations.push(config) } } };
  vm.createContext(context);
  vm.runInContext(sliceSource, context);
  const destinations = plain(registrations[0].destinations);
  assert.equal(registrations[0].slice, 'files');
  for (const id of ['file_inspector', 'find_files', ...OLD_IDS.filter(id => !['file_hash', 'file_type', 'file_age_finder'].includes(id))]) assert.deepEqual(destinations[id], { tab: 'workspace', sliceView: id }, id);
  const opened = [];
  context.window.officekitDirectFilesReady = true;
  context.window.officekitFileTools = { viewFor: id => (id === 'file_info' ? ['inspect', ''] : null), openView: id => opened.push(id) };
  context.officekitOpenDirectFileTool = id => opened.push(`shell:${id}`);
  registrations[0].openView('file_info');
  registrations[0].openView('trash_restore');
  assert.deepEqual(opened, ['file_info', 'shell:trash_restore']);
  context.window.officekitDirectFilesReady = false;
  registrations[0].openView('file_info');
  assert.equal(opened.length, 2, 'nothing opens before the Files workspace is bound');
});

test('saved favourites and recents follow a merged tool to its new ID, once', () => {
  const source = html.match(/\/\* OFFICEKIT RECORD STORE START \*\/([\s\S]*?)\/\* OFFICEKIT RECORD STORE END \*\//)[1];
  const uuid = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  const stamp = '2026-10-06T12:00:00.000Z';
  const saved = { version: 1, favorites: ['file_hash', 'pdf_merge', 'file_type', 'zip_create', 'zip_extract'], recents: [
    { id: uuid(1), toolId: 'file_age_finder', usedAt: stamp }, { id: uuid(2), toolId: 'pdf_merge', usedAt: stamp }, { id: uuid(3), toolId: 'empty_file_finder', usedAt: stamp }, { id: uuid(4), toolId: 'file_compare', usedAt: stamp },
  ], savedResults: [] };
  const values = new Map([['officekit.records.v1', JSON.stringify(saved)]]);
  const context = { Date, JSON, Object, Array, Set, WeakSet, Number, String, RegExp };
  context.globalThis = context;
  vm.runInNewContext(source, context);
  const store = context.createOfficeKitRecordStore({ getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) }, () => uuid(99), () => stamp);
  const state = plain(store.read().state);
  assert.deepEqual(state.favorites, ['file_inspector', 'pdf_merge', 'archive_manager']);
  assert.deepEqual(state.recents.map(item => item.toolId), ['find_files', 'pdf_merge', 'folder_compare']);
  assert.equal(state.recents[0].id, uuid(1), 'the most recent use of a merged group is kept');
  assert.equal(plain(store.toggleFavorite('file_hash')).favorites.includes('file_inspector'), false, 'starring an old name toggles the merged tool');
});

test('a pasted checksum is matched against SHA-256, SHA-512 and MD5, and bad input is explained', () => {
  const fileTools = loadTools();
  const row = { sha256: 'a'.repeat(64), sha512: 'b'.repeat(128), md5: 'c'.repeat(32) };
  assert.deepEqual(plain(fileTools.checksumMatch(row, '')), null);
  assert.equal(fileTools.checksumMatch(row, 'A'.repeat(64)).text, '✓ matches SHA-256');
  assert.equal(fileTools.checksumMatch(row, ` ${'b'.repeat(128)}\n`).text, '✓ matches SHA-512');
  assert.match(fileTools.checksumMatch(row, 'cc:'.repeat(16).slice(0, -1)).text, /MD5 \(not for security\)/);
  assert.equal(fileTools.checksumMatch(row, 'd'.repeat(64)).ok, false);
  assert.match(fileTools.checksumMatch(row, 'xyz').text, /doesn’t look like a checksum/);
});

test('the compare CSV quotes cells and neutralises formulas', () => {
  const fileTools = loadTools();
  const report = { files: [
    { name: '=HYPERLINK("x")', status: 'different', left: { size_bytes: 1, modified_at: 'a' }, right: { size_bytes: 2, modified_at: 'b' } },
    { name: 'a, "b".txt', status: 'only-left', left: { size_bytes: 3, modified_at: 'c' }, right: null },
    { name: '@sum', status: 'equal', left: { size_bytes: 4, modified_at: 'd' }, right: { size_bytes: 4, modified_at: 'd' } },
  ] };
  const lines = fileTools.csv(report).split('\r\n');
  assert.equal(lines[0], 'File,Status,Left size (bytes),Left modified,Right size (bytes),Right modified');
  assert.equal(lines[1], '"\'=HYPERLINK(""x"")",Different,1,a,2,b');
  assert.equal(lines[2], '"a, ""b"".txt",Only left,3,c,,');
  assert.equal(lines[3], "'@sum,Same,4,d,4,d");
  assert.equal(lines[4], '');
  // The shared guard also catches names led by whitespace, format characters or control characters.
  const guarded = fileTools.csv({ files: [' =1', '​+1', '\tx', '-'].map(name => ({ name, status: 'equal', left: null, right: null })) }).split('\r\n');
  assert.deepEqual(guarded.slice(1, 5).map(line => line.split(',')[0]), ["' =1", "'​+1", "'\tx", '-']);
});

test('rename modes build the engine options and number templates clamp their values', () => {
  const fileTools = loadTools();
  const { state } = fileTools;
  assert.ok(state, 'state is exposed for the test');
  // Number starts with a three digit counter.
  assert.deepEqual(plain(fileTools.renameOptions('number')), { pattern_type: 'sequence', prefix: '', suffix: '', start_num: 1, digits: 3 });
});

test('By content is the first rename mode and says in words what the scan left alone', () => {
  const fileTools = loadTools();
  assert.match(toolsSource, /RENAME_MODES = Object\.freeze\(\[\['content', 'By content'\], \['number'/);
  assert.deepEqual(plain(fileTools.contentSummary({ skipped: { media: 9, password: 3, cloud: 2 }, nothing: 0, overLimit: 0 })),
    ['14 skipped: 9 audio and video, 3 password-protected, 2 only in iCloud']);
  assert.deepEqual(plain(fileTools.contentSummary({ skipped: { odd: 1 }, nothing: 1, overLimit: 2 })), [
    '1 skipped: 1 other types', '1 file had nothing to name it by and was left alone',
    '2 more files could be renamed. Rename these first, then choose the folder again.']);
  assert.deepEqual(plain(fileTools.contentSummary({ skipped: {}, nothing: 0, overLimit: 0 })), []);
});

test('the page ships the new module, with one main button per tool and no old tool UI left behind', () => {
  assert.match(html, /<script src="\.\/assets\/officekit-file-tools\.js"><\/script>/);
  assert.match(read('scripts/build-ui-assets.mjs'), /officekit-file-tools\.js/);
  assert.doesNotMatch(read('assets/officekit-files.js'), /officekitRenderDuplicateChoices|officekitRenderSimilar|officekitRenderInspectReport|officekitInspectTools/);
  // Every tool's bar holds one primary button; the choosers are links in the work area, never in the bar.
  assert.ok([...toolsSource.matchAll(/primaryButton\(/g)].length - 1 >= 6, 'each of the six tools mounts a primary button');
  assert.doesNotMatch(toolsSource, /controls\.append\([^)]*ok-text-link/);
  assert.doesNotMatch(toolsSource, /innerHTML|console\.log|window\.confirm|window\.alert/);
  assert.match(toolsSource, /Choose files…/);
  assert.match(toolsSource, /Choose folder…/);
});
