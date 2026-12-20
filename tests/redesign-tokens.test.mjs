import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { contrast, oklchRgb } from './helpers/oklch.mjs';

// The redesign's tokens (owner-approved prototype, 2026-12-19). Both themes define every token the shell uses,
// and the older names follow the new ones so screens not yet redesigned shift with them.
const css = readFileSync(new URL('../design/officekit-tokens.css', import.meta.url), 'utf8');
const block = selector => {
  const start = css.indexOf(`${selector} {`);
  assert.notEqual(start, -1, `${selector} block exists`);
  return css.slice(start, css.indexOf('\n}', start));
};
const light = block(':root');
const dark = block(':root[data-theme="dark"]');

const SHELL_TOKENS = ['--ok-page', '--ok-side', '--ok-bg', '--ok-card', '--ok-raised', '--ok-ink', '--ok-ink-2', '--ok-ink-3',
  '--ok-line', '--ok-line-2', '--ok-hover', '--ok-sel', '--ok-accent', '--ok-accent-ink', '--ok-accent-soft', '--ok-good',
  '--ok-warn', '--ok-bad'];

test('both themes define every shell token', () => {
  for (const name of SHELL_TOKENS) {
    assert.match(light, new RegExp(`${name}:`), `light ${name}`);
    assert.match(dark, new RegExp(`${name}:`), `dark ${name}`);
  }
});

test('accent is the OfficeKit indigo in light and dark', () => {
  assert.match(light, /--ok-accent: oklch\(51% \.22 277\);/);
  assert.match(dark, /--ok-accent: oklch\(64% \.19 277\);/);
});

test('older token names follow the new ones', () => {
  assert.match(light, /--ok-text: var\(--ok-ink\);/);
  assert.match(light, /--ok-muted: var\(--ok-ink-3\);/);
  assert.match(light, /--ok-success: var\(--ok-good\);/);
  assert.match(light, /--ok-error: var\(--ok-bad\);/);
  assert.match(light, /--ok-warning: /);
});

// Status words and the accent are text, so they keep 4.5:1 on every surface text sits on, in both themes.
test('text inks keep 4.5:1 on the page, sidebar, content and cards', () => {
  for (const [theme, blockText] of Object.entries({ light, dark })) {
    const own = name => new RegExp(`${name}: ([^;]+);`).exec(blockText)?.[1];
    const resolve = name => { const v = own(name) ?? new RegExp(`${name}: ([^;]+);`).exec(light)[1]; const alias = /^var\((--[\w-]+)\)$/.exec(v); return alias ? resolve(alias[1]) : v; };
    for (const surface of ['--ok-page', '--ok-side', '--ok-bg', '--ok-card']) {
      for (const ink of ['--ok-ink', '--ok-ink-2', '--ok-ink-3', '--ok-accent', '--ok-success', '--ok-warning', '--ok-error']) {
        const ratio = contrast(oklchRgb(resolve(ink)), oklchRgb(resolve(surface)));
        assert.ok(ratio >= 4.5, `${theme} ${ink} ${resolve(ink)} is ${ratio.toFixed(2)}:1 on ${surface}`);
      }
    }
  }
});

// Words on a filled accent, success or error button keep 4.5:1 too, in both themes (DESIGN_SYSTEM: the actual
// combinations, not just the swatches). daisyUI's .btn-primary uses its own primary and primary-content.
test('text on accent, success and error fills keeps 4.5:1', () => {
  for (const [theme, blockText] of Object.entries({ light, dark })) {
    const own = name => new RegExp(`${name}: ([^;]+);`).exec(blockText)?.[1];
    const resolve = name => { const v = own(name) ?? new RegExp(`${name}: ([^;]+);`).exec(light)[1]; const alias = /^var\((--[\w-]+)\)$/.exec(v); return alias ? resolve(alias[1]) : v; };
    const rgb = color => (color.startsWith('#') ? [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16)) : oklchRgb(color));
    for (const fill of ['--ok-accent', '--ok-success', '--ok-error']) {
      const ratio = contrast(rgb(resolve('--ok-on-accent')), rgb(resolve(fill)));
      assert.ok(ratio >= 4.5, `${theme} --ok-on-accent on ${fill} is ${ratio.toFixed(2)}:1`);
    }
  }
  const input = readFileSync(new URL('../assets/officekit.input.css', import.meta.url), 'utf8');
  for (const name of ['light', 'dark']) {
    const start = input.indexOf(`name: "${name}";`);
    const theme = input.slice(start, input.indexOf('}', start));
    const get = key => new RegExp(`${key}: ([^;]+);`).exec(theme)[1];
    const rgb = color => (color.startsWith('#') ? [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16)) : oklchRgb(color));
    for (const [fill, ink] of [['--color-primary', '--color-primary-content'], ['--color-accent', '--color-accent-content']]) {
      const ratio = contrast(rgb(get(ink)), rgb(get(fill)));
      assert.ok(ratio >= 4.5, `daisyUI ${name} ${ink} on ${fill} is ${ratio.toFixed(2)}:1`);
    }
  }
});

test('type uses the bundled redesign fonts, with system fallbacks', () => {
  assert.match(light, /--ok-font: "Instrument Sans Variable", -apple-system/);
  assert.match(light, /--ok-font-display: "Bricolage Grotesque Variable", "Instrument Sans Variable"/);
  assert.match(light, /--ok-font-mono: "Spline Sans Mono Variable", ui-monospace/);
});

test('the three fonts are bundled locally, never loaded from the network', () => {
  const input = readFileSync(new URL('../assets/officekit.input.css', import.meta.url), 'utf8');
  for (const file of ['instrument-sans-latin-wght-normal.woff2', 'bricolage-grotesque-latin-wght-normal.woff2', 'spline-sans-mono-latin-wght-normal.woff2']) {
    assert.match(input, new RegExp(`url\\('\\./fonts/${file}'\\)`), `${file} @font-face`);
  }
  const build = readFileSync(new URL('../scripts/build-ui-assets.mjs', import.meta.url), 'utf8');
  for (const pkg of ['instrument-sans', 'bricolage-grotesque', 'spline-sans-mono']) assert.match(build, new RegExp(`@fontsource-variable', '${pkg}'`));
  assert.doesNotMatch(input, /fonts\.googleapis|fonts\.gstatic/);
});
