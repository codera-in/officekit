// The working card's moving bar and ring keep going across a redraw. Storage draws the card again on every status
// poll while a check runs; without a delay tied to the work's elapsed time the bar started from the left each time
// (owner report, 2026-12-29).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('../ui/look/look.css', import.meta.url), 'utf8');
const work = readFileSync(new URL('../ui/look/work.js', import.meta.url), 'utf8');

test('the moving bar and the ring start at the elapsed time the card carries', () => {
  assert.match(css, /\.wk\.ind \.wk-bar i\{[^}]*animation:wk-move 1\.5s [^;}]* var\(--wk-at,0ms\) infinite/);
  assert.match(css, /\.wk\.ind \.r\{[^}]*animation:wk-turn 1\.1s linear var\(--wk-at,0ms\) infinite/);
});

test('with Reduce motion on, the pulse that replaces the bar keeps going across a redraw too', () => {
  // Only that block counts: a matching rule after it must not satisfy this (CodeRabbit on #129).
  const at = css.indexOf('@media (prefers-reduced-motion:reduce){.wk{');
  assert.ok(at >= 0, 'the working card has a Reduce motion block');
  let depth = 0, end = at;
  for (let i = css.indexOf('{', at); i < css.length; i++) { depth += css[i] === '{' ? 1 : css[i] === '}' ? -1 : 0; if (!depth) { end = i + 1; break; } }
  const reduced = css.slice(at, end);
  assert.ok(reduced.endsWith('}}') && !reduced.slice(1).includes('@media'), 'just the one block');
  assert.match(reduced,/\.wk\.ind \.wk-bar i[^{]*\{[^}]*animation:wk-pulse 2\.4s ease-in-out var\(--wk-at,0ms\) infinite/);
});

test('the card sets that time from when the work started, as a negative delay, on every draw', () => {
  assert.match(work, /if\(o\.since\) WK\.at\[o\.key\]=performance\.now\(\)-Math\.max\(0,Date\.now\(\)-o\.since\)/);
  assert.match(work, /style="--wk-at:\$\{-Math\.round\(ms\)\}ms;/);
});
