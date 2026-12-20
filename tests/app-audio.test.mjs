import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { audioCodeSource } from '../scripts/build-app-ui.mjs';

// Audio (plan 2026-12-20-redesign-phase-d6-audio-remaining, D6-2): 1.0.190's transcript History store and "How it was
// made" helpers are cut from legacy/index.html; the audio tools' model and the saved-meeting card's driver run whole.
// The build stops by name when any of them moves or answers differently.
const read = p => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const html = read('legacy/index.html'), tools = read('assets/officekit-audio-tools.js'), card = read('assets/officekit-meeting-card.js');
const change = (s, a, b) => { assert.ok(s.includes(a), a); return s.replace(a, b); };
const named = where => new RegExp(`build-app-ui: the 1\\.0\\.190 audio code in ${where.replace(/[./]/g, '\\$&')} could not be used`);

test('the History store and steps helpers are cut whole; the audio model and meeting card run whole', () => {
  const out = audioCodeSource(html, tools, card);
  assert.ok(out.cuts.includes("const KEY = 'officekit.dictation.history.v1';"));
  assert.ok(out.cuts.includes('function dictationFailureSummary(entry)'));
  assert.equal(out.audioTools, tools);
  assert.equal(out.meetingCard, card);
});

test('the build stops by name when the audio code moves or answers differently', () => {
  assert.throws(() => audioCodeSource(change(html, 'const MAX_ENTRIES = 25;', 'const MAX_ENTRIES = 1;'), tools, card), named('legacy/index.html'));
  assert.throws(() => audioCodeSource(change(html, 'function dictationWordDiff(before, after) {', 'function dictationDiff(before, after) {'), tools, card), named('legacy/index.html'));
  assert.throws(() => audioCodeSource(change(html, "'capture-error': 'Capture error',", "'capture-error': 'Mic error',"), tools, card), named('legacy/index.html'));
  assert.throws(() => audioCodeSource(html, change(tools, "if (view === 'meeting' && native.source === 'dual')", 'if (false)'), card), named('assets/officekit-audio-tools.js'));
  assert.throws(() => audioCodeSource(html, tools, change(card, 'const SUMMARY_POINTS = 2;', 'const SUMMARY_POINTS = 3;')), named('assets/officekit-meeting-card.js'));
  assert.throws(() => audioCodeSource(html, '(function (', card), named('assets/officekit-audio-tools.js'));
});
