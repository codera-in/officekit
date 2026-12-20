import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
const html = fs.readFileSync('index.html', 'utf8');
const css = fs.readFileSync('assets/officekit.input.css', 'utf8');

function helpers() {
  const source = ['officekitRelativeTime', 'officekitRecentHint']
    .map(name => html.match(new RegExp(`function ${name}\\(.*?\\) \\{[\\s\\S]*?\\n        \\}`))?.[0]);
  assert.ok(source.every(Boolean), 'both Recent helpers exist');
  const context = {};
  vm.runInNewContext(source.join('\n'), context);
  return context;
}

test('Recent shows the time since each tool was used, in plain words', () => {
  const { officekitRelativeTime } = helpers();
  const now = new Date(2026, 11, 4, 15, 0, 0).getTime();
  const ago = ms => new Date(now - ms).toISOString();
  assert.equal(officekitRelativeTime(ago(20_000), now), 'just now');
  assert.equal(officekitRelativeTime(ago(10 * 60_000), now), '10 min ago');
  assert.equal(officekitRelativeTime(ago(59 * 60_000), now), '59 min ago');
  assert.equal(officekitRelativeTime(ago(3 * 3_600_000), now), 'today');
  assert.equal(officekitRelativeTime(ago(18 * 3_600_000), now), 'yesterday');
  assert.equal(officekitRelativeTime(ago(3 * 86_400_000), now), '3 days ago');
  assert.match(officekitRelativeTime(ago(30 * 86_400_000), now), /\w/);
  assert.equal(officekitRelativeTime('not a date', now), '');
});

test('the Recent hint is the newest saved result of that tool plus when, and only the time without one', () => {
  const { officekitRecentHint } = helpers();
  const saved = [
    { toolId: 'loan_emi', title: 'Older result', savedAt: '2026-12-01T09:00:00.000Z' },
    { toolId: 'loan_emi', title: '25,000 at 7.5%', savedAt: '2026-12-03T09:00:00.000Z' },
    { toolId: 'color_converter', title: '#1F6FEB', savedAt: '2026-12-03T09:00:00.000Z' },
  ];
  const usedAt = new Date(Date.now() - 10 * 60_000).toISOString();
  assert.equal(officekitRecentHint('loan_emi', usedAt, saved), '25,000 at 7.5% · 10 min ago');
  assert.equal(officekitRecentHint('pdf_unlock', usedAt, saved), '10 min ago');
  assert.equal(officekitRecentHint('pdf_unlock', 'bad', []), '');
});

test('the shell is one top bar and the work area: no sidebar, no footer', () => {
  assert.match(html, /<header id="officekit-topbar" class="ok-topbar" data-tauri-drag-region>/);
  assert.match(html, /id="app-shell"/);
  assert.match(html, /id="app-main"/);
  assert.doesNotMatch(html, /id="app-sidebar"|id="sidebar-toggle"|<footer role="contentinfo"|class="ok-sidebar-footprint/);
  assert.doesNotMatch(html, /id="tab-home"|id="tab-recents"|id="tab-favorites"|data-sidebar-tab="(?:home|favorites|recents)"/);
  assert.doesNotMatch(css, /#app-sidebar|\.ok-app > footer/);
  assert.match(css, /grid-template-rows: auto auto minmax\(0, 1fr\); overflow: hidden;/);
  // The build label moved into the ? menu.
  assert.match(html, /id="app-build-version"[^>]*>Version \d+\.\d+\.\d+</);
  assert.match(html, /<span id="app-build-version"[\s\S]*?id="officekit-help-licence-state"/);
});

// Redesign (2026-12-19): the window buttons sit in the sidebar head, level with the 52 px title bar.
test('the bar is 52 px tall and the window buttons sit in the sidebar head, centred on it', () => {
  assert.match(css, /\.ok-app > header\.ok-topbar \{[^}]*height: 52px;/);
  assert.match(fs.readFileSync('assets/officekit-shell.css', 'utf8'), /\.ok-side__lights \{ flex: none; height: 52px;/);
  assert.match(html, /<div class="ok-side__lights" data-tauri-drag-region><\/div>/, 'the head drags the window');
  assert.doesNotMatch(css, /ok-native-titlebar \.ok-topbar \{ padding-left/, 'the bar no longer leaves room for them');
  const tauri = JSON.parse(fs.readFileSync('src-tauri/tauri.conf.json', 'utf8'));
  const window = tauri.app.windows[0];
  assert.equal(window.titleBarStyle, 'Overlay');
  assert.equal(window.hiddenTitle, true);
  // Measured with Loupe on 2026-12-05: y 14 sat 8 px high on a 40 px bar and y 22 was centred, so the centre is
  // y - 2. The 52 px row needs y 28; x 20 matches the sidebar's 10 px inset plus the item padding.
  assert.deepEqual(window.trafficLightPosition, { x: 20, y: 28 });
  const capability = JSON.parse(fs.readFileSync('src-tauri/capabilities/default.json', 'utf8'));
  assert.ok(capability.permissions.includes('core:window:allow-start-dragging'), 'the bar can drag the window');
  assert.ok(capability.permissions.includes('core:window:allow-toggle-maximize'), 'double-click zooms the window');
});

// The old icon-only Tools button carried an inline SVG so it read without the icon font. Sidebar items carry their
// names as text, so they read without it; the icons are decoration (aria-hidden).
test('the sidebar is in the page, filled by its script, and every item names itself in text', () => {
  assert.match(html, /<nav id="officekit-sidebar" class="ok-side" aria-label="OfficeKit">/);
  assert.match(html, /<div id="officekit-sidebar-items" class="ok-side__items"><\/div>/);
  assert.ok(html.indexOf('assets/officekit-sidebar.js') < html.indexOf('assets/officekit-chrome.js'), 'the sidebar script loads before the chrome');
  const sidebar = fs.readFileSync('assets/officekit-sidebar.js', 'utf8');
  for (const label of ['Start', 'All tools', 'Activity', 'Favorites', 'Settings']) assert.match(sidebar, new RegExp(`label: '${label}'`));
  assert.match(sidebar, /button\.append\(icon, make\('span', 'ok-side__label', item\.label\)\)/);
  assert.match(sidebar, /icon\.setAttribute\('aria-hidden', 'true'\)/);
});
