import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { contrast, oklchRgb } from './helpers/oklch.mjs';
import { wireSteps } from '../scripts/build-app-ui.mjs';

// Glass behind the whole main window (DESIGN_SYSTEM.md "Main window glass"; the old page's tests were
// legacy/tests/main-window-glass.mjs). The window asks the shell for it (ui/wire/glass.js, `window_glass_place` with
// the page's theme), the shell answers the level it drew, and <html data-window-glass> carries that answer: "clear"
// and "tinted" are styled (ui/app-window.css), "solid" and "none" are the opaque page. The wire code is run here as it
// is written, on a stand-in page with a shell the test answers for.
const read = f => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const tick = () => new Promise(setImmediate);

function start({ shell, theme = 'light', view = 'start', sset = 'general' } = {}) {
  const calls = [], heard = { focus: [], media: [], theme: [] }, drawn = [];
  const root = { dataset: { theme } };
  const page = {
    OfficeKitData: { source: 'real' }, Promise, Object,
    document: { documentElement: root },
    st: { view, sset }, renderSettings: sec => drawn.push(sec),
    MutationObserver: class { constructor(fn) { this.fn = fn; } observe(el, how) { assert.equal(el, root); assert.deepEqual(JSON.parse(JSON.stringify(how)), { attributes: true, attributeFilter: ['data-theme'] }); heard.theme.push(this.fn); } },
    matchMedia: query => ({ matches: false, addEventListener: (type, fn) => { assert.equal(query, '(prefers-reduced-transparency: reduce)'); assert.equal(type, 'change'); heard.media.push(fn); } }),
    addEventListener: (type, fn) => { if (type === 'focus') heard.focus.push(fn); },
  };
  page.window = page;
  if (shell) page.__TAURI__ = { core: { invoke: (command, args) => { calls.push([command, JSON.parse(JSON.stringify(args))]); return shell(command, args, calls.length); } } };
  vm.createContext(page);
  vm.runInContext(`${wireSteps('glass.js', read('ui/wire/glass.js')).source}\nwindow.glass=OfficeKitWindowGlass;`, page);
  return { page, root, calls, heard, drawn, glass: page.glass, setTheme: async t => { root.dataset.theme = t; heard.theme.forEach(fn => fn()); await tick(); } };
}

test('at start the window asks window_glass_place once, with the page theme, and carries the answer', async () => {
  for (const [theme, sent] of [['dark', 'dark'], ['light', 'light'], [undefined, 'light'], ['system', 'light']]) {
    const app = start({ shell: async () => 'clear', theme });
    assert.deepEqual(app.calls, [], 'not before the rest of the start-up has set the theme');
    await tick();
    assert.deepEqual(app.calls, [['window_glass_place', { theme: sent }]]);
    assert.equal(app.root.dataset.windowGlass, 'clear');
  }
  // The theme the rest of the start-up sets after this step is the one that is sent, once.
  const late = start({ shell: async () => 'tinted', theme: 'light' });
  late.root.dataset.theme = 'dark'; late.heard.theme.forEach(fn => fn());
  await tick();
  assert.deepEqual(late.calls, [['window_glass_place', { theme: 'dark' }]]);
  assert.equal(late.root.dataset.windowGlass, 'tinted');
});

test('only clear, tinted and solid are levels: no shell, a refusal or an unknown answer leaves the opaque page', async () => {
  for (const level of ['clear', 'tinted', 'solid']) { const app = start({ shell: async () => level }); await tick(); assert.equal(app.root.dataset.windowGlass, level); }
  for (const answer of ['none', 'Clear', 'frosted', '', null, undefined, 0, { level: 'clear' }]) {
    const app = start({ shell: async () => answer }); await tick();
    assert.equal(app.root.dataset.windowGlass, 'none', JSON.stringify(answer));
  }
  const refused = start({ shell: async () => { throw new Error('Only the main window has a glass background'); } }); await tick();
  assert.equal(refused.root.dataset.windowGlass, 'none');
  const thrown = start({ shell: () => { throw new Error('no bridge'); } }); await tick();
  assert.equal(thrown.root.dataset.windowGlass, 'none');
  const browser = start(); await tick();
  assert.equal(browser.root.dataset.windowGlass, 'none');
  assert.equal(await browser.glass.refresh(), 'none');
  // A window that had glass and is then refused goes back to opaque.
  let answer = 'clear';
  const lost = start({ shell: async () => { if (answer === 'throw') throw new Error('Glass is unavailable'); return answer; } }); await tick();
  assert.equal(lost.root.dataset.windowGlass, 'clear');
  answer = 'throw'; await lost.glass.refresh();
  assert.equal(lost.root.dataset.windowGlass, 'none');
});

test('a theme change asks again, the same theme does not, and a refresh always asks', async () => {
  const app = start({ shell: async (c, a, n) => ['clear', 'tinted', 'solid', 'clear', 'tinted'][n - 1] }); await tick();
  await app.setTheme('light');
  assert.equal(app.calls.length, 1, 'the same theme is not sent again');
  await app.setTheme('dark');
  assert.deepEqual(app.calls[1], ['window_glass_place', { theme: 'dark' }]);
  assert.equal(app.root.dataset.windowGlass, 'tinted');
  // The shell calls this after the Glass setting changes (src-tauri/src/native_glass.rs apply_level).
  assert.equal(typeof app.page.officekitNativeGlass.refresh, 'function');
  assert.equal(await app.page.officekitNativeGlass.refresh(), 'solid');
  assert.equal(app.calls.length, 3);
  assert.equal(app.root.dataset.windowGlass, 'solid');
  // Reduce Transparency changing, and the window coming to the front, ask again too.
  assert.equal(app.heard.media.length, 1); assert.equal(app.heard.focus.length, 1);
  app.heard.media[0](); await tick();
  assert.equal(app.calls.length, 4); assert.equal(app.root.dataset.windowGlass, 'clear');
  app.heard.focus[0](); await tick();
  assert.equal(app.calls.length, 5); assert.equal(app.root.dataset.windowGlass, 'tinted');
});

test('when the theme changes while a call is out, the newer answer wins', async () => {
  const pending = [];
  const app = start({ shell: () => new Promise(resolve => pending.push(resolve)), theme: 'light' }); await tick();
  await app.setTheme('dark');
  assert.equal(pending.length, 2);
  pending[1]('tinted'); await tick();
  pending[0]('solid'); await tick();
  assert.equal(app.root.dataset.windowGlass, 'tinted');
});

test('the Glass row says what is applied, and is drawn again when that changes while General is open', async () => {
  let answer = 'clear';
  const app = start({ shell: async () => answer, view: 'settings', sset: 'general' }); await tick();
  assert.deepEqual(app.drawn, ['general'], 'the first answer is drawn');
  assert.equal(app.glass.applied(), 'clear');
  for (const saved of ['clear', 'tinted', 'solid']) assert.equal(app.glass.note(saved), '', `glass is on: nothing to add at ${saved}`);
  await app.glass.refresh();
  assert.deepEqual(app.drawn, ['general'], 'the same answer draws nothing');
  // macOS set to reduce transparency: the shell answers Solid whatever is saved.
  answer = 'solid'; await app.glass.refresh();
  assert.deepEqual(app.drawn, ['general', 'general']);
  assert.match(app.glass.note('clear'), /^ <span class="ps-warn">macOS is set to reduce transparency, so this window is solid now\.<\/span>$/);
  assert.equal(app.glass.note('tinted'), app.glass.note('clear'));
  assert.equal(app.glass.note('solid'), '', 'Solid was asked for and Solid is shown');
  // The shell refused, or there is none: the window stays opaque and the row says so.
  answer = 'none'; await app.glass.refresh();
  assert.match(app.glass.note('clear'), /^ <span class="ps-warn">This window could not be made see-through, so it stays solid\.<\/span>$/);
  assert.equal(app.glass.note('solid'), '');
  assert.equal(app.glass.note(undefined), '');
  // Another page, or another Settings category, is not redrawn.
  const away = start({ shell: async () => 'clear', view: 'tools' }); await tick();
  const other = start({ shell: async () => 'clear', view: 'settings', sset: 'storage' }); await tick();
  assert.deepEqual([away.drawn, other.drawn], [[], []]);
});

test('Settings uses it: the row adds the note, and a saved change asks the shell again at once', () => {
  const settings = read('ui/wire/settings.js');
  assert.match(settings, /if\(k==='glass'\)\{ const g=GLASS\.indexOf\(SR\.saved&&SR\.saved\.glass\); return g<0\?'':srow0\(\['glass',l,r\[2\]\+OfficeKitWindowGlass\.note\(GLASS\[g\]\),g\]\); \}/);
  assert.match(settings, /if\(saved&&typeof saved==='object'\)\{ SR\.saved=saved; say\(sec,''\); await OfficeKitWindowGlass\.refresh\(\); \} else say\(sec,'Glass could not be changed\. Try again\.',true\); redraw\(sec\); return; \}/);
  assert.match(read('ui/proto/parity-settings.js'), /\['glass','Glass','How see-through this window and the small windows that float over your apps are\. If macOS is set to reduce transparency, they stay solid\.',0\]/);
});

test('the wiring is one guarded step, built into the bundle before Settings', () => {
  const { steps, source } = wireSteps('glass.js', read('ui/wire/glass.js'));
  assert.equal(steps, 1);
  assert.match(source, /catch\(e\)\{ OfficeKitWiring\.fail\("ui\/wire\/glass\.js",e\); \}/);
  assert.match(read('scripts/build-app-ui.mjs'), /'audio\.js', 'dictation\.js', 'glass\.js', 'settings\.js'/);
  const bundle = read('dist-ui/assets/officekit-app.js');
  assert.equal(bundle.split("invoke('window_glass_place'").length - 1, 1);
  assert.ok(bundle.indexOf("invoke('window_glass_place'") < bundle.indexOf("const THEME_KEY='officekit.theme'"));
  // The old page's script is not what runs: the window loads the bundle only.
  assert.doesNotMatch(read('index.html'), /officekit-window-glass\.js/);
});

// ---- CSS: what lets the glass through, and the inks on it --------------------------------------------------------

const css = read('ui/app-window.css'), block = css.slice(css.indexOf('/* Main window glass'));
const GLASS = ':root:is([data-window-glass="clear"],[data-window-glass="tinted"])';
const rule = selector => { const at = block.indexOf(`\n${selector}{`); assert.notEqual(at, -1, `missing rule ${selector}`); return block.slice(at + selector.length + 2, block.indexOf('}', at)); };
const value = (body, name) => { const m = new RegExp(`(?:^|;|\\s)${name}:\\s*([^;]+)`).exec(body); assert.ok(m, `missing ${name}`); return m[1].trim(); };
const has = (body, name) => new RegExp(`(?:^|;|\\s)${name}:`).test(body);
const hex = c => [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16));
const rgb = c => (c.startsWith('#') ? hex(c) : oklchRgb(c));
const over = (top, alpha, back) => top.map((v, i) => alpha * v + (1 - alpha) * back[i]);
const mix = (body, name, token) => { const m = new RegExp(`^color-mix\\(in srgb,var\\(--${token}\\) (\\d+)%,transparent\\)$`).exec(value(body, name)); assert.ok(m, `${name} is the page's own --${token}, part see-through: ${value(body, name)}`); return m[1] / 100; };
const base = read('ui/proto/base.css');
const tokens = { light: base.slice(base.indexOf(':root{'), base.indexOf('[data-theme=dark]{')), dark: base.slice(base.indexOf('[data-theme=dark]{'), base.indexOf('*{box-sizing')) };
const swift = read('src-tauri/macos-glass-logic.swift');
const backdrop = name => hex(`#${new RegExp(`let ${name}[^=]*= 0x([0-9A-Fa-f]{6})`).exec(swift)[1]}`);
// The worst the material can be behind each theme (the overlays' tests use the same two).
const BACKDROP = { light: backdrop('officeKitGlassLightBackdrop'), dark: backdrop('officeKitGlassDarkBackdrop') };
const RULES = {
  light: { base: rule(GLASS), tinted: rule(':root[data-window-glass="tinted"]') },
  dark: { base: rule(`[data-theme=dark]:is([data-window-glass="clear"],[data-window-glass="tinted"])`), tinted: rule('[data-theme=dark][data-window-glass="tinted"]') },
};
// What a level lets through, per theme: the window tint and the pane tint.
const alpha = (theme, level, name, token) => {
  const own = RULES[theme][level === 'tinted' ? 'tinted' : 'base'];
  if (has(own, name)) return mix(own, name, token);
  return mix(level === 'tinted' ? RULES.light.tinted : RULES.light.base, name, token); // dark inherits what it does not set
};

test('the tints are the documented ones: the page colour at 40% (Clear) and 80% (Tinted, 82% dark), panes at 62% and 80%', () => {
  assert.deepEqual(['clear', 'tinted'].map(l => alpha('light', l, '--window', 'bg')), [0.4, 0.8]);
  assert.deepEqual(['clear', 'tinted'].map(l => alpha('dark', l, '--window', 'bg')), [0.4, 0.82]);
  for (const theme of ['light', 'dark']) assert.deepEqual(['clear', 'tinted'].map(l => alpha(theme, l, '--pane', 'raised')), [0.62, 0.8], theme);
});

test('every ink on the window glass keeps 4.5:1 at both levels on the worst wallpaper, on the window and on a pane', () => {
  for (const theme of ['light', 'dark']) {
    const ink = name => (has(RULES[theme].base, `--${name}`) ? value(RULES[theme].base, `--${name}`) : value(tokens[theme], `--${name}`));
    for (const level of ['clear', 'tinted']) {
      const window = over(hex(value(tokens[theme], '--bg').replace(/^#fff$/, '#ffffff')), alpha(theme, level, '--window', 'bg'), BACKDROP[theme]);
      const pane = over(hex(value(tokens[theme], '--raised')), alpha(theme, level, '--pane', 'raised'), window);
      for (const [where, surface] of Object.entries({ window, pane })) {
        for (const name of ['ink', 'ink-2', 'ink-3', 'accent-ink', 'ok', 'warn', 'bad']) {
          const ratio = contrast(rgb(ink(name)), surface);
          assert.ok(ratio >= 4.5, `${theme} ${level} --${name} ${ink(name)} is ${ratio.toFixed(2)}:1 on the ${where} glass`);
        }
      }
    }
  }
  // The check can fail: the page's own third ink is under 4.5:1 on Clear glass, which is why glass sets a darker one.
  const clear = over([255, 255, 255], 0.4, BACKDROP.light);
  assert.ok(contrast(rgb(value(tokens.light, '--ink-3')), clear) < 4.5);
});

test('the window and its bars let the glass through; editors, cards, fields and dialogs are not touched', () => {
  assert.match(rule(GLASS), /(^|;)background:var\(--window\)/, 'the tint is on the root');
  const clear = rule(`${GLASS} :is(body,.mac,.win,.win:not([data-view=start]) .tbar,.win:not(.editing) .path,.win:not(.editing) .scroll)`);
  assert.equal(clear.trim(), 'background:transparent');
  assert.match(rule(`${GLASS} .v-settings .scard`), /background:var\(--pane\)/, 'settings cards are panes');
  // Nothing else is restyled: no token a field, a card, a menu or a dialog is filled with changes on glass.
  for (const token of ['--bg', '--card', '--raised', '--popup', '--field', '--stage', '--side', '--page']) assert.doesNotMatch(block, new RegExp(`[;{\\s]${token}:`), token);
  assert.doesNotMatch(block, /#sheet|\.sheet|\.pal|input|select|textarea|\[role=/);
});

test("Solid and no glass are not styled at all, so they are today's page", () => {
  assert.doesNotMatch(css, /data-window-glass="?(solid|none)/);
  assert.equal(css.split('data-window-glass').length - 1, block.split('data-window-glass').length - 1, 'every glass rule is in the one block');
  for (const file of ['ui/proto/base.css', 'ui/look/look.css', 'ui/look/settings.css']) assert.doesNotMatch(read(file), /data-window-glass/, file);
  assert.match(read('dist-ui/assets/officekit-app.css'), /:root:is\(\[data-window-glass="clear"\],\[data-window-glass="tinted"\]\)\{/);
});
