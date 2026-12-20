import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { ergonomicsCodeSource } from '../scripts/build-app-ui.mjs';

// Ergonomics (plan 2026-12-20-redesign-phase-d6-audio-remaining, D6-1): 1.0.190's Settings › Ergonomics file runs whole
// in a private scope for its model (defaults, the native schema check, the status line, the step menus, "until
// tomorrow"); the build stops by name when it moves or answers differently.
const source = fs.readFileSync(new URL('../assets/officekit-ergonomics.js', import.meta.url), 'utf8');
const named = /build-app-ui: the 1\.0\.190 ergonomics code in assets\/officekit-ergonomics\.js could not be used/;
const change = (a, b) => { assert.ok(source.includes(a), a); return source.replace(a, b); };

test('the 1.0.190 ergonomics file is used whole', () => {
  assert.equal(ergonomicsCodeSource(source), source);
});

test('the build stops by name when the ergonomics model moves or answers differently', () => {
  assert.throws(() => ergonomicsCodeSource(change("breaks:{enabled:false,intervalMinutes:50,", "breaks:{enabled:false,intervalMinutes:45,")), named);
  assert.throws(() => ergonomicsCodeSource(change("|| quiet.startMinutes === quiet.endMinutes) return false;", ") return false;")), named);
  assert.throws(() => ergonomicsCodeSource(change("text:'Off · switch on a reminder below'", "text:'Off'")), named);
  assert.throws(() => ergonomicsCodeSource(change("'eyes.intervalMinutes': {values:[10,15,20,30,45,60,90,120]", "'eyes.intervalMinutes': {values:[10,20]")), named);
  assert.throws(() => ergonomicsCodeSource(change('global.OfficeKitErgonomicsCore =', 'global.OfficeKitErgoCore =')), named);
  assert.throws(() => ergonomicsCodeSource('(function ('), named);
});
