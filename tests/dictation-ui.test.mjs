import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { AUDIO_NAMES, audioCodeSource, dictationCodeSource } from '../scripts/build-app-ui.mjs';

// 1.0.190's dictation tests that still run shipped code (migrated from legacy/tests/dictation-ui.mjs; the ledger is
// docs/parity/test-migration/node-media-images-dictation.md). The stores, key codes, model table, vocabulary and "how it
// was made" records are the text the build cuts out of legacy/index.html into the app bundle (dictationCodeSource and
// audioCodeSource in scripts/build-app-ui.mjs), so these tests run exactly what ships. The native halves read the
// Swift, Rust and capability sources, which the redesign did not change. Tests of the new wiring are in
// tests/app-dictation-parity.test.mjs.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const legacy = read('legacy/index.html');
const dictationCuts = dictationCodeSource(legacy);
const audioCuts = audioCodeSource(legacy, read('assets/officekit-audio-tools.js'), read('assets/officekit-meeting-card.js')).cuts;
// What the bundle carries of 1.0.190's dictation script.
const source = `${dictationCuts}\n${audioCuts}`;

const DICTATION_NAMES = 'createOfficeKitDictationDictionary, createOfficeKitDictationSuggestions, createOfficeKitDictationSmartPreferences, createOfficeKitDictationAppModes, createDictationHotkeyPreference, dictationVocabularyTerms, dictationStepsRecord, dictationCaptureRecord, dictationFailureRecord, DICTATION_MODEL_DETAILS';
const dictationCode = (before = 'let dictationSmartPreferencesStore = null;') => vm.runInNewContext(`${before}\n${dictationCuts};({ ${DICTATION_NAMES} })`, {});
const audioCode = context => vm.runInNewContext(`${audioCuts};({ ${AUDIO_NAMES} })`, context || {});

const dictionaryFactory = () => dictationCode().createOfficeKitDictationDictionary;
const suggestionsFactory = () => dictationCode().createOfficeKitDictationSuggestions;
const smartPreferencesFactory = () => dictationCode().createOfficeKitDictationSmartPreferences;
const appModesFactory = () => dictationCode().createOfficeKitDictationAppModes;
const dictationHotkeyPreferenceFactory = storage => dictationCode().createDictationHotkeyPreference(storage);
const vocabularyHelpers = () => dictationCode();
const stepsRecordFunctions = () => dictationCode('var dictationSmartPreferencesStore = { all: () => ({ smartCleanup: true, fasterResults: false, appContext: true }) };');
const levelFunctions = () => audioCode();

function transcriptHistoryFactory(storage, id = 0, now = () => '2026-10-12T09:13:00.000Z') {
  return audioCode({ crypto: { randomUUID: () => `history-${++id}` } }).createOfficeKitDictationHistory(storage, () => `history-${++id}`, now);
}

function memoryStorage(initial = undefined) {
  const values = new Map();
  let firstRead = initial;
  let lastValue = initial;
  return {
    getItem(key) {
      if (values.has(key)) return values.get(key);
      if (firstRead !== undefined) { const value = firstRead; firstRead = undefined; return value; }
      return null;
    },
    setItem(key, next) { values.set(key, next); lastValue = next; },
    get raw() { return lastValue; },
  };
}

test('dictation transcript history persists bounded, local transcripts with reopen and deletion support', () => {
  const storage = memoryStorage();
  const history = transcriptHistoryFactory(storage);
  history.add('Actual recognized words.', 'push-to-talk');
  history.add('Meeting segment words.', 'meeting');
  history.add('Imported audio words.', 'audio-file');
  assert.deepEqual(JSON.parse(JSON.stringify(history.list().map(({ text, source }) => ({ text, source })))), [
    { text: 'Imported audio words.', source: 'audio-file' },
    { text: 'Meeting segment words.', source: 'meeting' },
    { text: 'Actual recognized words.', source: 'push-to-talk' },
  ]);
  assert.equal(JSON.stringify(transcriptHistoryFactory(storage).list().map(entry => entry.id)), JSON.stringify(['history-3', 'history-2', 'history-1']));
  history.remove('history-2');
  assert.equal(JSON.stringify(history.list().map(entry => entry.text)), JSON.stringify(['Imported audio words.', 'Actual recognized words.']));
  history.clear();
  assert.equal(JSON.stringify(history.list()), '[]');
  assert.throws(() => history.add('x'.repeat(262145), 'meeting'), /cannot be saved/);
  assert.equal(history.add('x'.repeat(32769), 'meeting')[0].text.length,32769);
  assert.throws(() => history.add('Text', 'unknown'), /cannot be saved/);
  assert.equal(source.includes('officekit.dictation.history.v1'), true);
});

test('transcript retention is opt-in, persists supported periods, and removes expired entries', () => {
  const storage = memoryStorage();
  let currentTime = Date.parse('2026-10-01T12:00:00.000Z');
  const now = () => new Date(currentTime).toISOString();
  const history = transcriptHistoryFactory(storage, 0, now);
  assert.deepEqual(JSON.parse(JSON.stringify(history.retention())), { enabled: false, days: 30 });
  history.add('Older transcript.', 'meeting');
  currentTime = Date.parse('2026-10-25T12:00:00.000Z');
  history.add('Recent transcript.', 'push-to-talk');
  currentTime = Date.parse('2026-10-31T12:00:00.000Z');
  assert.equal(history.list().length, 2, 'disabled cleanup preserves old transcripts');
  assert.deepEqual(JSON.parse(JSON.stringify(history.configureRetention(true, 7))), { enabled: true, days: 7, removed: 1 });
  assert.deepEqual(JSON.parse(JSON.stringify(history.list().map(entry => entry.text))), ['Recent transcript.']);
  assert.deepEqual(JSON.parse(JSON.stringify(transcriptHistoryFactory(storage, 2, now).retention())), { enabled: true, days: 7 });
  assert.throws(() => history.configureRetention(true, 14), /supported transcript retention/i);
  history.configureRetention(false, 90);
  assert.deepEqual(JSON.parse(JSON.stringify(history.retention())), { enabled: false, days: 90 });
  currentTime = Date.parse('2026-11-01T12:00:00.000Z');
  history.add('Exactly ninety days old.', 'meeting');
  currentTime = Date.parse('2027-01-30T12:00:00.000Z');
  history.add('Ninety day boundary.', 'meeting');
  assert.equal(history.list().length, 3, 'disabled cleanup preserves transcripts regardless of age');
  assert.deepEqual(JSON.parse(JSON.stringify(history.configureRetention(true, 90))), { enabled: true, days: 90, removed: 2 });
  assert.deepEqual(JSON.parse(JSON.stringify(history.list().map(entry => entry.text))), ['Ninety day boundary.']);
  assert.equal(source.includes('officekit.dictation.history.retention.v1'), true);
});

test('dictation shortcut enable choice persists across app restarts and explicit disable clears it', () => {
  const storage = {
    values: new Map(),
    getItem(key) { return this.values.get(key) ?? null; },
    setItem(key, value) { this.values.set(key, String(value)); },
    removeItem(key) { this.values.delete(key); },
  };
  const firstLaunch = dictationHotkeyPreferenceFactory(storage);
  assert.equal(firstLaunch.shouldEnable(), false);
  firstLaunch.setEnabled(true);
  assert.equal(dictationHotkeyPreferenceFactory(storage).shouldEnable(), true);
  dictationHotkeyPreferenceFactory(storage).setEnabled(false);
  assert.equal(dictationHotkeyPreferenceFactory(storage).shouldEnable(), false);
});

test('native push-to-talk does not report ready when either event monitor is missing', () => {
  const native = fs.readFileSync(path.join(root, 'src-tauri/macos-dictation.swift'), 'utf8');
  assert.match(native, /guard monitors\.0 != nil && monitors\.1 != nil else \{/);
  assert.match(native, /if let global \{ NSEvent\.removeMonitor\(global\) \}/);
  assert.match(native, /if let local \{ NSEvent\.removeMonitor\(local\) \}/);
  assert.match(native, /return 3/);
});

test('macOS microphone permission requests TCC without requiring a discovered audio device', () => {
  const native = fs.readFileSync(path.join(root, 'src-tauri/macos-dictation.swift'), 'utf8');
  assert.match(native, /import AVFoundation/);
  assert.match(native, /AVCaptureDevice\.authorizationStatus\(for: \.audio\)/);
  assert.match(native, /AVCaptureDevice\.requestAccess\(for: \.audio\)/);
  assert.match(native, /OfficeKitMicrophonePermissionProbe\.shared\.request\(\)/);
  assert.match(native, /dictationShouldRequestMicrophoneAccess\(for: permission\)/);
  assert.doesNotMatch(native, /AVCaptureDevice\.default\(for: \.audio\)/);
  assert.doesNotMatch(native, /AVCaptureDeviceInput\(device: device\)/);
  assert.doesNotMatch(native, /AVAudioApplication\.(?:shared\.recordPermission|requestRecordPermission)/);
  assert.match(native, /currentDictationMicrophonePermissionCode\(\) == 0/);
  assert.match(fs.readFileSync(path.join(root, 'src-tauri/build.rs'), 'utf8'), /rustc-link-lib=framework=AVFoundation/);
});

test('dictation capture UI and native command accept the same physical key codes', () => {
  const uiMapping = source.match(/const macDictationKeyCodes = Object\.freeze\((\{[\s\S]*?\})\);/);
  assert.ok(uiMapping, 'capture UI exposes its Mac key-code map');
  const uiCodes = [...new Set(Object.values(vm.runInNewContext(`(${uiMapping[1]})`)))].sort((a, b) => a - b);
  const rust = fs.readFileSync(path.join(root, 'src-tauri/src/dictation.rs'), 'utf8');
  const nativeAllowlist = rust.match(/const SUPPORTED_CUSTOM_HOTKEY_KEY_CODES: &\[u16\] = &\[([\s\S]*?)\];/);
  assert.ok(nativeAllowlist, 'native command has a bounded key-code allowlist');
  const nativeCodes = [...nativeAllowlist[1].matchAll(/\d+/g)].map(([value]) => Number(value)).sort((a, b) => a - b);
  assert.deepEqual(nativeCodes, uiCodes);
  assert.equal(new Set(nativeCodes).size, nativeCodes.length, 'native allowlist contains no duplicate keys');
});

test('the main Tauri window is granted the event capability required by native dictation listeners', () => {
  const capability = JSON.parse(fs.readFileSync(path.join(root, 'src-tauri/capabilities/default.json'), 'utf8'));
  assert.equal(capability.identifier, 'officekit-main');
  assert.deepEqual(capability.windows, ['main']);
  assert.ok(capability.permissions.includes('core:event:default'));
});

test('personal dictionary persists locally and rejects invalid or ambiguous entries', () => {
  const createStore = dictionaryFactory();
  const storage = memoryStorage();
  const store = createStore(storage);
  assert.equal(JSON.stringify(store.list()), '[]');
  store.add('office kit', 'OfficeKit');
  store.add('pike pdf', 'PyPDF');
  assert.equal(store.list().length, 2);
  assert.throws(() => store.add('Office Kit', 'Office Kit'), /already exists/i);
  assert.throws(() => store.add('word', ''), /required/i);
  assert.throws(() => store.add('', '   '), /required/i);
  assert.throws(() => store.add('word', 'x'.repeat(65)), /64 characters/i);
  assert.throws(() => store.add('word', 'bad\nvalue'), /control/i);
  assert.equal(JSON.stringify(JSON.parse(storage.raw).map(entry => entry.source)), JSON.stringify(['office kit', 'pike pdf']));
  assert.equal(JSON.stringify(createStore(storage).list().map(entry => entry.replacement)), JSON.stringify(['OfficeKit', 'PyPDF']));
  const fullDictionary = Array.from({ length: 256 }, (_, index) => ({ source: `source${index}`, replacement: `target${index}` }));
  assert.throws(() => createStore(memoryStorage(JSON.stringify(fullDictionary))).add('extra', 'Extra'), /256 entries/i);
});

test('plain words need no source, stay unique without regard to case and count toward the limit', () => {
  const createStore = dictionaryFactory();
  const store = createStore(memoryStorage());
  store.add('', 'Kubernetes');
  store.add('  ', ' easydp ');
  assert.equal(JSON.stringify(store.list()), JSON.stringify([
    { source: '', replacement: 'Kubernetes' },
    { source: '', replacement: 'easydp' },
  ]));
  assert.throws(() => store.add('', 'KUBERNETES'), /already in your dictionary/i);
  store.add('ecdp', 'Kubernetes');
  assert.equal(store.list().length, 3, 'a replace entry may share its target with a plain word');
  assert.throws(() => store.add('', 'x'.repeat(65)), /64 characters/i);
  assert.throws(() => store.add('', 'bad\nvalue'), /control/i);
  const full = Array.from({ length: 256 }, (_, index) => ({ source: '', replacement: `word${index}` }));
  assert.throws(() => createStore(memoryStorage(JSON.stringify(full))).add('', 'Extra'), /256 entries/i);
});

test('comma-separated variants become one entry each and skip terms already saved', () => {
  const createStore = dictionaryFactory();
  const store = createStore(memoryStorage());
  assert.equal(JSON.stringify(store.parseVariants(' open a i, Open Eye ,, open a i , open ai')), JSON.stringify(['open a i', 'Open Eye', 'open ai']));
  assert.equal(JSON.stringify(store.parseVariants('')), '[]');
  assert.equal(JSON.stringify(store.parseVariants(null)), '[]');
  const first = store.addVariants(['open a i', 'open eye'], 'OpenAI');
  assert.equal(JSON.stringify(first), JSON.stringify({ added: 2, duplicates: 0, invalid: 0, overLimit: 0 }));
  const again = store.addVariants(['OPEN EYE', 'open ai'], 'OpenAI');
  assert.equal(JSON.stringify(again), JSON.stringify({ added: 1, duplicates: 1, invalid: 0, overLimit: 0 }));
  assert.equal(JSON.stringify(store.list().map(entry => entry.source)), JSON.stringify(['open a i', 'open eye', 'open ai']));
  const bad = store.addVariants(['fine', 'x'.repeat(65), 'bad\nterm'], 'Word');
  assert.equal(JSON.stringify(bad), JSON.stringify({ added: 1, duplicates: 0, invalid: 2, overLimit: 0 }));
  assert.equal(JSON.stringify(store.addVariants([], 'Plain')), JSON.stringify({ added: 1, duplicates: 0, invalid: 0, overLimit: 0 }));
  assert.equal(store.addVariants([], 'plain').duplicates, 1, 'plain words stay unique without regard to case');
  assert.equal(store.addVariants(['x'], '').invalid, 1, 'a word is required');
});

test('export writes versioned JSON and import round-trips it, JSON arrays and CSV', () => {
  const createStore = dictionaryFactory();
  const store = createStore(memoryStorage());
  store.add('', 'Kubernetes');
  store.add('cube cuttle', 'kubectl');
  const exported = JSON.parse(store.exportJson());
  assert.equal(exported.format, 'officekit-dictation-dictionary');
  assert.equal(exported.version, 1);
  assert.equal(JSON.stringify(exported.entries), JSON.stringify(store.list()));

  const fresh = createStore(memoryStorage());
  assert.equal(JSON.stringify(fresh.importText(store.exportJson())), JSON.stringify({ added: 2, duplicates: 0, invalid: 0, overLimit: 0 }));
  assert.equal(JSON.stringify(fresh.list()), JSON.stringify(store.list()));
  assert.equal(fresh.importText(store.exportJson()).duplicates, 2, 'importing the same file again changes nothing');

  const other = createStore(memoryStorage());
  assert.equal(other.importText('["Alpha", {"source": "bee", "replacement": "B"}, 5, null]').added, 2);
  assert.equal(other.importText('["Alpha"]').duplicates, 1);

  const csv = createStore(memoryStorage());
  const result = csv.importText('﻿Misheard,Word\r\nopen a i,OpenAI\r\n"quote, comma",Quoted\r\nSolo\r\n\r\na,b,c\r\n');
  assert.equal(JSON.stringify(result), JSON.stringify({ added: 3, duplicates: 0, invalid: 1, overLimit: 0 }));
  assert.equal(JSON.stringify(csv.list()), JSON.stringify([
    { source: 'open a i', replacement: 'OpenAI' },
    { source: 'quote, comma', replacement: 'Quoted' },
    { source: '', replacement: 'Solo' },
  ]));
  assert.equal(createStore(memoryStorage()).importText('a\tb').added, 1, 'tab-separated rows are read too');
  const quoted = createStore(memoryStorage());
  quoted.importText('"say ""hi""",Greeting');
  assert.equal(quoted.list()[0].source, 'say "hi"', 'a doubled quote inside a quoted field is one quote');
});

test('import rejects unreadable files and stays within the 256-entry and size limits', () => {
  const createStore = dictionaryFactory();
  const store = createStore(memoryStorage());
  assert.throws(() => store.importText(''), /empty/i);
  assert.throws(() => store.importText('   \n '), /empty/i);
  assert.throws(() => store.importText(null), /empty/i);
  assert.throws(() => store.importText('{broken'), /not valid JSON/i);
  assert.throws(() => store.importText('{"entries": 5}'), /no dictionary entries/i);
  assert.throws(() => store.importText('x'.repeat(1024 * 1024 + 1)), /larger than 1 MB/i);
  assert.equal(store.list().length, 0, 'a rejected file changes nothing');

  const rows = Array.from({ length: 300 }, (_, index) => `word${index}`).join('\n');
  const result = store.importText(rows);
  assert.equal(JSON.stringify(result), JSON.stringify({ added: 256, duplicates: 0, invalid: 0, overLimit: 44 }));
  assert.equal(store.list().length, 256);

  const huge = createStore(memoryStorage()).importText(Array.from({ length: 2100 }, (_, index) => `w${index}`).join('\n'));
  assert.equal(huge.added, 256);
  assert.equal(huge.overLimit, 2100 - 256, 'rows past the import cap count as not fitting');
  const sameSource = createStore(memoryStorage()).importText('only,one\nonly,two');
  assert.equal(JSON.stringify(sameSource), JSON.stringify({ added: 1, duplicates: 1, invalid: 0, overLimit: 0 }), 'a misheard term maps to one word');
});

test('personal dictionary fails safely on corrupt storage and storage exceptions', () => {
  const createStore = dictionaryFactory();
  const corrupt = createStore(memoryStorage('{not-json'));
  assert.throws(() => corrupt.list(), /could not be read/i);
  const unavailable = {
    getItem() { return null; },
    setItem() { throw new Error('quota'); },
  };
  assert.throws(() => createStore(unavailable).add('word', 'Word'), /could not be saved/i);
});

test('dictionary replacement targets become a deduplicated, bounded Whisper vocabulary', () => {
  const { dictationVocabularyTerms } = vocabularyHelpers({});
  assert.equal(
    JSON.stringify(dictationVocabularyTerms([
      { source: 'office kit', replacement: 'OfficeKit' },
      { source: 'officekit', replacement: 'officekit' },
      { source: 'jason', replacement: 'JSON' },
    ])),
    JSON.stringify(['OfficeKit', 'JSON']),
  );
  const many = Array.from({ length: 300 }, (_, index) => ({ source: `s${index}`, replacement: `t${index}` }));
  assert.equal(dictationVocabularyTerms(many).length, 256);
});

const pairs = list => list.map(entry => `${entry.source}→${entry.replacement}`);

test('edits that fix a name or brand become dictionary suggestions immediately', () => {
  const store = suggestionsFactory()(memoryStorage());
  store.learn('please email sedu about the report', 'please email Sedhu about the report');
  store.learn('we use office kit every day', 'we use OfficeKit every day');
  assert.equal(JSON.stringify(pairs(store.list())), JSON.stringify(['office kit→OfficeKit', 'sedu→Sedhu']));
});

test('plain lowercase and case-only fixes need a second sighting before they are suggested', () => {
  const store = suggestionsFactory()(memoryStorage());
  store.learn('i will recieve the file', 'i will receive the file');
  assert.equal(store.list().length, 0);
  store.learn('did you recieve it', 'did you receive it');
  assert.equal(JSON.stringify(pairs(store.list())), JSON.stringify(['recieve→receive']));

  const casing = suggestionsFactory()(memoryStorage());
  casing.learn('the plan is ready', 'The plan is ready');
  assert.equal(casing.list().length, 0, 'sentence capitalization alone is not a vocabulary signal');
});

test('capital-only fixes never suggest short words and need three sightings for longer ones', () => {
  const store = suggestionsFactory()(memoryStorage());
  for (let round = 0; round < 6; round += 1) store.learn(`the plan ${round} is ready`, `The plan ${round} is ready`);
  assert.equal(store.list().length, 0, 'a repeated sentence-start capital is not a dictionary entry');

  const proper = suggestionsFactory()(memoryStorage());
  proper.learn('we run kubernetes here', 'we run Kubernetes here');
  proper.learn('deploy kubernetes today', 'deploy Kubernetes today');
  assert.equal(proper.list().length, 0, 'two capital-only sightings are not enough');
  proper.learn('is kubernetes ready', 'is Kubernetes ready');
  assert.equal(JSON.stringify(pairs(proper.list())), JSON.stringify(['kubernetes→Kubernetes']));
});

test('pending sightings and dismissals stay bounded in storage', () => {
  const storage = memoryStorage();
  const store = suggestionsFactory()(storage);
  const letters = index => index.toString(26).replace(/\d/g, digit => String.fromCharCode(113 + Number(digit)));
  for (let index = 0; index < 100; index += 1) store.learn(`say plain${letters(index)}x now`, `say plain${letters(index)}y now`);
  const pending = JSON.parse(storage.getItem('officekit.dictation.suggestions.pending.v1') || '{}');
  assert.ok(Object.keys(pending).length <= 64);
  assert.equal(store.list().length, 0, 'single lowercase sightings are only counted, never suggested');
});

test('rewrites, long edits and unrelated word swaps never produce suggestions', () => {
  const store = suggestionsFactory()(memoryStorage());
  store.learn('we ship on friday afternoon', 'we deliver on Monday morning');
  store.learn('send it to the team', 'send it to the entire engineering and design organization');
  store.learn('the plan is good', 'a Totally different sentence appears here now');
  store.learn('', 'anything');
  store.learn('same text', 'same text');
  assert.equal(store.list().length, 0);
  const long = Array.from({ length: 401 }, (_, index) => `word${index}`).join(' ');
  store.learn(long, long.replace('word5 ', 'Word5x '));
  assert.equal(store.list().length, 0, 'transcripts over 400 words are skipped');
});

test('suggestions skip known dictionary sources, dismissed pairs and duplicates, and stay bounded', () => {
  const createStore = suggestionsFactory();
  const storage = memoryStorage();
  const store = createStore(storage);
  store.learn('ask sedu now', 'ask Sedhu now', [{ source: 'Sedu', replacement: 'Sedhu' }]);
  assert.equal(store.list().length, 0, 'terms already in the dictionary are not suggested');

  store.learn('ask sedu now', 'ask Sedhu now');
  store.learn('ask sedu again', 'ask Sedhu again');
  assert.equal(store.list().length, 1, 'the same pair is not suggested twice');
  assert.equal(store.dismiss(0), true);
  store.learn('ask sedu later', 'ask Sedhu later');
  assert.equal(store.list().length, 0, 'a dismissed pair is not suggested again');
  assert.equal(createStore(storage).list().length, 0, 'dismissals persist');

  const many = createStore(memoryStorage());
  for (let index = 0; index < 30; index += 1) many.learn(`say bravo${index}x now`, `say Bravo${index}y now`);
  assert.ok(many.list().length <= 20);
});

test('accepting removes one suggestion, and removing an unknown index changes nothing', () => {
  const store = suggestionsFactory()(memoryStorage());
  store.learn('hi sedu', 'hi Sedhu');
  store.learn('use office kit', 'use OfficeKit');
  assert.equal(store.remove(5), null);
  assert.equal(store.remove(-1), null);
  assert.equal(store.remove(0).replacement, 'OfficeKit');
  assert.equal(JSON.stringify(pairs(store.list())), JSON.stringify(['sedu→Sedhu']));
});

test('suggestion storage fails open: corrupt data is ignored and write errors never throw', () => {
  const createStore = suggestionsFactory();
  const corrupt = createStore(memoryStorage('{not json'));
  assert.equal(corrupt.list().length, 0);
  const badShape = createStore(memoryStorage(JSON.stringify([{ source: 5, replacement: 'x' }, { source: 'a\u0000b', replacement: 'c' }, { source: 'ok', replacement: 'Fine' }])));
  assert.equal(JSON.stringify(pairs(badShape.list())), JSON.stringify(['ok→Fine']));
  const broken = createStore({ getItem() { throw new Error('blocked'); }, setItem() { throw new Error('full'); } });
  assert.equal(JSON.stringify(broken.learn('hi sedu', 'hi Sedhu')), '[]');
  assert.equal(broken.list().length, 0);
  assert.equal(broken.dismiss(0), false);
});

test('smart dictation preferences default to cleanup and app context on, field text off', () => {
  const store = smartPreferencesFactory()(memoryStorage());
  assert.equal(JSON.stringify(store.all()), JSON.stringify({ smartCleanup: true, appContext: true, fieldText: false, fasterResults: true, fixGrammar: false, rawAudio: false, readySound: false, keepMicReadySeconds: 2, askWhenCallEnds: true, appleSummary: true }));
});

test('smart dictation preferences persist, reject unknown names and survive broken storage', () => {
  const createStore = smartPreferencesFactory();
  const storage = memoryStorage();
  const store = createStore(storage);
  store.set('fieldText', true);
  store.set('smartCleanup', false);
  assert.equal(JSON.stringify(createStore(storage).all()), JSON.stringify({ smartCleanup: false, appContext: true, fieldText: true, fasterResults: true, fixGrammar: false, rawAudio: false, readySound: false, keepMicReadySeconds: 2, askWhenCallEnds: true, appleSummary: true }));
  store.set('rawAudio', true);
  assert.equal(createStore(storage).all().rawAudio, true, 'raw audio is saved for the next launch');
  store.set('rawAudio', false);
  assert.throws(() => store.set('unknown', true), /unknown smart dictation setting/i);
  assert.throws(() => store.set('fieldText', 'yes'), /unknown smart dictation setting/i);
  assert.equal(JSON.stringify(createStore(memoryStorage('garbage')).all()), JSON.stringify({ smartCleanup: true, appContext: true, fieldText: false, fasterResults: true, fixGrammar: false, rawAudio: false, readySound: false, keepMicReadySeconds: 2, askWhenCallEnds: true, appleSummary: true }));

  const broken = createStore({ getItem() { throw new Error('blocked'); }, setItem() { throw new Error('full'); } });
  assert.equal(JSON.stringify(broken.all()), JSON.stringify({ smartCleanup: true, appContext: true, fieldText: false, fasterResults: true, fixGrammar: false, rawAudio: false, readySound: false, keepMicReadySeconds: 2, askWhenCallEnds: true, appleSummary: true }));
  assert.throws(() => broken.set('appContext', false), /could not be saved/i);
});

test('mic-ready settings default to no ready sound and a 2 s hold, persist and reject other holds', () => {
  const createStore = smartPreferencesFactory();
  const storage = memoryStorage();
  const store = createStore(storage);
  assert.equal(store.all().readySound, false, 'ready sound is off by default (owner, 2026-12-10)');
  assert.equal(store.all().keepMicReadySeconds, 2, 'keep mic ready is 2 s by default (owner, 2026-12-10)');
  store.set('readySound', true);
  store.set('keepMicReadySeconds', 5);
  assert.equal(storage.getItem('officekit.dictation.ready-sound'), '1');
  assert.equal(storage.getItem('officekit.dictation.keep-mic-ready-seconds'), '5');
  assert.equal(createStore(storage).all().readySound, true, 'ready sound is saved for the next launch');
  assert.equal(createStore(storage).all().keepMicReadySeconds, 5, 'the hold is saved for the next launch');
  store.set('keepMicReadySeconds', 0);
  assert.equal(createStore(storage).all().keepMicReadySeconds, 0, 'Close at once is a saved choice, not the default');
  for (const seconds of [1, 2, 30]) {
    store.set('keepMicReadySeconds', seconds);
    assert.equal(createStore(storage).all().keepMicReadySeconds, seconds);
  }
  for (const bad of [3, 10, -1, '5', true, null, Number.NaN]) {
    assert.throws(() => store.set('keepMicReadySeconds', bad), /unknown smart dictation setting/i, String(bad));
  }
  assert.throws(() => store.set('readySound', 1), /unknown smart dictation setting/i);
  for (const raw of ['3', '', 'x', '5.5', '-2']) {
    const tampered = memoryStorage();
    tampered.setItem('officekit.dictation.keep-mic-ready-seconds', raw);
    assert.equal(createStore(tampered).all().keepMicReadySeconds, 2, `stored "${raw}" falls back to 2 s`);
  }
});

test('per-app settings remember apps newest first, keep choices and reject bad bundle ids', () => {
  const createStore = appModesFactory();
  const storage = memoryStorage();
  const store = createStore(storage);
  assert.equal(store.list().length, 0);
  assert.equal(store.remember('com.apple.mail', 'Mail'), true);
  assert.equal(store.remember('com.apple.Terminal', 'Terminal'), true);
  store.setChoice('com.apple.mail', 'smart', 'on');
  assert.equal(store.remember('COM.APPLE.MAIL', 'Mail'), true, 'a repeat moves the app up and keeps its choices');
  assert.equal(JSON.stringify(store.list().map(app => [app.bundleId, app.smart])), JSON.stringify([['com.apple.mail', 'on'], ['com.apple.Terminal', 'default']]));
  for (const bad of ['', 'has space', 'a/b', 'x'.repeat(129), null, 7]) assert.equal(store.remember(bad, 'X'), false, String(bad));
  assert.equal(store.list().length, 2);
  assert.equal(JSON.stringify(createStore(storage).list().map(app => app.name)), JSON.stringify(['Mail', 'Terminal']), 'the list is saved on this Mac');
});

test('per-app choices are validated and become native modes only when explicit', () => {
  const store = appModesFactory()(memoryStorage());
  store.remember('com.apple.mail', 'Mail');
  store.remember('com.apple.Terminal', 'Terminal');
  store.remember('com.tinyspeck.slackmacgap', 'Slack');
  store.setChoice('com.apple.mail', 'smart', 'on');
  store.setChoice('com.apple.mail', 'fixGrammar', 'off');
  store.setChoice('com.apple.Terminal', 'smart', 'off');
  const sorted = modes => JSON.stringify(Object.entries(modes).sort(([left], [right]) => left.localeCompare(right)));
  assert.equal(sorted(store.nativeModes()), sorted({
    'com.apple.Terminal': { smart: false },
    'com.apple.mail': { smart: true, fixGrammar: false },
  }), 'Slack stays on Default and is not sent');
  store.setChoice('com.apple.Terminal', 'smart', 'default');
  assert.equal(JSON.stringify(Object.keys(store.nativeModes())), JSON.stringify(['com.apple.mail']));
  assert.throws(() => store.setChoice('com.apple.mail', 'smart', 'maybe'), /unknown per-app setting/i);
  assert.throws(() => store.setChoice('com.apple.mail', 'other', 'on'), /unknown per-app setting/i);
  assert.throws(() => store.setChoice('not.listed', 'smart', 'on'), /not in the list/i);
});

test('per-app settings are bounded to 64 apps, sanitize names and survive corrupt or blocked storage', () => {
  const createStore = appModesFactory();
  const store = createStore(memoryStorage());
  for (let index = 0; index < 70; index += 1) store.remember(`app.n${index}`, `App ${index}`);
  assert.equal(store.list().length, 64);
  assert.equal(store.list()[0].bundleId, 'app.n69', 'newest first; the oldest fall off');
  store.remember('control.name', 'Bad\u0000\nName'.padEnd(100, 'x'));
  const stored = store.list()[0];
  assert.ok(!/[\u0000-\u001f]/.test(stored.name) && stored.name.length <= 64);
  assert.equal(createStore(memoryStorage('{not json')).list().length, 0);
  assert.equal(createStore(memoryStorage('[{"bundleId":"bad id"},{"bundleId":"ok.id","smart":"zzz"}]')).list()[0].smart, 'default');
  const blocked = createStore({ getItem() { throw new Error('blocked'); }, setItem() { throw new Error('full'); } });
  assert.equal(blocked.list().length, 0);
  assert.throws(() => blocked.remember('a.b', 'A'), /could not be saved/i);
});

const stepsFixture = () => ({
  heard: 'so um I think we ship Friday no wait Thursday',
  afterSmart: 'so I think we ship Thursday',
  dictionaryChanges: [{ from: 'easy D P', to: 'easydp' }],
  rulesText: 'So I think we ship Thursday.',
  polished: false,
  delivery: 'paste-requested-clipboard-retained',
  capture: { recordedSeconds: 14.2, speechSeconds: 11.8, hadSpeech: true, levelDb: -31 },
  settings: { smartCleanup: true, fasterResults: true, appContext: false, fixGrammar: false },
});

test('history keeps the processing steps with the transcript and drops malformed ones', () => {
  const storage = memoryStorage();
  const history = transcriptHistoryFactory(storage);
  history.add('So I think we ship Thursday.', 'push-to-talk', stepsFixture());
  history.add('No steps here.', 'meeting');
  history.add('Bad steps.', 'push-to-talk', { heard: 5, rulesText: 'x' });
  const [bad, plain, withSteps] = JSON.parse(JSON.stringify(history.list()));
  assert.deepEqual(withSteps.steps, stepsFixture());
  assert.equal(plain.steps, undefined);
  assert.equal(bad.steps, undefined, 'malformed steps never block saving the transcript');
  assert.deepEqual(JSON.parse(JSON.stringify(transcriptHistoryFactory(storage).list()[2].steps)), stepsFixture(), 'steps survive a reload');
  history.remove(withSteps.id);
  assert.equal(JSON.parse(storage.raw).some(entry => entry.steps), false, 'removing the transcript removes its steps');
});

test('history steps are bounded and unknown fields are stripped on read', () => {
  const history = transcriptHistoryFactory(memoryStorage());
  const steps = { ...stepsFixture(), extra: 'x', capture: { recordedSeconds: Infinity, speechSeconds: 1, hadSpeech: true },
    dictionaryChanges: Array.from({ length: 60 }, (_, index) => ({ from: `a${index}`, to: 'b' })).concat([{ from: 1, to: 'x' }]),
    settings: 'on', afterSmart: 7 };
  history.add('Text.', 'push-to-talk', steps);
  const saved = JSON.parse(JSON.stringify(history.list()[0].steps));
  assert.equal(saved.extra, undefined);
  assert.equal(saved.capture, undefined, 'non-finite numbers are rejected');
  assert.equal(saved.dictionaryChanges.length, 50);
  assert.equal(saved.settings, undefined);
  assert.equal(saved.afterSmart, null);
});

test('the steps record maps the native result and settings, and is absent without steps', () => {
  const build = stepsRecordFunctions().dictationStepsRecord;
  const record = build(
    { text: 'raw words', capture: { recorded_seconds: 6, speech_seconds: 0, had_speech: false, level_db: null } },
    { delivery_status: 'paste-failed-transcript-retained', steps: { after_smart: null, dictionary_changes: [{ from: 'a', to: 'b' }], rules_text: 'Raw words.', polished: true } },
  );
  assert.deepEqual(JSON.parse(JSON.stringify(record)), {
    heard: 'raw words', afterSmart: null, dictionaryChanges: [{ from: 'a', to: 'b' }], rulesText: 'Raw words.', polished: true,
    delivery: 'paste-failed-transcript-retained',
    capture: { recordedSeconds: 6, speechSeconds: 0, hadSpeech: false, levelDb: null },
    settings: { smartCleanup: true, fasterResults: false, appContext: true, fixGrammar: false },
  });
  const grammar = build({ text: 'we was late' }, { delivery_status: 'x', steps: { after_smart: null, dictionary_changes: [], rules_text: 'We was late.', grammar_text: 'We were late.', grammar_fixes: [{ from: 'was', to: 'were', hint: 'Agreement' }], polished: false } });
  assert.equal(grammar.grammarText, 'We were late.');
  assert.deepEqual(JSON.parse(JSON.stringify(grammar.grammarFixes)), [{ from: 'was', to: 'were', hint: 'Agreement' }]);
  assert.equal(build({ text: 'raw' }, { text: 'Raw.' }), undefined);
});

test('the steps record carries the model, pieces and translation from the native event', () => {
  const { dictationStepsRecord } = stepsRecordFunctions();
  const record = JSON.parse(JSON.stringify(dictationStepsRecord(
    { text: 'bonjour tout le monde', translated_text: 'hello everyone', model: 'Whisper Small', pieces: ['bonjour', 'tout le monde'] },
    { steps: { after_smart: null, dictionary_changes: [], rules_text: 'Hello everyone.', polished: false } },
  )));
  assert.equal(record.translated, 'hello everyone');
  assert.equal(record.model, 'Whisper Small');
  assert.deepEqual(record.pieces, ['bonjour', 'tout le monde']);
});

test('a failed attempt record keeps the numbers and kind, and has no text unless the raw text exists', () => {
  const { dictationFailureRecord } = stepsRecordFunctions();
  const noSpeech = JSON.parse(JSON.stringify(dictationFailureRecord('no-speech', 'No speech was recognized.', {
    message: 'x', capture: { recorded_seconds: 6, speech_seconds: 0, had_speech: false, level_db: -58 }, model: 'Whisper Small',
  })));
  assert.equal(noSpeech.heard, '');
  assert.deepEqual(noSpeech.failure, { kind: 'no-speech', message: 'No speech was recognized.' });
  assert.deepEqual(noSpeech.capture, { recordedSeconds: 6, speechSeconds: 0, hadSpeech: false, levelDb: -58 });
  assert.equal(dictationFailureRecord('cleanup-failed', 'x'.repeat(500), { text: 'raw words' }).heard, 'raw words');
  assert.equal(dictationFailureRecord('cleanup-failed', 'x'.repeat(500), { text: 'raw' }).failure.message.length, 400);
});

test('history stores attempts that produced no text, but never an empty finished transcript', () => {
  const { dictationFailureRecord } = stepsRecordFunctions();
  const history = transcriptHistoryFactory(memoryStorage());
  history.add('', 'push-to-talk', dictationFailureRecord('no-speech', 'No speech was recognized.', { capture: { recorded_seconds: 6, speech_seconds: 0, had_speech: false, level_db: null } }));
  history.add('', 'push-to-talk', dictationFailureRecord('model-error', 'Local transcription failed', {}));
  history.add('raw words', 'push-to-talk', dictationFailureRecord('cleanup-failed', 'Local transcript cleanup failed', { text: 'raw words' }));
  const [cleanup, model, silent] = JSON.parse(JSON.stringify(history.list()));
  assert.equal(silent.text, '');
  assert.equal(silent.steps.failure.kind, 'no-speech');
  assert.equal(silent.steps.capture.levelDb, null);
  assert.equal(model.steps.failure.kind, 'model-error');
  assert.equal(cleanup.text, 'raw words');
  assert.throws(() => history.add('', 'push-to-talk'), /cannot be saved/);
  assert.throws(() => history.add('  ', 'push-to-talk', { heard: 'x', rulesText: 'x' }), /cannot be saved/);
  assert.throws(() => history.add('', 'push-to-talk', { ...dictationFailureRecord('cleanup-failed', 'x', {}) }), /cannot be saved/, 'cleanup-failed needs its raw text');
  assert.throws(() => history.add('', 'bogus', dictationFailureRecord('no-speech', 'x', {})), /cannot be saved/);
  history.remove(silent.id);
  assert.equal(history.list().length, 2);
});

test('word counts name the level that lost words and the history row says so', () => {
  const { dictationLostWords, dictationLossLevel, dictationLevels, dictationWordCount, dictationFailureSummary } = levelFunctions();
  assert.equal(dictationWordCount('  one  two\nthree '), 3);
  assert.equal(dictationWordCount(''), 0);
  assert.equal(dictationLostWords('a b c d', 'a'), null, 'fewer than five words is never flagged');
  assert.equal(dictationLostWords('a b c d e f g h i j', 'a b c d e f g h'), null, 'losing 20% is not flagged');
  assert.equal(dictationLostWords('a b c d e f g h i j', 'a b c d e f g').percent, 30, 'losing 30% is flagged');
  assert.equal(dictationLostWords('a b c d e f g h i j', 'a b c d e f').percent, 40);
  const entry = (steps, text) => ({ text, steps: { dictionaryChanges: [], polished: false, ...steps } });
  const lostInSmart = entry({ heard: 'so um I think we should send the invoice before noon and the the receipts to Sedhu no wait to Priya', afterSmart: 'so I think we should send the invoice Priya', rulesText: 'So I think we should send the invoice Priya.' }, 'So I think we should send the invoice Priya.');
  assert.equal(dictationLossLevel(lostInSmart), 'smart');
  assert.equal(dictationLossLevel(entry({ heard: 'one two three four five six', afterSmart: 'one two three four five six', rulesText: 'One two three four five six.' }, 'One two three four five six.')), null);
  assert.equal(dictationLossLevel(entry({ heard: 'a b c d e f g h i j', afterSmart: null, rulesText: 'A b c d e f g h i j.', polished: true }, 'A b c')), 'polish');
  assert.equal(dictationLossLevel(entry({ heard: 'a b c d e f g h', translated: 'one two three four five six seven eight', afterSmart: null, rulesText: 'One two.' }, 'One two.')), 'tidy');
  assert.equal(dictationLevels(entry({ heard: 'bonjour', translated: 'hello', afterSmart: 'hello', rulesText: 'Hello.' }, 'Hello.')).smart.before, 'hello', 'cleanup starts from the translation');
  assert.equal(dictationLossLevel({ text: 'x', steps: { failure: { kind: 'cancelled', message: 'x' }, heard: 'a b c d e f', rulesText: null } }), null);
  assert.match(dictationFailureSummary({ steps: { failure: { kind: 'no-speech', message: 'm' }, capture: { recordedSeconds: 6, levelDb: -58 } } }), /Recorded 6\.0 s, loudest level -58 dB/);
  assert.match(dictationFailureSummary({ steps: { failure: { kind: 'model-error', message: 'm' }, capture: { recordedSeconds: 9.4, levelDb: -20 } } }), /failed after 9\.4 s of audio/);
  assert.equal(dictationFailureSummary({ steps: { failure: { kind: 'capture-error', message: 'Audio capture failed' } } }), 'Audio capture failed');
  assert.equal(dictationFailureSummary({ text: 'ok' }), '');
});

// ── The native halves of 1.0.190's page tests: the Swift, Rust and registry sources they read did not change. ──

test('voice transcription, meeting notes and Speech Coach are registered tools, and the audio importer is bounded natively', () => {
  const registry = read('officekit/engines/engine_comms.py');
  assert.match(registry, /"id": "voice_transcription", "name": "Voice Transcription"/);
  assert.match(registry, /"id": "meeting_notes", "name": "Meeting Notes"/);
  assert.match(registry, /"id": "speech_coach", "name": "Speech Coach"/);
  const rust = read('src-tauri/src/lib.rs');
  assert.match(rust, /fn dictation_transcribe_audio_file/);
  assert.match(rust, /blocking_pick_file()/);
  assert.match(rust, /"wav", "mp3", "m4a"/);
  assert.match(rust, /MAX_INPUT_BYTES: u64 = 64 \* 1024 \* 1024/);
  assert.match(rust, /parse_mono_f32_wav/);
  assert.match(rust, /samples\.fill\(0\.0\)/);
});

test('a missing microphone, model setup progress and local model cleanup are reported natively', () => {
  const native = read('src-tauri/macos-dictation.swift');
  const rust = read('src-tauri/src/lib.rs');
  assert.match(native, /officekit_dictation_has_audio_input/);
  assert.match(rust, /"No microphone detected\. Connect one or choose an input in macOS Sound settings\."/);
  assert.match(rust, /if !model_delete_allowed\([\s\S]*?current\.model == model/);
  assert.match(rust, /phase: "verifying"/);
  assert.match(rust, /fluid_model_progress_callback/);
});

test('the native push-to-talk preview is emitted before the final transcription, and the overlay shows the actual words', () => {
  const native = read('src-tauri/macos-dictation.swift');
  const rust = read('src-tauri/src/lib.rs');
  assert.match(native, /officekit_dictation_copy_samples_range/);
  assert.match(rust, /fn run_dictation_preview[\s\S]*?app\.emit\("dictation-preview"/);
  assert.match(rust, /run_dictation_preview\(preview_app, generation\)/);
  assert.match(native, /officekit_dictation_overlay_transcript/);
  assert.match(native, /showTranscript\(_ text: String/);
  // finish() gained an outcome argument with the redesigned HUD (Pasted / Copied); it still hides on main with no fixed wait.
  assert.match(native, /func finish\(_ value: UInt64[^)]*\) \{[\s\S]*?DispatchQueue\.main\.async \{/);
  assert.doesNotMatch(native, /func finish\(_ value: UInt64[^)]*\) \{[\s\S]*?asyncAfter\(deadline: \.now\(\) \+ 1\.2\)/);
  assert.match(rust, /officekit_dictation_overlay_transcript\([\s\S]*transcript\.text\.as_ptr\(\)/);
});

test('the native monitor takes the modifier-key choice by id and reads the key state from the event', () => {
  const native = read('src-tauri/macos-dictation.swift');
  assert.match(native, /officekitDictationStartHotkeyMonitor\([\s\S]*_ keyID: Int32,[\s\S]*_ keyCode: Int32,[\s\S]*_ modifierMask: Int32/);
  assert.match(native, /event\.keyCode == configuredKeyCode/);
  for (const [id, keyCode] of [[0, 63], [1, 58], [2, 61], [3, 59], [4, 62], [5, 55], [6, 54], [7, 56], [8, 60]]) {
    assert.match(native, new RegExp(`case ${id}: ${keyCode}(?:\\n|$)`));
  }
  assert.match(native, /dictationModifierKeyIsDown\([\s\S]*flags: event\.modifierFlags\.rawValue/);
  assert.doesNotMatch(native, /CGEventSource\.keyState/);
  assert.doesNotMatch(native, /event\.modifierFlags\.contains\(configuredKey\.flag\)/);
});

test('a custom hold-to-talk key chord is validated natively', () => {
  const mock = read('design/mocks/dictation-custom-ptt-key.html');
  assert.match(mock, /Custom key combination/);
  assert.match(mock, /Record shortcut/);
  const rust = read('src-tauri/src/dictation.rs');
  const native = read('src-tauri/macos-dictation.swift');
  assert.match(rust, /fn validate_custom_hotkey\(/);
  assert.match(rust, /SAFE_STANDALONE_FUNCTION_KEYS/);
  assert.match(rust, /choose F13 through F20 by itself/);
  assert.match(native, /event\.type == \.keyDown && event\.keyCode == custom\.keyCode/);
  assert.match(native, /event\.type == \.keyUp && event\.keyCode == custom\.keyCode/);
  assert.match(native, /matching: eventTypes/);
  assert.match(read('src-tauri/src/lib.rs'), /dictation_hotkey_configure_custom,/);
});

test('the open local speech models, translation and the spoken language are routed natively', () => {
  const backend = read('src-tauri/src/lib.rs');
  assert.match(backend, /fn dictation_model_select\(/);
  // Qwen3 and Parakeet Unified are fetched by the app from pinned files, then loaded from disk.
  assert.match(backend, /DictationModel::ParakeetUnifiedEn\s*\| DictationModel::Qwen3Asr[\s\S]{0,160}?=> \{\s*ensure_pinned_model_files\(model, None, &app\)/);
  assert.match(backend, /engine\.init_qwen3_asr_cached\(&directory\)/);
  assert.match(backend, /engine\.init_unified_asr_cached\(&directory\)/);
  assert.doesNotMatch(backend, /init_qwen3_asr_with_progress/);
  assert.match(backend, /transcribe_qwen3_chunks\(samples, \|chunk\| \{[\s\S]*?qwen3_transcribe_samples\(chunk, None\)/);
  assert.match(backend, /qwen3_supported_on_current_os/);
  assert.match(backend, /fn load_whisper_context\(/);
  assert.match(backend, /WhisperContext::new_with_params/);
  assert.match(backend, /fn transcribe_samples_buffer\([\s\S]*?params\.set_translate\(translate_to_english\)/);
  assert.match(read('src-tauri/Cargo.toml'), /whisper-rs\s*=.*features\s*=\s*\["metal"\]/);
  assert.match(backend, /fn dictation_set_translation_mode\(/);
  assert.match(backend, /fn dictation_set_spoken_language\(/);
  assert.doesNotMatch(read('src-tauri/vendor/fluidaudio-rs/swift/FluidAudioBridge.swift'), /Qwen3AsrModels\.download/);
  const pinned = read('src-tauri/src/model_manifests.rs');
  for (const name of ['PARAKEET_UNIFIED_EN', 'QWEN3_ASR_F32', 'SENSEVOICE_SMALL_INT8', 'NEMOTRON_3_5_MULTILINGUAL_2240']) assert.match(pinned, new RegExp(`pub const ${name}: PinnedModel`));
  assert.match(read('src-tauri/src/dictation.rs'), /"parakeet_unified_en" => Some\(Self::ParakeetUnifiedEn\)/);
  assert.match(read('src-tauri/src/dictation.rs'), /"sensevoice_small" => Some\(Self::SenseVoiceSmall\)/);
  assert.match(backend, /engine\.init_sensevoice_cached\(&directory\)/);
  assert.match(read('src-tauri/src/dictation.rs'), /"nemotron_3_5_asr" => Some\(Self::Nemotron35Asr\)/);
  assert.match(backend, /engine\.init_nemotron_cached\(&directory\)/);
  // Nemotron is told a locale it works in, or auto; the live preview feeds its own session.
  assert.match(backend, /\.nemotron_transcribe\(samples, dictation::nemotron_language\(spoken_language\)\)/);
  assert.match(backend, /fluid\.nemotron_live_start\(dictation::nemotron_language\(spoken_language\)\)/);
  // TinyASR runs in its own engine, on the pack of the spoken language.
  assert.match(backend, /ensure_pinned_model_files\(model, spoken_language\.as_deref\(\), &app\)\s*\.and_then\(\|directory\| tiny_asr::Engine::open\(&directory\)\)/);
  assert.match(backend, /DictationEngine::Tiny\(engine\) => engine\.transcribe\(samples, spoken_language\)/);
  // Neither the model, its language's pack nor its files change while a stopped recording is still being transcribed.
  for (const call of ['select_speech_model', 'change_spoken_language', 'change_translation_mode', 'remove_speech_model']) {
    assert.match(backend, new RegExp(`    ${call}\\((?:[^;]*?),\\s*meeting_recorder::busy\\(\\),?\\s*\\)\\?;`), call);
  }
  // SenseVoice is told the spoken language; long sound goes to it in pieces.
  assert.match(backend, /dictation::transcribe_sensevoice_chunks\(samples, \|chunk\| \{[\s\S]*?sensevoice_transcribe\(chunk, language\)/);
});

test('the mic-ready, context, faster-results and vocabulary commands are registered, and mic-ready is paid', () => {
  const rust = read('src-tauri/src/lib.rs');
  assert.match(rust, /dictation_set_mic_ready,\n/);
  assert.match(rust, /fn dictation_set_mic_ready\(/);
  assert.match(read('src-tauri/src/license_gate.rs'), /\("dictation_set_mic_ready", Paid\),/);
  assert.match(rust, /dictation_set_context_options,\n/);
  assert.match(rust, /dictation_set_streaming_commit,\n/);
  assert.match(rust, /fn dictation_set_vocabulary\(/);
  assert.match(rust, /dictation_set_vocabulary,\n/);
});

// ── The model table the bundle carries (DICTATION_MODEL_DETAILS). ──

test('the Parakeet model details quote the approved size with the dictionary model', () => {
  const models = dictationCode().DICTATION_MODEL_DETAILS;
  assert.equal(models.parakeet_v3.footprint, 'About 560 MB on disk after setup, including a 100 MB dictionary model · macOS 14+');
  assert.equal(models.parakeet_v2.footprint, 'About 540 MB on disk after setup, including a 100 MB dictionary model · macOS 14+');
  assert.doesNotMatch(source, /About 4[46]0 MB on disk/);
});

test('the Parakeet credit line names the creator, the conversion, the licence and its link (CC BY 4.0)', () => {
  const credit = /Model: NVIDIA Parakeet TDT 0\.6B[^']*converted to Core ML by FluidInference\. License: CC BY 4\.0 \(creativecommons\.org\/licenses\/by\/4\.0\)\./;
  const models = dictationCode().DICTATION_MODEL_DETAILS;
  for (const id of ['parakeet_v3', 'parakeet_v2']) assert.match(models[id].license, credit, `${id} credit line`);
  // Models under other licences keep their own line and are not credited to NVIDIA.
  assert.ok(models.qwen3_asr.license.length > 0 && !/NVIDIA/.test(models.qwen3_asr.license), 'qwen3 keeps its own licence line');
});

test('the model details and the approved catalog explain language coverage, storage and licensing', () => {
  const mock = read('design/mocks/dictation-model-catalog.html');
  for (const detail of [
    'Parakeet V3', '25', 'European languages', '~460 MB', 'CC BY 4.0',
    'Parakeet V2', 'English', '~440 MB', 'Qwen3 ASR 0.6B', '30', '22',
    'Chinese dialects', '~4 GB', 'Hindi', 'Apache 2.0', 'macOS 15+',
    'Audio and transcripts stay on this Mac',
  ]) assert.ok(mock.includes(detail), `model catalog includes ${detail}`);
  assert.match(mock, /does not cover Tamil or Hindi/);
  assert.match(mock, /does not cover Tamil/);
  const models = dictationCode().DICTATION_MODEL_DETAILS;
  assert.equal(models.qwen3_asr.languages, '30 languages + 22 Chinese dialects');
  assert.match(models.qwen3_asr.license, /Apache 2\.0/);
  assert.match(models.whisper_medium.license, /whisper\.cpp runtime: MIT/);
  assert.doesNotMatch(source, /52 languages/);
});

// The steps view marks words with dictationWordDiff (1.0.190's dictationRemovedWords was never called and is not shipped).
test('the steps view word diff keeps every raw word, marks what cleanup removed and added, and skips oversized comparisons', () => {
  const { dictationWordDiff } = audioCode({ Uint32Array });
  const tokens = Array.from(dictationWordDiff('so um I think we ship Friday no wait Thursday', 'so I think we ship Thursday'));
  assert.deepEqual(tokens.filter(token => token.kind === 'removed').map(token => token.word), ['um', 'Friday', 'no', 'wait']);
  assert.equal(tokens.filter(token => token.kind !== 'added').map(token => token.word).join(' '), 'so um I think we ship Friday no wait Thursday');
  assert.deepEqual(Array.from(dictationWordDiff('a b', 'a c')).map(token => `${token.kind}:${token.word}`), ['same:a', 'added:c', 'removed:b']);
  assert.equal(dictationWordDiff('x '.repeat(3000), 'x '.repeat(2500)), null, 'oversized comparisons are skipped, not slow');
});

// ── Setup's shortcut switch (assets/officekit-setup.js runs whole in the bundle). ──

test('turning the shortcut on before the model is ready is remembered as pending, not failed', async () => {
  const settingsWindow = {
    document: { readyState: 'loading', addEventListener() {} },
    __TAURI__: { core: { invoke: async () => ({ state: 'disabled' }) } },
    enablePreparedDictationHotkey: async () => { throw new Error('Model not downloaded'); },
  };
  vm.runInNewContext(read('assets/officekit-setup.js'), { window: settingsWindow });
  assert.equal(await settingsWindow.officekitSetup.setDictationShortcut(true), 'pending');
  settingsWindow.enablePreparedDictationHotkey = async () => ({ state: 'ready' });
  assert.equal(await settingsWindow.officekitSetup.setDictationShortcut(true), true);
});

// Setup's shortcut calls on a stand-in shell; `during` runs while the shell is turning the shortcut on.
function shortcutShell(state, during = async () => {}) {
  const shell = { state, saved: null, sent: [] };
  const settingsWindow = {
    document: { readyState: 'loading', addEventListener() {} },
    __TAURI__: { core: { invoke: async command => { shell.sent.push(command); if (command === 'dictation_hotkey_disable') shell.state = 'disabled'; return { state: shell.state }; } } },
    persistDictationHotkeyEnabled: on => { shell.saved = on; },
    enablePreparedDictationHotkey: async () => { await during(shell.setup); shell.state = 'ready'; },
  };
  vm.runInNewContext(read('assets/officekit-setup.js'), { window: settingsWindow });
  shell.setup = settingsWindow.officekitSetup;
  return shell;
}

test('Off chosen while the shortcut is being turned on wins', async () => {
  const off = shortcutShell('disabled', setup => setup.setDictationShortcut(false));
  await off.setup.setDictationShortcut(true);
  assert.deepEqual([off.state, off.saved], ['disabled', false]);
  const on = shortcutShell('disabled');
  await on.setup.setDictationShortcut(true);
  assert.deepEqual([on.state, on.saved], ['ready', true]);
  assert.match(read('scripts/build-app-ui.mjs'), /enablePreparedDictationHotkey:\(\)=>globalThis\.__TAURI__\.core\.invoke\('dictation_hotkey_enable'\)\}/, 'turning it on does not save the choice a second time');
});

test('the shortcut is not paused for a model change while the key is held, so the dictation goes on', async () => {
  for (const state of ['recording', 'processing']) {
    const held = shortcutShell(state);
    await assert.rejects(held.setup.pauseDictationShortcut(), { message: 'Stop recording before changing the speech model or language.' });
    assert.deepEqual([held.state, held.saved, held.sent], [state, null, ['dictation_hotkey_status']]);
  }
  const idle = shortcutShell('ready');
  await idle.setup.pauseDictationShortcut();
  assert.equal(idle.state, 'disabled');
});

test('a shortcut that is off only while a model downloads is saved as wanted, without asking the shell', () => {
  const saved = [], sent = [];
  const settingsWindow = {
    document: { readyState: 'loading', addEventListener() {} },
    __TAURI__: { core: { invoke: async command => { sent.push(command); } } },
    persistDictationHotkeyEnabled: on => saved.push(on),
  };
  vm.runInNewContext(read('assets/officekit-setup.js'), { window: settingsWindow });
  settingsWindow.officekitSetup.keepDictationShortcutWish();
  assert.deepEqual([saved, sent], [[true], []]);
});
