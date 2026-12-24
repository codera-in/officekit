import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from './helpers/vm.mjs';
import { fileURLToPath } from 'node:url';

// Voice Transcription, Meeting Notes and Speech Coach as three tools (approved mock voice-transcription-revamp, 2026-12-04).
// The new window runs assets/officekit-audio-tools.js whole (scripts/build-app-ui.mjs audioCodeSource) and asks it for
// the setup steps, the status line, the History badges, the source warning, the interrupted-recording text, the clock
// and the coaching summary and text (ui/wire/audio.js). Its page half is not used, so only those are tested here. The
// History store is cut from legacy/index.html by the same build step.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const moduleSource = fs.readFileSync(path.join(root, 'assets/officekit-audio-tools.js'), 'utf8');
const html = fs.readFileSync(path.join(root, 'legacy/index.html'), 'utf8');

// The module runs in its own realm, so compare plain copies.
const deepEqual = (actual, expected, message) => assert.deepEqual(JSON.parse(JSON.stringify(actual)), expected, message);

function loadAudio() {
  const window = {};
  vm.runInNewContext(moduleSource, { window, globalThis: window });
  return window.OfficeKitAudio;
}

const desktop = (overrides = {}) => ({
  desktop: true, model: { state: 'ready', model: 'Parakeet v3' }, microphone: 'granted', accessibility: 'granted', screen: 'granted', source: 'dual', ...overrides,
});

test('the setup checklist shows only what each panel still needs', () => {
  const audio = loadAudio();
  deepEqual(audio.setupSteps('voice', 'record', { desktop: false }), [], 'nothing to set up outside the desktop app');
  deepEqual(audio.setupSteps('coach', 'overview', desktop({ model: null })), [], 'the coach has no checklist');
  deepEqual(audio.setupSteps('voice', 'history', desktop({ model: null })), [], 'History needs no setup');
  const voice = audio.setupSteps('voice', 'record', desktop({ model: { state: 'not_installed' }, microphone: 'denied', accessibility: 'denied' }));
  deepEqual(voice.map(step => [step.id, step.done, step.required]), [['model', false, true], ['microphone', false, true], ['accessibility', false, false]]);
  const meeting = audio.setupSteps('meeting', 'record', desktop({ screen: 'denied' }));
  deepEqual(meeting.map(step => step.id), ['model', 'microphone', 'screen'], 'Mac audio only when recording it');
  deepEqual(audio.setupSteps('meeting', 'record', desktop({ source: 'microphone' })).map(step => step.id), ['model', 'microphone']);
  deepEqual(audio.setupSteps('voice', 'file', desktop({ microphone: 'denied' })).map(step => step.id), ['model'], 'a file needs only the model');
  assert.equal(audio.setupSteps('voice', 'record', desktop({ model: { state: 'installed' } }))[0].done, true, 'installed counts as ready');
});

test('the status line says what is ready, and recording replaces it', () => {
  const audio = loadAudio();
  const voice = audio.readyLine('voice', 'record', desktop(), { language: 'Tamil' });
  deepEqual([...voice.parts], ['Ready', 'Parakeet v3', 'Tamil', 'Microphone']);
  assert.equal(voice.tone, 'ok');
  assert.equal(voice.link.label, 'Dictation settings');
  deepEqual([...audio.readyLine('meeting', 'record', desktop()).parts], ['Ready', 'Parakeet v3', 'Microphone + Mac audio']);
  deepEqual([...audio.readyLine('meeting', 'record', desktop(), { recording: true, source: 'dual' }).parts], ['Recording', 'Microphone + Mac audio']);
  assert.equal(audio.readyLine('meeting', 'record', desktop(), { recording: true }).link, null, 'no Settings link while recording');
  assert.match(audio.readyLine('voice', 'record', { desktop: false }).parts[0], /desktop app/);
  assert.equal(audio.readyLine('coach', 'overview', desktop({ coach: { enabled: true, paused: false } })).parts[0], 'Live cues are on in every app');
  assert.equal(audio.readyLine('coach', 'overview', desktop({ coach: { enabled: false } })).parts[0], 'Live cues are off');
  assert.equal(audio.readyLine('coach', 'overview', desktop()).link.selector, '#speech-coach-enabled');
});

test('History badges say what made each transcript, and old entries still read', () => {
  const audio = loadAudio();
  assert.equal(audio.historyKind({ source: 'push-to-talk' }), 'DICTATION');
  assert.equal(audio.historyKind({ source: 'audio-file' }), 'FILE');
  assert.equal(audio.historyKind({ source: 'meeting' }), 'MEETING');
  assert.equal(audio.historyKind({ source: 'meeting', tool: 'voice' }), 'RECORDING');
  assert.equal(audio.historyKind(null), 'DICTATION');
});

test('the history store keeps the Voice marker, and an older build can still read the entry', () => {
  const factory = html.match(/function createOfficeKitDictationHistory\([\s\S]*?\n        }/)?.[0];
  let raw = null;
  const storage = { getItem: () => raw, setItem: (_key, value) => { raw = value; } };
  let id = 0;
  const store = vm.runInNewContext(`(${factory})`, {})(storage, () => `h-${++id}`, () => '2026-12-04T09:00:00.000Z');
  const entries = store.add('Notes to self', 'meeting', undefined, { tool: 'voice' });
  assert.equal(entries[0].tool, 'voice');
  assert.equal(entries[0].id, 'h-1');
  store.add('A meeting', 'meeting');
  store.add('A file', 'audio-file', undefined, { tool: 'voice' });
  const saved = JSON.parse(raw);
  deepEqual(saved.map(entry => entry.tool ?? null), [null, null, 'voice'], 'only a voice recording carries the marker');
  deepEqual(saved.map(entry => entry.source), ['audio-file', 'meeting', 'meeting'], 'the source stays one of the three known values');
  // An older build validated only the known keys: the marker is extra and the source is a plain meeting.
  const oldValidate = entry => ['push-to-talk', 'meeting', 'audio-file'].includes(entry.source) && typeof entry.text === 'string';
  assert.ok(saved.every(oldValidate));
  const reread = vm.runInNewContext(`(${factory})`, {})(storage, () => 'x', () => '2026-12-04T09:00:00.000Z').list();
  assert.equal(reread[2].tool, 'voice', 'the marker survives a reload');
});

test('a day of dictating never pushes a meeting out of the history, and the total still reads in older builds', () => {
  const factory = html.match(/function createOfficeKitDictationHistory\([\s\S]*?\n        }/)?.[0];
  let raw = null;
  let id = 0;
  const storage = { getItem: () => raw, setItem: (_key, value) => { raw = value; } };
  const store = vm.runInNewContext(`(${factory})`, {})(storage, () => `h-${++id}`, () => '2026-12-22T09:00:00.000Z');
  store.add('The meeting', 'meeting');
  for (let index = 0; index < 60; index += 1) store.add(`dictation ${index}`, 'push-to-talk');
  let entries = store.list();
  assert.equal(entries.length, 25, 'older builds refuse a longer history');
  assert.equal(entries.at(-1).text, 'The meeting');
  assert.equal(entries[0].text, 'dictation 59', 'the newest dictations are the ones kept');
  assert.equal(entries[23].text, 'dictation 36');

  // Meetings in turn leave the last ten dictations alone.
  for (let index = 0; index < 40; index += 1) store.add(`meeting ${index}`, 'meeting');
  entries = store.list();
  assert.equal(entries.length, 25);
  assert.equal(entries.filter(entry => entry.source === 'push-to-talk').length, 10);
  assert.equal(entries[0].text, 'meeting 39');
  assert.equal(entries.filter(entry => entry.source === 'meeting').at(-1).text, 'meeting 25', 'the oldest meeting goes first');
});

test('a silent source is named with what still records, and only a real fault offers Try again', () => {
  const audio = loadAudio();
  const health = overrides => ({ microphone: 'ok', system: 'ok', recoverable: true, ...overrides });
  assert.equal(audio.sourceWarning(null, 'meeting'), null);
  assert.equal(audio.sourceWarning(health(), 'meeting'), null);
  assert.equal(audio.sourceWarning(health({ system: 'off' }), 'meeting'), null, 'Mac audio that is not recorded is not missing');
  deepEqual(audio.sourceWarning(health({ system: 'missing' }), 'meeting'), { source: 'system', title: 'This Mac’s audio stopped coming through', detail: 'Your microphone is still recording.' });
  assert.equal(audio.sourceWarning(health({ microphone: 'missing' }), 'meeting').detail, 'This Mac’s audio is still recording.');
  for (const system of ['off', 'missing']) {
    assert.equal(audio.sourceWarning(health({ microphone: 'missing', system }), 'meeting').detail, 'Nothing is being recorded until it comes back.');
  }
  assert.equal(audio.sourceWarning(health({ recoverable: false }), 'voice').source, null);
});

test('an interrupted recording says when it was and how much is safe', () => {
  const audio = loadAudio();
  const now = new Date(2026, 11, 22, 15, 0);
  const at = (day, seconds, owner = 'meeting') => audio.interruptedText({ startedAt: new Date(2026, 11, day, 10, 42).getTime() / 1000, seconds, owner }, now);
  const time = new Date(2026, 11, 22, 10, 42).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  assert.equal(at(22, 24 * 60).title, `A meeting was interrupted today at ${time}`);
  assert.equal(at(22, 24 * 60).detail, '24 minutes are safe on this Mac.');
  assert.match(at(21, 60, 'voice').title, /^A recording was interrupted yesterday at /);
  assert.equal(at(21, 60).detail, '1 minute is safe on this Mac.');
  const date = new Date(2026, 11, 18).toLocaleDateString(undefined, { day: 'numeric', month: 'long' });
  assert.equal(at(18, 40).title, `A meeting was interrupted on ${date} at ${time}`);
  assert.equal(at(18, 40).detail, '40 seconds are safe on this Mac.');
  assert.equal(at(18, 1).detail, '1 second is safe on this Mac.');
});

test('the recording clock and durations read as time', () => {
  const audio = loadAudio();
  assert.equal(audio.clockText(65), '01:05');
  assert.equal(audio.clockText(3725), '1:02:05');
  assert.equal(audio.durationText(42), '42 s');
  assert.equal(audio.durationText(600), '10 min');
});

// A coached meeting's Coaching tab (approved mock meeting-coaching, 2026-12-16).
const coachedMeeting = {
  id: 'c1', meeting: true, context: 'work', startedAt: '2026-12-16T10:00:00Z', durationSeconds: 2040, paceWpm: 142, recognizedWords: 150, fillerWords: 9,
  corrections: [
    { said: 'closer to my native', better: 'closer to my hometown', why: 'Word choice', times: 2 },
    { said: 'The numbers was', better: 'The numbers were', why: 'Agreement', times: 1 },
  ],
};

test('the Coaching tab lists corrections in the order said, then fillers as one row, and counts tips honestly', () => {
  const audio = loadAudio();
  deepEqual(audio.coachingRows(coachedMeeting), [
    { said: 'closer to my native', better: 'closer to my hometown', why: 'Word choice', times: 2, filler: false },
    { said: 'The numbers was', better: 'The numbers were', why: 'Agreement', times: 0, filler: false },
    { said: 'um, uh, erm', better: 'pause instead', why: 'Filler words', times: 9, filler: true },
  ]);
  deepEqual({ ...audio.coachingSummary(coachedMeeting) }, { pace: 142, fillers: 9, fillerRate: 6, corrections: 2, repeats: 1, tips: 3 });
  // A session with nothing to say has no tips, and bad entries are skipped, not shown.
  deepEqual({ ...audio.coachingSummary({ recognizedWords: 0 }) }, { pace: null, fillers: 0, fillerRate: null, corrections: 0, repeats: 0, tips: 0 });
  assert.equal(audio.coachingRows({ corrections: [{ said: 1 }, null], fillerWords: 0 }).length, 0);
  const text = audio.coachingText(coachedMeeting, 'Team sync');
  assert.equal(text.split('\n')[0], 'Coaching · Team sync');
  assert.match(text, /Pace: 142 words\/min\nFiller words: 9 \(6 per 100 words\)\nCorrections: 2/);
  assert.match(text, /closer to my native ×2 → closer to my hometown \(Word choice\)/);
});

test('the audio module never logs', () => {
  assert.doesNotMatch(moduleSource, /console\.(log|info|debug)/);
});
