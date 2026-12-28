import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// The record store moved unchanged from the 1.0.190 page into ui/data/records.js (window.OfficeKitRecords.create); the
// meeting-notes save that uses it is saveMeetingNotes in ui/wire/audio.js.
const source = fs.readFileSync(path.join(root, 'ui/data/records.js'), 'utf8');
const audio = fs.readFileSync(path.join(root, 'ui/wire/audio.js'), 'utf8');
assert.match(source, /\/\* OFFICEKIT RECORD STORE START \*\/[\s\S]*?\/\* OFFICEKIT RECORD STORE END \*\//, 'the testable versioned local-record store exists in the application');

function makeStore(initial = null, options = {}) {
  const values = new Map();
  if (initial !== null) values.set('officekit.records.v1', initial);
  let nextId = 0;
  const storage = {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => {
      if (options.failWrites) throw new Error('quota exceeded');
      values.set(key, value);
    },
  };
  const context = { window: {}, Date, JSON, Object, Array, Set, WeakSet, Number, String, RegExp };
  vm.runInNewContext(source, context);
  const store = context.window.OfficeKitRecords.create(
    storage,
    options.idFactory || (() => `00000000-0000-4000-8000-${String(++nextId).padStart(12, '0')}`),
    () => '2026-10-06T12:00:00.000Z',
  );
  return { store, values };
}

test('reorderFavorites saves a new order of exactly the starred tools and rejects anything else', () => {
  const { store } = makeStore();
  for (const id of ['pdf_merge', 'loan_emi', 'system_info']) store.toggleFavorite(id);
  const moved = store.reorderFavorites(['system_info', 'pdf_merge', 'loan_emi']);
  assert.equal(moved.ok, true);
  assert.deepEqual(JSON.parse(JSON.stringify(store.read().state.favorites)), ['system_info', 'pdf_merge', 'loan_emi']);
  for (const bad of [['pdf_merge', 'loan_emi'], ['pdf_merge', 'pdf_merge', 'loan_emi'], ['pdf_merge', 'loan_emi', 'system_info', 'extra'], ['pdf_merge', 'loan_emi', 'unstarred']]) {
    assert.equal(store.reorderFavorites(bad).code, 'invalid-order', JSON.stringify(bad));
  }
  assert.equal(store.reorderFavorites('nope').code, 'invalid-tool-id');
  assert.equal(store.reorderFavorites(['Bad Id!']).code, 'invalid-tool-id');
  assert.deepEqual(JSON.parse(JSON.stringify(store.read().state.favorites)), ['system_info', 'pdf_merge', 'loan_emi'], 'a rejected order changes nothing');
});

test('a failed write is reported for reorder, and clearRecents forgets history only', () => {
  const failing = makeStore(JSON.stringify({ version: 1, favorites: ['pdf_merge', 'loan_emi'], recents: [], savedResults: [] }), { failWrites: true });
  assert.equal(failing.store.reorderFavorites(['loan_emi', 'pdf_merge']).code, 'storage-unavailable');
  assert.equal(failing.store.clearRecents().code, 'storage-unavailable');
  const { store } = makeStore();
  store.toggleFavorite('pdf_merge');
  store.recordRecent('loan_emi');
  assert.equal(store.read().state.recents.length, 1);
  assert.equal(store.clearRecents().ok, true);
  const after = store.read().state;
  assert.equal(after.recents.length, 0);
  assert.deepEqual(JSON.parse(JSON.stringify(after.favorites)), ['pdf_merge'], 'favourites stay');
});

test('favorites use stable tool IDs and toggle without duplicate records', () => {
  const { store } = makeStore();
  const added = store.toggleFavorite('loan_emi');
  assert.equal(added.ok, true);
  assert.deepEqual(JSON.parse(JSON.stringify(added.favorites)), ['loan_emi']);
  const removed = store.toggleFavorite('loan_emi');
  assert.equal(removed.ok, true);
  assert.deepEqual(JSON.parse(JSON.stringify(removed.favorites)), []);
  assert.equal(store.toggleFavorite('../image_converter').code, 'invalid-tool-id');
});

test('recents stay bounded at 50 without evicting saved result snapshots', () => {
  const { store } = makeStore();
  const saved = store.saveResultSnapshot({
    toolId: 'calculator.loan-emi', title: 'April loan', inputs: { principal: 300000 }, result: { emi: 10100.25 },
  });
  assert.equal(saved.ok, true);
  for (let index = 0; index < 100; index += 1) store.recordRecent(`tool-${index}`);
  const state = store.read();
  assert.equal(state.ok, true);
  assert.equal(state.state.recents.length, 50);
  assert.equal(state.state.recents[0].toolId, 'tool-99');
  assert.equal(state.state.savedResults.length, 1);
  assert.equal(state.state.savedResults[0].id, saved.snapshot.id);
});

test('saved result snapshots are independent of later input/result mutation', () => {
  const { store } = makeStore();
  const inputs = { principal: 1000, options: { term: 12 } };
  const result = { total: 1100, schedule: [{ month: 1, balance: 1000 }] };
  const saved = store.saveResultSnapshot({ toolId: 'calculator.simple-interest', title: 'Saved', inputs, result });
  assert.equal(saved.ok, true);
  inputs.principal = 9;
  result.schedule[0].balance = 9;
  const reopened = store.read().state.savedResults[0];
  assert.equal(reopened.inputs.principal, 1000);
  assert.equal(reopened.result.schedule[0].balance, 1000);
});

test('meeting-note bookmarks preserve edited Markdown but never require transcript or audio persistence', () => {
  const { store, values } = makeStore();
  const markdown = '## Decisions\n- Ship Friday.\n\n## Full Transcript\nThe team agreed.\n\n<script>alert(1)</script>';
  const saved = store.saveResultSnapshot({
    kind: 'meeting-notes', toolId: 'dictate_stt', title: 'Meeting notes', inputs: {}, result: { markdown },
  });
  assert.equal(saved.ok, true);
  assert.equal(saved.snapshot.kind, 'meeting-notes');
  assert.deepEqual(JSON.parse(JSON.stringify(saved.snapshot.inputs)), {});
  assert.deepEqual(JSON.parse(JSON.stringify(saved.snapshot.result)), { markdown });
  assert.equal(store.read().state.savedResults[0].result.markdown, markdown);
  const storedSnapshot = JSON.parse(values.get('officekit.records.v1')).savedResults[0];
  assert.deepEqual(Object.keys(storedSnapshot).sort(), ['id', 'inputs', 'kind', 'result', 'savedAt', 'title', 'toolId'].sort());
  assert.deepEqual(storedSnapshot.inputs, {});
  assert.deepEqual(Object.keys(storedSnapshot.result), ['markdown']);
  assert.match(storedSnapshot.result.markdown, /## Full Transcript/);

  assert.equal(store.saveResultSnapshot({ kind: 'meeting-notes', toolId: 'dictate_stt', title: 'Empty', inputs: {}, result: { markdown: '  ' } }).code, 'invalid-snapshot');
  assert.equal(store.saveResultSnapshot({ kind: 'meeting-notes', toolId: 'dictate_stt', title: 'Too large', inputs: {}, result: { markdown: 'x'.repeat(262145) } }).code, 'snapshot-too-large');
  assert.equal(store.saveResultSnapshot({ kind: 'unknown', toolId: 'dictate_stt', title: 'Unknown', inputs: {}, result: { markdown } }).code, 'invalid-snapshot');
  assert.equal(store.read().state.savedResults.length, 1);
});

test('notes keep how their title was made, and an unknown title source is refused', () => {
  for (const titleSource of ['calendar', 'generated', 'date']) {
    const { store } = makeStore();
    const saved = store.saveResultSnapshot({ kind: 'meeting-notes', toolId: 'dictate_stt', title: 'Design review', inputs: { titleSource }, result: { markdown: 'Notes' } });
    assert.equal(saved.ok, true, `titleSource ${titleSource} is saved`);
    assert.equal(store.read().state.savedResults[0].inputs.titleSource, titleSource);
  }
  for (const inputs of [{ titleSource: 'other' }, { titleSource: 7 }, { titleSource: 'calendar', transcript: 'x' }]) {
    const { store } = makeStore();
    assert.equal(store.saveResultSnapshot({ kind: 'meeting-notes', toolId: 'dictate_stt', title: 'Design review', inputs, result: { markdown: 'Notes' } }).code, 'invalid-snapshot', JSON.stringify(inputs));
  }
});

test('a coached meeting saves with its coach note, and any other input is still refused', () => {
  const { store } = makeStore();
  const save = inputs => store.saveResultSnapshot({
    kind: 'meeting-notes', toolId: 'dictate_stt', title: 'Coached meeting', inputs, result: { markdown: 'Notes' },
  });
  const coachSessionId = '7d9f2c1e-52ab-4c3d-9e8f-0123456789ab';
  const saved = save({ coachSessionId });
  assert.equal(saved.ok, true, 'the notes of a coached meeting are saved');
  assert.equal(store.read().ok, true, 'the store still reads after saving it');
  assert.equal(store.read().state.savedResults[0].inputs.coachSessionId, coachSessionId);
  for (const inputs of [{ coachSessionId: '' }, { coachSessionId: 'session-1' }, { coachSessionId: 7 }, { coachSessionId, transcript: 'x' }, { transcript: 'x' }]) {
    assert.equal(save(inputs).code, 'invalid-snapshot', JSON.stringify(inputs));
  }
  assert.equal(store.read().state.savedResults.length, 1);
});

// The new window's saveMeetingNotes(result), as it ships. 1.0.190's options map onto the meeting's result: replaceId is
// the copy the result already has (snapshotId), newRecording is a result that came from a recording rather than from
// Saved meetings, and a failure is said on the meeting's status line.
function notesSaver(store, markdown = '## Notes') {
  const body = audio.match(/\n  function saveMeetingNotes\(r\)\{[\s\S]*?\n  \}\n/)?.[0];
  assert.ok(body, 'saveMeetingNotes exists in the application');
  let notes = markdown;
  const context = {
    errors: [], reasons: [], REC: store, Date, A: { calendar: null },
    recFail(code) { context.reasons.push(code); },
    say(where, message, tone) { context.errors.push([where, message, tone].join(' · ')); },
    setNotes(value) { notes = value; },
    save: (options = {}) => context.saveMeetingNotes({ notes, title: options.title, from: options.newRecording ? 'record' : 'saved', snapshotId: options.replaceId || null, coachSessionId: options.coachSessionId || null }),
  };
  const title = audio.split('\n').filter(l => l.startsWith('  const meetingTitle='));
  assert.equal(title.length, 1, 'one meetingTitle in ui/wire/audio.js');
  // meetingTitle reads the title rules from ui/data/meeting-titles.js, which the application loads first.
  const titles = fs.readFileSync(path.join(root, 'ui/data/meeting-titles.js'), 'utf8');
  vm.runInNewContext(`${titles}\n${title[0]}\n${body}; globalThis.saveMeetingNotes = saveMeetingNotes;`, context);
  return context;
}
const NOT_SAVED = 'meeting · Could not save these notes. Your edited notes are unchanged. · bad';

test('a new title on the same notes is saved; the same title again adds nothing', () => {
  const { store } = makeStore();
  const context = notesSaver(store);
  const first = context.save({ quiet: true, newRecording: true, title: 'Budget review' });
  const renamed = context.save({ quiet: true, replaceId: first, title: 'Budget review (final)' });
  assert.notEqual(renamed, first, 'the renamed notes are a new saved copy');
  const results = store.read().state.savedResults;
  assert.equal(results.length, 1, 'it replaces the earlier copy');
  assert.equal(results[0].title, 'Budget review (final)');
  assert.equal(context.save({ quiet: true, replaceId: renamed, title: 'Budget review (final)' }), renamed, 'the same title again adds nothing');
});

test('notes saved before their coach note arrives are linked to it, not left as an unlinked copy', () => {
  const { store } = makeStore();
  const context = notesSaver(store);
  const coachSessionId = '7d9f2c1e-52ab-4c3d-9e8f-0123456789ab';
  const first = context.save({ quiet: true });
  const linked = context.save({ quiet: true, replaceId: first, coachSessionId });
  const results = store.read().state.savedResults;
  assert.equal(results.length, 1, 'the linked copy replaces the first');
  assert.equal(results[0].id, linked);
  assert.equal(results[0].inputs.coachSessionId, coachSessionId);
  assert.equal(context.save({ quiet: true, coachSessionId }), linked, 'saving the same notes again adds nothing');
  assert.equal(context.save({ quiet: true }), linked, 'an unlinked save of the same notes keeps the link');
});

test('a meeting whose notes match another meeting never takes over or deletes that meeting', () => {
  const { store } = makeStore();
  const context = notesSaver(store);
  const [coachA, coachB] = ['7d9f2c1e-52ab-4c3d-9e8f-0123456789ab', '8d9f2c1e-52ab-4c3d-9e8f-0123456789ab'];
  const a = context.save({ quiet: true, newRecording: true, coachSessionId: coachA });
  const b = context.save({ quiet: true, newRecording: true });
  assert.notEqual(b, a, 'the second meeting has its own copy');
  const linked = context.save({ quiet: true, newRecording: true, replaceId: b, coachSessionId: coachB });
  const links = () => Object.fromEntries(store.read().state.savedResults.map(item => [item.id, item.inputs.coachSessionId]));
  assert.deepEqual(links(), { [linked]: coachB, [a]: coachA });
  assert.equal(context.save({ quiet: true, newRecording: true, replaceId: linked, coachSessionId: coachB }), linked, 'saving it again adds nothing');

  // Edited until it reads like the other meeting, it is still its own meeting.
  context.setNotes('## Different');
  const edited = context.save({ quiet: true, replaceId: linked, coachSessionId: coachB });
  context.setNotes('## Notes');
  const back = context.save({ quiet: true, replaceId: edited, coachSessionId: coachB });
  assert.notEqual(back, a);
  assert.deepEqual(links(), { [back]: coachB, [a]: coachA });
});

test('linking a coach note in a nearly full store swaps the copy in one write, and a failed swap keeps the first', () => {
  const options = {};
  const { store, values } = makeStore(null, options);
  const context = notesSaver(store);
  let last;
  for (let index = 0; index < 7; index += 1) {
    context.setNotes(`${index}`.padEnd(262_144, 'x'));
    last = context.save({ quiet: true, newRecording: true });
    assert.ok(last);
  }
  const linked = context.save({ quiet: true, newRecording: true, replaceId: last, coachSessionId: '7d9f2c1e-52ab-4c3d-9e8f-0123456789ab' });
  assert.deepEqual(context.errors, []);
  assert.ok(linked);
  assert.equal(store.read().state.savedResults.length, 7);

  context.setNotes('8'.padEnd(262_144, 'x'));
  assert.equal(context.save({ quiet: true, newRecording: true }), null, 'an eighth does not fit');
  assert.deepEqual(context.errors, [NOT_SAVED]);
  assert.deepEqual(context.reasons, ['storage-full'], 'and the store\'s reason goes with it');
  assert.ok(store.read().state.savedResults.some(item => item.id === linked), 'what was saved is still there');

  const before = values.get('officekit.records.v1');
  options.failWrites = true;
  context.setNotes('An edit that cannot be written');
  assert.equal(context.save({ quiet: true, newRecording: true, replaceId: linked }), null);
  assert.equal(values.get('officekit.records.v1'), before, 'the copy it would have replaced is untouched');
});

test('meeting-note bookmark accepts the declared maximum and returns a clean error one character over', () => {
  const { store, values } = makeStore();
  const max = store.saveResultSnapshot({
    kind: 'meeting-notes', toolId: 'dictate_stt', title: 'Maximum notes', inputs: {}, result: { markdown: 'x'.repeat(262144) },
  });
  assert.equal(max.ok, true);
  const before = values.get('officekit.records.v1');
  const over = store.saveResultSnapshot({
    kind: 'meeting-notes', toolId: 'dictate_stt', title: 'Too long', inputs: {}, result: { markdown: 'x'.repeat(262145) },
  });
  assert.equal(over.code, 'snapshot-too-large');
  assert.equal(values.get('officekit.records.v1'), before);
  assert.equal(store.read().state.savedResults[0].result.markdown.length, 262144);
});

test('meeting-note save reports unavailable storage without claiming success or discarding editor content', () => {
  const { store, values } = makeStore(null, { failWrites: true });
  const before = values.get('officekit.records.v1') ?? null;
  const result = store.saveResultSnapshot({
    kind: 'meeting-notes', toolId: 'dictate_stt', title: 'Storage failure', inputs: {}, result: { markdown: 'Notes remain in the editor.' },
  });
  assert.equal(result.code, 'storage-unavailable');
  assert.equal(values.get('officekit.records.v1') ?? null, before);
});

test('saved result snapshots retain a valid calculation time while accepting older stored records', () => {
  const { store, values } = makeStore();
  const saved = store.saveResultSnapshot({
    toolId: 'calculator.loan-emi', title: 'Timed result', createdAt: '2026-10-06T11:59:00.000Z',
    inputs: { principal: 1000 }, result: { total: 1100 },
  });
  assert.equal(saved.ok, true);
  assert.equal(saved.snapshot.createdAt, '2026-10-06T11:59:00.000Z');
  assert.equal(store.read().state.savedResults[0].createdAt, saved.snapshot.createdAt);

  const older = JSON.parse(values.get('officekit.records.v1'));
  delete older.savedResults[0].createdAt;
  values.set('officekit.records.v1', JSON.stringify(older));
  assert.equal(store.read().ok, true);
});

test('invalid calculation times are rejected without changing the record store', () => {
  const { store, values } = makeStore();
  const before = values.get('officekit.records.v1') ?? null;
  const result = store.saveResultSnapshot({
    toolId: 'calculator.x', title: 'Bad time', createdAt: 'not-a-time', inputs: {}, result: { total: 1 },
  });
  assert.equal(result.code, 'invalid-id-or-time');
  assert.equal(values.get('officekit.records.v1') ?? null, before);
});

test('sensitive fields and oversized/non-JSON snapshots are rejected without persistence', () => {
  const { store } = makeStore();
  for (const inputs of [
    { password: 'do not save' },
    { nested: { access_token: 'do not save' } },
    { jwt: 'do not save' },
  ]) {
    assert.equal(store.saveResultSnapshot({ toolId: 'dev.jwt', title: 'Sensitive', inputs, result: {} }).code, 'sensitive-input');
  }
  const circular = {};
  circular.self = circular;
  assert.equal(store.saveResultSnapshot({ toolId: 'calculator.x', title: 'bad', inputs: {}, result: circular }).code, 'invalid-snapshot');
  assert.equal(store.saveResultSnapshot({ toolId: 'calculator.x', title: 'large', inputs: {}, result: { text: 'x'.repeat(140_000) } }).code, 'snapshot-too-large');
  assert.equal(store.read().state.savedResults.length, 0);
});

test('corrupt and unknown-version state fails closed instead of being overwritten', () => {
  for (const raw of ['{broken', JSON.stringify({ version: 99, favorites: [], recents: [], savedResults: [] })]) {
    const { store, values } = makeStore(raw);
    const result = store.recordRecent('image_converter');
    assert.equal(result.ok, false);
    assert.match(result.code, /corrupt|unsupported-version/);
    assert.equal(values.get('officekit.records.v1'), raw);
  }
});

test('storage quota failures preserve previous records and return a recoverable error', () => {
  const { store, values } = makeStore(null, { failWrites: true });
  const result = store.recordRecent('image_converter');
  assert.equal(result.ok, false);
  assert.equal(result.code, 'storage-unavailable');
  assert.equal(values.has('officekit.records.v1'), false);
});

test('aggregate storage cap refuses a new bookmark without evicting existing bookmarks', () => {
  const { store, values } = makeStore();
  let last;
  let rejected = null;
  for (let index = 0; index < 30; index += 1) {
    last = store.saveResultSnapshot({
      toolId: `tool-${index}`, title: `Snapshot ${index}`, inputs: {}, result: { text: 'x'.repeat(100_000) },
    });
    if (!last.ok) {
      rejected = last;
      break;
    }
  }
  assert.equal(rejected?.code, 'storage-full');
  const before = values.get('officekit.records.v1');
  assert.equal(store.read().state.savedResults.length, 19);
  assert.equal(store.saveResultSnapshot({
    toolId: 'still-full', title: 'Still full', inputs: {}, result: { text: 'y'.repeat(100_000) },
  }).code, 'storage-full');
  assert.equal(values.get('officekit.records.v1'), before);
});

test('an explicitly deleted bookmark is removed while other saved results survive', () => {
  const { store } = makeStore();
  const first = store.saveResultSnapshot({ toolId: 'calc.a', title: 'First', inputs: {}, result: { value: 1 } });
  const second = store.saveResultSnapshot({ toolId: 'calc.b', title: 'Second', inputs: {}, result: { value: 2 } });
  assert.equal(store.deleteSavedResult(first.snapshot.id).ok, true);
  assert.deepEqual(store.read().state.savedResults.map(item => item.id), [second.snapshot.id]);
});

test('duplicate recent IDs are rejected without corrupting the existing list', () => {
  const fixed = () => '00000000-0000-4000-8000-000000000001';
  const { store } = makeStore(null, { idFactory: fixed });
  assert.equal(store.recordRecent('tool-one').ok, true);
  assert.equal(store.recordRecent('tool-two').code, 'id-collision');
  assert.deepEqual(JSON.parse(JSON.stringify(store.read().state.recents.map(item => item.toolId))), ['tool-one']);
});
