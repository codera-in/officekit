// Renders the Settings panes built by officekit-general-settings.js and officekit-storage-settings.js in a vm,
// for fixed native states, so a refactor of their row markup can be compared with the output before it.
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { FakeDocument } from './fake-dom.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = name => fs.readFileSync(path.join(root, 'assets', name), 'utf8');

const PERMISSIONS = [
  { id: 'microphone', label: 'Microphone', features: ['Speech to text', 'Speech Coach'] },
  { id: 'accessibility', label: 'Accessibility', features: ['Launcher', 'Clipboard history', 'Window layouts'] },
  { id: 'screen', label: 'Screen Recording', features: ['Screenshots'] },
  { id: 'calendar', label: 'Calendar', optional: true, features: ['Meeting notes'] },
];
const MODELS = [
  { id: 'parakeet_v3', label: 'Parakeet v3', size: '460 MB', note: 'Recommended · 25 European languages' },
  { id: 'parakeet_v2', label: 'Parakeet v2', size: '', note: 'English only' },
  { id: 'whisper_small', label: 'Whisper <Small> & "fast"', size: '488 MB', note: 'Multilingual & <quoted>' },
];

/** Native states the General, Permissions, Launcher, Dictation and Windows panes are rendered for. */
export const GENERAL_SCENARIOS = Object.freeze({
  'all allowed, set up, model ready, dark': {
    theme: 'dark',
    access: { microphone: 'granted', accessibility: 'granted', screen: 'granted', calendar: 'granted' },
    saved: { setupDone: true, setupCompletedAt: '2026-10-23', modelId: 'parakeet_v3' },
    tools: { settings: { enabled: true }, pending: false, hotkeyState: 'ready', on: { desktop: true, windows: true, dictation: true, login: false }, keys: { desktop: '⌥Space', clipboard: '⌥V', windows: '⌃⌥', dictation: 'Left Option' } },
    model: { model_id: 'parakeet_v3', state: 'ready' },
    native: { finder_open_in_status: true, crash_restart_status: false, quick_controls_status: { desktops: true } },
  },
  'not set up, access denied, model missing, light': {
    theme: 'light',
    access: { microphone: 'denied', accessibility: 'undetermined', screen: 'denied', calendar: 'undetermined' },
    saved: { setupDone: false, modelId: 'whisper_small' },
    tools: { settings: { enabled: false }, pending: true, hotkeyState: 'disabled', on: { desktop: false, windows: false, dictation: false, login: true }, keys: { desktop: '', clipboard: '⌥V', windows: '', dictation: '' } },
    model: { model_id: 'whisper_small', state: 'failed', message: 'Disk <full> & "busy"' },
    native: { finder_open_in_status: null, crash_restart_status: null, quick_controls_status: null },
  },
  'browser, downloading, system theme': {
    theme: 'system',
    access: { microphone: 'unknown', accessibility: 'unknown', screen: 'unknown', calendar: 'unknown' },
    saved: null,
    tools: { settings: null, pending: false, hotkeyState: 'disabled', on: {}, keys: {} },
    model: { model_id: 'parakeet_v2', state: 'preparing', progress: 0.42 },
    native: { finder_open_in_status: false, crash_restart_status: true, quick_controls_status: { desktops: false } },
  },
});

const GENERAL_PANES = ['general-settings', 'permissions-settings', 'launcher-general-settings', 'dictation-settings', 'windows-settings'];

function fakeSetup(scenario) {
  const accessAction = id => ({ granted: null, unknown: null, undetermined: 'allow', denied: 'settings' })[scenario.access[id] || 'unknown'];
  return {
    MODELS,
    PERMISSIONS,
    readSaved: async () => scenario.saved,
    readTools: async () => scenario.tools,
    refreshAccess: async () => {},
    accessState: () => scenario.access,
    accessAction,
    modelSummary: model => {
      const busy = model?.state === 'preparing';
      const fraction = busy && typeof model.progress === 'number' ? Math.round(model.progress * 100) : null;
      return { ready: model?.state === 'ready', busy, fraction, text: busy ? 'Downloading the speech model.' : '' };
    },
  };
}

/** Renders the five panes of officekit-general-settings.js for one scenario; returns { paneId: innerHTML }. */
export async function renderGeneralPanes(scenario, { withBuilder = true } = {}) {
  const panes = Object.fromEntries(GENERAL_PANES.map(id => [id, { id, innerHTML: '', contains: () => false }]));
  const document = {
    readyState: 'complete',
    hidden: false,
    activeElement: null,
    documentElement: { dataset: { themePreference: scenario.theme } },
    getElementById: id => panes[id] || null,
    addEventListener() {},
    dispatchEvent() {},
  };
  const context = {
    document,
    officekitSetup: fakeSetup(scenario),
    __TAURI__: { core: { invoke: async command => (command in scenario.native ? scenario.native[command] : (command === 'dictation_model_status' ? scenario.model : null)) } },
    CustomEvent: class { constructor(type, init) { this.type = type; this.detail = init?.detail; } },
    Date, Number, String, Promise, Object, Array, Boolean, Math, console, setTimeout, clearTimeout, setInterval, clearInterval,
    addEventListener() {},
  };
  context.window = context;
  vm.createContext(context);
  if (withBuilder) vm.runInContext(read('officekit-settings-row.js'), context);
  vm.runInContext(read('officekit-general-settings.js'), context);
  await context.officekitGeneralSettings.load();
  return Object.fromEntries(GENERAL_PANES.map(id => [id, panes[id].innerHTML]));
}

/** Storage settings states: the saved file and whether the skip-folder list is open. */
export const STORAGE_SCENARIOS = Object.freeze({
  'defaults': { settings: { version: 1, autoCheck: true, frequencyDays: 7, freePercent: 10, safeGb: 10, scope: 'system', olderThanDays: 90, skipFolders: [] }, editing: false },
  'auto off, two skip folders, editing': { settings: { version: 1, autoCheck: false, frequencyDays: 30, freePercent: 5, safeGb: 50, scope: 'home', olderThanDays: 365, skipFolders: ['/Users/demo/VMs', '/Users/demo/<odd> & "name"'] }, editing: true },
});

function serialise(node) {
  if (node.nodeType === 3) return { text: node.data };
  const out = { tag: node.localName };
  for (const key of ['className', 'htmlFor', 'type', 'title', 'value', 'checked', 'disabled']) {
    if (node[key] !== undefined && node[key] !== '' && node[key] !== false) out[key] = node[key];
  }
  const attributes = [...node.attributes].filter(([name]) => name !== 'class');
  if (attributes.length) out.attributes = Object.fromEntries(attributes);
  const dataset = Object.entries(node.dataset);
  if (dataset.length) out.dataset = Object.fromEntries(dataset);
  if (node.childNodes.length) out.children = node.childNodes.map(serialise);
  return out;
}

/** Renders Settings › Storage (DOM nodes, no innerHTML) for one scenario; returns a plain tree. */
export async function renderStoragePane(scenario, { withBuilder = true } = {}) {
  const document = new FakeDocument();
  document.readyState = 'complete';
  const section = document.createElement('section');
  section.id = 'storage-settings';
  const body = document.createElement('div');
  body.id = 'storage-settings-body';
  section.append(body);
  document.body.append(section);
  const context = {
    document,
    __TAURI__: { core: { invoke: async command => (command === 'storage_settings_get' ? scenario.settings : null) } },
    console, Number, Array, Object, Promise, String,
  };
  context.window = context;
  vm.createContext(context);
  if (withBuilder) vm.runInContext(read('officekit-settings-row.js'), context);
  vm.runInContext(read('officekit-storage-settings.js'), context);
  await context.officekitStorageSettings.load();
  if (scenario.editing) document.getElementById('storage-skip-edit').onclick();
  return body.childNodes.map(serialise);
}
