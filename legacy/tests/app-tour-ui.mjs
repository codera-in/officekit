import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const distHtml = fs.readFileSync(path.join(root, 'dist-ui/index.html'), 'utf8');
const tourJs = fs.readFileSync(path.join(root, 'assets/officekit-tour.js'), 'utf8');

test('the tour starts from the ? menu, not from a button in the bar', () => {
  const header = html.slice(html.indexOf('<header'), html.indexOf('</header>'));
  assert.doesNotMatch(html, /id="officekit-tour-trigger"/);
  assert.match(header, /<button type="button" role="menuitem" data-officekit-click="startAppTour\(\)">Take the tour<\/button>/);

  // The bar has no microphone shortcut; Activity is a sidebar item with its running-task count (redesign, 2026-12-19).
  assert.doesNotMatch(header, /switchTab\('dictate'\)/, 'Microphone shortcut must not be in the bar');
  assert.doesNotMatch(html, /data-sidebar-tab="dictate"/);
  const sidebar = fs.readFileSync(new URL('../assets/officekit-sidebar.js', import.meta.url), 'utf8');
  assert.match(sidebar, /activity: 'activity'/);
  assert.match(sidebar, /if \(item\.id === 'activity'\) \{[\s\S]*?setAttribute\('data-officekit-activity-count', ''\)/);
});

test('dist-ui/index.html stays in sync with the top bar and the tour script', () => {
  assert.match(distHtml, /id="officekit-help-menu"/);
  assert.match(distHtml, /assets\/officekit-tour\.js/);
  assert.match(distHtml, /assets\/officekit-chrome\.js/);
});

test('no tour step points at an element the slim bar removed', () => {
  for (const removed of ['officekit-privacy-badge', 'officekit-tour-trigger', 'ok-header-actions', 'ok-header-utilities']) {
    assert.ok(!tourJs.includes(removed), `the tour no longer uses ${removed}`);
  }
  assert.doesNotMatch(tourJs, /in the sidebar/);
  assert.match(tourJs, /document\.querySelector\('\.ok-topbar__search'\)/);
  assert.match(tourJs, /document\.getElementById\('global-search-trigger'\)/);
  assert.match(tourJs, /officekitOpenSettings\('windows'\)/, 'the window layout step opens Settings › Windows & desktops');
  assert.match(tourJs, /data-sidebar-tab="activity"/);
});

test('the tour card stays above its target and the full-window layer is not a dialog', () => {
  const css = fs.readFileSync(path.join(root, 'assets/officekit.input.css'), 'utf8');
  assert.doesNotMatch(css, /\.ok-tour-highlight\s*\{[^}]*z-index/, 'a raised target covers the card');
  assert.match(css, /#officekit-tour-card \{[^}]*background-color: var\(--ok-surface-opaque\)/);
  assert.match(tourJs, /id="officekit-tour-card" role="dialog" aria-modal="true" aria-label="OfficeKit Tour"/);
  assert.doesNotMatch(tourJs, /modalEl\.setAttribute\('role'/, 'a dialog fill on the layer hides the app');
});

test('assets/officekit-tour.js parses and defines window.OfficeKitTour with 7 steps', () => {
  const context = {
    window: {},
    document: {
      addEventListener: () => {},
      body: { append: () => {} },
      createElement: () => ({
        setAttribute: () => {},
        querySelector: () => ({ addEventListener: () => {} }),
        querySelectorAll: () => [],
      }),
      getElementById: () => null,
      querySelector: () => null,
      querySelectorAll: () => [],
    },
    localStorage: { getItem: () => null, setItem: () => {} },
  };
  context.globalThis = context.window;
  vm.createContext(context);
  assert.doesNotThrow(() => vm.runInContext(tourJs, context));
  assert.ok(context.window.OfficeKitTour, 'window.OfficeKitTour must be defined');
  assert.equal(typeof context.window.OfficeKitTour.start, 'function');
  assert.equal(typeof context.window.OfficeKitTour.close, 'function');
  assert.equal(context.window.OfficeKitTour.getSteps().length, 7);
  assert.equal(typeof context.window.startAppTour, 'function');
});
