// The settings screens moved their row helpers to assets/officekit-settings-row.js without changing what they
// render. tests/fixtures/settings-row-parity.json was captured from the helpers before the move; the screens must
// still produce it byte for byte (General, Permissions, Launcher, Dictation, Windows) and node for node (Storage).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { GENERAL_SCENARIOS, STORAGE_SCENARIOS, renderGeneralPanes, renderStoragePane } from './helpers/settings-render.mjs';

const fixture = JSON.parse(fs.readFileSync(new URL('./fixtures/settings-row-parity.json', import.meta.url), 'utf8'));
const read = name => fs.readFileSync(new URL(`../assets/${name}`, import.meta.url), 'utf8');

for (const [name, scenario] of Object.entries(GENERAL_SCENARIOS)) {
  test(`General settings panes render exactly as before the shared row builder: ${name}`, async () => {
    const panes = await renderGeneralPanes(scenario);
    for (const [pane, markup] of Object.entries(fixture.general[name])) assert.equal(panes[pane], markup, `${pane} is unchanged`);
  });
}

for (const [name, scenario] of Object.entries(STORAGE_SCENARIOS)) {
  test(`Storage settings render the same nodes as before the shared row builder: ${name}`, async () => {
    assert.deepEqual(await renderStoragePane(scenario), fixture.storage[name]);
  });
}

test('the screens build their rows with the shared builder instead of their own copies', () => {
  const general = read('officekit-general-settings.js');
  const storage = read('officekit-storage-settings.js');
  const settings = read('officekit-settings.js');
  for (const [name, text] of [['general', general], ['storage', storage], ['settings', settings]]) {
    assert.match(text, /OfficeKitSettingsRow/, `${name} uses the builder`);
    assert.doesNotMatch(text, /replace\(\/\[&<>"'\]\/g/, `${name} has no escape function of its own`);
  }
  assert.doesNotMatch(general, /<div class="ok-gs-row|<div class="ok-gs-sub"|<input class="toggle"/, 'general builds rows only through the builder');
  assert.doesNotMatch(storage, /node\('div', '', 'ok-gs-row'\)|node\('h3', [^)]*'ok-gs-sub'\)/, 'storage builds rows only through the builder');
});

test('the builder loads before every screen that uses it and ships in the packaged UI', () => {
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const at = name => html.indexOf(`<script src="./assets/${name}"></script>`);
  assert.ok(at('officekit-settings-row.js') > 0, 'index.html loads the builder');
  for (const user of ['officekit-storage-settings.js', 'officekit-settings.js', 'officekit-general-settings.js']) {
    assert.ok(at('officekit-settings-row.js') < at(user), `the builder loads before ${user}`);
  }
  assert.match(fs.readFileSync(new URL('../scripts/build-ui-assets.mjs', import.meta.url), 'utf8'), /'officekit-settings-row\.js'/);
});
