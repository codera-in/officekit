// Glass behind the whole main window (approved 2026-12-11, mocks main-window-glass*.html; DESIGN_SYSTEM.md
// "Main window glass"): the page script that asks the shell for it, the CSS that lets only the window background and
// the chrome show it, and the contrast of every ink that sits on it. The native drawing is in macos-glass.swift.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { oklchRgb } from './helpers/oklch.mjs';
import test from 'node:test';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = name => fs.readFileSync(path.join(root, name), 'utf8');
const require = createRequire(import.meta.url);
const windowGlass = require('../assets/officekit-window-glass.js');

const fakeRoot = (dataset = {}) => ({ dataset: { ...dataset } });

test('only clear, tinted and solid are levels; anything else keeps the opaque page', () => {
  for (const level of ['clear', 'tinted', 'solid']) assert.equal(windowGlass.levelFrom(level), level);
  for (const answer of ['none', 'Clear', '', null, undefined, 0, { level: 'clear' }]) assert.equal(windowGlass.levelFrom(answer), 'none');
});

test('the native window follows the page theme, light unless the page is dark', () => {
  assert.equal(windowGlass.pageTheme(fakeRoot({ theme: 'dark' })), 'dark');
  for (const theme of ['light', undefined, 'system', '']) assert.equal(windowGlass.pageTheme(fakeRoot({ theme })), 'light');
});

test('placing asks window_glass_place with the page theme and styles for the answer', async () => {
  const calls = [];
  const page = fakeRoot({ theme: 'dark' });
  const glass = windowGlass.create({ root: page, invoke: async (command, args) => { calls.push([command, args]); return 'clear'; } });
  assert.equal(await glass.place(true), 'clear');
  assert.equal(page.dataset.windowGlass, 'clear');
  assert.deepEqual(calls, [['window_glass_place', { theme: 'dark' }]]);
  await glass.place();
  assert.equal(calls.length, 1, 'the same theme is not sent again');
  page.dataset.theme = 'light';
  await glass.place();
  assert.deepEqual(calls[1], ['window_glass_place', { theme: 'light' }], 'a theme change asks again');
  await glass.refresh();
  assert.equal(calls.length, 3, 'a refresh after the Glass setting changes always asks');
});

test('no shell, a failed call or an unknown answer keeps the opaque page', async () => {
  const noShell = fakeRoot();
  assert.equal(await windowGlass.create({ root: noShell }).place(true), 'none');
  assert.equal(noShell.dataset.windowGlass, 'none');
  const failed = fakeRoot();
  await windowGlass.create({ root: failed, invoke: async () => { throw new Error('Only the main window has a glass background'); } }).place(true);
  assert.equal(failed.dataset.windowGlass, 'none');
  const odd = fakeRoot();
  await windowGlass.create({ root: odd, invoke: async () => 'frosted' }).place(true);
  assert.equal(odd.dataset.windowGlass, 'none');
});

test('when the theme changes while a call is out, the newer answer wins', async () => {
  const page = fakeRoot({ theme: 'light' });
  const pending = [];
  const glass = windowGlass.create({ root: page, invoke: () => new Promise(resolve => pending.push(resolve)) });
  const first = glass.place(true);
  page.dataset.theme = 'dark';
  const second = glass.place();
  pending[1]('tinted');
  await second;
  pending[0]('solid');
  await first;
  assert.equal(page.dataset.windowGlass, 'tinted');
});

test('the main window loads the script and the build ships it', () => {
  assert.match(read('index.html'), /<script src="\.\/assets\/officekit-window-glass\.js"><\/script>/);
  assert.match(read('scripts/build-ui-assets.mjs'), /'officekit-window-glass\.js'/);
});

// ---- CSS: what lets the glass through, and the inks on it --------------------------------------------------------

const css = read('assets/officekit.input.css');
const start = css.indexOf('/* Main window glass');
const block = css.slice(start);
const GLASS = ':root:is([data-window-glass="clear"], [data-window-glass="tinted"])';

function rule(selector) {
  const at = block.indexOf(`\n${selector} {`);
  assert.notEqual(at, -1, `missing rule ${selector}`);
  return block.slice(at + selector.length + 3, block.indexOf('}', at));
}

function value(body, name) {
  const match = new RegExp(`${name}:\\s*([^;]+);`).exec(body);
  assert.ok(match, `missing ${name}`);
  return match[1].trim();
}

const hex = color => [1, 3, 5].map(i => Number.parseInt(color.slice(i, i + 2), 16));
function rgba(color) {
  const match = /rgb\((\d+) (\d+) (\d+) \/ (\d+)%\)/.exec(color);
  assert.ok(match, `not an rgb() tint: ${color}`);
  return { rgb: match.slice(1, 4).map(Number), alpha: Number(match[4]) / 100 };
}
const channel = c => { const s = c / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
const luminance = ([r, g, b]) => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
const contrast = (a, b) => { const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };
const over = (top, alpha, back) => top.map((v, i) => alpha * v + (1 - alpha) * back[i]);

// The brightest light-glass and darkest-safe dark-glass surfaces the overlay tests use (macos-glass-logic.swift).
const swift = read('src-tauri/macos-glass-logic.swift');
const backdrop = name => hex(`#${new RegExp(`let ${name}[^=]*= 0x([0-9A-Fa-f]{6})`).exec(swift)[1]}`);
const BACKDROP = { light: backdrop('officeKitGlassLightBackdrop'), dark: backdrop('officeKitGlassDarkBackdrop') };

const tokens = read('design/officekit-tokens.css');
const tokenBlock = theme => tokens.slice(theme === 'dark' ? tokens.indexOf(':root[data-theme="dark"]') : 0);
// A dark token not set in the dark block inherits the light one; aliases (`var(--ok-ink)`) resolve in the same theme.
const token = (theme, name) => {
  const own = tokenBlock(theme);
  const raw = theme === 'dark' && !new RegExp(`${name}:`).test(own.slice(0, own.indexOf('\n}'))) ? value(tokenBlock('light'), name) : value(own, name);
  const alias = /^var\((--[\w-]+)\)$/.exec(raw);
  return alias ? token(theme, alias[1]) : raw;
};
const inkRgb = color => (color.startsWith('#') ? hex(color) : oklchRgb(color));

test('every ink on the window glass keeps 4.5:1 at both levels on the worst wallpaper', () => {
  const light = rule(':root[data-window-glass="clear"], :root[data-window-glass="tinted"]');
  const dark = rule(':root[data-theme="dark"]:is([data-window-glass="clear"], [data-window-glass="tinted"])');
  const tinted = { light: rule(':root[data-window-glass="tinted"]'), dark: rule(':root[data-theme="dark"][data-window-glass="tinted"]') };
  const sets = {
    light: { clear: value(light, '--ok-window'), tinted: value(tinted.light, '--ok-window'), glass: light,
      pane: { clear: value(light, '--ok-pane'), tinted: value(tinted.light, '--ok-pane') } },
    dark: { clear: value(dark, '--ok-window'), tinted: value(tinted.dark, '--ok-window'), glass: dark,
      pane: { clear: value(dark, '--ok-pane'), tinted: value(tinted.dark, '--ok-pane') } },
  };
  for (const theme of ['light', 'dark']) {
    const ink = name => (sets[theme].glass.includes(`${name}:`) ? value(sets[theme].glass, name) : token(theme, name));
    for (const level of ['clear', 'tinted']) {
      const tint = rgba(sets[theme][level]);
      const window = over(tint.rgb, tint.alpha, BACKDROP[theme]);
      // Text sits on the window glass and on a pane laid over it.
      const pane = rgba(sets[theme].pane[level]);
      const surfaces = { window, pane: over(pane.rgb, pane.alpha, window) };
      for (const [where, surface] of Object.entries(surfaces)) {
        for (const name of ['--ok-text', '--ok-ink-2', '--ok-ink-3', '--ok-muted', '--ok-accent', '--ok-success', '--ok-warning', '--ok-error']) {
          const ratio = contrast(inkRgb(ink(name)), surface);
          assert.ok(ratio >= 4.5, `${theme} ${level} ${name} ${ink(name)} is ${ratio.toFixed(2)}:1 on the ${where} glass`);
        }
      }
    }
  }
});

test('Tinted lets less of the wallpaper through than Clear', () => {
  const alpha = selector => rgba(value(rule(selector), '--ok-window')).alpha;
  assert.ok(alpha(':root[data-window-glass="tinted"]') > alpha(':root[data-window-glass="clear"], :root[data-window-glass="tinted"]'));
  assert.ok(alpha(':root[data-theme="dark"][data-window-glass="tinted"]') > alpha(':root[data-theme="dark"]:is([data-window-glass="clear"], [data-window-glass="tinted"])'));
});

test('Tinted panes let less of the wallpaper through than Clear panes', () => {
  const alpha = selector => rgba(value(rule(selector), '--ok-pane')).alpha;
  assert.ok(alpha(':root[data-window-glass="tinted"]') > alpha(':root[data-window-glass="clear"], :root[data-window-glass="tinted"]'));
  assert.ok(alpha(':root[data-theme="dark"][data-window-glass="tinted"]') > alpha(':root[data-theme="dark"]:is([data-window-glass="clear"], [data-window-glass="tinted"])'));
});

test('panels and cards are glass panes; inputs, menus and editors stay solid', () => {
  const base = rule(':root[data-window-glass="clear"], :root[data-window-glass="tinted"]');
  assert.equal(value(base, '--ok-surface'), 'var(--ok-pane)', 'panels are glass panes');
  for (const pane of ['.ok-glance__tile', '.ok-tools-groups > .ok-tools-section', '.ok-settings-card', '.ok-chip', '.ok-tools-view', '#global-search-trigger']) {
    assert.ok(block.includes(pane), `${pane} is styled as a pane`);
  }
  assert.match(block, /inset 0 1px 0 var\(--ok-pane-sheen\)/, 'panes have a light top rim');
  assert.match(block, /:is\(\[role="dialog"\], dialog, \.modal-box, \[role="menu"\][^{]*\{\s*--ok-surface: var\(--ok-surface-opaque\);/,
    'dialogs, popovers and menus stay fully solid');
  assert.equal(value(base, '--ok-surface-raised'), 'var(--ok-surface-opaque)', 'menus and dialogs are fully solid');
  assert.equal(value(base, '--ok-surface-glass'), 'var(--ok-surface-opaque)', 'inputs and drop zones are fully solid');
  assert.match(block, /select, textarea\) \{\s*--ok-surface: var\(--ok-surface-opaque\);/,
    'inputs filled with --ok-surface (dark theme, PDF editor) stay fully solid');
  assert.doesNotMatch(block, /--ok-bg\s*:/, 'editors, wells and canvases keep --ok-bg, which glass never changes');
  assert.match(rule(GLASS), /background: var\(--ok-window\) !important/);
  assert.match(rule(`${GLASS} .ok-app > header.ok-topbar`), /background: transparent/);
  assert.match(rule(`${GLASS} .ok-app .ok-toolbar`), /background: transparent/);
  assert.match(block, /:is\(\.ok-settings-card, \.ok-gallery-settings\) \{ background: var\(--ok-surface\); \}/, 'dark settings cards are solid on glass');
  assert.match(block, /\[class\*=" bg-slate-50\/"\][^{]*\{ background-color: var\(--ok-bg\) !important; \}/, 'half-see-through panels are solid on glass');
});

test('Solid and no glass are not styled at all, so they are today\'s page', () => {
  assert.doesNotMatch(block, /data-window-glass="(solid|none)"/);
});
