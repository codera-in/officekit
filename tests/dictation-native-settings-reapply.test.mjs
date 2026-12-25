import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { dictationCodeSource, DICTATION_API } from '../scripts/build-app-ui.mjs';

// Dictation settings are paid native commands. While the licence is still "checking" nothing is sent; once it turns
// active the saved settings go to the native side. A setting the native side refuses goes back to the saved choice.
// 1.0.190 did this in legacy/index.html (initDictationSmartPreferences); the new window does it in
// ui/wire/dictation.js (start, apply) and ui/wire/settings.js (smartPref). ui/wire/dictation.js runs here whole, on
// the 1.0.190 stores the build cuts for it; smartPref is cut out of ui/wire/settings.js.
const read = path => fs.readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const wire = read('ui/wire/dictation.js');
const settings = read('ui/wire/settings.js');
const code = dictationCodeSource(read('legacy/index.html'));

const flush = async () => { for (let i = 0; i < 20; i += 1) await new Promise(resolve => setImmediate(resolve)); };

function buildPage({ lic = 'active', refuse = () => false } = {}) {
  const saved = new Map([['officekit.dictation.raw-audio', '1']]);
  const storage = {
    getItem: key => (saved.has(key) ? saved.get(key) : null),
    setItem: (key, value) => { saved.set(key, String(value)); },
    removeItem: key => { saved.delete(key); },
  };
  const calls = [], said = [];
  const st = { lic };
  const invoke = async (command, args) => {
    calls.push({ command, args: args === undefined ? undefined : JSON.parse(JSON.stringify(args)) });
    // Every dictation command is paid: refused until the licence is known.
    if (st.lic !== 'active') throw Object.assign(new Error('license_required'), { code: 'license_required' });
    if (refuse(command, args)) throw new Error('refused');
    if (command === 'dictation_model_status') return { state: 'ready', model_id: 'parakeet_v3' };
    if (command === 'dictation_hotkey_status') return { state: 'disabled', key: 'left_option' };
    if (/_permission$/.test(command)) return { permission: 'granted' };
    return {};
  };
  const page = {
    OfficeKitData: { source: 'real' }, st, localStorage: storage, console,
    unlocked: () => st.lic === 'active' || st.lic === 'none',
    setLic(value) { st.lic = value; },
    setTimeout: () => 0, setInterval: () => 0, clearInterval() {},
  };
  page.window = page;
  page.__TAURI__ = { core: { invoke }, event: { listen: async () => () => {} } };
  vm.createContext(page);
  // The bundle's own wrapper around the cut (scripts/build-app-ui.mjs), then the wire file as the bundle runs it.
  vm.runInContext(`var OfficeKitDictationCode=(()=>{
const window={get localStorage(){ try{ return globalThis.localStorage; }catch(_){ return null; } }};
let dictationSmartPreferencesStore=null;
${code}
return Object.freeze(${DICTATION_API});
})();
${wire}`, page);
  const DX = page.OfficeKitDictation;
  // ui/wire/settings.js smartPref: save the choice, send it, and put it back when the native side refuses.
  const smartPref = vm.runInContext(`(() => {
    const DXA = OfficeKitDictation, APPLY = ${settings.match(/const APPLY=(\{[^}]*\});/)[1]};
    const say = (section, text, error) => __said.push([section, text, !!error]), redraw = () => {}, readRaw = async () => { __raw.count += 1; };
    ${settings.match(/\n  async function smartPref\(name,value\)\{[\s\S]*?\n  \}/)[0]}
    return smartPref;
  })()`, Object.assign(page, { __said: said, __raw: { count: 0 } }));
  const sent = command => calls.filter(call => call.command === command).map(call => call.args);
  return { page, calls, saved, said, sent, DX, smartPref, raw: page.__raw };
}

test('changing Keep mic ready or Ready sound is saved and sent to native at once', async () => {
  const page = buildPage();
  await flush();
  assert.equal(page.DX.prefs().keepMicReadySeconds, 2, 'the 2 s default');
  await page.smartPref('keepMicReadySeconds', 5);
  await page.smartPref('readySound', true);
  assert.deepEqual(page.sent('dictation_set_mic_ready'), [
    { readySound: false, keepSeconds: 2 },
    { readySound: false, keepSeconds: 5 },
    { readySound: true, keepSeconds: 5 },
  ]);
  assert.equal(page.saved.get('officekit.dictation.keep-mic-ready-seconds'), '5');
  assert.equal(page.saved.get('officekit.dictation.ready-sound'), '1');
  assert.deepEqual(page.said.filter(line => line[2]), [], 'nothing is reported as an error');
});

test('a hold the native side refuses goes back to the saved choice', async () => {
  const page = buildPage({ refuse: (command, args) => command === 'dictation_set_mic_ready' && args.keepSeconds !== 2 });
  await flush();
  await page.smartPref('keepMicReadySeconds', 30);
  assert.equal(page.saved.get('officekit.dictation.keep-mic-ready-seconds'), '2', 'the saved hold is restored');
  assert.equal(page.DX.prefs().keepMicReadySeconds, 2, 'the page shows the hold that is in force');
  assert.deepEqual([...page.said.at(-1)], ['dictation', 'That setting could not be changed, so it stays as it was. Dictation keeps working.', true]);
});

test('a Ready sound the native side refuses goes back to the saved choice', async () => {
  const page = buildPage({ refuse: (command, args) => command === 'dictation_set_mic_ready' && args.readySound });
  await flush();
  assert.equal(page.DX.prefs().readySound, false, 'Ready sound is off by default');
  await page.smartPref('readySound', true);
  assert.notEqual(page.saved.get('officekit.dictation.ready-sound'), '1', 'a refused Ready sound is not saved as on');
  assert.equal(page.DX.prefs().readySound, false, 'the switch shows the setting that is in force');
});

test('raw audio and dictation settings are sent when the licence becomes active, and not before', async () => {
  const page = buildPage({ lic: 'checking' });
  await flush();
  assert.deepEqual(page.calls, [], 'nothing is sent while the licence is still being checked');

  page.page.setLic('active');
  await flush();
  assert.deepEqual(page.sent('dictation_set_raw_audio'), [{ enabled: true }], 'the saved raw audio choice');
  assert.deepEqual(page.sent('dictation_set_mic_ready'), [{ readySound: false, keepSeconds: 2 }], 'defaults: no ready sound, 2 s hold');
  assert.deepEqual(page.sent('dictation_set_context_options'), [{ appContext: true, fieldText: false }]);
  assert.deepEqual(page.sent('dictation_set_streaming_commit'), [{ enabled: true }]);
  assert.equal(page.DX.state.started, true);

  // The licence being confirmed again does not start dictation a second time.
  const before = page.calls.length;
  page.page.setLic('active');
  await flush();
  assert.equal(page.calls.length, before);
});

test('a locked Mac sends no dictation setting', async () => {
  const page = buildPage({ lic: 'locked' });
  await flush();
  assert.deepEqual(page.calls, []);
});

test('turning raw audio on or off reads the recordings line again', async () => {
  const page = buildPage();
  await flush();
  await page.smartPref('rawAudio', false);
  assert.deepEqual(page.sent('dictation_set_raw_audio').at(-1), { enabled: false });
  assert.equal(page.raw.count, 1);
  await page.smartPref('fasterResults', false);
  assert.equal(page.raw.count, 1, 'other settings leave it alone');
});
