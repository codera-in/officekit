import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const read = path => fs.readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const tokens = read('design/officekit-tokens.css');
const css = read('assets/officekit.input.css');

test('the preview canvas token is defined for light and dark, so the dark theme no longer falls back to light', () => {
  const light = tokens.slice(tokens.indexOf(':root {'), tokens.indexOf(':root[data-theme="dark"]'));
  const dark = tokens.slice(tokens.indexOf(':root[data-theme="dark"]'));
  // Redesign palette (2026-12-19): a neutral grey a step below the content, so a white screenshot still shows its edge.
  assert.match(light, /--ok-canvas: oklch\(94% \.004 270\);/);
  assert.match(dark, /--ok-canvas: oklch\(14% \.006 270\);/);
  assert.match(read('index.html'), /id="screenshot-canvas-stage"[^>]*bg-\[var\(--ok-canvas,#EEF3F6\)\]/);
});

test('the dark canvas gets a dot grid and the image a shadow', () => {
  assert.match(css, /\[data-theme="dark"\] \.ok-app #screenshot-canvas-stage \{[^}]*radial-gradient/);
  assert.match(css, /\[data-theme="dark"\] \.ok-app #screenshot-canvas \{ box-shadow:/);
});

test('the Save format menu opens upward, opaque, wide enough for its longest label', () => {
  const options = css.match(/\.ok-save-options \{([^}]*)\}/)?.[1] ?? '';
  assert.match(options, /bottom: calc\(100% \+ 8px\)/);
  assert.match(options, /min-width: 13rem/);
  assert.match(options, /background: var\(--ok-surface\)/);
  assert.match(css, /\.ok-app \.ok-save-options \{ background: var\(--ok-surface\)/);
  const caret = css.match(/\.ok-save-menu > summary \{([^}]*)\}/)?.[1] ?? '';
  assert.match(caret, /min-height: 40px/);
  assert.doesNotMatch(css, /#screenshot-export-format/, 'the old format select has no styles left');
});
