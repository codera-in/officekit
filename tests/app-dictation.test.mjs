import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { dictationCodeSource } from '../scripts/build-app-ui.mjs';

// Push-to-talk (plan 2026-12-20-redesign-phase-f-settings, F-1): 1.0.190's dictation stores, key codes, model table and
// steps records are cut from legacy/index.html. The build stops by name when any of them moves or answers differently.
const html = fs.readFileSync(new URL('../legacy/index.html', import.meta.url), 'utf8');
const change = (s, a, b) => { assert.ok(s.includes(a), a); return s.replace(a, b); };
const named = /build-app-ui: the 1\.0\.190 dictation code in legacy\/index\.html could not be used/;

test('the dictation stores and helpers are cut whole', () => {
  const cuts = dictationCodeSource(html);
  for (const s of ["const KEY = 'officekit.dictation.dictionary.v1';", "const KEY = 'officekit.dictation.app-modes.v1';", "const key = 'officekit.dictation.hotkey-enabled';",
    'function readStoredCustomHotkey()', 'const macDictationKeyCodes', 'const DICTATION_MODEL_DETAILS', 'function dictationFailureRecord(kind, message, payload)']) assert.ok(cuts.includes(s), s);
});

test('the build stops by name when the dictation code moves or answers differently', () => {
  assert.throws(() => dictationCodeSource(change(html, 'function readStoredCustomHotkey() {', 'function readCustomHotkey() {')), named);
  assert.throws(() => dictationCodeSource(change(html, 'smartCleanup: true, appContext: true, fieldText: false', 'smartCleanup: false, appContext: true, fieldText: false')), named);
  assert.throws(() => dictationCodeSource(change(html, 'KeyD: 2,', 'KeyD: 3,')), named);
  assert.throws(() => dictationCodeSource(change(html, 'return entries.filter(entry => !entry.source)', 'return entries.filter(entry => entry.source)')), named);
});
