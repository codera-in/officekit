import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { DICTATION_API, audioCodeSource, dictationCodeSource } from '../scripts/build-app-ui.mjs';

// The dictation gaps recorded in docs/parity/test-migration/node-media-images-dictation.md (Gaps › Dictation, and the
// two dictation lines under Media, audio and meetings), closed on 2026-12-25. ui/wire/dictation.js runs whole on a
// stand-in shell, as in tests/app-dictation-parity.test.mjs; this one also has a window that can gain focus, timers
// that the test runs by hand, and the hook the Voice Transcription page gives push-to-talk. No transcript is logged.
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
  dictation_cleanup_and_paste: () => ({ text: 'Cleaned words.', delivery_status: 'paste-requested-clipboard-retained' }),
};

async function startDictation({ stored = {}, native = {} } = {}) {
  const values = new Map(Object.entries(stored));
  const localStorage = { getItem: key => (values.has(key) ? values.get(key) : null), setItem: (key, value) => { values.set(key, String(value)); }, removeItem: key => { values.delete(key); } };
  const calls = [], listeners = {}, toasts = [], saved = [], timers = [], on = {}, drawn = [];
  const answers = { ...NATIVE, ...native };
  const invoke = async (command, args) => { calls.push([command, plain(args)]); return answers[command] ? answers[command](args) : null; };
  const document = { visibilityState: 'visible', addEventListener: (name, fn) => { on[`document:${name}`] = fn; } };
  const window = {
    localStorage,
    addEventListener: (name, fn) => { on[`window:${name}`] = fn; },
    OfficeKitToastError: message => toasts.push(message),
    // The Voice Transcription page (ui/wire/audio.js) gives push-to-talk one hook: draw what it has to show.
    OfficeKitAudioHistory: { save: (...entry) => { saved.push(plain(entry)); return 'saved'; }, coach() {}, pushToTalk: () => drawn.push(plain(window.OfficeKitDictation.shown())) },
    __TAURI__: { core: { invoke }, event: { listen: async (name, fn) => { (listeners[name] ||= []).push(fn); return () => {}; } } },
  };
  const page = { window, document, localStorage, OfficeKitData: { source: 'real' }, setTimeout: (fn, ms) => { timers.push([fn, ms]); return timers.length; }, setInterval: () => 1, clearInterval() {} };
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
  const runTimers = async () => { for (const [fn] of timers.splice(0)) await fn(); await settle(); };
  return { dictation, calls, sent, emit, listeners, toasts, saved, timers, runTimers, on, drawn, document, answers, stored: key => localStorage.getItem(key), store: (key, value) => localStorage.setItem(key, value) };
}
const heard = { text: 'Raw recognized words.', audio_duration_seconds: 12, capture_generation: 9 };

// ── Gap (2): the outcome of a push-to-talk paste ──
test('the outcome of a push-to-talk paste is given to the window: where the words went, and where the transcript is kept', async () => {
  for (const [delivery, expected] of [
    ['paste-requested-clipboard-retained', 'Paste requested. The complete transcript remains on the clipboard if the target app needs more time.'],
    ['target-changed-clipboard-retained', 'The target app changed. Your complete transcript is on the clipboard; paste it at the intended cursor.'],
    ['permission-required-transcript-retained', 'Paste permission is required. Your complete transcript is kept in History.'],
    ['paste-failed-transcript-retained', 'Paste failed. Your complete transcript is kept in History; copy it from there.'],
  ]) {
    const app = await startDictation({ native: { dictation_cleanup_and_paste: () => ({ text: 'Cleaned words.', delivery_status: delivery }) } });
    assert.deepEqual(plain(app.dictation.shown()), { live: '', text: '' }, 'nothing to show before the first dictation');
    app.drawn.length = 0;
    await app.emit('dictation-transcript', heard);
    assert.deepEqual(plain(app.dictation.shown()), { live: '', text: expected }, delivery);
    assert.deepEqual(app.drawn.at(-1), { live: '', text: expected }, `${delivery}: the page is told to draw it`);
    assert.ok(app.drawn.some(d => d.text === 'Cleaning transcript locally…'), 'the page hears that cleanup started');
    assert.doesNotMatch(app.dictation.shown().text, /preserved here|pasted into the focused app/i, 'no "here" the window does not have, and no claim that it was inserted');
    assert.equal(app.saved.length, 1, 'the transcript the message points at is in History');
    assert.deepEqual(app.toasts, [], 'an outcome is not an error popup');
  }
});

test('a cancelled dictation is said in the window; a failure is the error popup only, never both', async () => {
  const cancelled = await startDictation({ native: { dictation_cleanup_and_paste: () => { throw new Error('Dictation cancelled'); } } });
  await cancelled.emit('dictation-transcript', heard);
  assert.deepEqual(plain(cancelled.dictation.shown()), { live: '', text: 'Dictation cancelled.' });
  assert.deepEqual(cancelled.toasts, []);

  const failed = await startDictation({ native: { dictation_cleanup_and_paste: () => { throw new Error('Local transcript cleanup failed'); } } });
  await failed.emit('dictation-transcript', heard);
  assert.deepEqual(failed.toasts, ['Local transcript cleanup failed']);
  assert.deepEqual(plain(failed.dictation.shown()), { live: '', text: '' }, 'the popup has the error; the page does not repeat it');
  assert.deepEqual(failed.drawn.at(-1), { live: '', text: '' });
});

// ── Gap (3): the live words while the key is held ──
const LIVE = 'Live preview updating on this Mac; final text is pasted when you release the shortcut.';
test('the window follows the dictation-preview event: the words so far, then the outcome once the dictation ends', async () => {
  const app = await startDictation();
  assert.equal((app.listeners['dictation-preview'] || []).length, 1, 'the window listens for the live words, once');
  await app.emit('dictation-preview', { text: 'Words appear' });
  await app.emit('dictation-preview', { text: 'Words appear while speaking.' });
  assert.deepEqual(plain(app.dictation.shown()), { live: 'Words appear while speaking.', text: LIVE });
  assert.deepEqual(app.drawn.at(-1), { live: 'Words appear while speaking.', text: LIVE }, 'the page is told to draw them');

  // A preview without words changes nothing (1.0.190 handleNativeDictationPreview).
  const before = app.drawn.length;
  for (const payload of [undefined, null, {}, { text: '' }, { text: '   ' }, { text: 7 }, 'words']) await app.emit('dictation-preview', payload);
  assert.equal(app.drawn.length, before);
  assert.equal(app.dictation.shown().live, 'Words appear while speaking.');

  // The final transcript ends the preview: the words are in History, the line says what became of the paste.
  await app.emit('dictation-transcript', heard);
  assert.deepEqual(plain(app.dictation.shown()), { live: '', text: 'Paste requested. The complete transcript remains on the clipboard if the target app needs more time.' });
  assert.deepEqual(app.sent('dictation_cleanup_and_paste').map(a => a.text), ['Raw recognized words.'], 'a preview is never pasted');
  assert.equal(app.saved.length, 1, 'and never saved: only the final transcript is');
});

test('a dictation that ends without a transcript takes its live words away, and a very long preview is cut', async () => {
  const failed = await startDictation();
  await failed.emit('dictation-preview', { text: 'half a sentence' });
  await failed.emit('dictation-attempt-failed', { kind: 'no-speech', message: 'No speech was recognized.' });
  assert.deepEqual(plain(failed.dictation.shown()), { live: '', text: '' });

  const broke = await startDictation();
  await broke.emit('dictation-preview', { text: 'half a sentence' });
  await broke.emit('dictation-error', 'No audio was captured.');
  assert.deepEqual(plain(broke.dictation.shown()), { live: '', text: '' });
  assert.deepEqual(broke.toasts, ['No audio was captured.']);

  const long = await startDictation();
  await long.emit('dictation-preview', { text: 'a'.repeat(300000) });
  assert.equal(long.dictation.shown().live.length, 262144, 'the same bound as a transcript in the editor');
});

// ── Gap (4): a shortcut that waits for a permission ──
const wished = { 'officekit.dictation.hotkey-enabled': 'true' };
// A Mac where the shortcut was switched on before the microphone was allowed; the model is on disk, not loaded.
const waiting = () => {
  const mac = { mic: 'undetermined', hotkey: 'disabled', model: 'installed' };
  const native = {
    dictation_model_status: () => ({ model_id: 'parakeet_v3', state: mac.model }),
    dictation_microphone_permission: () => ({ permission: mac.mic }),
    dictation_hotkey_status: () => ({ key: 'left_option', state: mac.hotkey }),
    dictation_hotkey_enable: () => { mac.hotkey = 'ready'; return { key: 'left_option', state: 'ready' }; },
  };
  return { mac, native };
};

test('a shortcut that waits for a permission is turned on when the window comes back from System Settings', async () => {
  const { mac, native } = waiting();
  const app = await startDictation({ stored: wished, native });
  assert.deepEqual(app.sent('dictation_hotkey_enable'), [], 'not while the microphone is not allowed');
  assert.equal(typeof app.on['window:focus'], 'function');
  assert.equal(app.on['document:visibilitychange'], app.on['window:focus'], 'coming back to a hidden window counts too');

  // Still not allowed: the focus reads again and leaves the shortcut off.
  app.on['window:focus']();
  assert.deepEqual(app.timers.map(([, ms]) => ms), [150], 'waits briefly for System Settings to hand focus back');
  app.on['window:focus']();
  assert.equal(app.timers.length, 1, 'one read at a time');
  await app.runTimers();
  assert.deepEqual(app.sent('dictation_hotkey_enable'), []);

  mac.mic = 'granted';
  app.calls.length = 0;
  app.on['window:focus']();
  await app.runTimers();
  const order = app.calls.map(([name]) => name);
  assert.deepEqual(order.slice(0, 2).sort(), ['dictation_accessibility_permission', 'dictation_microphone_permission'], 'the permissions are read first');
  assert.equal(app.sent('dictation_hotkey_enable').length, 1, 'the promise in Settings is kept without a restart');
  assert.equal(app.dictation.state.mic.permission, 'granted');
  assert.equal(app.dictation.state.hotkey.state, 'ready');
  assert.deepEqual(app.toasts, []);

  // Once it is on, a later focus asks nothing.
  app.calls.length = 0;
  app.on['window:focus']();
  await app.runTimers();
  assert.deepEqual(app.calls, []);
});

test('focus does nothing native for a hidden window, a shortcut nobody asked for, or a window that never connected', async () => {
  const hidden = waiting();
  const a = await startDictation({ stored: wished, native: hidden.native });
  hidden.mac.mic = 'granted';
  a.document.visibilityState = 'hidden';
  a.calls.length = 0;
  a.on['document:visibilitychange']();
  await a.runTimers();
  assert.deepEqual(a.calls, []);

  const unasked = waiting();
  const b = await startDictation({ native: unasked.native });
  unasked.mac.mic = 'granted';
  b.calls.length = 0;
  b.on['window:focus']();
  await b.runTimers();
  assert.deepEqual(b.calls, [], 'the shortcut was never switched on, so nothing is read or enabled');
});

test('a model that finishes downloading turns the waiting shortcut on, though it reads "installed" and not "ready"', async () => {
  const { mac, native } = waiting();
  mac.mic = 'granted'; mac.model = 'not_installed';
  const app = await startDictation({ stored: wished, native });
  assert.deepEqual(app.sent('dictation_hotkey_enable'), []);
  mac.model = 'installed'; // weights are never loaded early, so this is the usual state after a download
  await app.dictation.refreshModel();
  await settle();
  assert.equal(app.sent('dictation_hotkey_enable').length, 1);
  assert.deepEqual(app.sent('dictation_prepare_model'), [], 'turning the shortcut on never loads the weights');
});

test('Off chosen while the saved shortcut is being restored wins', async () => {
  // Off is chosen while the shell answers this call; the shortcut is then not turned on, or is turned off again.
  for (const [step, calls] of [['dictation_microphone_permission', 0], ['dictation_hotkey_enable', 1]]) {
    const { mac, native } = waiting(), answer = native[step];
    const app = await startDictation({ stored: wished, native });
    mac.mic = 'granted';
    app.answers[step] = () => { app.store('officekit.dictation.hotkey-enabled', 'false'); return answer(); };
    app.answers.dictation_hotkey_disable = () => { mac.hotkey = 'disabled'; };
    await app.dictation.restoreIfWaiting();
    assert.equal(app.sent('dictation_hotkey_enable').length, calls, step);
    assert.equal(mac.hotkey, 'disabled', step);
    assert.equal(app.dictation.state.hotkey.state, 'disabled', step);
  }
});

test('restoreIfWaiting asks the shell only for a shortcut that was switched on and is still off', async () => {
  const { mac, native } = waiting();
  const app = await startDictation({ stored: wished, native });
  mac.mic = 'granted';
  await app.dictation.restoreIfWaiting();
  assert.equal(app.sent('dictation_hotkey_enable').length, 1);
  app.calls.length = 0;
  await app.dictation.restoreIfWaiting();
  assert.deepEqual(app.calls, [], 'already on');

  const unasked = await startDictation();
  unasked.calls.length = 0;
  await unasked.dictation.restoreIfWaiting();
  assert.deepEqual(unasked.calls, [], 'never switched on');
});

// Allow in Settings › Permissions (ui/wire/settings.js pgAsk) and the audio pages' own read of this Mac
// (ui/wire/audio.js readNative, every 2 s while a setup step is open) are closures of their files; the statements are
// cut out and run on stand-ins. macOS answers a permission request later, so the read that sees the grant is the one
// that turns the shortcut on.
const cut = (file, pattern, what) => { const found = read(file).match(pattern)?.[0]; assert.ok(found, `${what} is in ${file}`); return found; };
test('Allow in Settings › Permissions and the audio pages both try the waiting shortcut once the permission was read again', async () => {
  const pgAsk = cut('ui/wire/settings.js', /\n  pgAsk=async function\(id\)\{.*\};\n/, 'pgAsk');
  const order = [];
  const settings = { PG: { asked: {} }, unlocked: () => true, activate() {}, pgRefresh: () => order.push('draw'), readPerms: async () => order.push('read'),
    SU: { requestAccess: async id => order.push(`ask ${id}`) }, DXA: { restoreIfWaiting: async () => order.push('restore') } };
  await vm.runInNewContext(`let pgAsk; ${pgAsk} pgAsk('microphone')`, settings);
  assert.deepEqual(order, ['ask microphone', 'read', 'restore', 'draw']);
  // A window without dictation (the browser) still asks and redraws.
  order.length = 0;
  await vm.runInNewContext(`let pgAsk; ${pgAsk} pgAsk('screen')`, { ...settings, DXA: null });
  assert.deepEqual(order, ['ask screen', 'read', 'draw']);

  const onRead = cut('ui/wire/audio.js', /\n      const DK=window\.OfficeKitDictation; if\(DK&&.*\n/, 'the waiting shortcut in readNative');
  const run = async (mic, hotkey, after) => {
    const done = [], A = { native: { hotkey: { on: false, label: 'Left Option' } } };
    const window = { OfficeKitDictation: { state: { hotkey }, restoreIfWaiting: async () => { done.push('restore'); window.OfficeKitDictation.state.hotkey = after; } } };
    await vm.runInNewContext(`(async()=>{ ${onRead} })()`, { window, A, mic, hotkey, paint: () => done.push('draw'), AC: { hotkeyLabel: key => `label of ${key}` } });
    await settle();
    return { done, hotkey: plain(A.native.hotkey) };
  };
  const off = { key: 'right_option', state: 'disabled' }, on = { key: 'right_option', state: 'ready' };
  assert.deepEqual(await run({ permission: 'granted' }, off, on), { done: ['restore', 'draw'], hotkey: { on: true, label: 'label of right_option' } }, 'the card names the key at once');
  assert.deepEqual(await run({ permission: 'granted' }, off, off), { done: ['restore'], hotkey: { on: false, label: 'Left Option' } }, 'still off: nothing is claimed');
  assert.deepEqual((await run({ permission: 'undetermined' }, off, on)).done, [], 'not before the microphone is allowed');
  assert.deepEqual((await run({ permission: 'granted' }, on, on)).done, [], 'not for a shortcut that is on');
  assert.deepEqual((await run(null, null, on)).done, [], 'not when this Mac could not be read');
});

// ── Gap (6): expired transcripts are cleared every hour ──
// The History statements of ui/wire/audio.js run on 1.0.190's real store (the code the bundle carries).
function historyPage({ entries, retention, lic = 'active' }) {
  const { cuts: audioCuts } = audioCodeSource(read('legacy/index.html'), read('assets/officekit-audio-tools.js'), read('assets/officekit-meeting-card.js'));
  const values = new Map([['officekit.dictation.history.v1', JSON.stringify(entries)]]);
  if (retention) values.set('officekit.dictation.history.retention.v1', JSON.stringify(retention));
  const writes = [], calls = [], paints = [], intervals = [];
  const localStorage = { getItem: key => (values.has(key) ? values.get(key) : null), setItem: (key, value) => { writes.push(key); values.set(key, String(value)); }, removeItem: key => { values.delete(key); } };
  const statements = [
    cut('ui/wire/audio.js', /\n  let HS=null; try\{ HS=AC\.history\(window\.localStorage\); \}catch\(_\)\{ HS=null; \}\n/, 'the History store'),
    cut('ui/wire/audio.js', /\n  const histList=.*\n  const histPolicy=.*\n/, 'histList and histPolicy'),
    cut('ui/wire/audio.js', /\n  function syncPanel\(\)\{[\s\S]*?\n    Promise\.resolve\(.*\n/, 'syncPanel'),
    cut('ui/wire/audio.js', /\n  const sweepHistory=.*\n  setInterval\(sweepHistory,60\*60\*1000\);\n/, 'the hourly sweep'),
  ].join('');
  vm.runInNewContext(`${audioCuts}\nconst AC={history:storage=>createOfficeKitDictationHistory(storage)};${statements}`, {
    window: { localStorage }, crypto: { randomUUID: () => 'id' }, A: { hist: {} }, unlocked: () => lic === 'active', paint: () => paints.push('paint'),
    native: () => async (command, args) => { calls.push([command, plain(args)]); return null; },
    setInterval: (fn, ms) => { intervals.push([fn, ms]); return intervals.length; },
  });
  return { intervals, writes, calls, paints, kept: () => JSON.parse(values.get('officekit.dictation.history.v1')).map(entry => entry.text) };
}
const daysAgo = days => new Date(Date.now() - days * 86400000).toISOString();
const transcripts = () => [
  { id: 'new', text: 'said this morning', source: 'push-to-talk', createdAt: daysAgo(0.1) },
  { id: 'old', text: 'said five weeks ago', source: 'push-to-talk', createdAt: daysAgo(35) },
];

test('expired transcripts leave this Mac within the hour, even while the window stays on another page', async () => {
  const page = historyPage({ entries: transcripts(), retention: { enabled: true, days: 30 } });
  assert.deepEqual(page.intervals.map(([, ms]) => ms), [60 * 60 * 1000], 'one timer, every hour (1.0.190)');
  assert.deepEqual(page.kept(), ['said this morning', 'said five weeks ago'], 'nothing has read History yet, so the old one is still stored');
  page.intervals[0][0]();
  await settle();
  assert.deepEqual(page.kept(), ['said this morning'], 'the hourly read removes what is past its period');
  // The ⌘⌥V panel holds the transcripts in memory; it is given the list without the expired one.
  assert.deepEqual(page.calls.map(([command, args]) => [command, args.items.map(item => [item.id, item.text])]), [['global_panel_set_dictations', [['new', 'said this morning']]]]);
  assert.deepEqual(page.paints, ['paint'], 'an open audio page is redrawn');

  // The next hour, with nothing new to remove, writes nothing.
  const writes = page.writes.length;
  page.intervals[0][0]();
  assert.equal(page.writes.length, writes);
});

test('the hourly read keeps everything while automatic cleanup is off, and sends nothing on a Mac that is not activated', async () => {
  const off = historyPage({ entries: transcripts(), retention: { enabled: false, days: 30 } });
  off.intervals[0][0]();
  await settle();
  assert.deepEqual(off.kept(), ['said this morning', 'said five weeks ago']);
  assert.deepEqual([off.calls, off.paints, off.writes], [[], [], []]);

  const never = historyPage({ entries: transcripts() });
  never.intervals[0][0]();
  assert.deepEqual(never.kept(), ['said this morning', 'said five weeks ago'], 'no retention saved means keep');

  const locked = historyPage({ entries: transcripts(), retention: { enabled: true, days: 7 }, lic: 'locked' });
  locked.intervals[0][0]();
  await settle();
  assert.deepEqual(locked.kept(), ['said this morning'], 'the local store is still cleaned');
  assert.deepEqual(locked.calls, [], 'every native command is paid');
});

// ── Gap: the saved-recordings line in Settings › Dictation after a dictation ──
test('a finished dictation is counted, so Settings can read the saved recordings again', async () => {
  const app = await startDictation();
  assert.equal(app.dictation.state.finished, 0);
  await app.emit('dictation-transcript', heard);
  await app.emit('dictation-transcript', heard);
  assert.equal(app.dictation.state.finished, 2);
  // Not a transcript: nothing was recorded, so nothing is read again.
  for (const payload of [undefined, { text: 'no duration' }, { audio_duration_seconds: 2 }]) await app.emit('dictation-transcript', payload);
  await app.emit('dictation-preview', { text: 'still speaking' });
  assert.equal(app.dictation.state.finished, 2);
});

test('Settings reads the saved-recordings line again after each dictation, and redraws only the open Dictation pane', async () => {
  const statement = cut('ui/wire/settings.js', /\n  let rawSeen=0; if\(DXA\) DXA\.on\(.*\n/, 'the raw audio refresh');
  const state = { finished: 0 }, done = [], st = { view: 'settings', sset: 'dictation' }, SR = { rec: null };
  let changed = null;
  vm.runInNewContext(statement, { DXA: { on: fn => { changed = fn; } }, D: () => state, st, SR,
    readRaw: async () => { done.push('read'); }, renderSettings: pane => done.push(`draw ${pane}`) });
  assert.equal(typeof changed, 'function');
  const fire = async () => { changed(); await settle(); };

  await fire(); // the shortcut or the model changed: not a dictation
  assert.deepEqual(done, []);
  state.finished = 1;
  await fire();
  assert.deepEqual(done, ['read', 'draw dictation'], '1.0.190 handleNativeDictationTranscript → refreshDictationRawAudioStatus');
  await fire();
  assert.equal(done.length, 2, 'the same dictation is not read twice');

  // Another pane or another page: the line is read (the pane is only loaded once per visit to Settings, so it would
  // come back stale) and nothing is drawn.
  st.sset = 'general'; state.finished = 2;
  await fire();
  st.sset = 'dictation'; st.view = 'tool'; state.finished = 3;
  await fire();
  assert.deepEqual(done.slice(2), ['read', 'read']);

  // A shortcut being recorded is not drawn over; the line is still read.
  st.view = 'settings'; SR.rec = 'dict.custom'; state.finished = 4;
  await fire();
  assert.deepEqual(done.slice(4), ['read']);

  // A window without dictation has nothing to follow.
  vm.runInNewContext(statement, { DXA: undefined });
});

// ── Gap: a model the shell runs but no list offers (Whisper Tiny, Whisper Large v3 Turbo Quantized) ──
// 1.0.190 did not offer them either: its visible picker and setup were both drawn from officekitSetup.MODELS (eight
// rows; the select in index.html that named all ten was hidden). They stay out of the lists (tests/app-speech-models
// .test.mjs NOT_OFFERED); a Mac whose shell has one selected shows the shell's own name for it instead of breaking.
const UNLISTED = [['whisper_tiny', 'Whisper Tiny · Multilingual'], ['whisper_large_v3_turbo_q5', 'Whisper Large v3 Turbo Quantized · Multilingual']];
const protoPages = read('ui/proto/parity-pages.js'), protoSettings = read('ui/proto/parity-settings.js'), settingsWire = read('ui/wire/settings.js');
const lineOf = (source, re, what) => { const m = re.exec(source); assert.ok(m, `${what} is where this test cuts it`); return m[0]; };
const escapeHtml = text => String(text).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const setupOf = () => { const window = { document: { readyState: 'loading', addEventListener() {} } }; vm.runInNewContext(read('assets/officekit-setup.js'), { window }); return window.officekitSetup; };

test('the row of the chosen model is never missing: an unlisted model gets a row with the shell\'s name, and setup\'s status line still reads', () => {
  const source = [lineOf(protoPages, /\nconst PG_MODELS=\[.*\];\n/, 'PG_MODELS'), lineOf(protoPages, /\nconst PG_WAIT=\{.*\};\n/, 'PG_WAIT'),
    lineOf(protoPages, /\nconst pgModel=.*\n/, 'pgModel'), lineOf(protoPages, /\nconst pgModelRows=.*\n/, 'pgModelRows'), lineOf(protoPages, /\nfunction pgModelText\(\)\{[\s\S]*?\n\}\n/, 'pgModelText')].join('');
  const page = model => vm.runInNewContext(`${source};({ row: pgModel(), rows: pgModelRows().map(x=>x[0]), text: pgModelText() })`, { PG: { model }, pgWait: () => '' });
  const listed = plain(page({ choice: 'parakeet_v3', state: 'downloading', pct: 50 }));
  assert.equal(listed.row[1], 'Parakeet v3');
  assert.equal(listed.rows.length, 11, 'a listed model adds no row');
  assert.equal(listed.text, 'Downloading… 50% · 280 of 560 MB');

  for (const [id, name] of UNLISTED) {
    const shown = plain(page({ choice: id, name, state: 'downloading', pct: 40 }));
    assert.deepEqual(shown.row, [id, name, '', '', 0], id);
    assert.equal(shown.text, 'Downloading… 40%', 'no size is claimed for a model the list does not have');
    assert.deepEqual(shown.rows.slice(-1), [id], 'setup shows it as the chosen row, after the offered ones');
    assert.equal(shown.rows.length, 12);
    assert.equal(plain(page({ choice: id, name, state: 'ready', pct: 100 })).text, 'Model ready. Speech to text works offline.');
  }
  // Before the shell has answered with a name, the row still exists.
  assert.deepEqual(plain(page({ choice: 'whisper_from_the_future', state: 'none', pct: 0 })).row, ['whisper_from_the_future', 'The speech model on this Mac', '', '', 0]);
});

test('Settings › Dictation shows an unlisted model as the selected one, by the shell\'s name, without offering it elsewhere', () => {
  const fn = lineOf(settingsWire, /\n  function modelRows\(m\)\{[\s\S]*?\n  \}\n/, 'modelRows'), mb = lineOf(settingsWire, /\n  const mb=.*\n/, 'mb');
  const rows = model => vm.runInNewContext(`${lineOf(protoSettings, /\nconst SM=\{[\s\S]*?\};\n/, 'SM')}${lineOf(protoPages, /\nconst PG_WAIT=\{.*\};\n/, 'PG_WAIT')}${mb}${fn};modelRows(model)`,
    { SU: setupOf(), SR: { inventory: [], invErr: '', modelMsg: '', modelErr: false }, esc: escapeHtml, ico: () => '', model });
  const options = html => [...html.matchAll(/<option value="([^"]+)"( selected)?\s*>([^<]*)<\/option>/g)].map(m => [m[1], m[3], !!m[2]]);

  const listed = options(rows({ model_id: 'whisper_small', model: 'Whisper Small · Multilingual', state: 'ready' }));
  assert.equal(listed.length, 12);
  assert.deepEqual(listed.filter(o => o[2]).map(o => o[0]), ['whisper_small']);
  assert.ok(!listed.some(o => UNLISTED.some(([id]) => id === o[0])), 'the two models are not offered to a Mac that does not have one selected');

  for (const [id, name] of UNLISTED) {
    const html = rows({ model_id: id, model: name, state: 'ready' }), opts = options(html);
    assert.equal(opts.length, 13, id);
    assert.deepEqual(opts.filter(o => o[2]), [[id, name, true]], 'exactly one option is selected, and it is the model in use');
    assert.deepEqual(opts.slice(0, 12).map(o => o[0]), listed.map(o => o[0]), 'the offered list is unchanged');
    assert.match(html, /<b>Speech model<\/b><span>99\+ languages · Tamil included\./, 'its own description, not Parakeet\'s');
  }
  // The name comes from the shell, so it is escaped; without one the id is shown.
  assert.match(rows({ model_id: 'whisper_tiny', model: '<img src=x>', state: 'ready' }), /<option value="whisper_tiny" selected>&lt;img src=x&gt;<\/option>/);
  assert.match(rows({ model_id: 'whisper_tiny', state: 'ready' }), /<option value="whisper_tiny" selected>whisper_tiny<\/option>/);
});

test('the shell\'s name for the model in use reaches setup and the audio pages', () => {
  const syncModel = lineOf(settingsWire, /\n  function syncModel\(\)\{[\s\S]*?\n  \}\n/, 'syncModel');
  const PG = { model: { choice: 'parakeet_v3', state: 'none', pct: 0, err: '' }, setupOn: {} };
  const run = model => vm.runInNewContext(`${syncModel} syncModel()`, { PG, SR: { inventory: [] }, SU: setupOf(), wished: () => false,
    DXA: { state: { model, hotkey: null } }, $: () => ({ classList: { contains: () => false } }) });
  run({ model_id: 'whisper_tiny', model: 'Whisper Tiny · Multilingual', state: 'installed' });
  assert.deepEqual([PG.model.choice, PG.model.name, PG.model.state], ['whisper_tiny', 'Whisper Tiny · Multilingual', 'ready']);
  run({ model_id: 'parakeet_v3', state: 'installed' });
  assert.equal(PG.model.name, '', 'a status without a name leaves none behind from the last model');
});
