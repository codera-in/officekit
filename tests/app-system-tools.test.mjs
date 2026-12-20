import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { systemCodeSource } from '../scripts/build-app-ui.mjs';

// System (plan 2026-12-20-redesign-phase-d5-files-storage-privacy, D5-2): 1.0.190's system-tools, startup, security and
// System overview files run whole in the bundle; the build stops by name when one moves or answers differently.
const asset = f => fs.readFileSync(new URL(`../assets/${f}`, import.meta.url), 'utf8');
const named = f => new RegExp(`build-app-ui: the 1\\.0\\.190 system code in assets/${f.replace('.', '\\.')} could not be used`);
const FILES = ['officekit-system-tools.js', 'officekit-startup.js', 'officekit-security.js', 'officekit-system-overview.js'];

test('the four 1.0.190 system files are used whole', () => {
  for (const f of FILES) assert.equal(systemCodeSource(f, asset(f)), asset(f));
});

test('the build stops by name when a system file moves or answers differently', () => {
  assert.throws(() => systemCodeSource('officekit-system-tools.js', asset('officekit-system-tools.js').replace("return 'just now'", "return 'now'")), named('officekit-system-tools.js'));
  assert.throws(() => systemCodeSource('officekit-startup.js', asset('officekit-startup.js').replace('officekitStartupMaxItems = 500', 'officekitStartupMaxItems = 50')), named('officekit-startup.js'));
  assert.throws(() => systemCodeSource('officekit-security.js', asset('officekit-security.js').replace("sip:null", "sip:'sip'")), named('officekit-security.js'));
  assert.throws(() => systemCodeSource('officekit-system-overview.js', asset('officekit-system-overview.js').replace('DISK_FULL_PERCENT = 90', 'DISK_FULL_PERCENT = 99')), named('officekit-system-overview.js'));
  assert.throws(() => systemCodeSource('officekit-startup.js', 'function ('), named('officekit-startup.js'));
  assert.throws(() => systemCodeSource('officekit-unknown.js', ''), named('officekit-unknown.js'));
});
