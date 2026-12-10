// Renders Settings › Screenshots › Capture bar (assets/officekit-capture-bar.js) in a vm for fixed native states, so a
// refactor of its row markup can be compared with the output before it. The page elements are small fakes looked up
// by id; what the script writes into them (markup, values, checked and disabled states, help text) is returned.
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = name => fs.readFileSync(path.join(root, 'assets', name), 'utf8');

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
const PIPELINES = [
  { id: 'p1', media: 'image', name: 'Shrink for Slack' },
  { id: 'p2', media: 'image', name: 'Odd <name> & "quotes"' },
  { id: 'v1', media: 'video', name: 'Not an image pipeline' },
];

/** Native states the card is rendered for: on/off, with and without pipelines, with and without a privacy block. */
export const CAPTURE_BAR_SCENARIOS = Object.freeze({
  'on, privacy saved, no pipelines': {
    settings: { ...BASE, privacy: { maskStyle: 'pixelate', maskFaces: false, maskBarcodes: true, maskNew: true } },
    pipelines: null,
    shortcutLabel: '⌃⇧4',
  },
  'off, older settings without privacy': {
    settings: { ...BASE, enabled: false, sources: { shortcut: false, folder: false, clipboard: false }, trimCopiedText: true },
    pipelines: null,
    shortcutLabel: '',
  },
  'on, pipelines listed, saved pipeline chosen': {
    settings: { ...BASE, sources: { shortcut: true, folder: true, clipboard: true }, autoAction: { kind: 'pipeline', pipelineId: 'p2' }, closeAfterSeconds: 0, keepOriginalsDays: 30, corner: 'top-left', privacy: { maskStyle: 'box', maskFaces: true, maskBarcodes: false, maskNew: false } },
    pipelines: PIPELINES,
    shortcutLabel: '⌥⇧S',
  },
  'on, pipelines listed, deleted pipeline saved': {
    settings: { ...BASE, autoAction: { kind: 'pipeline', pipelineId: 'gone' } },
    pipelines: PIPELINES,
    shortcutLabel: '',
  },
  'off, dropped convert format saved': {
    settings: { ...BASE, enabled: false, autoAction: { kind: 'convert', format: 'png' }, keepOriginalsDays: 1, privacy: { maskStyle: 'blur' } },
    pipelines: [],
    shortcutLabel: '',
  },
});

const CONTROL_IDS = [
  'cb-enabled', 'cb-folder', 'cb-shortcut', 'cb-clipboard', 'cb-trimCopiedText', 'cb-maskFaces', 'cb-maskBarcodes', 'cb-maskNew',
  'cb-autoAction', 'cb-closeAfterSeconds', 'cb-keepOriginalsDays', 'cb-maskStyle',
];

function fakeElement(id) {
  return {
    id, hidden: false, disabled: false, checked: false, value: '', textContent: '', innerHTML: '',
    dataset: {}, classList: { contains: () => false },
    addEventListener() {}, querySelectorAll: () => [], setAttribute() {}, scrollIntoView() {},
  };
}

const settle = () => new Promise(resolve => setTimeout(resolve, 0));

/**
 * Starts the card for one scenario and lets it load. Returns the markup written at start (rows and the Trim copied
 * text slot) and, after the load, each control's state and the help text the script sets.
 */
export async function renderCaptureBar(scenario, { withBuilder = true } = {}) {
  const elements = new Map();
  const byId = id => {
    if (!elements.has(id)) elements.set(id, fakeElement(id));
    return elements.get(id);
  };
  const shortcut = byId('screenshot-shortcut');
  shortcut.selectedOptions = [scenario.shortcutLabel ? { value: '1', textContent: ` ${scenario.shortcutLabel} ` } : { value: '0', textContent: 'Off' }];
  const invoke = async command => {
    if (command === 'capture_bar_settings') return JSON.parse(JSON.stringify(scenario.settings));
    if (command === 'capture_bar_screenshot_folder') return { displayPath: '~/Desktop/Shots' };
    return null;
  };
  const context = {
    __TAURI__: { core: { invoke } },
    officekitDirectFetch: async () => {
      if (!scenario.pipelines) throw new Error('offline');
      return { json: async () => JSON.parse(JSON.stringify(scenario.pipelines)) };
    },
    document: { readyState: 'complete', getElementById: byId, addEventListener() {} },
  };
  context.window = context;
  vm.createContext(context);
  if (withBuilder) vm.runInContext(read('officekit-settings-row.js'), context);
  vm.runInContext(read('officekit-capture-bar.js'), context);
  await settle();
  await settle();
  const controls = Object.fromEntries(CONTROL_IDS.map(id => {
    const node = byId(id);
    return [id, { checked: node.checked, disabled: node.disabled, value: node.value, options: node.innerHTML }];
  }));
  return {
    rows: byId('screenshot-capture-bar-rows').innerHTML,
    trim: byId('clipboard-trim-row').innerHTML,
    controls,
    help: { folder: byId('cb-folder-help').textContent, shortcut: byId('cb-shortcut-help').textContent },
    detailsHidden: byId('cb-details').hidden,
    sectionHidden: byId('screenshot-capture-bar-settings').hidden,
  };
}
