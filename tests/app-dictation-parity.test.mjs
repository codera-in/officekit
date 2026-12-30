import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { DICTATION_API, DICTATION_MORE_MODELS, audioCodeSource, dictationCodeSource } from '../scripts/build-app-ui.mjs';

// Push-to-talk in the new window (ui/wire/dictation.js) and the model rows of Settings › Dictation (ui/wire/settings.js),
// asked what 1.0.190's page answered in the tests parked as legacy/tests/dictation-ui.mjs (the ledger is
// docs/parity/test-migration/node-media-images-dictation.md). The wire file runs whole on a stand-in shell: the same
// OfficeKitDictationCode the bundle builds, a native side that records every command, and local storage in memory.
const read = file => fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
const cuts = dictationCodeSource(read('legacy/index.html'));
const wire = read('ui/wire/dictation.js');
const plain = value => JSON.parse(JSON.stringify(value === undefined ? null : value));
const settle = async () => { for (let i = 0; i < 40; i += 1) await new Promise(resolve => setImmediate(resolve)); };

const NATIVE = {
  app_settings_status: () => null,
  dictation_model_status: () => ({ model_id: 'parakeet_v3', state: 'ready', message: 'Model ready.' }),
  dictation_model_select: args => ({ model_id: args.modelId, state: 'installed', message: 'Stored locally' }),
  dictation_set_spoken_language: args => args.language,
  dictation_microphone_permission: () => ({ permission: 'granted' }),
  dictation_accessibility_permission: () => ({ permission: 'granted' }),
  dictation_hotkey_status: () => ({ key: 'left_option', state: 'disabled' }),
  dictation_hotkey_enable: () => ({ key: 'left_option', state: 'ready' }),
};

// Starts ui/wire/dictation.js as the bundle does: after the 1.0.190 code, with the licence already answered.
async function startDictation({ stored = {}, native = {}, listen, desktop = true, history = true } = {}) {
  const values = new Map(Object.entries(stored));
  const localStorage = { getItem: key => (values.has(key) ? values.get(key) : null), setItem: (key, value) => { values.set(key, String(value)); }, removeItem: key => { values.delete(key); } };
  const calls = [], listeners = {}, removed = [], toasts = [], saved = [];
  const answers = { ...NATIVE, ...native };
  const invoke = async (command, args) => { calls.push([command, plain(args)]); return answers[command] ? answers[command](args) : null; };
  const window = {
    localStorage,
    OfficeKitToastError: message => toasts.push(message),
    OfficeKitAudioHistory: history ? { save: (...entry) => { saved.push(plain(entry)); return 'saved'; }, coach() {} } : null,
  };
  if (desktop) {
    window.__TAURI__ = { core: { invoke }, event: { listen: listen || (async (name, fn) => { (listeners[name] ||= []).push(fn); return () => removed.push(name); }) } };
  }
  const page = { window, localStorage, OfficeKitData: { source: 'real' }, setTimeout: () => 0, setInterval: () => 1, clearInterval() {} };
  vm.createContext(page);
  vm.runInContext(`const OfficeKitDictationCode=(()=>{
const window={get localStorage(){ try{ return globalThis.localStorage; }catch(_){ return null; } }};
let dictationSmartPreferencesStore=null;
${cuts}
return Object.freeze(${DICTATION_API});
})();
const st={lic:'active'}; const unlocked=()=>st.lic==='active'; let setLic=v=>{ st.lic=v; };
${wire}`, page);
  await settle();
  const dictation = window.OfficeKitDictation;
  const sent = command => calls.filter(([name]) => name === command).map(([, args]) => args);
  const emit = async (name, payload) => { await Promise.all((listeners[name] || []).map(fn => fn({ payload }))); await settle(); };
  return { dictation, calls, sent, emit, listeners, removed, toasts, saved, stored: key => localStorage.getItem(key), answers, removeListeners: removed };
}

test('the next launch uses the model chosen in Settings, not an older one from local storage', async () => {
  const chosen = await startDictation({
    stored: { 'officekit.dictation.model': 'parakeet_v3', 'officekit.dictation.language': 'ta' },
    native: { app_settings_status: () => ({ modelId: 'whisper_medium' }), dictation_model_status: () => ({ model_id: 'parakeet_v3', state: 'installed' }) },
  });
  assert.deepEqual(chosen.sent('dictation_model_select'), [{ modelId: 'whisper_medium' }]);
  assert.deepEqual(chosen.sent('dictation_set_spoken_language'), [{ language: 'ta' }], 'the saved language goes to the new model');
  assert.equal(chosen.dictation.state.lang, 'ta');
  assert.equal(chosen.stored('officekit.dictation.model'), 'whisper_medium');

  const older = await startDictation({ stored: { 'officekit.dictation.model': 'whisper_base' }, native: { dictation_model_status: () => ({ model_id: 'parakeet_v3', state: 'installed' }) } });
  assert.deepEqual(older.sent('dictation_model_select'), [{ modelId: 'whisper_base' }], 'without a saved choice local storage still counts');

  const unknown = await startDictation({ native: { app_settings_status: () => ({ modelId: 'whisper_from_the_future' }) } });
  assert.deepEqual(unknown.sent('dictation_model_select'), [], 'a model this version does not know is never selected');
});

test('a model switched in setup or another window gets the saved language again, and Parakeet goes back to Auto-detect', async () => {
  const now = { model_id: 'whisper_medium', state: 'ready' };
  const app = await startDictation({ stored: { 'officekit.dictation.language': 'ta' }, native: { dictation_model_status: () => ({ ...now }) } });
  assert.deepEqual(app.sent('dictation_set_spoken_language'), [{ language: 'ta' }]);
  await app.dictation.refreshModel();
  assert.equal(app.sent('dictation_set_spoken_language').length, 1, 'the same model is not told again');

  // Every switch clears the language natively, so the saved one is applied again.
  now.model_id = 'whisper_small';
  await app.dictation.refreshModel();
  assert.equal(app.sent('dictation_set_spoken_language').length, 2);
  assert.equal(app.dictation.state.lang, 'ta');
  assert.equal(app.stored('officekit.dictation.model'), 'whisper_small');

  now.model_id = 'parakeet_v3';
  await app.dictation.refreshModel();
  assert.equal(app.sent('dictation_set_spoken_language').length, 2, 'Parakeet has no spoken-language choice');
  assert.equal(app.dictation.state.lang, 'auto');
});

test('English translation is applied again only on a model that can translate', async () => {
  const medium = await startDictation({ stored: { 'officekit.dictation.mode': 'translate_english' }, native: { dictation_model_status: () => ({ model_id: 'whisper_medium', state: 'ready' }) } });
  assert.deepEqual(medium.sent('dictation_set_translation_mode'), [{ enabled: true }]);
  assert.equal(medium.dictation.state.mode, 'translate_english');
  const turbo = await startDictation({ stored: { 'officekit.dictation.mode': 'translate_english' }, native: { dictation_model_status: () => ({ model_id: 'whisper_large_v3_turbo', state: 'ready' }) } });
  assert.deepEqual(turbo.sent('dictation_set_translation_mode'), []);
  assert.equal(turbo.dictation.state.mode, 'transcribe');
});

test('starting up and following a model choice never prepare speech weights', async () => {
  const app = await startDictation({
    stored: { 'officekit.dictation.model': 'whisper_medium', 'officekit.dictation.hotkey-enabled': 'true' },
    native: { dictation_model_status: () => ({ model_id: 'parakeet_v3', state: 'installed' }) },
  });
  await app.dictation.refreshModel();
  assert.deepEqual(app.sent('dictation_model_select'), [{ modelId: 'whisper_medium' }]);
  assert.deepEqual(app.sent('dictation_prepare_model'), []);
});

test('the saved key goes to the native monitor at start: a modifier, a custom chord, or Left Option when the saved one is unusable', async () => {
  const modifier = await startDictation({ stored: { 'officekit.dictation.hotkey': 'right_shift' } });
  assert.deepEqual(modifier.sent('dictation_hotkey_configure'), [{ key: 'right_shift' }]);

  const binding = { keyCode: 2, modifierMask: 3, label: 'Control + Option + D' };
  const custom = await startDictation({ stored: { 'officekit.dictation.hotkey': 'custom', 'officekit.dictation.custom-hotkey': JSON.stringify(binding) } });
  assert.deepEqual(custom.sent('dictation_hotkey_configure_custom'), [binding]);
  assert.deepEqual(custom.sent('dictation_hotkey_configure'), []);

  // A stored chord with no modifier (and not F13–F20) is refused before it reaches the native side.
  const bare = await startDictation({ stored: { 'officekit.dictation.hotkey': 'custom', 'officekit.dictation.custom-hotkey': JSON.stringify({ keyCode: 2, modifierMask: 0, label: 'D' }) } });
  assert.deepEqual(bare.sent('dictation_hotkey_configure_custom'), []);
  assert.deepEqual(bare.sent('dictation_hotkey_configure'), [{ key: 'left_option' }]);
  assert.equal(bare.stored('officekit.dictation.hotkey'), null);

  const unknown = await startDictation({ stored: { 'officekit.dictation.hotkey': 'caps_lock' } });
  assert.deepEqual(unknown.sent('dictation_hotkey_configure'), [{ key: 'left_option' }]);
});

test('the smart dictation settings and the dictionary vocabulary go to the native side at start', async () => {
  const app = await startDictation({ stored: {
    'officekit.dictation.ready-sound': '1', 'officekit.dictation.keep-mic-ready-seconds': '5',
    'officekit.dictation.dictionary.v1': JSON.stringify([{ source: 'office kit', replacement: 'OfficeKit' }, { source: '', replacement: 'Kubernetes' }]),
  } });
  assert.deepEqual(app.sent('dictation_set_mic_ready'), [{ readySound: true, keepSeconds: 5 }]);
  assert.deepEqual(app.sent('dictation_set_context_options'), [{ appContext: true, fieldText: false }]);
  assert.deepEqual(app.sent('dictation_set_streaming_commit'), [{ enabled: true }]);
  assert.deepEqual(app.sent('dictation_set_raw_audio'), [{ enabled: false }], 'raw audio is off unless the person turned it on');
  assert.deepEqual(app.sent('dictation_set_vocabulary'), [{ terms: ['OfficeKit', 'Kubernetes'] }]);
});

test('vocabulary sync never throws when the native command fails, and does nothing outside the desktop app', async () => {
  const busy = await startDictation({ native: { dictation_set_vocabulary: () => { throw new Error('busy'); } } });
  busy.dictation.syncVocabulary();
  await settle();
  assert.equal(busy.sent('dictation_set_vocabulary').length, 2);
  assert.deepEqual(busy.toasts, []);

  const browser = await startDictation({ desktop: false });
  browser.dictation.syncVocabulary();
  await browser.dictation.start();
  assert.deepEqual(browser.calls, []);
});

test('a saved shortcut comes back on only when the model is on this Mac and both permissions are granted', async () => {
  const wished = { 'officekit.dictation.hotkey-enabled': 'true' };
  const ready = await startDictation({ stored: wished, native: { dictation_model_status: () => ({ model_id: 'parakeet_v3', state: 'installed' }) } });
  assert.equal(ready.sent('dictation_hotkey_enable').length, 1, 'a model stored on this Mac is enough; its weights are not loaded');
  assert.deepEqual(ready.sent('dictation_prepare_model'), []);

  const blocked = [
    ['the shortcut was never turned on', {}, {}],
    ['the model is not on this Mac', wished, { dictation_model_status: () => ({ model_id: 'parakeet_v3', state: 'not_installed' }) }],
    ['the microphone is not allowed', wished, { dictation_microphone_permission: () => ({ permission: 'denied' }) }],
    ['Accessibility is not allowed', wished, { dictation_accessibility_permission: () => ({ permission: 'denied' }) }],
    ['the shortcut is already on', wished, { dictation_hotkey_status: () => ({ key: 'left_option', state: 'ready' }) }],
  ];
  for (const [why, stored, native] of blocked) {
    const app = await startDictation({ stored, native });
    assert.deepEqual(app.sent('dictation_hotkey_enable'), [], why);
    assert.deepEqual(app.toasts, [], why);
  }

  const refused = await startDictation({ stored: wished, native: { dictation_hotkey_enable: () => { throw new Error('Accessibility access is required'); } } });
  assert.ok(refused.toasts.includes('Accessibility access is required'), 'a refused restore is said, with the reason macOS gave');
});

test('event setup is all or nothing: a listener that cannot be added removes the ones before it, and a retry connects', async () => {
  let failOnce = true;
  const added = [], removed = [];
  const listen = async name => {
    if (name === 'dictation-error' && failOnce) { failOnce = false; throw new Error('native event registration denied'); }
    added.push(name);
    return () => removed.push(name);
  };
  const app = await startDictation({ stored: { 'officekit.dictation.hotkey-enabled': 'true' }, listen });
  assert.equal(app.dictation.state.down, 'dictation-error');
  assert.equal(app.dictation.state.ready, false);
  assert.deepEqual(removed, ['dictation-transcript', 'dictation-transcript'], 'a half-connected window would paste twice');
  assert.deepEqual(app.toasts, ['Dictation controls are not connected yet. You can retry without restarting OfficeKit.']);
  assert.deepEqual(app.sent('dictation_hotkey_enable'), [], 'the shortcut is not turned on for a window that cannot hear it');

  added.length = 0;
  await app.dictation.start();
  assert.equal(app.dictation.state.down, '');
  assert.equal(app.dictation.state.ready, true);
  assert.deepEqual(added, ['dictation-transcript', 'dictation-transcript', 'dictation-error', 'dictation-attempt-failed', 'dictation-hotkey-state', 'dictation-preview']);
  assert.equal(removed.length, 2);
  assert.equal(app.sent('dictation_hotkey_enable').length, 1);

  added.length = 0;
  await app.dictation.start();
  assert.deepEqual(added, [], 'a connected window never listens twice');
});

test('a finished dictation is cleaned with the dictionary, plain words and per-app choices, saved once, and never claims it was inserted', async () => {
  const text = 'Complete cleaned Unicode transcript é with\nmultiple lines.';
  for (const [delivery, expected] of [
    ['paste-requested-clipboard-retained', /paste requested/i],
    ['target-changed-clipboard-retained', /target|app.*changed|switched/i],
    ['permission-required-transcript-retained', /accessibility|permission/i],
    ['paste-failed-transcript-retained', /failed|could not|not.*pasted/i],
  ]) {
    const app = await startDictation({
      stored: {
        'officekit.dictation.dictionary.v1': JSON.stringify([{ source: '', replacement: 'easydp' }, { source: 'ecdp', replacement: 'EasyDP' }]),
        'officekit.dictation.app-modes.v1': JSON.stringify([{ bundleId: 'com.apple.mail', name: 'Mail', smart: 'on', fixGrammar: 'default' }]),
      },
      native: { dictation_cleanup_and_paste: () => ({ text, delivery_status: delivery, app: { name: 'Notes', bundle_id: 'com.apple.Notes' },
        steps: { after_smart: null, dictionary_changes: [], rules_text: text, polished: false } }) },
    });
    await app.emit('dictation-transcript', { text: 'Raw recognized words.', audio_duration_seconds: 12, capture_generation: 9 });
    assert.deepEqual(app.sent('dictation_cleanup_and_paste'), [{ text: 'Raw recognized words.', audioDurationSeconds: 12, captureGeneration: 9,
      dictionary: { ecdp: 'EasyDP' }, mode: 'smart', words: ['easydp'], fixGrammar: false, appModes: { 'com.apple.mail': { smart: true } } }], delivery);
    assert.equal(app.saved.length, 1, delivery);
    assert.deepEqual(app.saved[0].slice(0, 2), [text, 'push-to-talk']);
    assert.equal(app.saved[0][2].heard, 'Raw recognized words.');
    assert.equal(app.saved[0][2].delivery, delivery);
    assert.match(app.dictation.state.status, expected, delivery);
    assert.doesNotMatch(app.dictation.state.status, /transcript pasted into the focused app/i);
    assert.equal(app.dictation.state.err, false);
    assert.deepEqual(app.toasts, []);
    assert.deepEqual(plain(app.dictation.stores.modes.list().map(entry => entry.bundleId)), ['com.apple.Notes', 'com.apple.mail'], 'the app typed into is remembered, newest first');
  }
});

test('the app typed into is remembered only while "Use the app you are typing in" is on', async () => {
  const app = await startDictation({ stored: { 'officekit.dictation.app-context': '0' },
    native: { dictation_cleanup_and_paste: () => ({ text: 'Hi.', delivery_status: 'paste-requested-clipboard-retained', app: { name: 'Mail', bundle_id: 'com.apple.mail' } }) } });
  assert.equal(app.dictation.prefs().appContext, false);
  await app.emit('dictation-transcript', { text: 'hi', audio_duration_seconds: 1, capture_generation: 1 });
  assert.equal(app.sent('dictation_cleanup_and_paste').length, 1);
  assert.deepEqual(plain(app.dictation.stores.modes.list()), []);
});

test('cleanup mode and language hint follow the saved preference, the spoken language and the model', async () => {
  const paste = async ({ stored = {}, model = 'parakeet_v3' }) => {
    const app = await startDictation({ stored: { 'officekit.dictation.model': model, ...stored },
      native: { dictation_model_status: () => ({ model_id: model, state: 'ready' }), dictation_cleanup_and_paste: () => ({ text: 'x', delivery_status: 'paste-requested-clipboard-retained' }) } });
    await app.emit('dictation-transcript', { text: 'x', audio_duration_seconds: 1, capture_generation: 1 });
    return app.sent('dictation_cleanup_and_paste')[0];
  };
  assert.equal((await paste({})).mode, 'smart');
  assert.equal((await paste({ stored: { 'officekit.dictation.smart-cleanup': '0' } })).mode, 'rules');
  assert.equal((await paste({ stored: { 'officekit.dictation.fix-grammar': '1' } })).fixGrammar, true);
  assert.equal((await paste({ model: 'whisper_small', stored: { 'officekit.dictation.language': 'de' } })).language, 'de');
  assert.equal((await paste({ model: 'parakeet_v2' })).language, 'en');
  assert.equal('language' in (await paste({ model: 'parakeet_v3' })), false);
});

test('a translated dictation pastes the translation and keeps what was heard', async () => {
  const app = await startDictation({ native: { dictation_cleanup_and_paste: () => ({ text: 'Hello everyone.', delivery_status: 'paste-requested-clipboard-retained',
    steps: { after_smart: null, dictionary_changes: [], rules_text: 'Hello everyone.', polished: false } }) } });
  await app.emit('dictation-transcript', { text: 'bonjour tout le monde', translated_text: 'hello everyone', audio_duration_seconds: 2, capture_generation: 3 });
  assert.equal(app.sent('dictation_cleanup_and_paste')[0].text, 'hello everyone');
  assert.equal(app.saved[0][2].heard, 'bonjour tout le monde');
  assert.equal(app.saved[0][2].translated, 'hello everyone');
});

test('a cleanup that fails keeps the raw words in History and says why; a cancelled one is not an error', async () => {
  const failed = await startDictation({ native: { dictation_cleanup_and_paste: () => { throw new Error('Local transcript cleanup failed'); } } });
  await failed.emit('dictation-transcript', { text: 'raw words', audio_duration_seconds: 2, capture_generation: 1 });
  assert.equal(failed.saved.length, 1);
  assert.equal(failed.saved[0][0], 'raw words');
  assert.deepEqual(failed.saved[0][2].failure, { kind: 'cleanup-failed', message: 'Local transcript cleanup failed' });
  assert.deepEqual(failed.toasts, ['Local transcript cleanup failed']);

  const cancelled = await startDictation({ native: { dictation_cleanup_and_paste: () => { throw new Error('Dictation cancelled'); } } });
  await cancelled.emit('dictation-transcript', { text: 'raw words', audio_duration_seconds: 2, capture_generation: 1 });
  assert.equal(cancelled.saved[0][2].failure.kind, 'cancelled');
  assert.deepEqual(cancelled.toasts, []);
  assert.equal(cancelled.dictation.state.status, 'Dictation cancelled.');

  const malformed = await startDictation();
  await malformed.emit('dictation-transcript', { text: 'no duration' });
  await malformed.emit('dictation-transcript', { audio_duration_seconds: 2 });
  assert.deepEqual(malformed.sent('dictation_cleanup_and_paste'), [], 'an event without text or a duration pastes nothing');
});

test('the failed-attempt event saves one entry without text', async () => {
  const app = await startDictation();
  await app.emit('dictation-attempt-failed', { kind: 'no-speech', message: 'No speech was recognized.', capture: { recorded_seconds: 6, speech_seconds: 0, had_speech: false, level_db: -58 } });
  await app.emit('dictation-attempt-failed', { kind: 'model-error' });
  await app.emit('dictation-attempt-failed', undefined);
  assert.equal(app.saved.length, 1);
  assert.equal(app.saved[0][0], '');
  assert.equal(app.saved[0][1], 'push-to-talk');
  assert.equal(app.saved[0][2].failure.kind, 'no-speech');
  assert.deepEqual(app.saved[0][2].capture, { recordedSeconds: 6, speechSeconds: 0, hadSpeech: false, levelDb: -58 });
});

test('a dictation error is an error toast: the native text, a first speech-model failure, or a plain fallback', async () => {
  const app = await startDictation();
  await app.emit('dictation-error', 'Allow microphone access before enabling the Right Shift shortcut');
  await app.emit('dictation-error', { speech_model: true, meeting: true, message: 'The cached speech model is incomplete.' });
  await app.emit('dictation-error', { something: 'else' });
  assert.deepEqual(app.toasts, ['Allow microphone access before enabling the Right Shift shortcut', 'The cached speech model is incomplete.', 'Local dictation failed. Try again.']);
  assert.equal(app.dictation.state.err, true);
});

// ── Settings › Dictation: the speech-model rows (function modelRows of ui/wire/settings.js, run on stand-ins). ──
const settingsWire = read('ui/wire/settings.js');
const prototypeSettings = read('ui/proto/parity-settings.js');
function modelRows({ model, inventory, inventoryError = '' }) {
  const fn = /\n  function modelRows\(m\)\{[\s\S]*?\n  \}\n/.exec(settingsWire);
  const mb = /\n  const mb=.*\n/.exec(settingsWire);
  const table = /\nconst SM=\{[\s\S]*?\};\n/.exec(prototypeSettings);
  const wait = /\nconst PG_WAIT=\{.*\};\n/.exec(read('ui/proto/parity-pages.js'));
  assert.ok(fn && mb && table && wait, 'modelRows, mb, the model text table and the load waits are where this test cuts them');
  const setupWindow = { document: { readyState: 'loading', addEventListener() {} } };
  vm.runInNewContext(read('assets/officekit-setup.js'), { window: setupWindow });
  const esc = text => String(text).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  return vm.runInNewContext(`${table[0]}${wait[0]}${mb[0]}${fn[0]};modelRows(model)`, { SU: setupWindow.officekitSetup, SR: { inventory, invErr: inventoryError, modelMsg: '', modelErr: false }, esc, ico: () => '', model });
}
const rowsOf = html => html.split('<div class="srow pitem">').slice(1).map(row => row.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());

test('downloaded models: the Parakeet dictionary model is listed and counted in size, with no Remove of its own', () => {
  const MB = 1e6;
  const html = modelRows({ model: { model_id: 'parakeet_v3', state: 'ready' }, inventory: [
    { model_id: 'parakeet_v3', model: 'Parakeet v3', state: 'installed', size_bytes: 461 * MB, removable: true, also_removes_bytes: 100 * MB },
    { model_id: 'parakeet_vocabulary', model: 'Parakeet dictionary model', state: 'installed', size_bytes: 100 * MB, removable: false, also_removes_bytes: 0 },
    { model_id: 'whisper_base', model: 'Whisper Base', state: 'installed', size_bytes: 148 * MB },
    { model_id: 'whisper_small', model: 'Whisper Small', state: 'not_installed', size_bytes: 0 },
  ] });
  assert.match(html, /Downloaded models · 2 models · 709 MB/, 'two speech models; the total counts the dictionary model once');
  assert.deepEqual(rowsOf(html).map(row => row.replace(/ Removing a model only.*$/, '')), [
    'Parakeet v3 · 461 MB In use Remove model',
    'Parakeet dictionary model · 100 MB Removed with the last Parakeet model',
    'Whisper Base · 148 MB Remove model',
  ]);
  assert.equal((html.match(/data-sk="dict\.rmmodel"/g) || []).length, 2);
  assert.doesNotMatch(html, /data-id="parakeet_vocabulary"/);
  assert.match(html, /Removing a model only frees its local model files\. Saved transcripts stay on this Mac\./);
});

test('a model list that cannot be read says so and offers a retry', () => {
  const html = modelRows({ model: { model_id: 'parakeet_v3', state: 'ready' }, inventory: undefined, inventoryError: 'Model storage is unavailable.' });
  assert.match(html, /role="alert">Model storage is unavailable\. <a class="link acc" data-sk="dict\.inv">Retry model list<\/a>/);
  assert.doesNotMatch(html, /Downloaded models ·/);
  const escaped = modelRows({ model: { model_id: 'parakeet_v3', state: 'ready' }, inventory: [], inventoryError: '<img src=x onerror=1>' });
  assert.doesNotMatch(escaped, /<img/);
});

test('the model text Settings shows says what 1.0.190 said about languages, fit and size for every model', () => {
  const table = vm.runInNewContext(`${/\nconst SM=\{[\s\S]*?\};\n/.exec(prototypeSettings)[0]};SM`, {});
  // 1.0.190's table, and the three models added since (scripts/build-app-ui.mjs; tests/app-speech-models.test.mjs).
  const models = { ...vm.runInNewContext(`let dictationSmartPreferencesStore=null;${cuts};DICTATION_MODEL_DETAILS`, {}), ...DICTATION_MORE_MODELS };
  assert.deepEqual(Object.keys(table).sort(), Object.keys(models).sort());
  for (const [id, detail] of Object.entries(models)) {
    assert.deepEqual(plain(table[id].slice(0, 3)), [detail.languages, detail.fit, detail.footprint], id);
  }
  assert.equal(table.parakeet_v3[2], 'About 560 MB on disk after setup, including a 100 MB dictionary model · macOS 14+');
  assert.equal(table.parakeet_v2[2], 'About 540 MB on disk after setup, including a 100 MB dictionary model · macOS 14+');
  // The licence line: every model says what 1.0.190 said, Parakeet with its licence link again (the ledger's gap 5, closed).
  for (const [id, detail] of Object.entries(models)) assert.ok(detail.license.startsWith(table[id][3]), id);
  for (const id of ['parakeet_v3', 'parakeet_v2']) assert.match(table[id][3], /^Model: NVIDIA Parakeet TDT 0\.6B.*converted to Core ML by FluidInference\. License: CC BY 4\.0 \(creativecommons\.org\/licenses\/by\/4\.0\)\.$/);
});

// ── Settings › Dictation actions and the audio pages' setup steps: each function is cut out of its wire file and run on
// stand-ins (the wire files are one closure each, so nothing in them can be imported). ──
const cutFunction = (source, head) => {
  const at = source.indexOf(`\n  ${head}`), end = at < 0 ? -1 : source.indexOf('\n  }\n', at);
  assert.ok(at >= 0 && end > at, `${head} is where this test cuts it`);
  return source.slice(at, end + 5);
};
const escapeHtml = text => String(text).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const mbLine = /\n  const mb=.*\n/.exec(settingsWire)[0];

function settingsActions({ native = {}, hotkey = { key: 'left_option', state: 'disabled' }, modelAfter, inventory = [] } = {}) {
  const calls = [], said = [], sheets = [], toasts = [], shortcut = [], stored = {};
  const invoke = async (command, args) => { calls.push([command, plain(args)]); if (native[command]) return native[command](args); return null; };
  const state = { hotkey, model: { model_id: 'parakeet_v3', state: 'ready' }, mode: 'translate_english', lang: 'ta' };
  const context = {
    native: () => invoke, errText: (e, fallback) => (typeof e === 'string' && e ? e : (e && e.message) || fallback), esc: escapeHtml,
    SR: { inventory, modelMsg: '', modelErr: false, resume: false }, PG: {}, D: () => state,
    DXA: { stores: {}, spokenFor: id => (String(id).startsWith('whisper_') ? ['auto', 'ta'] : ['auto']), refreshModel: async () => { calls.push(['refreshModel']); state.model = modelAfter || state.model; return state.model; }, refreshHotkey: async () => { calls.push(['refreshHotkey']); } },
    SU: {
      MODELS: [{ id: 'whisper_medium', label: 'Whisper Medium' }, { id: 'parakeet_v3', label: 'Parakeet v3' }],
      modelSummary: m => ({ ready: !!m && (m.state === 'ready' || m.state === 'installed'), busy: !!m && m.state === 'preparing' }),
      setDictationShortcut: async on => { shortcut.push(on); return true; }, pauseDictationShortcut: async () => { shortcut.push(false); }, saveSettings: async change => { calls.push(['saveSettings', plain(change)]); },
    },
    say: (pane, message, error = false) => said.push([pane, message, error]), redraw() {}, toast: message => toasts.push(message), sheet: html => sheets.push(html),
    startDownload: () => calls.push(['startDownload']),
    localStorage: { setItem: (key, value) => { stored[key] = String(value); }, getItem: key => stored[key] ?? null, removeItem: key => { delete stored[key]; } },
    window: {},
  };
  vm.createContext(context);
  vm.runInContext(`${mbLine}${cutFunction(settingsWire, 'async function dictAct(key,el){')}${cutFunction(settingsWire, 'async function setModel(id){')}${cutFunction(settingsWire, 'function setRetention(enabled,days){')}`, context);
  return { context, calls, said, sheets, toasts, shortcut, state, sent: command => calls.filter(([name]) => name === command).map(([, args]) => args) };
}
const sheetText = html => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

test('removing a downloaded model asks first, names the dictionary model it also frees, and keeps the transcripts', async () => {
  const MB = 1e6;
  const v3 = { model_id: 'parakeet_v3', model: 'Parakeet v3', state: 'installed', size_bytes: 461 * MB, removable: true, also_removes_bytes: 100 * MB };
  const whisper = { model_id: 'whisper_base', model: 'Whisper Base', state: 'installed', size_bytes: 148 * MB };
  const page = settingsActions({ inventory: [v3, whisper], native: { dictation_model_delete: () => [whisper] } });
  await page.context.dictAct('dict.rmmodel', { dataset: { id: 'parakeet_v3' } });
  assert.equal(page.sent('dictation_model_delete').length, 0, 'nothing is removed before the answer');
  assert.equal(sheetText(page.sheets[0]), 'Remove downloaded model? Remove Parakeet v3 (461 MB) and its dictionary model (100 MB) from this Mac? Saved transcripts will stay here. Keep model Remove model');
  await page.context.PG.confirmFn();
  assert.deepEqual(page.sent('dictation_model_delete'), [{ modelId: 'parakeet_v3' }]);
  assert.deepEqual(plain(page.context.SR.inventory), [whisper]);
  assert.deepEqual(page.toasts, ['Downloaded speech model removed. Transcripts were kept.']);

  await page.context.dictAct('dict.rmmodel', { dataset: { id: 'whisper_base' } });
  assert.match(sheetText(page.sheets[1]), /Remove Whisper Base \(148 MB\) from this Mac\? Saved transcripts will stay here\./);
  await page.context.dictAct('dict.rmmodel', { dataset: { id: 'not_listed' } });
  assert.equal(page.sheets.length, 2, 'a model that is not in the list is never asked about');

  const refused = settingsActions({ inventory: [v3], native: { dictation_model_delete: () => { throw new Error('Turn off the shortcut before removing this model.'); } } });
  await refused.context.dictAct('dict.rmmodel', { dataset: { id: 'parakeet_v3' } });
  await refused.context.PG.confirmFn();
  assert.deepEqual(refused.said, [['dictation', 'Turn off the shortcut before removing this model.', true]]);
  assert.deepEqual(plain(refused.context.SR.inventory), [v3], 'a refused removal leaves the list as it was');
});

test('choosing a model that is already on this Mac switches without loading its weights; one that is not is downloaded', async () => {
  const here = settingsActions({ hotkey: { key: 'left_option', state: 'ready' }, modelAfter: { model_id: 'whisper_medium', state: 'installed' } });
  await here.context.setModel('whisper_medium');
  assert.deepEqual(here.sent('dictation_model_select'), [{ modelId: 'whisper_medium' }]);
  assert.deepEqual(here.sent('saveSettings'), [{ modelId: 'whisper_medium' }], 'the choice is saved in the app settings, so the next launch uses it');
  assert.deepEqual(here.sent('dictation_prepare_model'), []);
  assert.deepEqual(here.sent('startDownload'), []);
  assert.deepEqual(here.shortcut, [false, true], 'the shortcut goes off for the switch and back on after');
  assert.equal(here.context.SR.modelMsg, 'Switched to Whisper Medium.');

  const missing = settingsActions({ modelAfter: { model_id: 'whisper_medium', state: 'not_installed' } });
  await missing.context.setModel('whisper_medium');
  assert.equal(missing.sent('startDownload').length, 1);
  assert.deepEqual(missing.shortcut, [], 'a shortcut that was off stays off');

  const refused = settingsActions({ hotkey: { key: 'left_option', state: 'ready' }, native: { dictation_model_select: () => { throw new Error('Stop recording before changing the model.'); } } });
  await refused.context.setModel('whisper_medium');
  assert.deepEqual(refused.shortcut, [false, true], 'a refused switch turns the shortcut back on');
  assert.equal(refused.context.SR.modelMsg, 'Stop recording before changing the model.');
  assert.equal(refused.context.SR.modelErr, true);
  assert.deepEqual(refused.sent('saveSettings'), []);
});

test('automatic transcript cleanup is set in Settings, says what it will remove, and refuses an unsupported period', () => {
  const page = settingsActions();
  const policy = { enabled: false, days: 30 };
  page.context.hist = () => ({ configureRetention(enabled, days) { if (![7, 30, 90].includes(days)) throw new Error('Choose a supported transcript retention period.'); Object.assign(policy, { enabled, days }); return { ...policy, removed: 0 }; } });
  page.context.setRetention(true, '7');
  page.context.setRetention(false, 7);
  page.context.setRetention(true, 14);
  assert.deepEqual(page.said, [
    ['dictation', 'Automatic cleanup is on. Transcripts older than 7 days are removed from this Mac.', false],
    ['dictation', 'Automatic cleanup is off. Your transcript history is kept until you remove it.', false],
    ['dictation', 'Choose a supported transcript retention period.', true],
  ]);
  assert.deepEqual(policy, { enabled: false, days: 7 });
});

const audioWire = read('ui/wire/audio.js');
function audioSetup(nativeState, { answers = {}, dictation } = {}) {
  const audioWindow = {};
  vm.runInNewContext(read('assets/officekit-audio-tools.js'), { window: audioWindow });
  const calls = [], reads = [];
  const invoke = async (command, args) => { calls.push([command, plain(args)]); if (answers[command]) return answers[command](args); return null; };
  const context = {
    A: { rec: null, native: nativeState, reading: true, voice: { recErr: '' }, meeting: { recErr: '' } }, AU: audioWindow.OfficeKitAudio, esc: escapeHtml, ico: () => '✓',
    SM: vm.runInNewContext(`${/\nconst SM=\{[\s\S]*?\};\n/.exec(prototypeSettings)[0]};SM`, {}),
    native: () => invoke, errText: (e, fallback) => (typeof e === 'string' && e ? e : (e && e.message) || fallback), readNative: (...a) => reads.push(a),
    window: { OfficeKitDictation: dictation },
  };
  vm.createContext(context);
  vm.runInContext(`${/\n  const tinyNow=.*\n  const modelSize=.*\n/.exec(audioWire)[0]}${cutFunction(audioWire, 'function stepsHTML(view,panel){')}${cutFunction(audioWire, 'async function setupAct(el,view,t){')}`, context);
  return { context, calls, reads, text: (view, panel) => sheetText(context.stepsHTML(view, panel)) };
}

test('the setup steps say what is missing: the model, a microphone that is not allowed or not there, and a retry after a failed download', () => {
  const base = { desktop: true, model: { id: 'parakeet_v3', state: 'not_installed', model: 'Parakeet v3' }, microphone: 'undetermined', accessibility: 'undetermined', screen: 'undetermined', source: 'dual' };
  const first = audioSetup(base);
  assert.match(first.text('voice', 'record'), /^2 steps before you can record 1 Download a speech model Parakeet v3 · 560 MB\. Downloaded once, then it works offline\. Download 2 Allow the microphone macOS asks once Allow App control \(optional\)/);
  assert.match(first.text('meeting', 'record'), /^3 steps before you can record .* 3 Allow this Mac’s audio Screen &amp; System Audio Recording, to hear the other people on a call Allow$/);
  assert.match(first.text('voice', 'file'), /^1 step before you can transcribe/);

  const denied = audioSetup({ ...base, microphone: 'denied' });
  assert.match(denied.text('voice', 'record'), /Allow the microphone macOS asks once Open System Settings/);
  const noInput = audioSetup({ ...base, microphone: 'granted', inputMissing: true });
  assert.match(noInput.text('voice', 'record'), /No microphone detected\. Connect one, or choose an input in macOS System Settings → Sound → Input\./);
  const failed = audioSetup({ ...base, model: { id: 'parakeet_v3', state: 'failed', message: 'The download was interrupted.' } });
  assert.match(failed.text('voice', 'record'), /The download was interrupted\. Retry setup/);
  const ready = audioSetup({ ...base, model: { id: 'parakeet_v3', state: 'installed' }, microphone: 'granted' });
  assert.equal(ready.context.stepsHTML('voice', 'record'), '', 'nothing is asked once the required steps are done');
  const recording = audioSetup(base);
  recording.context.A.rec = { stopping: false };
  assert.equal(recording.context.stepsHTML('voice', 'record'), '', 'the steps never cover a recording');
});

test('TinyASR without a language says to choose one and links to Settings; with one the step gives that pack\'s size', () => {
  const said = 'Choose a spoken language in Settings › Dictation.', packs = { ta: { mb: 39 }, hi: { mb: 32 } };
  const setup = (lang, state = 'not_installed') => audioSetup({ desktop: true, model: { id: 'tinyasr', state, model: 'TinyASR · 73 languages', message: said }, microphone: 'granted' }, { dictation: { state: { lang }, tinyPack: l => packs[l] || null } });
  const none = setup('auto');
  assert.match(none.text('voice', 'record'), /Download a speech model Choose a spoken language in Settings › Dictation\. Open Settings/);
  assert.match(none.context.stepsHTML('voice', 'record'), /data-act="gotoset" data-s="dictation"/);
  assert.doesNotMatch(none.context.stepsHTML('voice', 'record'), /data-aud="model"/, 'no Download that could only be refused');
  assert.match(setup('hi').text('voice', 'record'), /TinyASR · 73 languages · 32 MB\. Downloaded once, then it works offline\. Download/);
  assert.match(setup('ta').context.stepsHTML('voice', 'record'), /data-aud="model"/);
  assert.match(setup('ta', 'failed').text('voice', 'record'), /Retry setup/);
});

test('a denied permission opens its pane in System Settings; one not asked yet asks macOS, and a failure is said beside the recorder', async () => {
  const denied = audioSetup({ desktop: true, microphone: 'denied', accessibility: 'undetermined', screen: 'denied' });
  await denied.context.setupAct({ dataset: { audperm: 'microphone' } }, 'voice', {});
  await denied.context.setupAct({ dataset: { audperm: 'screen' } }, 'meeting', {});
  assert.deepEqual(denied.calls, [['dictation_open_permission_settings', { kind: 'microphone' }], ['dictation_open_permission_settings', { kind: 'screen' }]]);

  const fresh = audioSetup({ desktop: true, microphone: 'undetermined', accessibility: 'undetermined' }, { answers: { dictation_request_accessibility_permission: () => { throw new Error('Accessibility could not be requested.'); } } });
  await fresh.context.setupAct({ dataset: { audperm: 'microphone' } }, 'voice', {});
  assert.deepEqual(fresh.calls, [['dictation_request_microphone_permission', null]]);
  assert.equal(fresh.reads.length, 1, 'the steps are read again after macOS answers');
  await fresh.context.setupAct({ dataset: { audperm: 'accessibility' } }, 'voice', {});
  assert.equal(fresh.context.A.voice.recErr, 'Accessibility could not be requested.');

  const model = audioSetup({ desktop: true, model: { id: 'parakeet_v3', state: 'not_installed' } }, { answers: { dictation_prepare_model: () => { throw new Error('No space left on this Mac.'); } } });
  await model.context.setupAct({ dataset: { aud: 'model' } }, 'voice', {});
  assert.equal(model.context.A.native.model.state, 'failed');
  assert.equal(model.context.A.native.model.message, 'No space left on this Mac.');
});

// ── The recorder and History of the audio pages (ui/wire/audio.js), with the 1.0.190 audio code the bundle carries. ──
function audioPage({ answers = {}, desktop = true } = {}) {
  const { cuts: audioCuts, audioTools, meetingCard } = audioCodeSource(read('legacy/index.html'), read('assets/officekit-audio-tools.js'), read('assets/officekit-meeting-card.js'));
  const calls = [], paints = [];
  const invoke = async (command, args) => { calls.push([command, plain(args)]); if (answers[command]) return answers[command](args); return null; };
  const context = {
    A: { rec: null, pendingCoach: null, hist: { fb: {} }, voice: { busy: false, recErr: '', msg: '' }, meeting: { busy: false, recErr: '', msg: '', source: 'dual' } },
    native: () => (desktop ? invoke : null), errText: (e, fallback) => (typeof e === 'string' && e ? e : (e && e.message) || fallback), esc: escapeHtml,
    paint: () => paints.push('paint'), livePaint: () => paints.push('live'), quitFlag() {}, card: { reset() {} }, on: (name, fn) => { context.handlers[name] = fn; }, handlers: {},
  };
  vm.createContext(context);
  // The same object the bundle builds (scripts/build-app-ui.mjs, OfficeKitAudioCode).
  vm.runInContext(`const AC=(()=>{
${audioCuts}
const card={};
(function(window,globalThis){
${meetingCard}
})(card,card);
return {wordDiff:dictationWordDiff,DELIVERY:DICTATION_DELIVERY_LABELS,lostWords:dictationLostWords,levels:dictationLevels,card:card.OfficeKitMeetingCard};
})();
${/\n  const words=.*\n/.exec(audioWire)[0]}
${cutFunction(audioWire, 'function startRec(owner,source){')}${cutFunction(audioWire, 'async function toggle(view){')}${cutFunction(audioWire, 'function stepsView(h){')}
${/\n    await on\('dictation-meeting-chunk',[\s\S]*?livePaint\(\); \}\);\n/.exec(audioWire)[0].replace('await ', '')}`, context);
  void audioTools;
  return { context, calls, paints };
}

test('a recording that cannot start says why beside the recorder, and the button works again', async () => {
  const page = audioPage({ answers: { dictation_meeting_record_start: () => { throw new Error('Allow microphone access before recording a meeting'); } } });
  await page.context.toggle('meeting');
  assert.deepEqual(page.calls, [['dictation_meeting_record_start', { source: 'dual', owner: 'meeting' }]]);
  assert.equal(page.context.A.meeting.recErr, 'Allow microphone access before recording a meeting');
  assert.equal(page.context.A.meeting.busy, false);
  assert.equal(page.context.A.rec, null, 'nothing is shown as recording');
  assert.ok(page.paints.length >= 2, 'the page is drawn again with the error');

  const browser = audioPage({ desktop: false });
  await browser.context.toggle('voice');
  assert.equal(browser.context.A.voice.recErr, 'Recording works in the OfficeKit desktop app.');
});

test('a meeting translation accumulates beside the transcript and survives segments that have none', async () => {
  const page = audioPage();
  await page.context.toggle('meeting');
  const chunk = page.context.handlers['dictation-meeting-chunk'];
  chunk({ text: 'வணக்கம்', translated_text: 'Hello' });
  chunk({ text: 'நன்றி' });
  chunk({ text: '   ' });
  chunk({ translated_text: 'no words' });
  assert.equal(page.context.A.rec.draft, 'வணக்கம்\nநன்றி');
  assert.equal(page.context.A.rec.translation, 'Hello');
});

test('"How it was made" shows the transcript as text, never as markup, with a back link and exactly two copy actions', () => {
  const page = audioPage();
  const hostile = '<img src=x onerror=alert(1)> um hello';
  const entry = { id: 'h"1', text: '<b>Hello</b>.', createdAt: '2026-12-20T10:00:00.000Z', steps: { heard: hostile, afterSmart: '<img src=x onerror=alert(1)> hello', rulesText: '<b>Hello</b>.',
    dictionaryChanges: [{ from: '<i>a</i>', to: '<u>b</u>' }], polished: false, delivery: 'paste-failed-transcript-retained', model: '<s>Whisper</s>',
    capture: { recordedSeconds: 3, speechSeconds: 2, hadSpeech: true, levelDb: -20 }, settings: { smartCleanup: true, fasterResults: true, appContext: false, fixGrammar: false } } };
  const html = page.context.stepsView(entry);
  assert.doesNotMatch(html, /<img|<b>Hello|<i>a|<u>b|<s>Whisper/, 'transcript, dictionary and model text are never parsed as HTML');
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.match(html, /<a class="link" data-aud="back">← History<\/a>/, 'Back is a link, not a button');
  assert.doesNotMatch(html, /<button/);
  assert.deepEqual(html.match(/data-audcopy(?:raw|final)="[^"]*"/g), ['data-audcopyraw="h&quot;1"', 'data-audcopyfinal="h&quot;1"']);
  assert.match(html, /<del>um<\/del>/, 'what cleanup removed is marked');
  assert.match(html, /Paste failed|not pasted|failed/i, 'the steps say how the text was delivered');

  const failed = page.context.stepsView({ id: 'h2', text: '', createdAt: '2026-12-20T10:00:00.000Z', steps: { heard: '', failure: { kind: 'no-speech', message: '<b>Nothing</b> heard' },
    capture: { recordedSeconds: 6, speechSeconds: 0, hadSpeech: false, levelDb: null } } });
  assert.deepEqual(failed.match(/data-audcopy(?:raw|final)=/g), ['data-audcopyraw='], 'an attempt with no text has nothing final to copy');
  assert.match(failed, /Recorded 6\.0 s · no speech detected · loudest level silent/);
  assert.doesNotMatch(failed, /<b>Nothing/);
});

test('Esc closes the "How it was made" view and claims the key, so the page does not also go back to Tools', () => {
  const line = read('ui/proto/parity-pages.js').split('\n').find(text => text.includes("e.key==='Escape'") && text.includes("st.spec.custom==='dictation'"));
  assert.ok(line, 'the steps view answers Escape');
  const press = (detail, { sheetOpen = false, key = 'Escape' } = {}) => {
    const seen = [], state = { detail };
    const event = { key, preventDefault: () => seen.push('prevented'), stopImmediatePropagation: () => seen.push('claimed') };
    const result = vm.runInNewContext(`(e=>{ ${line}\n return 'passed on'; })(event)`, {
      event, st: { view: 'tool', spec: { custom: 'dictation' } }, tstate: () => state, PG: { redraw: () => seen.push('redrawn') },
      $: () => ({ classList: { contains: () => sheetOpen } }),
    });
    return { seen, detail: state.detail, passedOn: result === 'passed on' };
  };
  assert.deepEqual(press('history-1'), { seen: ['prevented', 'claimed', 'redrawn'], detail: null, passedOn: false });
  assert.deepEqual(press(null), { seen: [], detail: null, passedOn: true }, 'with the list showing, Esc is the page\'s own');
  assert.deepEqual(press('history-1', { sheetOpen: true }), { seen: [], detail: 'history-1', passedOn: true }, 'an open sheet takes Esc first');
  assert.deepEqual(press('history-1', { key: 'Enter' }), { seen: [], detail: 'history-1', passedOn: true });
});

test('the window records and recognises no speech itself: no browser speech or recording API in the app sources', () => {
  for (const file of ['ui/wire/dictation.js', 'ui/wire/audio.js', 'ui/wire/settings.js', 'ui/wire/setup.js', 'ui/data/speech.js']) {
    assert.doesNotMatch(read(file), /\b(?:SpeechRecognition|webkitSpeechRecognition|getUserMedia|MediaRecorder)\b/, file);
  }
});
