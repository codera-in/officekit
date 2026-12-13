// Onboarding "Choose what runs in the background" (approved 2026-12-05, docs/ui-research/2026-12-05-tools-landing-and-workspaces.md).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const source = fs.readFileSync('assets/officekit-setup.js', 'utf8');

// A sandbox with a stubbed Tauri bridge. Each call is recorded; `replies` decides what a command returns or rejects with.
function sandbox(replies = {}) {
  const calls = [];
  const listeners = [];
  const document = {
    readyState: 'loading',
    body: { append() {} },
    addEventListener(type, handler) { listeners.push({ type, handler }); },
    removeEventListener(type, handler) {
      const index = listeners.findIndex(entry => entry.type === type && entry.handler === handler);
      if (index >= 0) listeners.splice(index, 1);
    },
  };
  const invoke = async (command, args) => {
    calls.push({ command, args: JSON.parse(JSON.stringify(args ?? null)) });
    const reply = replies[command];
    if (typeof reply === 'function') return reply(args);
    if (reply instanceof Error || typeof reply === 'string') throw reply;
    return reply ?? null;
  };
  const context = {
    window: { __TAURI__: { core: { invoke } }, localStorage: { getItem: () => null, setItem() {} } },
    document,
    console,
    Promise,
    Number,
    Array,
    Object,
    String,
    JSON,
    Set,
    Map,
    Error,
    Math,
    macDictationKeyCodes: { KeyA: 0, Space: 49, KeyC: 8, Digit1: 18, F5: 96 },
  };
  context.window.document = document;
  vm.createContext(context);
  vm.runInContext(source, context);
  // Objects made inside the sandbox have another realm's prototypes, so the results come back as plain data.
  const plain = value => JSON.parse(JSON.stringify(value));
  const api = context.window.officekitSetup;
  const setup = {
    ...api,
    TOOLS: plain(api.TOOLS),
    shortcutFromEvent: (event, codes) => plain(api.shortcutFromEvent(event, codes)),
    dictationKeyFromEvent: event => plain(api.dictationKeyFromEvent(event)),
  };
  return { setup, calls, listeners, document };
}

const keyEvent = (fields = {}) => ({ key: '', code: '', ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, preventDefault() {}, stopPropagation() {}, ...fields });
const settingsReply = (shortcuts = {}) => ({ settings: { enabled: true, windowsEnabled: true, openAtLogin: false, shortcuts } });
const readyReplies = (extra = {}) => ({
  global_desktop_status: settingsReply({ 'launcher.open': { keyCode: 0, modifierMask: 8 } }),
  dictation_hotkey_status: { state: 'ready', key: 'right_option', custom_binding: null },
  global_desktop_configure: null,
  dictation_hotkey_configure: null,
  ...extra,
});

test('the setup model step quotes Parakeet v3 with its dictionary model (approved mock parakeet-size-text)', () => {
  const { setup } = sandbox();
  const parakeet = setup.MODELS.find(model => model.id === 'parakeet_v3');
  assert.equal(parakeet.size, '560 MB');
  assert.equal(setup.MODELS.find(model => model.id === 'parakeet_v2').size, '');
});

test('the list has one row each for the launcher and clipboard history, with the other rows as before', () => {
  const { setup } = sandbox();
  const ids = setup.TOOLS.map(entry => entry.id);
  assert.deepEqual(ids, ['desktop', 'clipboard', 'windows', 'dictation', 'login']);
  assert.equal(setup.TOOLS.find(entry => entry.id === 'desktop').action, 'launcher.open');
  assert.equal(setup.TOOLS.find(entry => entry.id === 'clipboard').action, 'clipboard.history');
  // Launcher and clipboard share one switch in the app.
  assert.equal(setup.TOOLS.find(entry => entry.id === 'desktop').group, 'desktop');
  assert.equal(setup.TOOLS.find(entry => entry.id === 'clipboard').group, 'desktop');
  // Window layouts show their key but do not record one; the modifier is changed in Settings.
  assert.equal(setup.TOOLS.find(entry => entry.id === 'windows').action, undefined);
});

test('a key press becomes the same {keyCode, modifierMask} shape the Settings recorder saves', () => {
  const { setup } = sandbox();
  const codes = { KeyA: 0, Space: 49 };
  assert.deepEqual(setup.shortcutFromEvent(keyEvent({ key: 'a', code: 'KeyA', metaKey: true }), codes), { shortcut: { keyCode: 0, modifierMask: 8 } });
  assert.deepEqual(setup.shortcutFromEvent(keyEvent({ key: ' ', code: 'Space', ctrlKey: true, altKey: true, shiftKey: true }), codes), { shortcut: { keyCode: 49, modifierMask: 1 | 2 | 4 } });
  assert.deepEqual(setup.shortcutFromEvent(keyEvent({ key: 'a', code: 'KeyA' }), codes), { shortcut: { keyCode: 0, modifierMask: 0 } });
});

test('Escape cancels, a modifier on its own keeps waiting, and an unsupported key is named', () => {
  const { setup } = sandbox();
  const codes = { KeyA: 0 };
  assert.deepEqual(setup.shortcutFromEvent(keyEvent({ key: 'Escape', code: 'Escape' }), codes), { cancel: true });
  assert.deepEqual(setup.shortcutFromEvent(keyEvent({ key: 'Meta', code: 'MetaLeft' }), codes), { pending: true });
  assert.deepEqual(setup.shortcutFromEvent(keyEvent({ key: 'Shift', code: 'ShiftRight' }), codes), { pending: true });
  assert.equal(setup.shortcutFromEvent(keyEvent({ key: '€', code: 'Unknown' }), codes).error, 'That key is not supported. Try a letter, number or F-key.');
});

test('the speech to text key is one of the modifier keys the native shortcut can hold', () => {
  const { setup } = sandbox();
  assert.deepEqual(setup.dictationKeyFromEvent(keyEvent({ code: 'AltRight' })), { key: 'right_option' });
  assert.deepEqual(setup.dictationKeyFromEvent(keyEvent({ code: 'ControlLeft' })), { key: 'left_control' });
  assert.deepEqual(setup.dictationKeyFromEvent(keyEvent({ code: 'MetaRight' })), { key: 'right_command' });
  assert.deepEqual(setup.dictationKeyFromEvent(keyEvent({ code: 'KeyA' })), { pending: true });
  assert.deepEqual(setup.dictationKeyFromEvent(keyEvent({ code: 'Escape' })), { cancel: true });
});

test('recording a launcher key saves it through the same native command as Settings', async () => {
  const replies = readyReplies();
  const { setup, calls } = sandbox(replies);
  setup.beginRecording('launcher.open');
  assert.equal(setup.recording(), 'launcher.open');
  await setup.recordKey(keyEvent({ key: 'Space', code: 'Space', altKey: true }));
  const configure = calls.find(call => call.command === 'global_desktop_configure');
  assert.ok(configure, 'the shortcut is saved');
  assert.deepEqual(configure.args.settings.shortcuts['launcher.open'], { keyCode: 49, modifierMask: 2 });
  assert.equal(setup.recording(), null, 'recording ends once a key is saved');
  assert.equal(setup.shortcutErrors().desktop, '');
});

test('a clash comes back from the native side and is shown under the row, and the old shortcut stays', async () => {
  const clash = 'Spotlight uses ⌘Space. Try another.';
  const { setup, calls } = sandbox(readyReplies({ global_desktop_configure: () => { throw clash; } }));
  setup.beginRecording('launcher.open');
  await setup.recordKey(keyEvent({ key: 'Space', code: 'Space', metaKey: true }));
  assert.ok(calls.some(call => call.command === 'global_desktop_configure'));
  assert.equal(setup.shortcutErrors().desktop, clash);
  assert.equal(setup.recording(), null);
});

test('a failure with no message still tells the person nothing changed', async () => {
  const { setup } = sandbox(readyReplies({ global_desktop_configure: () => { throw new Error('boom'); } }));
  setup.beginRecording('clipboard.history');
  await setup.recordKey(keyEvent({ key: 'Space', code: 'Space', metaKey: true }));
  assert.equal(setup.shortcutErrors().clipboard, 'That shortcut could not be saved. Nothing was changed.');
});

test('Escape while recording cancels it and saves nothing', async () => {
  const { setup, calls } = sandbox(readyReplies());
  setup.beginRecording('launcher.open');
  await setup.recordKey(keyEvent({ key: 'Escape', code: 'Escape' }));
  assert.equal(setup.recording(), null);
  assert.equal(calls.filter(call => call.command === 'global_desktop_configure').length, 0);
});

test('a modifier alone keeps the row recording until a key follows', async () => {
  const { setup, calls } = sandbox(readyReplies());
  setup.beginRecording('launcher.open');
  await setup.recordKey(keyEvent({ key: 'Meta', code: 'MetaLeft', metaKey: true }));
  assert.equal(setup.recording(), 'launcher.open');
  assert.equal(calls.length, 0);
});

test('recording the speech to text key uses the dictation key command', async () => {
  const { setup, calls } = sandbox(readyReplies());
  setup.beginRecording('dictation');
  await setup.recordKey(keyEvent({ key: 'Alt', code: 'AltRight', altKey: true }));
  const configure = calls.find(call => call.command === 'dictation_hotkey_configure');
  assert.deepEqual(configure.args, { key: 'right_option' });
});

test('while a key is being recorded, the dialog listens for Escape only through the recorder', () => {
  const { setup } = sandbox();
  setup.beginRecording('launcher.open');
  // onKey returns early while recording, so Escape cancels the recording instead of closing the dialog.
  const onKey = source.match(/function onKey\(event\) \{[\s\S]*?\n  \}/)?.[0];
  assert.ok(onKey, 'the dialog key handler exists');
  assert.match(onKey, /if \(state\.recording\) return;/);
});

test('the source uses row ids, not positions, and renders the login choice as a checkbox', () => {
  assert.doesNotMatch(source, /TOOLS\[[0-2]\]/);
  assert.match(source, /<label class="ok-setup-login"><input class="checkbox" type="checkbox" data-tool="\$\{entry\.id\}"/);
  assert.match(source, /'data-record'\]/);
  assert.match(source, /<p class="ok-setup-error" role="alert">/);
  assert.doesNotMatch(source, /Launcher, clipboard history and snippets/);
});
