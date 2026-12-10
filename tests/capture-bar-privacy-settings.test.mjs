// Settings › Screenshots › Capture bar › Privacy (Mask PII, MP-9; approved mock design/mocks/screenshot-capture-mask-pii.html §4).
// Runs assets/officekit-capture-bar.js against a small fake DOM and a fake native invoke, so the rows, their defaults and
// the saved updates are checked without a browser (UI specs run in CI only).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const script = fs.readFileSync('assets/officekit-capture-bar.js', 'utf8');
// The card builds its rows with the shared settings-row builder, which index.html loads first.
const builder = fs.readFileSync('assets/officekit-settings-row.js', 'utf8');

const BASE = {
  version: 1,
  enabled: true,
  sources: { shortcut: false, folder: true, clipboard: false },
  autoAction: { kind: 'compress' },
  closeAfterSeconds: 30,
  keepOriginalsDays: 7,
  corner: 'bottom-right',
  trimCopiedText: false,
};
const PRIVACY_DEFAULTS = { maskStyle: 'partial', maskFaces: true, maskBarcodes: true, maskNew: false };

function fakeElement(id) {
  return {
    id,
    hidden: false,
    disabled: false,
    checked: false,
    value: '',
    textContent: '',
    innerHTML: '',
    dataset: {},
    listeners: {},
    classList: { contains: () => false },
    addEventListener(type, listener) { this.listeners[type] = listener; },
    querySelectorAll: () => [],
    setAttribute() {},
    scrollIntoView() {},
  };
}

// Loads the script with `settings` as the native side's saved settings. Returns the fake elements and the saves sent.
async function load(settings) {
  const elements = new Map();
  const byId = id => {
    if (!elements.has(id)) elements.set(id, fakeElement(id));
    return elements.get(id);
  };
  const saves = [];
  let stored = JSON.parse(JSON.stringify(settings));
  const invoke = async (command, args = {}) => {
    if (command === 'capture_bar_settings') return JSON.parse(JSON.stringify(stored));
    if (command === 'capture_bar_screenshot_folder') return { displayPath: '~/Desktop' };
    if (command === 'capture_bar_settings_save') {
      // Copied into this realm, so deepEqual compares values, not the script context's prototypes.
      saves.push(JSON.parse(JSON.stringify(args.update)));
      // The native side merges privacy field by field (CaptureBarSettings::apply).
      const next = JSON.parse(JSON.stringify(stored));
      for (const [field, value] of Object.entries(args.update)) {
        if (field === 'sources' || field === 'privacy') next[field] = { ...next[field], ...value };
        else next[field] = value;
      }
      stored = next;
      return JSON.parse(JSON.stringify(stored));
    }
    return null;
  };
  const window = {
    __TAURI__: { core: { invoke } },
    officekitDirectFetch: async () => { throw new Error('offline'); },
    document: {
      readyState: 'complete',
      getElementById: byId,
      addEventListener() {},
    },
  };
  window.window = window;
  const context = vm.createContext({ window, document: window.document });
  vm.runInContext(builder, context);
  vm.runInContext(script, context);
  await new Promise(resolve => setTimeout(resolve, 0));
  await new Promise(resolve => setTimeout(resolve, 0));
  return { byId, saves, root: byId('screenshot-capture-bar-settings'), markup: byId('screenshot-capture-bar-rows').innerHTML };
}

const settle = () => new Promise(resolve => setTimeout(resolve, 0));

test('the Privacy group follows Behaviour with the mock rows, labels and help text', async () => {
  const { markup } = await load({ ...BASE, privacy: PRIVACY_DEFAULTS });
  const privacyAt = markup.indexOf('<div class="ok-gs-sub">Privacy</div>');
  assert.ok(privacyAt > markup.indexOf('<div class="ok-gs-sub">Behaviour</div>'), 'Privacy comes after Behaviour');
  assert.ok(privacyAt > markup.indexOf('data-cb-row="corner"'), 'after the Corner row');
  const rows = [...markup.slice(privacyAt).matchAll(/data-cb-row="([^"]+)"/g)].map(match => match[1]);
  assert.deepEqual(rows, ['maskStyle', 'maskFaces', 'maskBarcodes', 'maskNew']);
  for (const text of [
    '<strong>Mask style</strong><small id="cb-maskStyle-help">How Mask PII covers what it finds</small>',
    '<strong>Also mask faces</strong><small id="cb-maskFaces-help">Found with Apple Vision on this Mac</small>',
    '<strong>Also mask QR codes and barcodes</strong><small id="cb-maskBarcodes-help">They often hold links, names or account numbers</small>',
    '<strong>Mask every new screenshot</strong><small id="cb-maskNew-help">Runs before auto-compress. Restore original still undoes it</small>',
  ]) {
    assert.ok(markup.includes(text), text);
  }
  const options = [...markup.matchAll(/<select\b[^>]*\bid="cb-maskStyle"[^>]*>(.*?)<\/select>/g)][0][1];
  assert.deepEqual([...options.matchAll(/<option value="([^"]+)">([^<]+)<\/option>/g)].map(([, value, label]) => [value, label]), [
    ['partial', 'Partial (p•••@acme.com)'],
    ['box', 'Black box'],
    ['pixelate', 'Pixelate'],
    ['blur', 'Blur'],
  ]);
});

test('the Privacy group adds no counted buttons (AGENTS.md button limit)', async () => {
  const { markup } = await load({ ...BASE, privacy: PRIVACY_DEFAULTS });
  const privacy = markup.slice(markup.indexOf('<div class="ok-gs-sub">Privacy</div>'));
  assert.equal((privacy.match(/<button\b/g) || []).length, 0);
  assert.doesNotMatch(privacy, /class="[^"]*\bbtn\b/);
});

test('the saved privacy values show, and the defaults show for settings without a privacy block', async () => {
  const saved = await load({ ...BASE, privacy: { maskStyle: 'pixelate', maskFaces: false, maskBarcodes: true, maskNew: true } });
  assert.equal(saved.byId('cb-maskStyle').value, 'pixelate');
  assert.equal(saved.byId('cb-maskFaces').checked, false);
  assert.equal(saved.byId('cb-maskBarcodes').checked, true);
  assert.equal(saved.byId('cb-maskNew').checked, true);

  const older = await load(BASE);
  assert.equal(older.byId('cb-maskStyle').value, 'partial');
  assert.equal(older.byId('cb-maskFaces').checked, true);
  assert.equal(older.byId('cb-maskBarcodes').checked, true);
  assert.equal(older.byId('cb-maskNew').checked, false);
});

test('each Privacy control saves only its own field, and the other privacy values are kept', async () => {
  const { root, byId, saves } = await load({ ...BASE, privacy: PRIVACY_DEFAULTS });
  root.listeners.change({ target: { dataset: { cbSwitch: 'maskNew' }, checked: true } });
  await settle();
  root.listeners.change({ target: { dataset: { cbSelect: 'maskStyle' }, value: 'blur' } });
  await settle();
  root.listeners.change({ target: { dataset: { cbSwitch: 'maskFaces' }, checked: false } });
  await settle();
  root.listeners.change({ target: { dataset: { cbSwitch: 'maskBarcodes' }, checked: false } });
  await settle();
  assert.deepEqual(saves, [
    { privacy: { maskNew: true } },
    { privacy: { maskStyle: 'blur' } },
    { privacy: { maskFaces: false } },
    { privacy: { maskBarcodes: false } },
  ]);
  assert.equal(byId('cb-maskNew').checked, true, 'kept after the later saves');
  assert.equal(byId('cb-maskStyle').value, 'blur');
  assert.equal(byId('cb-maskFaces').checked, false);
  assert.equal(byId('cb-maskBarcodes').checked, false);
});

test('an unknown mask style is never sent', async () => {
  const { root, saves } = await load({ ...BASE, privacy: PRIVACY_DEFAULTS });
  root.listeners.change({ target: { dataset: { cbSelect: 'maskStyle' }, value: 'scribble' } });
  await settle();
  assert.deepEqual(saves, []);
});

test('the Privacy rows are disabled with the rest while the bar is off', async () => {
  const { byId } = await load({ ...BASE, enabled: false, privacy: PRIVACY_DEFAULTS });
  for (const id of ['cb-maskStyle', 'cb-maskFaces', 'cb-maskBarcodes', 'cb-maskNew']) {
    assert.equal(byId(id).disabled, true, id);
  }
  assert.equal(byId('cb-details').hidden, true);
});
