import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { DICTATION_API, dictationCodeSource } from '../scripts/build-app-ui.mjs';

// The gaps recorded in docs/parity/test-migration/browser-media-audio-dictation.md for Meeting Notes, Dictation and
// Clipboard & Snippets Studio, closed. The wire files are closures, so the functions that close a gap are cut out by
// name and run here against 1.0.190's own stores; a function that moves or is renamed fails the cut by name.
const read = file => fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
const audioWire = read('ui/wire/audio.js'), editorsWire = read('ui/wire/editors.js');
const plain = value => JSON.parse(JSON.stringify(value === undefined ? null : value));
const fn = (wire, name, file) => { const found = wire.match(new RegExp(`\\n  (?:async )?function ${name}\\([^]*?\\n  \\}`))?.[0]; assert.ok(found, `${name} is in ${file}`); return found; };
const line = (wire, start, what, file) => { const at = wire.indexOf(`\n  ${start}`); assert.ok(at >= 0, `${what} is in ${file}`); return wire.slice(at + 1, wire.indexOf('\n', at + 1)); };
const memory = (stored = {}) => { const m = new Map(Object.entries(stored)); return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)); }, removeItem: k => { m.delete(k); } }; };
const DAY = 86_400_000;

/* ── Gap 5: an expired own-notes draft goes when Meeting Notes opens ── */
const DRAFTS = 'officekit.meeting.own-notes.v1';
function audioTools(localStorage) {
  const root = { localStorage };
  vm.runInNewContext(read('assets/officekit-audio-tools.js'), { window: root, Object, Array, Number, Math, String, Date, JSON, Map, Set, Promise, Intl });
  return root.OfficeKitAudio;
}

test('opening Meeting Notes deletes the own-notes drafts older than seven days and keeps the rest', () => {
  const now = Date.now();
  const kept = [{ at: now - 1000, text: 'Today', recording: 'r1' }, { at: now - 7 * DAY + 60_000, text: 'Nearly a week' }];
  const storage = memory({ [DRAFTS]: JSON.stringify([kept[0], { at: now - 7 * DAY - 60_000, text: 'Expired' }, kept[1], { at: now - 30 * DAY, text: 'Long gone' }]) });
  const page = vm.runInNewContext(`(() => { ${fn(audioWire, 'tidyDrafts', 'ui/wire/audio.js')}\nreturn { tidyDrafts }; })()`, { AU: audioTools(storage) });
  page.tidyDrafts();
  assert.deepEqual(JSON.parse(storage.getItem(DRAFTS)), kept, 'deleted from this Mac, not only hidden');
  // Storage that cannot be read or written never stops the page from opening.
  const broken = vm.runInNewContext(`(() => { ${fn(audioWire, 'tidyDrafts', 'ui/wire/audio.js')}\nreturn { tidyDrafts }; })()`, { AU: { readDrafts() { throw new Error('storage is off'); } } });
  assert.doesNotThrow(() => broken.tidyDrafts());
  // It runs as the Meeting Notes page opens, and only there.
  assert.match(audioWire, /\n  BESPOKE\['meeting-notes'\]=\(spec,v,t\)=>\{\n    tidyDrafts\(\);/);
  assert.equal(audioWire.split('tidyDrafts()').length, 3, 'defined once, called once');
});

/* ── Gap 6: an edit to a transcript is offered to the suggestion store ── */
const dictationCode = storage => vm.runInNewContext(`const window={localStorage:store};let dictationSmartPreferencesStore=null;${dictationCodeSource(read('legacy/index.html'))};(${DICTATION_API})`,
  { store: storage, Date, JSON, Object, Array, Number, Math, String, Error, Set, Map, RegExp });
function editing(entries = []) {
  const storage = memory(), code = dictationCode(storage), sugg = code.suggestions(storage);
  const window = { OfficeKitDictation: { stores: { sugg }, entries: () => entries } };
  const page = vm.runInNewContext(`(() => { ${fn(audioWire, 'learnFromEdit', 'ui/wire/audio.js')}\nreturn { learnFromEdit }; })()`, { window });
  return { page, sugg, window, list: () => plain(sugg.list()) };
}

test('a corrected name is suggested once, measured from the text as it was last left', () => {
  const { page, list } = editing();
  const r = { text: 'Please email sedu about the report.', tab: 'transcript' };
  page.learnFromEdit(r);
  assert.deepEqual(list(), [], 'no edit, no suggestion');
  // The page keeps the text as it was before the first keystroke (r.base), then the edit.
  r.base = r.text; r.text = 'Please email Sedhu about the report.';
  page.learnFromEdit(r);
  assert.deepEqual(list(), [{ source: 'sedu', replacement: 'Sedhu' }]);
  assert.equal(r.base, r.text, 'the next edit is compared with this one');
  page.learnFromEdit(r);
  r.text = 'Please email Sedhu about the big report.';
  page.learnFromEdit(r);
  assert.deepEqual(list(), [{ source: 'sedu', replacement: 'Sedhu' }], 'an added word is not a correction');
  // An ordinary rewrite suggests nothing.
  const other = editing();
  other.page.learnFromEdit({ base: 'We ship on Friday afternoon.', text: 'We deliver on Monday morning.', tab: 'transcript' });
  assert.deepEqual(other.list(), []);
});

test('a word already in the dictionary, an English translation, and a missing or broken store suggest nothing and never throw', () => {
  const known = editing([{ source: 'sedu', replacement: 'Sedhu' }]);
  known.page.learnFromEdit({ base: 'Ask sedu.', text: 'Ask Sedhu.', tab: 'transcript' });
  assert.deepEqual(known.list(), []);
  // The Translation tab edits the English text, not what was heard: r.base is only ever the transcript's.
  const { page, window, list } = editing();
  page.learnFromEdit({ text: 'Ask Sedhu.', translation: 'Ask Sedhu.', tab: 'translation' });
  assert.deepEqual(list(), []);
  window.OfficeKitDictation = null;
  assert.doesNotThrow(() => page.learnFromEdit({ base: 'Ask sedu.', text: 'Ask Sedhu.', tab: 'transcript' }));
  window.OfficeKitDictation = { stores: { sugg: null }, entries: () => [] };
  assert.doesNotThrow(() => page.learnFromEdit({ base: 'Ask sedu.', text: 'Ask Sedhu.', tab: 'transcript' }));
  const r = { base: 'Ask sedu.', text: 'Ask Sedhu.', tab: 'transcript' };
  window.OfficeKitDictation = { stores: { sugg: { learn() { throw new Error('storage is full'); } } }, entries: () => [] };
  assert.doesNotThrow(() => page.learnFromEdit(r));
  assert.equal(r.base, 'Ask Sedhu.');
});

test('the transcript editor keeps the text as it was before the first keystroke and learns when the field is left', () => {
  // Typing: the baseline is taken before the text changes, on the transcript only.
  assert.match(audioWire, /else \{ if\(r\.base===undefined\) r\.base=r\.text; r\.text=e\.target\.value;/, 'the textarea');
  assert.match(audioWire, /if\(e\.target\.matches\('\[data-cvl\]'\)\)\{ if\(r\.base===undefined\) r\.base=r\.text; r\.text=SP\.setTurn\(/, 'a turn of a conversation');
  // Leaving the field (1.0.190 listened for the textarea's change event).
  assert.match(audioWire, /v\.onchange=e=>\{ if\(st\.spec===spec&&e\.target\.matches\('\[data-audedit\]'\)&&V\.result&&V\.result\.tab!=='translation'\) learnFromEdit\(V\.result\); \};/);
  assert.match(audioWire, /v\.onfocusout=e=>\{ if\(st\.spec===spec&&e\.target\.matches\('\[data-cvl\]'\)\) learnFromEdit\(V\.result\); \};/);
});

/* ── Gap 7: the Dictation tab of Clipboard & Snippets Studio ── */
function dictationList(history, { locked = false } = {}) {
  const window = { OfficeKitAudioHistory: history };
  return vm.runInNewContext(`(() => { ${line(editorsWire, 'const CK_SAID=', 'CK_SAID', 'ui/wire/editors.js')}\n${fn(editorsWire, 'ckDictations', 'ui/wire/editors.js')}\n${line(editorsWire, 'const ckSaidMeta=', 'ckSaidMeta', 'ui/wire/editors.js')}\nreturn { ckDictations, ckSaidMeta }; })()`,
    { window, ckFree: () => locked, String, Date, Number });
}
const HISTORY = [
  { id: 'h1', text: 'Hey I used a service called Biswok', source: 'push-to-talk', createdAt: '2026-12-25T09:30:00.000Z' },
  { id: 'h2', text: 'This should be a compact view', source: 'meeting', createdAt: '2026-12-24T09:30:00.000Z' },
  { id: 'h3', text: '   ', source: 'push-to-talk', createdAt: '2026-12-24T09:00:00.000Z' },
  { id: 'h4', source: 'push-to-talk', failure: { kind: 'no-speech' }, createdAt: '2026-12-24T08:00:00.000Z' },
  { id: 'h5', text: 'From a file', source: 'audio-file', createdAt: 'not a date' },
];

test('the Dictation tab lists the transcripts of History that have words, in its order, filtered by the search', () => {
  const page = dictationList({ list: () => HISTORY });
  assert.deepEqual(plain(page.ckDictations('').map(x => x.id)), ['h1', 'h2', 'h5'], '1.0.190 officekitDictationEntries');
  assert.deepEqual(plain(page.ckDictations('  COMPACT ').map(x => x.id)), ['h2'], 'the search ignores case and outer spaces');
  assert.deepEqual(plain(page.ckDictations('nothing').map(x => x.id)), []);
  assert.deepEqual(plain(page.ckDictations(undefined).map(x => x.id)), ['h1', 'h2', 'h5']);
  // No history, a history that cannot be read, and a Mac without a license all give an empty list.
  assert.deepEqual(plain(dictationList(null).ckDictations('')), []);
  assert.deepEqual(plain(dictationList({ list() { throw new Error('unreadable'); } }).ckDictations('')), []);
  assert.deepEqual(plain(dictationList({ list: () => 'no' }).ckDictations('')), []);
  assert.deepEqual(plain(dictationList({ list: () => HISTORY }, { locked: true }).ckDictations('')), []);
  // Under each: when it was said and how (1.0.190's own labels); a date that cannot be read is left out.
  const when = new Date(HISTORY[0].createdAt).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  assert.equal(page.ckSaidMeta(HISTORY[0]), `${when} · push-to-talk`);
  assert.equal(page.ckSaidMeta(HISTORY[4]), 'audio file');
  assert.equal(page.ckSaidMeta({ text: 'x', source: 'something new', createdAt: 'x' }), '');
});

test('a transcript is read-only in the Studio: no Delete, Pin, Save as Snippet, Transform or template, and no row actions', () => {
  const insp = editorsWire.slice(editorsWire.indexOf('    const inspHTML=()=>{'), editorsWire.indexOf('    const preview=()=>{'));
  assert.match(insp, /if\(said\) return `<div class="pg-ihead"><h3>Dictation<\/h3>[^\n]*<textarea class="ta pg-ita" data-pgiedit readonly aria-label="Transcript, read-only" spellcheck="false">\$\{esc\(s\)\}<\/textarea>`;/);
  const saidPart = insp.slice(insp.indexOf('if(said) return'), insp.indexOf('\n', insp.indexOf('if(said) return')));
  for (const control of ['data-pgcdel', 'data-pgpin', 'data-pgsas', 'data-pgtf', 'data-pgtpl', 'data-pgsedit', 'data-pgsrm']) assert.ok(!saidPart.includes(control), `${control} is not offered for a transcript`);
  // The list is the history's, and the search text of this tab is not sent to the clipboard store.
  assert.match(editorsWire, /tab\(\)==='Dictation'\?ckDictations\(ts\.q\):CK\.clips;/);
  assert.match(editorsWire, /const snip=ckTab\(\)==='Snippets', q=ckTab\(\)==='Dictation'\?'':ts\.q\|\|'';/);
});
