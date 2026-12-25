import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { settingsCodeSource, settingsIndexSource } from '../scripts/build-app-ui.mjs';

// Settings (plan 2026-12-20-redesign-phase-f-settings): 1.0.190's setup, global desktop and agent helpers run whole in the
// bundle. Each is asked what 1.0.190 answered; a change stops the build by the file's name.
const read = f => fs.readFileSync(new URL(`../assets/${f}`, import.meta.url), 'utf8');
const [setup, desktop, agents] = ['officekit-setup.js', 'officekit-global-desktop.js', 'officekit-agents.js'].map(read);
const change = (s, a, b) => { assert.ok(s.includes(a), a); return s.replace(a, b); };
const named = f => new RegExp(`build-app-ui: the 1\\.0\\.190 settings code in assets/${f.replace('.', '\\.')} could not be used`);

test('the settings code answers as 1.0.190 did', () => {
  assert.deepEqual(Object.keys(settingsCodeSource(setup, desktop, agents)), ['setup', 'desktop', 'agents']);
});

test('the build stops by name when a settings file answers differently', () => {
  assert.throws(() => settingsCodeSource(change(setup, "id: 'parakeet_v3'", "id: 'parakeet_v4'"), desktop, agents), named('officekit-setup.js'));
  assert.throws(() => settingsCodeSource(setup, change(desktop, 'Keep between 50 and 5000 clips.', 'Keep 50 to 5000 clips.'), agents), named('officekit-global-desktop.js'));
  assert.throws(() => settingsCodeSource(setup, desktop, change(agents, "'dev', 'system'", "'dev', 'system', 'net'")), named('officekit-agents.js'));
  assert.throws(() => settingsCodeSource(setup, desktop, 'syntax error ('), named('officekit-agents.js'));
});

test('the settings list is parsed whole, and a broken list stops the build by name', () => {
  const list = read('officekit-settings-index.js'), data = JSON.parse(settingsIndexSource(list));
  assert.ok(data.settings.length >= 100 && data.settings.every(e => e.id && e.label && data.categories[e.category]));
  const named = /build-app-ui: the settings list in assets\/officekit-settings-index\.js could not be used/;
  assert.throws(() => settingsIndexSource(change(list, '"version": 1,', '"version": 1,,')), named);
  assert.throws(() => settingsIndexSource(change(list, '"ergonomics": "Ergonomics"', '"ergo": "Ergonomics"')), named);
});
