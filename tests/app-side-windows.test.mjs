import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { sideWindowCssSource } from '../scripts/build-app-ui.mjs';

// Side windows (plan 2026-12-20-redesign-phase-h-side-windows, H1): Quick controls, the Live Workspace, the meeting card
// and the reminder share one stylesheet, officekit-side.css: the prototype's colour tokens, fonts and primitives cut
// from ui/proto/base.css, then ui/side-windows.css. A moved block stops the build by name.
const read = file => fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
const base = read('ui/proto/base.css');
const side = read('ui/side-windows.css');
const named = /build-app-ui: the side-window stylesheet could not be built from ui\/proto\/base\.css/;

test('the side-window stylesheet carries the prototype tokens, fonts and primitives, then the side-window rules', () => {
  const css = sideWindowCssSource(base, side);
  for (const token of ['--accent:oklch(51% .22 277)', '--accent:oklch(64% .19 277)', '--glass:', '--ink-3:']) assert.ok(css.includes(token), token);
  assert.match(css, /@font-face\{font-family:'Instrument Sans'[^}]*url\(\.\/fonts\/instrument-sans-latin-wght-normal\.woff2\)/);
  // The dark tokens follow the window's data-theme, or the system when a window sets none (the Live Workspace).
  assert.match(css, /\[data-theme=dark\]\{/);
  assert.match(css, /@media \(prefers-color-scheme:dark\)\{:root:not\(\[data-theme\]\)\{[^}]*--card:oklch\(23% \.006 270\)/);
  for (const rule of ['svg.i{', '.btn{', '.btn.primary{', '.link{', '.sw{', '.sw::after{']) assert.ok(css.includes(`\n${rule}`), rule);
  assert.ok(css.endsWith(side));
  assert.doesNotMatch(css, /fontawesome|fa-solid|https?:\/\//);
});

test('the build stops by name when a token block or primitive moves', () => {
  assert.throws(() => sideWindowCssSource(base.replace(':root{', ':root {'), side), named);
  assert.throws(() => sideWindowCssSource(base.replace('[data-theme=dark]{', '[data-theme="dark"]{'), side), named);
  assert.throws(() => sideWindowCssSource(base.replace('\n.btn.primary{', '\n.btn.primary {'), side), named);
  assert.throws(() => sideWindowCssSource(base, ''), named);
});
