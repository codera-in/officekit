import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { DICTATION_API, DICTATION_MORE_MODELS, dictationCodeSource } from '../scripts/build-app-ui.mjs';

// The speech models the window offers (Settings › Dictation, first-run setup, the audio pages) against the models the
// shell knows. The lists are written by hand in several files; the ids, their order and the spoken languages are read
// from the Rust source here, so a model or a language added to the shell and forgotten in the window fails by name.
// Owner decisions of 2026-12-25 are in docs/APPROVED-DICTATION-MODEL-CATALOG.md.
const read = file => fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
const plain = value => JSON.parse(JSON.stringify(value === undefined ? null : value));
const settle = async () => { for (let i = 0; i < 40; i += 1) await new Promise(resolve => setImmediate(resolve)); };
const rust = read('src-tauri/src/dictation.rs'), shell = read('src-tauri/src/lib.rs');
const settingsWire = read('ui/wire/settings.js'), dictationWire = read('ui/wire/dictation.js'), audioWire = read('ui/wire/audio.js');
const protoPages = read('ui/proto/parity-pages.js'), protoSettings = read('ui/proto/parity-settings.js');
const cuts = dictationCodeSource(read('legacy/index.html'));
const NEW = ['parakeet_unified_en', 'sensevoice_small', 'nemotron_3_5_asr'];
// TinyASR (2026-12-30) comes in language packs and has tests of its own at the end of this file.

// ── What the shell knows (src-tauri/src/dictation.rs, src-tauri/src/lib.rs) ──
const block = (source, head) => { const at = source.indexOf(head); assert.ok(at >= 0, `${head} is in the Rust source`); return source.slice(at, source.indexOf('\n    }\n', at)); };
const idOf = Object.fromEntries([...block(rust, 'pub const fn id(self)').matchAll(/Self::(\w+) => "([a-z0-9_]+)"/g)].map(m => [m[1], m[2]]));
const RUST_IDS = [...block(rust, 'pub const ALL: [Self;').replace(/\];[\s\S]*/, '').matchAll(/Self::(\w+),/g)].map(m => idOf[m[1]]);
const rustList = (source, name) => { const m = new RegExp(`const ${name}: &\\[[^\\]]*\\] = &\\[([\\s\\S]*?)\\];`).exec(source); assert.ok(m, `${name} is in the Rust source`); return m[1]; };
const SENSEVOICE = [...rustList(rust, 'SENSEVOICE_LANGUAGES').matchAll(/"([a-z]+)"/g)].map(m => m[1]);
const NEMOTRON = [...rustList(rust, 'NEMOTRON_LANGUAGES').matchAll(/\("([a-z]+)", "[a-zA-Z-]+"\)/g)].map(m => m[1]);
const WHISPER = [...rustList(shell, 'WHISPER_LANGUAGES').matchAll(/"([a-z]+)"/g)].map(m => m[1]);

test('the Rust source is read as expected: 14 models in list order and the three language lists', () => {
  assert.equal(RUST_IDS.length, Number(/pub const ALL: \[Self; (\d+)\]/.exec(rust)[1]));
  assert.ok(RUST_IDS.every(Boolean) && new Set(RUST_IDS).size === RUST_IDS.length);
  for (const id of NEW) assert.ok(RUST_IDS.includes(id), id);
  assert.deepEqual(SENSEVOICE, ['zh', 'yue', 'en', 'ja', 'ko']);
  assert.equal(NEMOTRON.length, 28);
  assert.equal(WHISPER.length, 23);
});

// ── The hand-written lists ──
const setupOf = () => { const window = { document: { readyState: 'loading', addEventListener() {} } }; vm.runInNewContext(read('assets/officekit-setup.js'), { window }); return window.officekitSetup; };
const setupModels = () => plain(setupOf().MODELS);
const line = (source, re, what) => { const m = re.exec(source); assert.ok(m, `${what} is where this test cuts it`); return m[0]; };
const PG_MODELS_LINE = line(protoPages, /\nconst PG_MODELS=\[.*\];\n/, 'PG_MODELS'), SM_TABLE = line(protoSettings, /\nconst SM=\{[\s\S]*?\};\n/, 'SM');
const PG_MODELS = plain(vm.runInNewContext(`${PG_MODELS_LINE};PG_MODELS`, {})), SM = plain(vm.runInNewContext(`${SM_TABLE};SM`, {}));
const waitLine = () => line(protoPages, /\nconst PG_WAIT=\{.*\};\n/, 'PG_WAIT');
const WAIT = () => plain(vm.runInNewContext(`${waitLine()};PG_WAIT`, {}));
const bundleModels = () => plain(vm.runInNewContext(`let dictationSmartPreferencesStore=null;const window={};${cuts};(${DICTATION_API}).MODELS`, { Object }));
// Two Whisper models the shell runs have never been offered in the window's picker or in setup (1.0.190's list had
// eight rows). They stay out until the owner decides; anything else the shell knows must have a row. A Mac whose
// shell has one of the two selected shows it by the shell's own name (tests/app-gaps-dictation-settings.test.mjs).
const NOT_OFFERED = ['whisper_tiny', 'whisper_large_v3_turbo_q5'];

test('every model the shell knows has its text in Settings and in the bundle\'s own table', () => {
  assert.deepEqual(Object.keys(SM).sort(), [...RUST_IDS].sort(), 'ui/proto/parity-settings.js SM');
  assert.deepEqual(Object.keys(bundleModels()).sort(), [...RUST_IDS].sort(), 'OfficeKitDictationCode.MODELS (scripts/build-app-ui.mjs)');
  assert.deepEqual(Object.keys(DICTATION_MORE_MODELS), [...NEW, 'tinyasr']);
  for (const id of [...NEW, 'tinyasr']) {
    const d = DICTATION_MORE_MODELS[id];
    assert.deepEqual([d.languages, d.fit, d.footprint], SM[id].slice(0, 3), `${id}: the bundle's table and Settings say the same`);
    assert.ok(d.license.startsWith(SM[id][3]), `${id}: the same credit line`);
    assert.notEqual(d.translateEnglish, true, `${id} does not translate`);
  }
});

test('every model the shell knows can be chosen in Settings and in setup, in the shell\'s order', () => {
  const offered = RUST_IDS.filter(id => !NOT_OFFERED.includes(id)), setup = { MODELS: setupModels() };
  assert.deepEqual(setup.MODELS.map(m => m.id), offered, 'assets/officekit-setup.js MODELS (the Settings select and 1.0.190 setup)');
  const inSetup = setup.MODELS.filter(m => !m.settingsOnly);
  assert.deepEqual(setup.MODELS.filter(m => m.settingsOnly).map(m => m.id), ['tinyasr'], 'first-run setup did not change (owner, 2026-12-30)');
  assert.deepEqual(PG_MODELS.map(m => m[0]), inSetup.map(m => m.id), 'ui/proto/parity-pages.js PG_MODELS (setup and the audio pages)');
  // The two lists are one list written twice: name, size and note agree row by row.
  assert.deepEqual(PG_MODELS.map(m => m.slice(0, 4)), inSetup.map(m => [m.id, m.label, m.size, m.note]));
  // Parakeet Unified sits with the other Parakeet models; SenseVoice and Nemotron follow Qwen3.
  assert.deepEqual(offered.slice(0, 7), ['parakeet_v3', 'parakeet_v2', 'parakeet_unified_en', 'qwen3_asr', 'sensevoice_small', 'nemotron_3_5_asr', 'tinyasr']);
});

test('the three new rows: name, size and language tag, and no description sentence', () => {
  const rows = Object.fromEntries(setupModels().map(m => [m.id, m]));
  assert.deepEqual(NEW.map(id => [rows[id].label, rows[id].size, rows[id].note]), [
    ['Parakeet Unified', '709 MB', 'English'],
    ['SenseVoice', '240 MB', 'Chinese, Japanese, Korean'],
    ['Nemotron 3.5', '665 MB', 'Multilingual'],
  ]);
  assert.deepEqual(NEW.map(id => PG_MODELS.find(m => m[0] === id)[4]), [709, 240, 665], 'the size setup counts the download against');
  // Settings: the languages, no fit sentence, the size in the existing wording.
  assert.deepEqual(NEW.map(id => SM[id].slice(0, 3)), [
    ['English', '', 'About 709 MB on disk after setup, including a 100 MB dictionary model · Apple Silicon'],
    ['Mandarin, Cantonese, English, Japanese and Korean', '', '240 MB model download · Apple Silicon'],
    ['28 languages', '', '665 MB model download · Apple Silicon'],
  ]);
  // (The credit line is the one place "Streaming" appears: it is part of Nemotron's own name.)
  for (const id of NEW) assert.doesNotMatch(`${rows[id].label} ${rows[id].note} ${SM[id].slice(0, 3).join(' ')}`, /Streaming|Quality|Speed|Accuracy/i, `${id}: no Streaming tag, no quality word`);
  // The shell's own names for the same models (they head the Downloaded models rows).
  const names = Object.fromEntries([...block(rust, 'pub const fn display_name(self)').matchAll(/Self::(\w+) => "([^"]+)"/g)].map(m => [idOf[m[1]], m[2]]));
  for (const id of NEW) assert.ok(names[id].startsWith(`${rows[id].label} · `), `${id}: ${names[id]}`);
  assert.equal(names.sensevoice_small, `SenseVoice · ${rows.sensevoice_small.note}`);
});

// Settings › Dictation's model rows (ui/wire/settings.js modelRows), drawn on stand-ins.
function modelRows(model) {
  const fn = line(settingsWire, /\n  function modelRows\(m\)\{[\s\S]*?\n  \}\n/, 'modelRows'), mb = line(settingsWire, /\n  const mb=.*\n/, 'mb');
  const esc = text => String(text).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  return vm.runInNewContext(`${SM_TABLE}${waitLine()}${mb}${fn};modelRows(model)`, { SU: setupOf(), SR: { inventory: [], invErr: '', modelMsg: '', modelErr: false }, esc, ico: () => '', model });
}
const text = html => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const options = html => [...html.matchAll(/<option value="([^"]+)"[^>]*>([^<]*)<\/option>/g)].map(m => [m[1], m[2]]);

test('Recommended: no model in the Settings list; setup still recommends and preselects Parakeet v3, the one recommended model', () => {
  const opts = Object.fromEntries(options(modelRows({ model_id: 'parakeet_v3', state: 'ready' })));
  assert.equal(opts.parakeet_unified_en, 'Parakeet Unified · 709 MB');
  assert.deepEqual(Object.keys(opts).filter(id => /Recommended/.test(opts[id])), [], 'the Settings list marks no model Recommended (owner decision, 2026-12-25)');
  assert.equal(opts.sensevoice_small, 'SenseVoice · 240 MB');
  assert.equal(opts.nemotron_3_5_asr, 'Nemotron 3.5 · 665 MB');
  assert.equal(opts.parakeet_v3, 'Parakeet v3 · 560 MB', 'the rows that were there read as before');
  const setup = { MODELS: setupModels() };
  assert.deepEqual(setup.MODELS.filter(m => 'recommended' in m).map(m => m.id), [], 'no model row carries a Recommended flag');
  assert.doesNotMatch(read('ui/wire/settings.js'), /Recommended'\s*:\s*''\}<\/option>/, 'the Settings menu has no Recommended tag to draw');
  // First-run setup is unchanged: the note of Parakeet v3 says Recommended, and v3 is the row chosen on open.
  assert.deepEqual(setup.MODELS.filter(m => /Recommended/.test(m.note)).map(m => m.id), ['parakeet_v3']);
  assert.match(read('assets/officekit-setup.js'), /const DEFAULT_MODEL = 'parakeet_v3';/);
  assert.match(protoPages, /model:\{state:'none',pct:0,choice:'parakeet_v3',/);
});

test('Settings names the languages of a new model without a sentence after them', () => {
  for (const [id, languages] of [['parakeet_unified_en', 'English.'], ['sensevoice_small', 'Mandarin, Cantonese, English, Japanese and Korean.'], ['nemotron_3_5_asr', '28 languages.']]) {
    const html = modelRows({ model_id: id, state: 'ready' });
    assert.match(html, new RegExp(`<b>Speech model</b><span>${languages.replace('.', '\\.')}</span>`), id);
  }
  assert.match(modelRows({ model_id: 'parakeet_v3', state: 'ready' }), /<b>Speech model<\/b><span>25 European languages\. Best for supported European languages\. Does not cover Tamil or Hindi\.<\/span>/);
});

// ── The spoken language ──
const NATIVE = {
  app_settings_status: () => null,
  dictation_model_status: () => ({ model_id: 'parakeet_v3', state: 'ready', message: 'Model ready.' }),
  dictation_model_select: args => ({ model_id: args.modelId, state: 'installed', message: 'Stored locally' }),
  dictation_set_spoken_language: args => (args.language === 'auto' ? null : args.language),
  dictation_microphone_permission: () => ({ permission: 'granted' }),
  dictation_accessibility_permission: () => ({ permission: 'granted' }),
  dictation_hotkey_status: () => ({ key: 'left_option', state: 'disabled' }),
};
// ui/wire/dictation.js as the bundle starts it (tests/app-dictation-parity.test.mjs has the long form).
async function startDictation({ stored = {}, native = {} } = {}) {
  const values = new Map(Object.entries(stored)), calls = [], answers = { ...NATIVE, ...native };
  const localStorage = { getItem: key => (values.has(key) ? values.get(key) : null), setItem: (key, value) => { values.set(key, String(value)); }, removeItem: key => { values.delete(key); } };
  const invoke = async (command, args) => { calls.push([command, plain(args)]); return answers[command] ? answers[command](args) : null; };
  const window = { localStorage, OfficeKitToastError() {}, OfficeKitAudioHistory: null, __TAURI__: { core: { invoke }, event: { listen: async () => () => {} } } };
  const page = { window, localStorage, OfficeKitData: { source: 'real' }, setTimeout: () => 0, setInterval: () => 1, clearInterval() {} };
  vm.createContext(page);
  vm.runInContext(`const OfficeKitDictationCode=(()=>{
const window={get localStorage(){ try{ return globalThis.localStorage; }catch(_){ return null; } }};
let dictationSmartPreferencesStore=null;
${cuts}
return Object.freeze(${DICTATION_API});
})();
const st={lic:'active'}; const unlocked=()=>st.lic==='active'; let setLic=v=>{ st.lic=v; };
${dictationWire}`, page);
  await settle();
  return { dictation: window.OfficeKitDictation, answers, sent: command => calls.filter(([name]) => name === command).map(([, args]) => args), stored: key => localStorage.getItem(key) };
}

test('each model offers the spoken languages the shell takes for it, and no other', async () => {
  const { dictation } = await startDictation();
  assert.deepEqual(plain(dictation.spokenFor('sensevoice_small')), ['auto', ...SENSEVOICE]);
  assert.deepEqual(plain(dictation.spokenFor('nemotron_3_5_asr')), ['auto', ...NEMOTRON]);
  for (const id of RUST_IDS) {
    const offered = plain(dictation.spokenFor(id));
    if (id.startsWith('whisper_')) assert.deepEqual([...offered].sort(), ['auto', ...WHISPER].sort(), id);
    else if (!['sensevoice_small', 'nemotron_3_5_asr', 'tinyasr'].includes(id)) assert.deepEqual(offered, ['auto'], `${id} takes no spoken language`);
  }
  assert.deepEqual(plain(dictation.spokenFor('not_a_model')), ['auto']);
});

// The Spoken language row of Settings › Dictation (ui/wire/settings.js langRow), drawn on stand-ins.
function languageRow(dictation, model, lang) {
  const at = settingsWire.indexOf('\n  function langRow(r,model){'), end = settingsWire.indexOf('\n  }\n', at);
  assert.ok(at >= 0 && end > at, 'langRow is where this test cuts it');
  const consts = [/\n  const LANGS=.*\n/, /\n  const LANG_MORE=.*\n/, /\n  const langName=.*\n/, /\n  const optIdx=.*\n/].map(re => line(settingsWire, re, String(re))).join('');
  const row = vm.runInNewContext(`${consts}${settingsWire.slice(at, end + 5)};langRow(['sel','Spoken language',''],model)`,
    { DXA: dictation, D: () => ({ lang }), R: { sel: (r, opts, idx, key, disabled) => ({ opts, idx, key, disabled: !!disabled }) }, model });
  return plain(row);
}

test('the Spoken language row lists a model\'s own languages by name, and is off for a model that takes none', async () => {
  const { dictation } = await startDictation();
  const sense = languageRow(dictation, 'sensevoice_small', 'yue');
  assert.deepEqual(sense.opts, [['auto', 'Auto-detect'], ['zh', 'Mandarin'], ['yue', 'Cantonese'], ['en', 'English'], ['ja', 'Japanese'], ['ko', 'Korean']]);
  assert.deepEqual([sense.idx, sense.key, sense.disabled], [2, 'dict.lang', false]);
  const nemo = languageRow(dictation, 'nemotron_3_5_asr', 'auto');
  assert.deepEqual(nemo.opts.map(o => o[0]), ['auto', ...NEMOTRON]);
  assert.deepEqual(nemo.opts.map(o => o[1]), ['Auto-detect', 'English', 'Spanish', 'French', 'Italian', 'Portuguese', 'Dutch', 'German', 'Turkish', 'Russian', 'Arabic', 'Hindi', 'Japanese', 'Korean',
    'Vietnamese', 'Ukrainian', 'Polish', 'Swedish', 'Czech', 'Norwegian Bokmål', 'Danish', 'Bulgarian', 'Finnish', 'Croatian', 'Slovak', 'Mandarin', 'Hungarian', 'Romanian', 'Estonian']);
  assert.equal(nemo.disabled, false);
  // Whisper's list is the one it had; the models that take no language show it switched off, as before.
  const whisper = languageRow(dictation, 'whisper_small', 'ta');
  assert.deepEqual(whisper.opts.slice(0, 3), [['auto', 'Auto-detect'], ['ta', 'Tamil'], ['en', 'English']]);
  assert.deepEqual([whisper.opts.length, whisper.idx, whisper.disabled], [24, 1, false]);
  for (const id of ['parakeet_v3', 'parakeet_v2', 'parakeet_unified_en', 'qwen3_asr']) {
    const off = languageRow(dictation, id, 'auto');
    assert.deepEqual([off.opts.length, off.idx, off.disabled], [24, 0, true], id);
  }
  // A language the model does not take is never the selected option.
  assert.equal(languageRow(dictation, 'sensevoice_small', 'ta').idx, -1);
});

// Settings › Dictation's setModel on stand-ins (the long form is in tests/app-dictation-parity.test.mjs).
function settingsActions({ dictation, lang, from = 'whisper_medium' }) {
  const calls = [], stored = { 'officekit.dictation.language': lang };
  const invoke = async (command, args) => { calls.push([command, plain(args)]); return command === 'dictation_set_spoken_language' ? args.language : null; };
  const state = { hotkey: { key: 'left_option', state: 'disabled' }, model: { model_id: from, state: 'ready' }, mode: 'transcribe', lang };
  const at = settingsWire.indexOf('\n  async function setModel(id){'), end = settingsWire.indexOf('\n  }\n', at);
  assert.ok(at >= 0 && end > at, 'setModel is where this test cuts it');
  const context = {
    native: () => invoke, errText: (e, fallback) => (e && e.message) || fallback, SR: { modelMsg: '', modelErr: false, resume: false }, D: () => state,
    DXA: { spokenFor: dictation.spokenFor, refreshModel: async () => state.model, refreshHotkey: async () => {} },
    SU: { MODELS: setupOf().MODELS, modelSummary: () => ({ ready: true, busy: false }), setDictationShortcut: async () => true, saveSettings: async () => {} },
    redraw() {}, startDownload() {}, localStorage: { setItem: (key, value) => { stored[key] = String(value); }, getItem: key => stored[key] ?? null },
  };
  vm.createContext(context);
  vm.runInContext(settingsWire.slice(at, end + 5), context);
  return { setModel: id => context.setModel(id), state, stored, sent: command => calls.filter(([name]) => name === command).map(([, args]) => args) };
}

test('changing the model in Settings keeps a spoken language the new model takes, and goes back to Auto-detect for one it does not', async () => {
  const { dictation } = await startDictation();
  // Tamil on Whisper Medium, then Whisper Small: Tamil stays (the gap recorded in the test-migration ledger).
  const kept = settingsActions({ dictation, lang: 'ta' });
  await kept.setModel('whisper_small');
  assert.equal(kept.state.lang, 'ta');
  assert.equal(kept.stored['officekit.dictation.language'], 'ta');
  assert.deepEqual(kept.sent('dictation_set_spoken_language'), [{ language: 'ta' }], 'the shell drops the language on a switch, so it is told again');
  // Japanese is kept from Whisper to SenseVoice and to Nemotron.
  for (const id of ['sensevoice_small', 'nemotron_3_5_asr']) {
    const japanese = settingsActions({ dictation, lang: 'ja' });
    await japanese.setModel(id);
    assert.deepEqual([japanese.state.lang, japanese.stored['officekit.dictation.language'], japanese.sent('dictation_set_spoken_language')], ['ja', 'ja', [{ language: 'ja' }]], id);
  }
  // Tamil is not one of SenseVoice's or Nemotron's, and Parakeet takes none: Auto-detect is shown and Tamil is never sent.
  for (const id of ['sensevoice_small', 'nemotron_3_5_asr', 'parakeet_unified_en', 'parakeet_v3']) {
    const reset = settingsActions({ dictation, lang: 'ta' });
    await reset.setModel(id);
    assert.deepEqual([reset.state.lang, reset.stored['officekit.dictation.language']], ['auto', 'auto'], id);
    assert.ok(reset.sent('dictation_set_spoken_language').every(a => a.language === 'auto'), `${id} is never sent Tamil`);
  }
  // Cantonese is SenseVoice's alone.
  const cantonese = settingsActions({ dictation, lang: 'yue', from: 'sensevoice_small' });
  await cantonese.setModel('nemotron_3_5_asr');
  assert.equal(cantonese.state.lang, 'auto');
  assert.ok(cantonese.sent('dictation_set_spoken_language').every(a => a.language === 'auto'));
});

test('at launch and after a model change elsewhere, the saved language goes to a model that takes it and to no other', async () => {
  const model = id => ({ app_settings_status: () => ({ modelId: id }), dictation_model_status: () => ({ model_id: id, state: 'installed' }) });
  const sense = await startDictation({ stored: { 'officekit.dictation.language': 'yue' }, native: model('sensevoice_small') });
  assert.deepEqual(sense.sent('dictation_set_spoken_language'), [{ language: 'yue' }]);
  assert.equal(sense.dictation.state.lang, 'yue');
  const nemo = await startDictation({ stored: { 'officekit.dictation.language': 'nb' }, native: model('nemotron_3_5_asr') });
  assert.deepEqual(nemo.sent('dictation_set_spoken_language'), [{ language: 'nb' }]);
  assert.equal(nemo.dictation.state.lang, 'nb');
  // Tamil saved for Whisper: SenseVoice, Nemotron and Parakeet Unified are never sent it, and the window shows Auto-detect.
  for (const id of ['sensevoice_small', 'nemotron_3_5_asr', 'parakeet_unified_en']) {
    const other = await startDictation({ stored: { 'officekit.dictation.language': 'ta' }, native: model(id) });
    assert.deepEqual(other.sent('dictation_set_spoken_language'), [], id);
    assert.equal(other.dictation.state.lang, 'auto', id);
  }
  // The model changes under the window (setup, another window): the language follows the new model.
  const moved = await startDictation({ stored: { 'officekit.dictation.language': 'ja' }, native: model('whisper_small') });
  assert.equal(moved.dictation.state.lang, 'ja');
  moved.answers.dictation_model_status = () => ({ model_id: 'sensevoice_small', state: 'installed' });
  await moved.dictation.refreshModel();
  assert.deepEqual(moved.sent('dictation_set_spoken_language'), [{ language: 'ja' }, { language: 'ja' }]);
  assert.equal(moved.dictation.state.lang, 'ja');
  moved.answers.dictation_model_status = () => ({ model_id: 'parakeet_unified_en', state: 'installed' });
  await moved.dictation.refreshModel();
  assert.equal(moved.sent('dictation_set_spoken_language').length, 2, 'Parakeet Unified is not told a language');
  assert.equal(moved.dictation.state.lang, 'auto');
});

test('a new model saved in Settings is the one the next launch selects', async () => {
  for (const id of NEW) {
    const app = await startDictation({ native: { app_settings_status: () => ({ modelId: id }) } });
    assert.deepEqual(app.sent('dictation_model_select'), [{ modelId: id }], id);
  }
});

// ── The waits ──
const SENSEVOICE_WAIT = 'The first time, macOS prepares this model. It can take about three minutes, and can happen again after a macOS update.';
const NEMOTRON_WAIT = 'After OfficeKit starts, the first dictation waits about 25 seconds while this model loads.';

test('the long loads of SenseVoice and Nemotron are said in plain words, for those two only', () => {
  assert.deepEqual(WAIT(), { sensevoice_small: SENSEVOICE_WAIT, nemotron_3_5_asr: NEMOTRON_WAIT });
});

test('Settings says the wait while the model is being prepared and under the model once it is there', () => {
  const preparing = id => ({ model_id: id, state: 'preparing', message: 'Downloading or preparing the model locally. This may take a few minutes.', progress: { fraction: 1, bytes_downloaded: 240e6, bytes_total: 240e6 } });
  for (const [id, wait] of [['sensevoice_small', SENSEVOICE_WAIT], ['nemotron_3_5_asr', NEMOTRON_WAIT]]) {
    const busy = modelRows(preparing(id));
    assert.match(busy, new RegExp(`<p class="snote" role="status">Downloading… 100% · 240 of 240 MB It keeps going if you leave this page\\. ${wait.replace(/[.]/g, '\\.')}</p>`), id);
    assert.equal(text(busy).split(wait).length, 2, `${id}: said once while busy`);
    const ready = text(modelRows({ model_id: id, state: 'installed' }));
    assert.equal(ready.split(wait).length, 2, `${id}: said once when ready`);
    assert.ok(ready.includes(`${SM[id][2]}. ${wait} ${SM[id][3]} Quality varies`), `${id}: between the size and the credit`);
  }
  for (const id of ['parakeet_unified_en', 'parakeet_v3', 'whisper_small']) {
    assert.doesNotMatch(text(modelRows(preparing(id))) + text(modelRows({ model_id: id, state: 'installed' })), /macOS prepares this model|while this model loads/, id);
  }
});

test('setup and the audio pages say the wait under the download', () => {
  const fn = line(protoPages, /\nfunction pgModelText\(\)\{[\s\S]*?\n\}\n/, 'pgModelText'), helpers = line(protoPages, /\nconst pgModel=.*\n/, 'pgModel') + line(protoPages, /\nconst pgWait=.*\n/, 'pgWait');
  const said = (choice, state) => vm.runInNewContext(`${PG_MODELS_LINE}${waitLine()}${helpers}${fn};pgModelText()`, { PG: { model: { choice, state, pct: 50, err: '' } } });
  assert.equal(said('sensevoice_small', 'downloading'), `Downloading… 50% · 120 of 240 MB ${SENSEVOICE_WAIT}`);
  assert.equal(said('nemotron_3_5_asr', 'downloading'), `Downloading… 50% · 333 of 665 MB ${NEMOTRON_WAIT}`);
  assert.equal(said('parakeet_unified_en', 'downloading'), 'Downloading… 50% · 355 of 709 MB');
  assert.equal(said('parakeet_v3', 'downloading'), 'Downloading… 50% · 280 of 560 MB');
  assert.equal(said('sensevoice_small', 'ready'), 'Model ready. Speech to text works offline.');
  // The audio pages: the model step while it is prepared, and the work card while a recording waits for the model.
  assert.match(audioWire, /m\.state==='preparing'&&PG_WAIT\[m\.id\]\?`\$\{m\.message\|\|''\} \$\{PG_WAIT\[m\.id\]\}`\.trim\(\):m\.message/);
  assert.match(audioWire, /w\.step==='loading'&&modelWait\(\)\|\|w\.name\|\|step/);
});

// ── The credit lines ──
test('each new model is credited in Settings as THIRD-PARTY-NOTICES.md credits it, and Parakeet has its licence link again', () => {
  const notices = read('THIRD-PARTY-NOTICES.md');
  assert.equal(SM.parakeet_unified_en[3], 'Model: NVIDIA Parakeet Unified English 0.6B, converted to Core ML by FluidInference. Licensed by NVIDIA Corporation under the NVIDIA Open Model License (nvidia.com/en-us/agreements/enterprise-software/nvidia-open-model-license).');
  assert.equal(SM.sensevoice_small[3], 'Model: SenseVoiceSmall by FunAudioLLM / FunASR, Alibaba Group (huggingface.co/FunAudioLLM/SenseVoiceSmall), converted to Core ML by FluidInference. License: FunASR Model Open Source License Agreement v1.1.');
  assert.equal(SM.nemotron_3_5_asr[3], 'Model: Nemotron 3.5 ASR Streaming 0.6b by NVIDIA Corporation, converted to Core ML by FluidInference. License: OpenMDW-1.1 (openmdw.ai/license/1-1).');
  for (const said of ['Licensed by NVIDIA Corporation under the NVIDIA Open Model License', 'SenseVoiceSmall by FunAudioLLM / FunASR, Alibaba Group', 'FunASR Model Open Source License Agreement v1.1',
    'Nemotron 3.5 ASR Streaming 0.6b by NVIDIA Corporation', 'OpenMDW-1.1']) assert.ok(notices.includes(said), said);
  // Every address a credit line gives is one the notices give.
  for (const id of [...NEW, 'parakeet_v3', 'parakeet_v2']) {
    const links = [...SM[id][3].matchAll(/\(([a-z.]+\.[a-z]+\/[^)\s]+)\)/g)].map(m => m[1]);
    assert.equal(links.length, 1, `${id} gives one address`);
    assert.ok(notices.includes(`https://${links[0]}`) || notices.includes(`https://www.${links[0]}`), `${id}: ${links[0]}`);
  }
  for (const id of ['parakeet_v3', 'parakeet_v2']) assert.match(SM[id][3], /^Model: NVIDIA Parakeet TDT 0\.6B.*converted to Core ML by FluidInference\. License: CC BY 4\.0 \(creativecommons\.org\/licenses\/by\/4\.0\)\.$/, id);
  // The line is shown: under the chosen model, before the standing quality sentence.
  for (const id of [...NEW, 'parakeet_v3']) assert.ok(text(modelRows({ model_id: id, state: 'installed' })).includes(`${SM[id][3]} Quality varies by language, accent, microphone and background noise.`), id);
});

test('the Spoken language row no longer says only Whisper uses it', () => {
  assert.match(protoSettings, /\['sel','Spoken language','Whisper, SenseVoice and Nemotron use it as a hint; the other models detect it',/);
});

// ── TinyASR (owner-approved mock tinyasr-model, 2026-12-30): one language at a time, each in a pack of its own ──
const RUST_PACKS = [...read('src-tauri/src/tinyasr_packs.rs').matchAll(/inventory_id: "([^"]+)",\s*name: "TinyASR · ([^"]+)",\s*languages: &\[([\s\S]*?)\],\s*files:[\s\S]*?size: ([\d_]+)/g)]
  .map(m => ({ id: m[1], names: m[2], codes: [...m[3].matchAll(/\("([^"]+)", "[^"]+"\)/g)].map(c => c[1]), mb: Math.round(Number(m[4].replaceAll('_', '')) / 1e6) }));

test('TinyASR: the window lists the packs, sizes and languages the shell has', async () => {
  const { dictation } = await startDictation(), packs = plain(dictation.TINY);
  assert.equal(RUST_PACKS.length, 37);
  assert.deepEqual(packs.map(p => ({ id: p.id, mb: p.mb, codes: p.languages.map(l => l[0]) })), RUST_PACKS.map(({ id, mb, codes }) => ({ id, mb, codes })));
  const plainNames = list => [...new Set(list.map(l => l[1].replace(/ \(.*/, '')))];
  assert.deepEqual(packs.map(p => plainNames(p.languages).join(', ')), RUST_PACKS.map(p => p.names), 'the Downloaded models row names the same languages');
  const all = packs.flatMap(p => p.languages);
  assert.equal(all.length, 78);
  assert.equal(new Set(all.map(l => l[1])).size, 78, 'no two entries read the same');
  assert.equal(plainNames(all).length, 73, 'the number the model row gives');
  for (const said of [SM.tinyasr[0], setupModels().find(m => m.id === 'tinyasr').note]) assert.equal(said, '73 languages, one at a time');
  assert.deepEqual([Math.min(...packs.map(p => p.mb)), Math.max(...packs.map(p => p.mb))], [30, 40], '"from 30 MB" and "30 to 40 MB"');
  assert.deepEqual(plain(dictation.spokenFor('tinyasr')), ['auto', ...all.map(l => l[0])]);
  assert.equal(dictation.tinyPack('te').id, 'tinyasr:ta-te-kn-ml');
  assert.equal(dictation.tinyPack('auto'), null);
});

// Settings › Dictation's language row, model rows and actions for TinyASR, on stand-ins.
function tinySettings(dictation, { lang = 'auto', state = 'not_installed', have = [], hotkey = 'disabled', select = null, held = false } = {}) {
  const from = settingsWire.indexOf('\n  function langRow(r,model){'), to = settingsWire.indexOf('\n  async function readApple()'), acts = settingsWire.indexOf('\n  async function dictAct(key,el){'), end = settingsWire.indexOf('\n  async function dictChange(');
  assert.ok(from > 0 && to > from && acts > to && end > acts, 'the TinyASR code is where this test cuts it');
  const calls = [], stored = {}, timers = [], shell = { state, lang }, d = { lang, model: { model_id: 'tinyasr', state }, hotkey: { state: hotkey } };
  const invoke = async (command, args) => { calls.push([command, plain(args)]);
    if (command === 'dictation_set_spoken_language') { if (select) select(args.language); const p = dictation.tinyPack(args.language), was = dictation.tinyPack(shell.lang); if (p !== was) shell.state = p && have.includes(p.id) ? 'installed' : 'not_installed'; shell.lang = args.language; return args.language === 'auto' ? null : args.language; }
    if (command === 'dictation_model_select') { shell.lang = 'auto'; shell.state = 'not_installed'; }
    if (command === 'dictation_prepare_model') shell.state = 'preparing';
    return null; };
  const esc = text => String(text).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const setup = setupOf(), context = { native: () => invoke, D: () => d, esc, ico: () => '', redraw() {}, say(_, text, err) { if (err) calls.push(['said', text]); }, readInventory: async () => {}, errText: (e, fallback) => e.message || fallback, setTimeout: fn => timers.push(fn), clearTimeout() {}, readFeatures: async () => {},
    SR: { inventory: have.map(id => ({ model_id: id, model: id, state: 'installed', size_bytes: 1e6 })), invErr: '', modelMsg: '', modelErr: false, resume: false },
    localStorage: { setItem: (k, v) => { stored[k] = String(v); } }, hist: () => null,
    SU: { MODELS: setup.MODELS, modelSummary: setup.modelSummary, saveSettings: async () => {}, setDictationShortcut: async on => { calls.push(['shortcut', on]); return true; }, pauseDictationShortcut: async () => { if (held) throw new Error('Stop recording first'); calls.push(['shortcut', false]); }, keepDictationShortcutWish: () => { calls.push(['wish kept']); } },
    DXA: { TINY: dictation.TINY, tinyPack: dictation.tinyPack, spokenFor: dictation.spokenFor, refreshHotkey: async () => {}, refreshModel: async () => (d.model = { model_id: 'tinyasr', state: shell.state, message: '' }) } };
  vm.createContext(context);
  vm.runInContext(`${SM_TABLE}${waitLine()}${line(settingsWire, /\n  const mb=.*\n/, 'mb')}${settingsWire.slice(from, to)}${settingsWire.slice(acts, end)}`, context);
  return { calls, stored, state: d, names: () => calls.map(c => c[0]), row: () => vm.runInContext("langRow(['sel','Spoken language',''],'tinyasr')", context), model: () => vm.runInContext('modelRows(D().model)', context), resume: () => context.SR.resume, message: () => context.SR.modelMsg, off: () => context.dictAct('dict.on', { getAttribute: () => 'true' }), downloaded: async () => { shell.state = 'installed'; await timers.pop()(); }, choose: l => context.setTinyLang(l), setModel: id => context.setModel(id) };
}
const group = (html, label) => { const m = new RegExp(`<optgroup label="${label}">([\\s\\S]*?)</optgroup>`).exec(html); return m ? [...m[1].matchAll(/<option [^>]*>([^<]*)</g)].map(x => x[1]) : null; };

test('TinyASR: with no language yet the menu asks for one, gives every size, and Settings offers no download', async () => {
  const { dictation } = await startDictation(), s = tinySettings(dictation), row = s.row(), html = s.model();
  assert.match(row, /Choose the language you speak\. TinyASR listens for one at a time\./);
  const listed = [...row.matchAll(/<option [^>]*>([^<]*)</g)].map(m => m[1]);
  assert.equal(listed[0], 'Choose a language');
  assert.equal(listed.length, 79);
  assert.ok(listed.slice(1).every(o => / · \d\d MB$/.test(o)));
  assert.ok(listed.includes('Tamil · 39 MB') && !listed.includes('Auto-detect'));
  const names = listed.slice(1).map(o => o.replace(/ · .*/, ''));
  assert.deepEqual(names, [...names].sort((a, b) => a.localeCompare(b, 'en')), 'A to Z');
  assert.equal(group(row, 'Downloaded'), null, 'no groups while nothing is downloaded');
  assert.match(html, /<b>Choose your spoken language above<\/b><span>Only that language’s pack is downloaded, 30 to 40 MB\.<\/span>/);
  assert.doesNotMatch(html, /dict\.download/);
  assert.match(html, /<option value="tinyasr" selected>TinyASR · from 30 MB<\/option>/);
  assert.match(text(html), /30 to 40 MB\. Model: TinyASR by dkaraush \(github\.com\/dkaraush\/tinyasr\)\. License: Apache License 2\.0\. Quality varies/);
});

test('TinyASR: downloaded languages come first, in a group of their own', async () => {
  const { dictation } = await startDictation(), s = tinySettings(dictation, { lang: 'ta', state: 'ready', have: ['tinyasr:ta-te-kn-ml'] }), row = s.row();
  assert.deepEqual(group(row, 'Downloaded'), ['Kannada', 'Malayalam', 'Tamil', 'Telugu']);
  assert.equal(group(row, 'Not downloaded').length, 74);
  assert.ok(row.indexOf('label="Downloaded"') < row.indexOf('label="Not downloaded"'));
  assert.match(row, /<option value="ta" selected>Tamil<\/option>/);
  assert.match(row, /TinyASR listens for this one language only\./);
  assert.match(text(s.model()), /39 MB model download for Tamil, Telugu, Kannada and Malayalam\. Model: TinyASR/);
  // Variants of one language are named once in the size line.
  assert.match(text(tinySettings(dictation, { lang: 'nn', state: 'ready', have: ['tinyasr:nl-sv-no-da-is-af'] }).model()), /38 MB model download for Dutch, Swedish, Norwegian, Danish, Icelandic and Afrikaans\./);
  assert.match(text(tinySettings(dictation, { lang: 'ko', state: 'ready' }).model()), /38 MB model download for Korean\./);
  // While a pack downloads the menu is locked; a failed one offers Download again.
  const preparing = tinySettings(dictation, { lang: 'hi', state: 'preparing' }).row();
  assert.match(preparing, /data-sk="dict\.lang" disabled>/);
  assert.deepEqual(group(preparing, 'Downloaded'), ['Hindi', 'Marathi', 'Urdu'], 'the pack on its way is listed first');
  assert.equal(group(tinySettings(dictation, { lang: 'hi', state: 'failed' }).row(), 'Downloaded'), null, 'a failed one is not');
  const failed = tinySettings(dictation, { lang: 'hi', state: 'failed' }).model();
  assert.match(failed, /The download did not finish\. Try Download again\.<\/b><span>32 MB model download for Hindi, Marathi and Urdu<\/span>/);
  assert.match(failed, /data-sk="dict\.download"/);
});

test('TinyASR: only the pack of the chosen language is marked In use', async () => {
  const { dictation } = await startDictation(), have = ['tinyasr:ta-te-kn-ml', 'tinyasr:hi-mr-ur'];
  const inUse = lang => tinySettings(dictation, { lang, state: lang === 'auto' ? 'not_installed' : 'ready', have }).model().split('<div class="srow pitem">').slice(1).map(row => [/data-id="([^"]+)"/.exec(row)[1], row.includes('In use')]);
  assert.deepEqual(inUse('te'), [[have[0], true], [have[1], false]]);
  assert.deepEqual(inUse('hi'), [[have[0], false], [have[1], true]]);
  assert.deepEqual(inUse('auto'), [[have[0], false], [have[1], false]]);
});

test('TinyASR: choosing a language downloads its pack once; a language of the same pack downloads nothing', async () => {
  const { dictation } = await startDictation();
  const first = tinySettings(dictation, { hotkey: 'ready' });
  await first.choose('ta');
  assert.deepEqual(first.names(), ['shortcut', 'dictation_set_spoken_language', 'wish kept', 'dictation_prepare_model'], 'the shortcut goes off for a new model file, and stays wanted if the app quits during the download');
  assert.equal(first.stored['officekit.dictation.language'], 'ta');
  const same = tinySettings(dictation, { lang: 'ta', state: 'ready', have: ['tinyasr:ta-te-kn-ml'], hotkey: 'ready' });
  await same.choose('te');
  assert.deepEqual(same.calls, [['dictation_set_spoken_language', { language: 'te' }]]);
  // Unless the pack was removed or its download failed: then choosing any of its languages downloads it.
  for (const state of ['not_installed', 'failed']) {
    const gone = tinySettings(dictation, { lang: 'ta', state });
    await gone.choose('te');
    assert.deepEqual(gone.names(), ['dictation_set_spoken_language', 'dictation_prepare_model'], state);
  }
  const both = tinySettings(dictation, { lang: 'ta', state: 'ready', have: ['tinyasr:ta-te-kn-ml', 'tinyasr:hi-mr-ur'], hotkey: 'ready' });
  await both.choose('hi');
  assert.deepEqual(both.calls, [['shortcut', false], ['dictation_set_spoken_language', { language: 'hi' }], ['shortcut', true]], 'a pack already here is only switched to');
  // Refused by the shell: the language stays, the shortcut comes back, and the reason is said.
  const refused = tinySettings(dictation, { lang: 'ta', state: 'ready', have: ['tinyasr:ta-te-kn-ml'], hotkey: 'ready', select: () => { throw new Error('Stop recording before changing the spoken language'); } });
  await refused.choose('hi');
  assert.equal(refused.state.lang, 'ta');
  assert.deepEqual(refused.calls.slice(-2), [['shortcut', true], ['said', 'Stop recording before changing the spoken language']]);
});

test('TinyASR: choosing the model keeps a language it knows and downloads its pack; without one nothing is downloaded', async () => {
  const { dictation } = await startDictation();
  const none = tinySettings(dictation);
  await none.setModel('tinyasr');
  assert.ok(!none.names().includes('dictation_prepare_model'));
  assert.equal(none.state.lang, 'auto');
  // The shortcut goes off for the switch, and is wanted again at once: quitting before a language is chosen must not lose it.
  const wanted = tinySettings(dictation, { hotkey: 'ready' });
  await wanted.setModel('tinyasr');
  assert.deepEqual(wanted.calls.filter(c => c[0] === 'shortcut'), [['shortcut', false], ['shortcut', true]]);
  assert.equal(wanted.resume(), false, 'nothing is left to turn on a shortcut the person switches off meanwhile');
  const tamil = tinySettings(dictation, { lang: 'ta' });
  await tamil.setModel('tinyasr');
  assert.deepEqual(tamil.names().slice(-2), ['dictation_set_spoken_language', 'dictation_prepare_model'], 'a shortcut that was off is not wanted');
  const on = tinySettings(dictation, { lang: 'ta', hotkey: 'ready' });
  await on.setModel('tinyasr');
  assert.deepEqual(on.names().slice(-2), ['wish kept', 'dictation_prepare_model']);
  assert.equal(tamil.state.lang, 'ta');
});

test('while the push-to-talk key is held, a new model or language file is refused and nothing is changed', async () => {
  const { dictation } = await startDictation(), setup = { lang: 'ta', state: 'ready', have: ['tinyasr:ta-te-kn-ml', 'tinyasr:hi-mr-ur'], hotkey: 'ready', held: true };
  const language = tinySettings(dictation, setup);
  await language.choose('hi');
  assert.equal(language.state.lang, 'ta');
  assert.deepEqual(language.calls, [['shortcut', true], ['said', 'Stop recording first']]);
  const model = tinySettings(dictation, setup);
  await model.setModel('whisper_base');
  assert.ok(!model.names().includes('dictation_model_select'));
  assert.equal(model.message(), 'Stop recording first');
});

test('the shortcut comes back when the download ends, unless it was switched off meanwhile', async () => {
  const { dictation } = await startDictation(), shortcut = s => s.calls.filter(c => c[0] === 'shortcut').map(c => c[1]);
  const kept = tinySettings(dictation, { lang: 'ta', state: 'ready', have: ['tinyasr:ta-te-kn-ml'], hotkey: 'ready' });
  await kept.choose('hi');
  await kept.downloaded();
  assert.deepEqual(shortcut(kept), [false, true]);
  const off = tinySettings(dictation, { lang: 'ta', state: 'ready', have: ['tinyasr:ta-te-kn-ml'], hotkey: 'ready' });
  await off.choose('hi');
  await off.off();
  await off.downloaded();
  assert.deepEqual(shortcut(off), [false, false]);
});

test('TinyASR: at launch the saved language is told first, and the state is then read for its pack', async () => {
  let told = false;
  const app = await startDictation({ stored: { 'officekit.dictation.language': 'ta' }, native: {
    app_settings_status: () => ({ modelId: 'tinyasr' }),
    dictation_set_spoken_language: args => { told = true; return args.language; },
    dictation_model_status: () => ({ model_id: 'tinyasr', state: told ? 'installed' : 'not_installed' }),
  } });
  assert.deepEqual(app.sent('dictation_set_spoken_language'), [{ language: 'ta' }]);
  assert.equal(app.dictation.state.lang, 'ta');
  assert.equal(app.dictation.state.model.state, 'installed');
});
