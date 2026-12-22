import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from './helpers/vm.mjs';
import { fileURLToPath } from 'node:url';

// Dictation settings are paid native commands. At page load the licence is still "checking", so the
// first invokes are rejected. They must be sent again once the licence becomes active, and the raw audio
// status line must refresh when a dictation transcript arrives.

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = fs.readFileSync(path.join(root, 'index.html'), 'utf8');

function extract(pattern, label) {
  const found = source.match(pattern)?.[0];
  assert.ok(found, `${label} exists in index.html`);
  return found;
}

const functionNames = [
  ['createOfficeKitDictationSmartPreferences', /function createOfficeKitDictationSmartPreferences\([\s\S]*?\n        }/],
  ['tauriInvoke', /function tauriInvoke\(\) \{[\s\S]*?\n        }/],
  ['renderDictationSmartPreferences', /function renderDictationSmartPreferences\(\) \{[\s\S]*?\n        }/],
  ['applyDictationContextOptions', /async function applyDictationContextOptions\(\) \{[\s\S]*?\n        }/],
  ['applyDictationSpeedOption', /async function applyDictationSpeedOption\(\) \{[\s\S]*?\n        }/],
  ['applyDictationRawAudioOption', /async function applyDictationRawAudioOption\(\) \{[\s\S]*?\n        }/],
  ['applyDictationMicReadyOption', /async function applyDictationMicReadyOption\(\) \{[\s\S]*?\n        }/],
  ['refreshDictationRawAudioStatus', /async function refreshDictationRawAudioStatus\(note\) \{[\s\S]*?\n        }/],
  ['refreshMeetingSummaryState', /async function refreshMeetingSummaryState\(\) \{[\s\S]*?\n        }/],
  ['showDictationRawAudioFolder', /async function showDictationRawAudioFolder\(\) \{[\s\S]*?\n        }/],
  ['clearDictationRawAudio', /async function clearDictationRawAudio\(\) \{[\s\S]*?\n        }/],
  ['initDictationSmartPreferences', /function initDictationSmartPreferences\(\) \{[\s\S]*?\n        }/],
  ['changeDictationSmartPreference', /async function changeDictationSmartPreference\(name, input\) \{[\s\S]*?\n        }/],
];

function flush() {
  return new Promise(resolve => setImmediate(resolve));
}

function element() {
  const listeners = {};
  return {
    checked: false,
    disabled: false,
    className: '',
    textContent: '',
    classList: { toggle() {}, add() {}, remove() {} },
    addEventListener(type, fn) { (listeners[type] ||= []).push(fn); },
    listeners,
  };
}

function buildPage({ refuseMicReady = false, refuseReadySound = false } = {}) {
  const elements = new Map();
  const saved = new Map([['officekit.dictation.raw-audio', '1']]);
  const getElementById = id => {
    if (!elements.has(id)) elements.set(id, element());
    return elements.get(id);
  };
  const windowListeners = new Map();
  const calls = [];
  let rawAudioCalls = 0;
  const invoke = async (command, args) => {
    calls.push({ command, args });
    if (command === 'dictation_set_raw_audio' && ++rawAudioCalls === 1) {
      throw Object.assign(new Error('license_required'), { code: 'license_required' });
    }
    if (command === 'dictation_polish_available') {
      // Refused like every paid command until the licence is known.
      if (calls.filter(call => call.command === command).length === 1) throw new Error('license_required');
      return false;
    }
    if (command === 'raw_audio_status') return { count: 0, bytes: 0, oldestExpiresAt: null };
    if (command === 'dictation_set_mic_ready' && refuseMicReady && args.keepSeconds !== 2) throw new Error('refused');
    if (command === 'dictation_set_mic_ready' && refuseReadySound && args.readySound) throw new Error('refused');
    return true;
  };
  const storage = {
    getItem: key => (saved.has(key) ? saved.get(key) : null),
    setItem: (key, value) => { saved.set(key, String(value)); },
    removeItem: key => { saved.delete(key); },
  };
  const context = {
    window: {
      localStorage: storage,
      __TAURI__: { core: { invoke } },
      addEventListener(type, fn) {
        if (!windowListeners.has(type)) windowListeners.set(type, []);
        windowListeners.get(type).push(fn);
      },
    },
    document: { getElementById },
    localStorage: storage,
    dictationSmartPreferencesStore: null,
    dictationLicenseReapplyBound: false,
    officekitOutcome: { show() {}, clear() {} },
    console,
  };
  // The page functions run as one sloppy-mode script in the sandbox so they share globals.
  const body = functionNames.map(([name, pattern]) => extract(pattern, name)).join('\n');
  vm.runInNewContext(`${body}\nthis.__api = { initDictationSmartPreferences, refreshDictationRawAudioStatus };`, context);
  return { context, calls, windowListeners, elements, saved, api: context.__api };
}

test('changing Keep mic ready or Ready sound is saved and sent to native at once', async () => {
  const page = buildPage();
  page.api.initDictationSmartPreferences();
  await flush();
  const select = page.elements.get('dictation-keep-mic-ready');
  assert.equal(select.value, '2', 'the select shows the 2 s default');
  select.value = '5';
  for (const listener of select.listeners.change) await listener();
  await flush();
  const sound = page.elements.get('dictation-ready-sound');
  sound.checked = true;
  for (const listener of sound.listeners.change) await listener();
  await flush();
  const sent = page.calls.filter(call => call.command === 'dictation_set_mic_ready').map(call => ({ ...call.args }));
  assert.deepEqual(sent, [
    { readySound: false, keepSeconds: 2 },
    { readySound: false, keepSeconds: 5 },
    { readySound: true, keepSeconds: 5 },
  ]);
  assert.equal(page.saved.get('officekit.dictation.keep-mic-ready-seconds'), '5');
  assert.equal(page.saved.get('officekit.dictation.ready-sound'), '1');
});

test('a hold the native side refuses goes back to the saved choice', async () => {
  const page = buildPage({ refuseMicReady: true });
  page.api.initDictationSmartPreferences();
  await flush();
  const select = page.elements.get('dictation-keep-mic-ready');
  select.value = '30';
  for (const listener of select.listeners.change) await listener();
  await flush();
  assert.equal(page.saved.get('officekit.dictation.keep-mic-ready-seconds'), '2', 'the saved hold is restored');
  assert.equal(select.value, '2', 'the select shows the hold that is in force');
});

test('a Ready sound the native side refuses goes back to the saved choice', async () => {
  const page = buildPage({ refuseReadySound: true });
  page.api.initDictationSmartPreferences();
  await flush();
  const sound = page.elements.get('dictation-ready-sound');
  assert.equal(sound.checked, false, 'Ready sound is off by default');
  sound.checked = true;
  for (const listener of sound.listeners.change) await listener();
  await flush();
  assert.notEqual(page.saved.get('officekit.dictation.ready-sound'), '1', 'a refused Ready sound is not saved as on');
  assert.equal(sound.checked, false, 'the switch shows the setting that is in force');
});

test('raw audio and dictation settings are re-sent when the licence becomes active', async () => {
  const page = buildPage();
  page.api.initDictationSmartPreferences();
  await flush();

  const firstRaw = page.calls.filter(call => call.command === 'dictation_set_raw_audio');
  assert.equal(firstRaw.length, 1, 'raw audio is sent once at load');
  assert.deepEqual({ ...firstRaw[0].args }, { enabled: true });

  const firstMicReady = page.calls.filter(call => call.command === 'dictation_set_mic_ready');
  assert.equal(firstMicReady.length, 1, 'mic-ready settings are sent once at load');
  assert.deepEqual({ ...firstMicReady[0].args }, { readySound: false, keepSeconds: 2 }, 'defaults: no ready sound, 2 s hold');

  const listeners = page.windowListeners.get('officekit-license-active') || [];
  assert.equal(listeners.length, 1, 'one licence-active listener is registered');

  const summaryState = page.elements.get('dictation-meeting-summary-state');
  assert.equal(summaryState.textContent, '', 'nothing is claimed about Apple Intelligence while it is unknown');
  const before = page.calls.length;
  for (const listener of listeners) await listener();
  await flush();

  const after = page.calls.slice(before).map(call => call.command);
  const rawAgain = page.calls.slice(before).find(call => call.command === 'dictation_set_raw_audio');
  assert.ok(rawAgain, 'dictation_set_raw_audio is invoked again after officekit-license-active');
  assert.deepEqual({ ...rawAgain.args }, { enabled: true });
  assert.ok(after.includes('dictation_set_context_options'), 'context options are re-applied');
  assert.ok(after.includes('dictation_set_streaming_commit'), 'speed option is re-applied');
  assert.ok(after.includes('dictation_set_mic_ready'), 'ready sound and keep mic ready are re-applied');
  assert.ok(after.includes('raw_audio_status'), 'raw audio status is refreshed after re-applying');
  assert.match(summaryState.textContent, /not available on this Mac/);

  // Re-running init must not stack a second listener.
  page.api.initDictationSmartPreferences();
  assert.equal((page.windowListeners.get('officekit-license-active') || []).length, 1, 'listener is registered once');
});

test('a dictation transcript refreshes the raw audio status line', () => {
  const handler = extract(/async function handleNativeDictationTranscript\(event\) \{[\s\S]*?\n        }/, 'transcript handler');
  assert.match(handler, /refreshDictationRawAudioStatus\(\);/);
});
