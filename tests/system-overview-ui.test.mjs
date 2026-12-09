import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from './helpers/vm.mjs';
import { fileURLToPath } from 'node:url';

// Item 12 (approved mock system-overview, 2026-12-04): one System overview that loads on open.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const source = fs.readFileSync(path.join(root, 'assets/officekit-system-overview.js'), 'utf8');
const registry = fs.readFileSync(path.join(root, 'officekit/engines/engine_comms.py'), 'utf8');
const buildAssets = fs.readFileSync(path.join(root, 'scripts/build-ui-assets.mjs'), 'utf8');

function loadModel() {
  const context = { Math, Number, String, Array, Object, JSON, Error, Promise, RegExp };
  vm.runInNewContext(source, context);
  return context.OfficeKitSystemOverview;
}

const GIB = 1024 ** 3;
// Values built inside the vm context come from another realm; compare their plain JSON shape.
const plain = value => JSON.parse(JSON.stringify(value));
const info = {
  os_name: 'macOS', os_version: '15.5', architecture: 'arm64', model_name: 'MacBook Pro (16-inch, 2021)',
  logical_cpu_count: 10, physical_cpu_count: 10, memory_total_bytes: 32 * GIB, memory_total_gb: 32,
};
const metrics = {
  cpu_percent: 31.4, memory_percent: 85, load_average: [35.31, 20, 10], uptime_seconds: 3 * 86400 + 4 * 3600 + 59,
  memory: { total_bytes: 32 * GIB, used_bytes: Math.round(27.3 * GIB) }, memory_pressure: 'normal',
  swap: { used_bytes: Math.round(1.4 * GIB), total_bytes: 2 * GIB, percent: 70 },
  disk: { used_bytes: 451e9, total_bytes: 494e9 },
  cpu_topology: { model: 'Apple M1 Max', performance_cores: 8, efficiency_cores: 2 }, gpu: { core_count: 24 },
  battery: { percent: 84.4, power_source: 'ac', state: 'charged', cycle_count: 312, health_percent: 92 },
};

test('the four tiles read like the mock: CPU, "N of M GB" memory, free disk and battery', () => {
  const model = loadModel();
  const tiles = model.buildTiles(metrics, 38.4);
  assert.equal(tiles.cpu.value, '31%');
  assert.equal(tiles.cpu.detail, '38 °C · load 35.3');
  assert.equal(tiles.memory.value, '27.3');
  assert.equal(tiles.memory.unit, 'of 32 GB');
  assert.equal(tiles.memory.detail, 'Normal pressure · swap 1.4 GB');
  assert.equal(tiles.memory.tone, 'ok');
  assert.equal(tiles.disk.value, '43');
  assert.equal(tiles.disk.unit, 'GB free');
  assert.equal(tiles.disk.detail, '91% full');
  assert.equal(tiles.disk.tone, 'warn');
  assert.equal(tiles.battery.value, '84%');
  assert.equal(tiles.battery.detail, 'On power · health 92% · 312 cycles');
  // No temperature sensor: the detail shows load only.
  assert.equal(model.buildTiles(metrics, null).cpu.detail, 'load 35.3');
  assert.equal(model.buildTiles({ ...metrics, memory_pressure: 'critical' }).memory.tone, 'bad');
});

test('the battery tile is hidden without a battery', () => {
  const model = loadModel();
  assert.equal(model.buildTiles({ ...metrics, battery: null }).battery, null);
  assert.equal(model.buildTiles({ ...metrics, battery: { percent: null, state: 'unknown' } }).battery, null);
  assert.equal(model.buildTiles({ ...metrics, battery: { percent: 10, state: 'discharging', power_source: 'battery' } }).battery.tone, 'warn');
  assert.equal(model.buildTiles({ ...metrics, battery: { percent: 50, state: 'charging', power_source: 'ac' } }).battery.detail, 'Charging');
});

test('suggestion rules: disk over 90% links to Storage, an app over a quarter of memory is named, ticks come last', () => {
  const model = loadModel();
  const chrome = { name: 'Google Chrome', memory_bytes: Math.round(8.3 * GIB), process_count: 91 };
  const items = model.buildSuggestions({ info, metrics, topMemoryApp: chrome });
  assert.deepEqual(plain(items.map(item => [item.id, item.tone])), [
    ['disk', 'warn'], ['app-memory', 'warn'], ['dictation', 'ok'], ['compatibility', 'ok'],
  ]);
  assert.equal(items[0].title, 'Disk is 91% full');
  assert.deepEqual(plain({ ...items[0].link }), { label: 'Review in Storage', tool: 'storage_analyzer' });
  assert.equal(items[1].title, 'Google Chrome is using 8.3 GB of memory');
  assert.match(items[1].detail, /^91 processes\. /);
  assert.equal(items[2].detail, 'Apple M1 Max runs every speech model offline.');
  assert.equal(items[3].detail, 'macOS 15.5 · Apple silicon');

  // Exactly at the thresholds nothing is flagged.
  const calm = model.buildSuggestions({
    info,
    metrics: { ...metrics, disk: { used_bytes: 90, total_bytes: 100 } },
    topMemoryApp: { name: 'Mail', memory_bytes: 8 * GIB, process_count: 1 },
  });
  assert.deepEqual(plain(calm.map(item => item.tone)), ['ok', 'ok', 'ok', 'ok']);
  assert.equal(calm[0].title, 'Disk has room');
  assert.equal(calm[1].title, 'No app is using more than a quarter of memory');
  assert.equal(model.DISK_FULL_PERCENT, 90);
  assert.equal(model.APP_MEMORY_SHARE, 0.25);

  const older = model.buildSuggestions({ info: { ...info, os_version: '14.4' }, metrics: {} });
  assert.deepEqual(plain(older.map(item => [item.id, item.tone])), [['dictation', 'warn'], ['compatibility', 'ok']]);
  const intel = model.buildSuggestions({ info: { ...info, os_version: '13.6', architecture: 'x86_64' }, metrics: {} });
  assert.equal(intel.find(item => item.id === 'compatibility').tone, 'warn');
  assert.match(intel.find(item => item.id === 'compatibility').detail, /macOS 15 or later on an Intel Mac/);
  assert.equal(intel.find(item => item.id === 'dictation'), undefined, 'the Apple silicon dictation line never shows on Intel');
  const unknown = model.buildSuggestions({ info: { ...info, os_version: '15.5', architecture: 'riscv' }, metrics: {} });
  assert.match(unknown.find(item => item.id === 'compatibility').detail, /macOS 14 or later on Apple silicon/);
});

// Intel Mac support (approved 2026-12-09, docs/ui-research/2026-12-09-approved-intel-mac-support.md).
const intelInfo = { ...info, os_version: '15.5', architecture: 'x86_64' };
const maskedFeatures = [
  'Dictation', 'Meeting Notes', 'Speech Coach', 'Parakeet and Qwen3 speech models',
  'Power and temperature readings', 'RapidOCR text recognition (Apple Vision is used instead)',
].map((label, index) => ({ id: `feature_${index}`, label, tool_ids: [] }));

test('a supported Intel Mac is shown as supported, with the features that need Apple silicon listed', () => {
  const model = loadModel();
  const items = plain(model.buildSuggestions({ info: intelInfo, metrics: {}, unavailable: maskedFeatures }));
  assert.deepEqual(items.map(item => [item.id, item.tone]), [['compatibility', 'ok'], ['unavailable-features', 'note']]);
  assert.equal(items[0].title, 'OfficeKit runs on this Mac');
  assert.equal(items[0].detail, 'macOS 15.5 · Intel');
  assert.equal(items[1].title, '6 features need Apple silicon');
  assert.deepEqual(items[1].list, maskedFeatures.map(feature => feature.label));
  assert.equal(items[1].detail, 'Everything else works on this Mac.');
});

test('the Intel feature card counts one feature in the singular and is left out when nothing is masked', () => {
  const model = loadModel();
  const one = plain(model.buildSuggestions({ info: intelInfo, metrics: {}, unavailable: maskedFeatures.slice(0, 1) }));
  assert.equal(one.find(item => item.id === 'unavailable-features').title, '1 feature needs Apple silicon');
  const none = plain(model.buildSuggestions({ info: intelInfo, metrics: {}, unavailable: [] }));
  assert.deepEqual(none.map(item => item.id), ['compatibility']);
  const missing = plain(model.buildSuggestions({ info: intelInfo, metrics: {} }));
  assert.deepEqual(missing.map(item => item.id), ['compatibility']);
});

test('an Intel Mac below macOS 15 is warned, and still told what needs Apple silicon', () => {
  const model = loadModel();
  const items = plain(model.buildSuggestions({ info: { ...intelInfo, os_version: '14.6' }, metrics: {}, unavailable: maskedFeatures }));
  assert.deepEqual(items.map(item => [item.id, item.tone]), [['compatibility', 'warn'], ['unavailable-features', 'note']]);
  assert.equal(items[0].title, "This Mac is below OfficeKit's requirements");
  assert.equal(items[0].detail, 'OfficeKit needs macOS 15 or later on an Intel Mac.');
});

test('Apple silicon never shows the Intel feature card, even when a list is passed', () => {
  const model = loadModel();
  const items = plain(model.buildSuggestions({ info, metrics: {}, unavailable: maskedFeatures }));
  assert.equal(items.find(item => item.id === 'unavailable-features'), undefined);
});

test('the overview loads the release list and renders a feature list under its card', () => {
  assert.match(source, /getJson\('\/api\/release'\)/);
  assert.match(source, /item\.list/);
  assert.match(source, /unavailable: state\.release\?\.unavailable_features/);
  const css = fs.readFileSync(path.join(root, 'assets/officekit-system-overview.css'), 'utf8');
  assert.match(css, /\.ok-sysov-rec\[data-tone="note"\]/);
  assert.match(css, /\.ok-sysov-rec-list/);
});

test('This Mac lists model, chip, memory, storage, macOS and uptime, and nothing that identifies the owner', () => {
  const model = loadModel();
  const rows = model.thisMacRows(info, metrics);
  assert.deepEqual(plain(rows.map(row => [...row])), [
    ['Model', 'MacBook Pro (16-inch, 2021)'],
    ['Chip', 'Apple M1 Max · 10 CPU · 24 GPU cores'],
    ['Memory', '32 GB'],
    ['Storage', '494 GB · 43 GB free'],
    ['macOS', '15.5'],
    ['Up for', '3 days 4 h'],
  ]);
  assert.deepEqual(plain(model.thisMacRows({ ...info, model_name: null }, {}).map(row => row[0])), ['Chip', 'Memory', 'macOS']);
  assert.equal(model.formatUptime(59 * 60), '59 min');
  assert.equal(model.formatUptime(86400), '1 day 0 h');
  assert.equal(model.formatDisk(1.25e12), '1.3 TB');
  assert.equal(model.formatMemory(982 * 1024 ** 2), '982 MB');
});

test('Copy summary holds This Mac and the four tile values only', () => {
  const model = loadModel();
  const text = model.summaryText(model.thisMacRows(info, metrics), model.buildTiles(metrics, null));
  assert.equal(text, [
    'This Mac',
    'Model: MacBook Pro (16-inch, 2021)',
    'Chip: Apple M1 Max · 10 CPU · 24 GPU cores',
    'Memory: 32 GB',
    'Storage: 494 GB · 43 GB free',
    'macOS: 15.5',
    'Up for: 3 days 4 h',
    '',
    'CPU: 31% · load 35.3',
    'Memory: 27.3 of 32 GB · Normal pressure · swap 1.4 GB',
    'Disk: 43 GB free · 91% full',
    'Battery: 84% · On power · health 92% · 312 cycles',
  ].join('\n'));
  assert.doesNotMatch(model.summaryText(model.thisMacRows(info, metrics), model.buildTiles({ ...metrics, battery: null })), /Battery/);
});

test('suggested concurrent jobs moves into the info tip', () => {
  const model = loadModel();
  assert.match(model.aboutText({ optimal_workers: 6 }), /Suggested concurrent jobs: 6/);
  assert.doesNotMatch(model.aboutText(null), /concurrent/);
});

test('the page loads on open with one counted button and no Show, Load or Refresh controls', () => {
  const start = html.indexOf('<section id="tab-system"');
  const page = html.slice(start, html.indexOf('</section>\n\n', start));
  assert.ok(start > 0);
  const counted = [...page.matchAll(/<button\b([^>]*)>([^<]*)/g)]
    .filter(([, attributes]) => !/class="[^"]*\b(?:ok-text-link|ok-segment|ok-row-action)\b/.test(attributes) && !/role="tab"/.test(attributes))
    .map(([, , label]) => label.trim());
  assert.deepEqual(counted, ['Copy summary']);
  assert.doesNotMatch(page, /<details|Load summary|Refresh|Redacted system summary|data-on-demand/);
  for (const label of ["What's using your Mac", 'For this Mac', 'This Mac', 'Free up space', 'CPU', 'Memory', 'Energy']) assert.ok(page.includes(label.replace("'", "'")), label);
  assert.match(source, /addEventListener\('officekit:tab-shown', onShown\)/);
  assert.match(source, /document\.hidden/);
  assert.match(html, /<script src="\.\/assets\/officekit-system-overview\.js"><\/script>/);
  assert.match(buildAssets, /officekit-system-overview\.js', 'officekit-system-overview\.css'/);
});

test('System Information and CPU & Memory Overview stay in the catalogue and both open the System overview', () => {
  const destinations = html.match(/const OFFICEKIT_TOOL_DESTINATIONS = Object\.freeze\(\{[\s\S]*?\n        \}\);/)[0];
  for (const id of ['system_info', 'system_resources']) {
    assert.ok(registry.includes(`"id": "${id}"`), id);
    assert.ok(destinations.includes(`${id}: { tab: 'system' }`), id);
  }
});
