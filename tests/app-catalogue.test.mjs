import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

// The real catalogue in the prototype's tool shape (plan 2026-12-19-redesign-phase-c-catalogue, Task C1).
const code = fs.readFileSync(new URL('../ui/data/catalogue.js', import.meta.url), 'utf8');
const window = {};
vm.runInNewContext(code, { window });
const C = window.OfficeKitCatalogue;
const plain = v => JSON.parse(JSON.stringify(v));

const rec = (id, category, extra = {}) => ({ id, name: `Name ${id}`, category, tab: 'x', desc: `Does ${id}`, icon: 'fa-x', keywords: [], ...extra });
const RESPONSE = { tools: [
  rec('loan_emi', 'Calculators'), rec('pdf_merge', 'PDF & Documents'), rec('network_diagnostics', 'Developer & network'),
  rec('qr_generator', 'Images'), rec('image_converter', 'Images', { search_only: true }),
  rec('folder_compare', 'File Utilities', { also_in: ['Developer & network'] }), rec('units_convert', 'Unit Converters'),
] };

test('records map to the prototype shape, with free and paid from the licence rule', () => {
  const { all } = plain(C.toCatalogue(RESPONSE));
  assert.deepEqual(all[0], { id: 'loan_emi', n: 'Name loan_emi', c: 'Calculators', d: 'Does loan_emi', free: true, also: [], so: false });
  const free = Object.fromEntries(all.map(t => [t.id, t.free]));
  assert.deepEqual(free, { loan_emi: true, pdf_merge: false, network_diagnostics: false, qr_generator: true, image_converter: false, folder_compare: false, units_convert: true });
});

test('search-only tools are searchable but not browsed; also_in lists the extra categories', () => {
  const { all, browse } = plain(C.toCatalogue(RESPONSE));
  assert.ok(all.some(t => t.id === 'image_converter' && t.so));
  assert.ok(!browse.some(t => t.id === 'image_converter'));
  assert.equal(browse.length, 6);
  assert.deepEqual(all.find(t => t.id === 'folder_compare').also, ['Developer & network']);
});

test('records without an id or name are dropped; a response without tools is an error', () => {
  const { all } = C.toCatalogue({ tools: [{ name: 'x', category: 'PDF & Documents' }, { id: 'pdf_split', category: 'PDF & Documents' }, null, rec('pdf_split', 'PDF & Documents')] });
  assert.deepEqual(all.map(t => t.id), ['pdf_split']);
  assert.throws(() => C.toCatalogue({}));
  assert.throws(() => C.toCatalogue(null));
});

test('isFree follows FREE_TOOL_IDS, FREE_TOOL_CATEGORIES and PAID_TOOL_IDS', () => {
  assert.equal(C.isFree({ id: 'clipboard_manager', c: 'Developer & network' }), false);
  assert.equal(C.isFree({ id: 'json_format', c: 'Developer & network' }), true);
  assert.equal(C.isFree({ id: 'image_batch', c: 'Images' }), false);
});

test('toIntakeFiles keeps the valid files and refuses a list where none are valid', () => {
  const ok = { id: 'f1', name: 'a.pdf', size_bytes: 10 };
  assert.deepEqual(plain(C.toIntakeFiles({ files: [ok, { id: 'f2', name: '', size_bytes: 5 }] })).map(f => f.name), ['a.pdf']);
  // Every file fails validation: an error the caller reports, never an empty list it reads files[0] of.
  assert.throws(() => C.toIntakeFiles({ files: [{ id: 'f2', name: '', size_bytes: 5 }, { id: 'f3', name: 'b.pdf', size_bytes: -1 }, null] }));
  assert.throws(() => C.toIntakeFiles({ files: [] }));
});
