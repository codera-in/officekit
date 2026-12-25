import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const native = fs.readFileSync(path.join(root, 'src-tauri/src/workspace_native.rs'), 'utf8');
const page = fs.readFileSync(path.join(root, 'quick-controls.html'), 'utf8');

test('the transparent Quick controls window has no native shadow, so no black outline frames the card', () => {
  const window = native.match(/WebviewWindowBuilder::new\(\s*app,\s*"quick-controls"[\s\S]*?\.build\(\)\?/)?.[0] ?? '';
  assert.match(window, /\.transparent\(true\)/);
  assert.match(window, /\.shadow\(false\)/);
  assert.doesNotMatch(window, /\.shadow\(true\)/);
  // Nor one drawn behind the card: a hairline edge only (owner, 2026-12-21).
  assert.match(page, /#quick-controls \{/);
  assert.doesNotMatch(page, /#quick-controls \{[^}]*box-shadow: var\(--ok-shadow\)/);
});

test('the Quick controls window is granted no event-listen permission', () => {
  const capabilityDir = path.join(root, 'src-tauri/capabilities');
  const grants = fs.readdirSync(capabilityDir)
    .filter(name => name.endsWith('.json'))
    .map(name => JSON.parse(fs.readFileSync(path.join(capabilityDir, name), 'utf8')));
  const quickControls = grants.filter(grant => grant.windows?.includes('quick-controls'));
  assert.deepEqual(quickControls.flatMap(grant => grant.permissions), []);
});

test('quick-controls.js does not listen for desktops-changed and polls quick_controls_status while visible', () => {
  const script = fs.readFileSync(path.join(root, 'assets/quick-controls.js'), 'utf8');
  assert.doesNotMatch(script, /listen\(\s*['"]desktops-changed['"]/);
  assert.doesNotMatch(script, /\.event\.listen\(/);
  assert.match(script, /invoke\('quick_controls_status'\)/);
  assert.match(script, /setInterval\(/);
  assert.match(script, /2000/);
  assert.match(script, /visibilitychange/);
});

test('Quick controls fits a short screen: the panel is placed in the visible frame and the page scrolls its card', () => {
  const drawers = fs.readFileSync(path.join(root, 'src-tauri/macos-drawers.swift'), 'utf8');
  // The geometry itself is run in tests/macos-drawers-logic-tests.swift (quickControlsFrame).
  assert.match(drawers, /panel\.setFrame\(quickControlsFrame\(size: window\.frame\.size, screen: screen\.frame, visible: screen\.visibleFrame,/);
  // A shorter panel makes the page shorter (100vh); the card then scrolls instead of being cut.
  assert.match(page, /#quick-controls \{[^}]*max-height: calc\(100vh - 16px\); overflow-y: auto;/);
});
