// Settings › Screenshots › Capture bar moved its rows to assets/officekit-settings-row.js without changing what it
// renders. tests/fixtures/capture-bar-settings-parity.json was captured from the card before the move.
// The row markup is compared node for node: the builder writes `for` before `class` on the copy <label> and `class`
// before `id` on the <select>, so attributes are compared as sets per element; tags, nesting, attribute values and
// text must match byte for byte. Everything the script writes after a load (values, checked and disabled states,
// option lists, help text, hidden flags) must match exactly.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { CAPTURE_BAR_SCENARIOS, renderCaptureBar } from './helpers/capture-bar-render.mjs';

const fixture = JSON.parse(fs.readFileSync(new URL('./fixtures/capture-bar-settings-parity.json', import.meta.url), 'utf8'));
const read = path => fs.readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

const OPEN_TAG = /<([a-z][a-z0-9-]*)((?:\s+[a-z][a-z0-9-]*(?:="[^"]*")?)*)\s*>/g;
const ATTRIBUTE = /\s+([a-z][a-z0-9-]*)(?:="([^"]*)")?/g;

/** The markup with each opening tag's attributes in name order (a bare attribute is name only). */
function sortedAttributes(markup) {
  return markup.replace(OPEN_TAG, (whole, tag, list) => {
    const pairs = [...list.matchAll(ATTRIBUTE)].map(([, name, value]) => (value === undefined ? name : `${name}="${value}"`));
    assert.equal(new Set(pairs.map(pair => pair.split('=')[0])).size, pairs.length, `no repeated attribute in ${whole}`);
    return `<${tag}${pairs.sort().map(pair => ` ${pair}`).join('')}>`;
  });
}

test('the fixture covers every scenario', () => {
  assert.deepEqual(Object.keys(fixture).sort(), Object.keys(CAPTURE_BAR_SCENARIOS).sort());
});

for (const [name, scenario] of Object.entries(CAPTURE_BAR_SCENARIOS)) {
  test(`the Capture bar card renders the same nodes as before the shared row builder: ${name}`, async () => {
    const before = fixture[name];
    const after = await renderCaptureBar(scenario);
    assert.equal(sortedAttributes(after.rows), sortedAttributes(before.rows), 'card rows');
    assert.equal(sortedAttributes(after.trim), sortedAttributes(before.trim), 'Trim copied text row');
    assert.deepEqual(after.controls, before.controls);
    assert.deepEqual(after.help, before.help);
    assert.equal(after.detailsHidden, before.detailsHidden);
    assert.equal(after.sectionHidden, before.sectionHidden);
  });
}

test('the comparison still catches a changed attribute value, a missing attribute and changed text', () => {
  const markup = fixture['on, privacy saved, no pipelines'].rows;
  const changes = [
    markup.replace('aria-describedby="cb-maskNew-help"', 'aria-describedby="cb-maskNew-note"'),
    markup.replace(' data-cb-switch="maskNew"', ''),
    markup.replace('>Mask style<', '>Mask Style<'),
    markup.replace('<span class="ok-setup-copy"><strong id="cb-corner-label">', '<div class="ok-setup-copy"><strong id="cb-corner-label">'),
  ];
  for (const changed of changes) {
    assert.notEqual(changed, markup, 'the change applies');
    assert.notEqual(sortedAttributes(changed), sortedAttributes(markup));
  }
});

test('the card builds its rows with the shared builder instead of its own copies', () => {
  const script = read('assets/officekit-capture-bar.js');
  assert.match(script, /OfficeKitSettingsRow/);
  assert.doesNotMatch(script, /replace\(\/\[&<>"'\]\/g/, 'no escape function of its own');
  assert.doesNotMatch(script, /<div class="ok-gs-row|<div class="ok-gs-sub"|<span class="ok-setup-copy"|<label class="ok-setup-copy"|<select /, 'rows, sub-headings, copy and selects come from the builder');
});

test('the builder loads before the Capture bar card and both ship in the packaged UI', () => {
  const html = read('index.html');
  const at = name => html.indexOf(`<script src="./assets/${name}"></script>`);
  assert.ok(at('officekit-settings-row.js') > 0, 'index.html loads the builder');
  assert.ok(at('officekit-capture-bar.js') > at('officekit-settings-row.js'), 'the builder loads before the capture bar');
  const build = read('scripts/build-ui-assets.mjs');
  assert.match(build, /'officekit-settings-row\.js'/);
  assert.match(build, /'officekit-capture-bar\.js'/);
});
