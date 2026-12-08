// UX-2: quitting with an unsaved Markdown draft (or a recording or file job) asks first, from the menu-bar menu and
// from the app menu / ⌘Q.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { FakeDocument, countedButtons } from './helpers/fake-dom.mjs';

const read = file => fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
const js = read('assets/officekit-workspace.js');
const source = ['officekitBindQuickAccess', 'officekitQuitWarning', 'officekitConfirmQuit', 'officekitRequestQuit'].map(name => {
  const match = js.match(new RegExp(`(?:async )?function ${name}\\([\\s\\S]*?\\n}`));
  return match?.[0] ?? '';
});
const flush = () => new Promise(resolve => setImmediate(resolve));

async function app({ unsaved = false, recording = false, busy = false, meeting = false } = {}) {
  assert.ok(source.every(Boolean), 'the quit functions exist');
  const doc = new FakeDocument();
  const listeners = {};
  const log = [];
  const context = {
    document: doc,
    window: {
      OfficeKitMarkdownView: { hasUnsavedChanges: () => unsaved },
      officekitTrayRecording: recording,
      // Tauri's dialog plugin replaces window.confirm with an async function, so it must not be what guards the quit.
      confirm: async () => { log.push('window.confirm'); return false; },
      __TAURI__: { event: {
        listen: async (name, handler) => { listeners[name] = handler; log.push(`listen ${name}`); },
        emit: async name => { log.push(`emit ${name}`); },
      } },
    },
    meetingRecordingActive: meeting,
    officekitDirectFilesState: { busy },
    tauriInvoke: () => async command => { log.push(`invoke ${command}`); },
    Promise,
  };
  vm.runInNewContext(`${source.join('\n')}\nglobalThis.bind = officekitBindQuickAccess;`, context);
  await context.bind();
  const quit = async () => { void listeners['quick-access']({ payload: { action: 'quit' } }); await flush(); };
  const dialogs = () => doc.body.querySelectorAll('dialog');
  const invoked = () => log.filter(line => line.startsWith('invoke '));
  return { doc, log, quit, dialogs, invoked, byId: id => doc.getElementById(id) };
}

test('the page says it can answer a Quit once it listens for one', async () => {
  const { log } = await app();
  assert.ok(log.indexOf('emit officekit-quit-guard-ready') > log.indexOf('listen quick-access'));
});

test('with nothing to lose, Quit quits without asking or showing the window', async () => {
  const { quit, dialogs, invoked, log } = await app();
  await quit();
  assert.deepEqual(invoked(), ['invoke officekit_quit']);
  assert.equal(dialogs().length, 0);
  assert.equal(log.includes('emit officekit-quit-guard-asking'), false);
});

test('an unsaved Markdown draft asks first and Cancel or Escape keeps the app open', async () => {
  const { quit, dialogs, invoked, byId, log, doc } = await app({ unsaved: true });
  await quit();
  assert.deepEqual(invoked(), [], 'nothing quits before the answer');
  const [dialog] = dialogs();
  assert.equal(dialog.open, true);
  assert.match(dialog.textContent, /Markdown draft has changes that are not saved/);
  assert.ok(log.includes('emit officekit-quit-guard-asking'), 'the main window is brought forward to show the question');
  assert.equal(log.includes('window.confirm'), false);
  assert.deepEqual(countedButtons(dialog).map(node => node.textContent), ['Cancel', 'Quit']);
  assert.equal(doc.activeElement, byId('ok-quit-cancel'), 'the safe answer has the focus');
  await quit();
  assert.equal(dialogs().length, 1, 'a second ⌘Q does not stack another question');
  byId('ok-quit-cancel').click();
  await flush();
  assert.equal(dialogs().length, 0);
  assert.deepEqual(invoked(), []);
  await quit();
  dialogs()[0].close(); // Escape
  await flush();
  assert.equal(dialogs().length, 0);
  assert.deepEqual(invoked(), []);
});

test('Quit in the question quits', async () => {
  const { quit, invoked, byId } = await app({ unsaved: true });
  await quit();
  byId('ok-quit-confirm').click();
  await flush();
  assert.deepEqual(invoked(), ['invoke officekit_quit']);
});

test('recordings and file jobs still ask, and every reason is named', async () => {
  for (const state of [{ recording: true }, { busy: true }, { meeting: true }]) {
    const { quit, dialogs, invoked } = await app(state);
    await quit();
    assert.match(dialogs()[0].textContent, /recording or file operations/);
    assert.doesNotMatch(dialogs()[0].textContent, /Markdown/);
    assert.deepEqual(invoked(), []);
  }
  const both = await app({ unsaved: true, busy: true });
  await both.quit();
  assert.match(both.dialogs()[0].textContent, /Markdown draft.*recording or file operations/);
});

test('the question is built without writing HTML', () => {
  assert.doesNotMatch(source.join('\n'), /innerHTML|insertAdjacentHTML|window\.confirm\(/);
});

test('the app menu Quit is routed to the same question', () => {
  const guard = read('src-tauri/src/quit_guard.rs');
  const lib = read('src-tauri/src/lib.rs');
  for (const name of ['officekit-quit-guard-ready', 'officekit-quit-guard-asking']) {
    assert.ok(js.includes(`'${name}'`), name);
    assert.ok(guard.includes(`"${name}"`), name);
  }
  assert.match(guard, /Some\("CmdOrCtrl\+Q"\)/);
  assert.match(guard, /"quick-access",\s*serde_json::json!\(\{ ?"action": ?"quit" ?\}\)/);
  assert.match(lib, /mod quit_guard;/);
  assert.match(lib, /\.menu\(quit_guard::app_menu\)/);
  assert.match(lib, /quit_guard::on_menu_event\(app, event\.id\(\)\.as_ref\(\)\)/);
  assert.match(lib, /quit_guard::listen\(app\.handle\(\)\)/);
});
