import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from './helpers/vm.mjs';

// Intel Mac support (approved 2026-12-09): the page's view of the masked-feature table.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const source = fs.readFileSync(path.join(root, 'assets/officekit-platform-features.js'), 'utf8');
const buildAssets = fs.readFileSync(path.join(root, 'scripts/build-ui-assets.mjs'), 'utf8');
const plain = value => JSON.parse(JSON.stringify(value));

function load() {
  const context = { Array, Boolean, Error, Object, Set, String, RegExp };
  context.globalThis = context;
  vm.runInNewContext(source, context);
  return context.OfficeKitPlatformFeatures;
}

const good = [
  { id: 'dictation', label: 'Dictation', tool_ids: ['voice_transcription'] },
  { id: 'rapidocr', label: 'RapidOCR text recognition (Apple Vision is used instead)', tool_ids: [] },
];

test('a valid list is kept as is and its tool ids are collected', () => {
  const features = load();
  assert.deepEqual(plain(features.parseFeatures(good)), good);
  assert.deepEqual([...features.toolIds(features.parseFeatures(good))], ['voice_transcription']);
  assert.deepEqual(plain(features.parseFeatures([])), []);
  assert.deepEqual(plain(features.parseFeatures(undefined)), [], 'an older backend sends no list');
  assert.equal(features.NOTE, 'Needs Apple silicon');
});

test('a malformed list is refused whole', () => {
  const features = load();
  const bad = [
    'x', {}, null, [null], [{ id: 'Bad', label: 'x', tool_ids: [] }], [{ id: 'ok', label: '', tool_ids: [] }],
    [{ id: 'ok', label: 'x'.repeat(81), tool_ids: [] }], [{ id: 'ok', label: 'x', tool_ids: 'a' }],
    [{ id: 'ok', label: 'x', tool_ids: ['A b'] }], [{ id: 'ok', label: 'x', tool_ids: ['a', 'a'] }],
    [{ id: 'ok', label: 5, tool_ids: [] }],
    [{ id: 'ok', label: 'x', tool_ids: [] }, { id: 'ok', label: 'y', tool_ids: [] }],
    Array.from({ length: 21 }, (_, index) => ({ id: `f${index}`, label: 'x', tool_ids: [] })),
  ];
  for (const value of bad) assert.throws(() => features.parseFeatures(value), /Invalid unavailable features/, JSON.stringify(value));
});

test('only a record the backend marked is unavailable', () => {
  const features = load();
  assert.equal(features.isUnavailable({ id: 'speech_coach', unavailable: true }), true);
  assert.equal(features.isUnavailable({ id: 'speech_coach', unavailable: false }), false);
  assert.equal(features.isUnavailable({ id: 'speech_coach' }), false);
  assert.equal(features.isUnavailable({ unavailable: 'true' }), false);
  assert.equal(features.isUnavailable(null), false);
});

function extract(pattern, label) {
  const found = html.match(pattern)?.[0];
  assert.ok(found, `${label} exists in index.html`);
  return found;
}

test('search rows: a masked tool is not selectable, says why, and has no open arrow', () => {
  const renderResults = extract(/function renderSearchResults\(tools[^)]*\) \{[\s\S]*?\n        \}(?=\n\n        let toolGalleryView)/, 'renderSearchResults');
  const container = { className: '', innerHTML: '', querySelectorAll: () => [] };
  const context = {
    Object,
    document: { getElementById: () => container },
    officekitEscapeHtml: value => String(value ?? ''),
    officekitToolDestination: () => ({ tab: 'dictate' }),
  };
  const tool = id => ({ id, name: id, category: 'Audio', icon: 'fa-microphone', desc: id });
  vm.runInNewContext(renderResults, context);
  context.renderSearchResults([{ ...tool('speech_coach'), unavailable: true }, tool('pdf_merge')]);
  const [masked, normal] = container.innerHTML.split('data-tool-id="').slice(1);
  assert.match(masked, /^speech_coach"[^>]*aria-disabled="true"/);
  assert.match(masked, /role="listitem"/);
  assert.match(masked, /Needs Apple silicon/);
  assert.doesNotMatch(masked, /fa-chevron-right/);
  assert.match(normal, /^pdf_merge"[^>]*aria-disabled="false"/);
  assert.match(normal, /role="button"/);
  assert.doesNotMatch(normal, /Needs Apple silicon/);
});

test('release gates: a masked tool and the dictation tab are refused, everything else is unchanged', () => {
  const gates = [
    extract(/function officekitReleaseAllowsTool\(id\) \{[\s\S]*?\n        \}\n/, 'officekitReleaseAllowsTool'),
    extract(/function officekitReleaseAllowsTab\(tab\) \{[\s\S]*?\n        \}\n/, 'officekitReleaseAllowsTab'),
  ].join('\n');
  const features = load();
  const run = unavailable => {
    const list = features.parseFeatures(unavailable);
    const context = {
      Boolean, Object,
      officekitReleaseProfileState: 'ready',
      officekitReleaseProfile: { profile: 'development', tool_ids: [], unavailableFeatures: list, unavailableToolIds: features.toolIds(list) },
    };
    vm.runInNewContext(gates, context);
    return context;
  };
  const intel = run(good);
  assert.equal(intel.officekitReleaseAllowsTool('voice_transcription'), false);
  assert.equal(intel.officekitReleaseAllowsTool('pdf_merge'), true);
  assert.equal(intel.officekitReleaseAllowsTab('dictate'), false);
  assert.equal(intel.officekitReleaseAllowsTab('settings'), true);
  const silicon = run([]);
  assert.equal(silicon.officekitReleaseAllowsTool('voice_transcription'), true);
  assert.equal(silicon.officekitReleaseAllowsTab('dictate'), true);
});

test('Quick controls hides the whole Speech group when the shell reports no speech', () => {
  const script = fs.readFileSync(path.join(root, 'assets/quick-controls.js'), 'utf8');
  const panel = fs.readFileSync(path.join(root, 'quick-controls.html'), 'utf8');
  assert.match(panel, /<section class="quick-group" aria-labelledby="quick-speech-heading">/);
  assert.match(script, /speechGroup\.hidden = snapshot\.speechAvailable === false/);
  const lib = fs.readFileSync(path.join(root, 'src-tauri/src/lib.rs'), 'utf8');
  assert.match(lib, /speech_available: platform_features::speech_available\(\),/);
  assert.match(lib, /speech_available: bool,/);
});

test('a masked tile has no favourite star', () => {
  assert.match(html, /const favoriteControl = needsAppleSilicon \? '' : /);
});

test('the page loads the helper, ships it, and uses it at every place a tool can be opened', () => {
  assert.match(html, /<script src="\.\/assets\/officekit-platform-features\.js"><\/script>/);
  assert.match(buildAssets, /officekit-platform-features\.js/);
  // The release payload's list is validated and kept.
  assert.match(html, /OfficeKitPlatformFeatures\.parseFeatures\(data\.unavailable_features\)/);
  // A masked tool is refused by the one gate every open goes through, and its tab is closed.
  assert.match(html, /unavailableToolIds\.has\(id\)/);
  assert.match(html, /tab === 'dictate' && officekitReleaseProfile\.unavailableToolIds\.has\('voice_transcription'\)/);
  // Browsing drops them; search keeps them, labelled.
  assert.match(html, /officekitBrowsableTools = tools => tools\.filter\(tool => !tool\.search_only && !OfficeKitPlatformFeatures\.isUnavailable\(tool\)\)/);
  assert.match(html, /OfficeKitPlatformFeatures\.NOTE/);
});

test('Favorites does not show a tool this Mac cannot run (the starter list holds Dictation on a fresh Intel install)', () => {
  const favorites = html.slice(html.indexOf('loaded.state.favorites.map('), html.indexOf('loaded.state.favorites.map(') + 400);
  assert.match(favorites, /!OfficeKitPlatformFeatures\.isUnavailable\(tool\)/);
});
