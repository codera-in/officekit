import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

// Start's readings from the real API, in the prototype's units (plan 2026-12-19-redesign-phase-b-start, Task B2).
const code = fs.readFileSync(new URL('../ui/data/system.js', import.meta.url), 'utf8');
const window = {};
vm.runInNewContext(code, { window });
// Plain copies: objects made inside the sandbox fail deepStrictEqual on their prototype alone.
const toReadings = (...args) => JSON.parse(JSON.stringify(window.OfficeKitSystem.toReadings(...args)));

const GIB = 1024 ** 3;
// The shape of SystemMetricsResponse (app.py:2305), SystemInfoResponse and ProcessListResponse.
const METRICS = {
  cpu_percent: 14.4, cpu_cores_percent: [20, 18.5, 9, 7], load_average: [2.1, 2.4, 2.6],
  memory: { total_bytes: 18 * GIB, used_bytes: 11.4 * GIB, app_bytes: 6.9 * GIB, wired_bytes: 2.6 * GIB, compressed_bytes: 1.9 * GIB, free_bytes: 6.6 * GIB },
  memory_pressure: 'normal', swap: { used_bytes: 0.4 * GIB, total_bytes: 2 * GIB, percent: 20 },
  download_bytes_per_second: 420_000, upload_bytes_per_second: 36_000,
  disk: { total_bytes: 494_400_000_000, used_bytes: 341_000_000_000 },
  battery: { percent: 82.4, power_source: 'battery', state: 'discharging', time_remaining_seconds: 312 * 60, cycle_count: 212, health_percent: 91 },
  sensors: [{ name: 'PMU tdie1', current_c: 47 }, { name: 'PMU tdie2', current_c: 49 }, { name: 'GPU MTR Temp', current_c: 44 }, { name: 'NAND CH0 temp', current_c: 39 }, { name: 'Battery 1', current_c: 31 }],
  gpu: { utilization_percent: 9.2, model: 'Apple M3 Pro' }, uptime_seconds: 273_120,
  cpu_topology: { model: 'Apple M3 Pro', performance_cores: 6, efficiency_cores: 6 },
  bluetooth: [{ name: 'AirPods Pro', percent: 64 }, { name: 'Magic Mouse', percent: 18 }],
};
const INFO = { os_version: '26.2', model_name: 'MacBook Pro', memory_total_gb: 18 };
const PROCESSES = { applications: [
  { name: 'Xcode', pid: 501, memory_bytes: 1.88 * GIB }, { name: 'Safari', pid: 502, memory_bytes: 2.41 * GIB },
  { name: 'Slack', pid: 503, memory_bytes: 0.92 * GIB }, { name: 'Figma', pid: 504, memory_bytes: 0.81 * GIB }, { name: 'Mail', pid: 505, memory_bytes: 0.38 * GIB },
] };

test('a full macOS sample maps to the prototype\'s units', () => {
  const r = toReadings(METRICS, INFO, PROCESSES);
  assert.equal(r.cpu, 14.4);
  assert.deepEqual(r.cores, [20, 18.5, 9, 7]);
  assert.deepEqual(r.load, [2.1, 2.4, 2.6]);
  assert.deepEqual([r.memUsed, r.memTot, r.app, r.wired, r.comp, r.swap], [11.4, 18, 6.9, 2.6, 1.9, 0.4]);
  assert.equal(r.pressure, 'Normal');
  assert.deepEqual([r.down, r.up], [420, 36]);
  assert.deepEqual(r.disk, { tot: 494.4, free: 153.4 });
  assert.deepEqual([r.batt, r.battMin, r.battHealth, r.cycles, r.onBattery], [82, 312, 91, 212, true]);
  assert.deepEqual(r.temp, { cpu: 48, gpu: 44, ssd: 39, batt: 31 });
  assert.equal(r.gpu, 9.2);
  assert.equal(r.uptime, 273_120);
  assert.deepEqual(r.bt, [['AirPods Pro', 64, []], ['Magic Mouse', 18, []]]);
  assert.deepEqual([r.model, r.chip, r.memGB, r.os], ['MacBook Pro', 'Apple M3 Pro', 18, '26.2']);
});

test('every connected device is kept: a device without a battery reads null, AirPods keep their left, right and case', () => {
  const r = toReadings({ ...METRICS, bluetooth: [
    { name: 'Cyd k8pro', kind: 'Keyboard', percent: null, left: null, right: null, case: null },
    { name: 'AirPods Pro', kind: 'Headphones', percent: null, left: 100, right: 90, case: 55 },
  ] }, INFO, PROCESSES);
  assert.deepEqual(r.bt, [['Cyd k8pro', null, []], ['AirPods Pro', null, [['Left', 100], ['Right', 90], ['Case', 55]]]]);
});

test('apps come largest first, in GB, with their pid and the prototype\'s colors', () => {
  const r = toReadings(METRICS, INFO, PROCESSES);
  assert.deepEqual(r.procs.map(p => [p[0], p[1], p[3]]), [['Safari', 2.41, 502], ['Xcode', 1.88, 501], ['Slack', 0.92, 503], ['Figma', 0.81, 504], ['Mail', 0.38, 505]]);
  const PALETTE = ['oklch(62% .15 240)', 'oklch(60% .15 250)', 'oklch(52% .18 320)', 'oklch(58% .2 20)'];
  for (const p of r.procs) assert.ok(PALETTE.includes(p[2]), p[2]);
});

test('a desktop Mac, no Bluetooth devices and no sensors leave those readings empty', () => {
  const r = toReadings({ ...METRICS, battery: null, bluetooth: null, sensors: null }, INFO, PROCESSES);
  assert.deepEqual([r.batt, r.battMin, r.battHealth, r.cycles, r.onBattery], [null, null, null, null, null]);
  assert.deepEqual(r.bt, []);
  assert.deepEqual(r.temp, { cpu: null, gpu: null, ssd: null, batt: null });
});

test('native sensors replace the API\'s when the shell answers', () => {
  const r = toReadings(METRICS, INFO, PROCESSES, [{ name: 'CPU die', current_c: 61.6 }]);
  assert.deepEqual(r.temp, { cpu: 62, gpu: null, ssd: null, batt: null });
});

test('nothing at all, or values out of range, give empty readings instead of numbers', () => {
  const empty = toReadings(null, null, null);
  for (const k of ['cpu', 'memUsed', 'memTot', 'down', 'up', 'batt', 'gpu', 'uptime', 'model', 'chip', 'pressure', 'swap']) assert.equal(empty[k], null, k);
  assert.deepEqual([empty.cores, empty.load, empty.procs, empty.bt], [[], [], [], []]);
  assert.equal(empty.disk, null);
  const odd = toReadings({ cpu_percent: NaN, download_bytes_per_second: -5, battery: { percent: 140 }, disk: { total_bytes: 0, used_bytes: 1 }, uptime_seconds: -1 }, { model_name: 7 }, { applications: [{ name: '', pid: 1, memory_bytes: 5 }] });
  assert.deepEqual([odd.cpu, odd.down, odd.batt, odd.disk, odd.uptime, odd.model], [null, null, null, null, null, null]);
  assert.deepEqual(odd.procs, []);
});

test('the disk keeps its own name', () => {
  assert.equal(toReadings({ ...METRICS, volume_label: 'Macintosh HD' }, INFO, PROCESSES).volume, 'Macintosh HD');
  assert.equal(toReadings(METRICS, INFO, PROCESSES).volume, null);
});

// /api/storage-scans/latest (StorageStatus, engine_storage_cleaner.py:614): the split exists only after a check.
const toStorage = (...args) => JSON.parse(JSON.stringify(window.OfficeKitSystem.toStorage(...args)));
test('a finished storage check gives the split and what can be freed; anything else gives nothing', () => {
  const ready = { state: 'ready', report: {
    categories: [
      { id: 'system', sizeBytes: 38_200_000_000 }, { id: 'applications', sizeBytes: 61_500_000_000 },
      { id: 'documents', sizeBytes: 100_000_000_000 }, { id: 'media', sizeBytes: 42_700_000_000 },
      { id: 'developer', sizeBytes: 50_000_000_000 }, { id: 'caches', sizeBytes: 9_600_000_000 }, { id: 'other', sizeBytes: 40_000_000_000 },
      { id: 'available', sizeBytes: 153_400_000_000 },
    ],
    candidates: [{ sizeBytes: 12_000_000_000, eligible: true }, { sizeBytes: 8_000_000_000, eligible: true }, { sizeBytes: 5_000_000_000, eligible: false }],
  } };
  assert.deepEqual(toStorage(ready), { sys: 38.2, apps: 61.5, docs: 142.7, other: 99.6, freeable: 20 });
  assert.equal(toStorage({ state: 'running', report: null }), null);
  assert.equal(toStorage(null), null);
  assert.equal(toStorage({ state: 'ready', report: { categories: 'x', candidates: [] } }), null);
});

test('the battery\'s own readings come through for its panel', () => {
  const battery = { ...METRICS.battery, designed_capacity_mah: 6249, full_charge_capacity_mah: 5687, temperature_c: 30.4, power_w: 6.8, voltage_v: 12.41, current_a: -0.548 };
  assert.deepEqual(toReadings({ ...METRICS, battery }, INFO, PROCESSES).battDetail, { design: 6249, max: 5687, temp: 30.4, watts: 6.8, volts: 12.41, mA: -548 });
  assert.deepEqual(toReadings(METRICS, INFO, PROCESSES).battDetail, { design: null, max: null, temp: null, watts: null, volts: null, mA: null });
});

// system_hardware_metrics (src-tauri/src/system_hardware.rs): thermal state and fans, when the shell answers.
const toHardware = (...args) => JSON.parse(JSON.stringify(window.OfficeKitSystem.toHardware(...args)));
test('thermal state and fans read as the old window showed them; nothing known gives nulls', () => {
  assert.deepEqual(toHardware({ thermal_state: 'fair', fans: [{ name: 'Left fan', rpm: 1850 }, { name: 'Right fan', rpm: 1920.4 }] }), { thermal: 'Fair', fans: 'Left fan 1,850 RPM · Right fan 1,920 RPM' });
  assert.deepEqual(toHardware({ thermal_state: 'nominal', fans: [{ name: 'Fan', rpm: 0 }] }), { thermal: 'Normal', fans: 'Off' });
  assert.deepEqual(toHardware({ thermal_state: 'nominal', fans: [] }), { thermal: 'Normal', fans: null });
  assert.deepEqual(toHardware(null), { thermal: null, fans: null });
  assert.deepEqual(toHardware({ thermal_state: 'melting', fans: 'x' }), { thermal: null, fans: null });
});

// Owner ruling 2: the API ranks apps by energy but gives no energy number, so the panel lists names only.
const toEnergy = (...args) => JSON.parse(JSON.stringify(window.OfficeKitSystem.toEnergy(...args)));
test('the apps using the most energy keep the API\'s order, three at most, with their color', () => {
  const e = toEnergy(PROCESSES);
  assert.deepEqual(e.map(x => x[0]), ['Xcode', 'Safari', 'Slack']);
  assert.equal(new Set(e.map(x => x[1])).size, 3);
  assert.deepEqual(toEnergy(null), []);
});

test('the four apps shown never share a color', () => {
  // These four names collided on three colors with the first, name-hash rule (seen on this Mac, 2026-12-19).
  const apps = { applications: ['Dia', 'T3 Code (Beta)', 'Playwright', 'Raycast', 'Mail', 'Notes'].map((name, i) => ({ name, pid: 900 + i, memory_bytes: (6 - i) * GIB })) };
  assert.equal(new Set(toReadings(METRICS, INFO, apps).procs.slice(0, 4).map(p => p[2])).size, 4);
});

// Final review (Phase B): charging time, power sign, and apps macOS won't let OfficeKit quit.
test('while charging, the time macOS gives is time to full, not time left', () => {
  const charging = toReadings({ ...METRICS, battery: { ...METRICS.battery, power_source: 'ac', state: 'charging', time_remaining_seconds: 83 * 60 } }, INFO, PROCESSES);
  assert.deepEqual([charging.charging, charging.battMin, charging.onBattery], [true, 83, false]);
  assert.equal(toReadings(METRICS, INFO, PROCESSES).charging, false);
  assert.equal(toReadings({ ...METRICS, battery: null }, INFO, PROCESSES).charging, null);
});

test('power drawn on battery reads as a positive number of watts', () => {
  const r = toReadings({ ...METRICS, battery: { ...METRICS.battery, power_w: -6.8, current_a: -0.548 } }, INFO, PROCESSES);
  assert.equal(r.battDetail.watts, 6.8);
});

test('each app says whether it can be quit; only is_killable true allows it', () => {
  const apps = { applications: [{ name: 'Finder', pid: 1, memory_bytes: 2 * GIB, is_killable: false }, { name: 'Notes', pid: 2, memory_bytes: GIB, is_killable: true }, { name: 'Odd', pid: 3, memory_bytes: 0.5 * GIB }] };
  assert.deepEqual(toReadings(METRICS, INFO, apps).procs.map(p => [p[0], p[4]]), [['Finder', false], ['Notes', true], ['Odd', false]]);
});
