import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

// Favourites and recents stay in the old page's record store (plan 2026-12-19-redesign-phase-c-catalogue, Task C2).
const code = fs.readFileSync(new URL('../ui/data/records.js', import.meta.url), 'utf8');
const window = {};
vm.runInNewContext(code, { window });
const R = window.OfficeKitRecords;
const KEY = 'officekit.records.v1';
const plain = v => JSON.parse(JSON.stringify(v));

function memory(initial = {}) {
  const data = { ...initial };
  return { data, getItem: k => (k in data ? data[k] : null), setItem: (k, v) => { data[k] = String(v); }, removeItem: k => { delete data[k]; } };
}
let n = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
const store = storage => R.create(storage, uuid, () => new Date(Date.UTC(2026, 11, 19, 9, 0, n)).toISOString());

const OLD = { version: 1, favorites: ['loan_emi', 'pdf_merge'], recents: [{ id: '11111111-1111-4111-8111-111111111111', toolId: 'pdf_split', usedAt: '2026-12-01T10:00:00.000Z' }],
  savedResults: [{ id: '22222222-2222-4222-8222-222222222222', toolId: 'loan_emi', title: 'Car loan', savedAt: '2026-12-01T10:00:00.000Z', inputs: { p: 1 }, result: { emi: 2 } }] };

test('an existing store from the old app reads back unchanged, saved results included', () => {
  const s = memory({ [KEY]: JSON.stringify(OLD) });
  assert.deepEqual(plain(store(s).read().state), OLD);
  store(s).toggleFavorite('units_convert');
  assert.deepEqual(JSON.parse(s.data[KEY]).savedResults, OLD.savedResults);
});

test('merged tools read as the tool that replaced them', () => {
  const s = memory({ [KEY]: JSON.stringify({ ...OLD, favorites: ['image_converter', 'image_batch', 'zip_create'] }) });
  assert.deepEqual(plain(store(s).read().state.favorites), ['image_batch', 'archive_manager']);
  assert.deepEqual(plain(store(s).toggleFavorite('image_resize').favorites), ['archive_manager']);
});

test('recents keep one entry per tool, newest first, at most 50', () => {
  const s = memory(), r = store(s);
  for (let i = 0; i < 60; i++) assert.ok(r.recordRecent(`tool_${i}`).ok);
  r.recordRecent('tool_10');
  const ids = r.read().state.recents.map(x => x.toolId);
  assert.equal(ids.length, 50);
  assert.equal(ids[0], 'tool_10');
  assert.equal(new Set(ids).size, 50);
});

test('a new order must list exactly the starred tools', () => {
  const r = store(memory({ [KEY]: JSON.stringify(OLD) }));
  assert.equal(r.reorderFavorites(['pdf_merge']).code, 'invalid-order');
  assert.deepEqual(plain(r.reorderFavorites(['pdf_merge', 'loan_emi']).favorites), ['pdf_merge', 'loan_emi']);
});

test('a corrupt store is reported and never overwritten', () => {
  const s = memory({ [KEY]: '{"version":1,"favorites":"nope"}' });
  const r = store(s);
  assert.equal(r.read().code, 'corrupt');
  assert.equal(r.toggleFavorite('loan_emi').code, 'corrupt');
  assert.equal(s.data[KEY], '{"version":1,"favorites":"nope"}');
  assert.equal(r.toggleFavorite('Not An Id').code, 'invalid-tool-id');
});

const NOTES = { kind: 'meeting-notes', toolId: 'dictate_stt', title: 'Standup', createdAt: '2026-12-02T10:00:00.000Z', inputs: {}, result: { markdown: '# Notes' } };
test('meeting notes may carry their coach session and nothing else', () => {
  const r = store(memory()), id = '33333333-3333-4333-8333-333333333333';
  assert.equal(r.saveResultSnapshot({ ...NOTES, inputs: { coachSessionId: id } }).ok, true);
  assert.equal(r.read().state.savedResults[0].inputs.coachSessionId, id);
  assert.equal(r.saveResultSnapshot({ ...NOTES, inputs: { coachSessionId: 'c1' } }).ok, false);
  assert.equal(r.saveResultSnapshot({ ...NOTES, inputs: { transcript: 'words' } }).ok, false);
});

test('an edited copy replaces the earlier one in the same write; a failed write keeps the earlier one', () => {
  const s = memory({ [KEY]: JSON.stringify(OLD) }), r = store(s);
  const first = r.saveResultSnapshot(NOTES).snapshot;
  const second = r.saveResultSnapshot({ ...NOTES, result: { markdown: '# Edited' }, replaceId: first.id }).snapshot;
  assert.deepEqual(plain(r.read().state.savedResults.map(x => x.id)), [second.id, OLD.savedResults[0].id]);
  const before = s.data[KEY];
  s.setItem = () => { throw new Error('full'); };
  assert.equal(r.saveResultSnapshot({ ...NOTES, result: { markdown: '# Again' }, replaceId: second.id }).ok, false);
  assert.equal(s.data[KEY], before);
});
