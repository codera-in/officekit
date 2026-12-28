import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

// The install steps are a two-column grid (icon, text). The copy line "527 MB of 527 MB · 100%" is a <p> child of its step;
// without a column-2 rule it lands in the 18px icon column and wraps one word per line.
const css = fs.readFileSync(new URL('../ui/proto/parity-fix-app.css', import.meta.url), 'utf8');

test('the copy progress line sits in the text column of the install steps, not the 18px icon column', () => {
  assert.match(css, /\.ok-steps li>p\{grid-column:2;margin:0\}/);
});
