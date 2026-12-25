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
