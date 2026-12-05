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

test('the bar is 40 px tall and the overlay title bar leaves room for the window buttons', () => {
  assert.match(css, /\.ok-app > header\.ok-topbar \{[^}]*height: 40px;/);
  assert.match(css, /html\.ok-native-titlebar \.ok-topbar \{ padding-left: 8\d?px; \}/);
  const tauri = JSON.parse(fs.readFileSync('src-tauri/tauri.conf.json', 'utf8'));
  const window = tauri.app.windows[0];
  assert.equal(window.titleBarStyle, 'Overlay');
  assert.equal(window.hiddenTitle, true);
  // The lights are centred on the 40 px bar (measured with Loupe, 2026-12-05): y 14 sat 8 px high.
  assert.deepEqual(window.trafficLightPosition, { x: 14, y: 22 });
  const capability = JSON.parse(fs.readFileSync('src-tauri/capabilities/default.json', 'utf8'));
  assert.ok(capability.permissions.includes('core:window:allow-start-dragging'), 'the bar can drag the window');
  assert.ok(capability.permissions.includes('core:window:allow-toggle-maximize'), 'double-click zooms the window');
});

test('Tools has an inline grid icon independent of the icon font, and Activity and Settings sit beside it', () => {
  const button = html.match(/<button[^>]*data-sidebar-tab="tools"[^>]*>[\s\S]*?<\/button>/)?.[0];
  assert.ok(button);
  assert.match(button, /<svg[^>]*viewBox="0 0 16 16"[^>]*aria-hidden="true"/);
  assert.match(button, /<rect[^>]*x="1\.5"[^>]*y="1\.5"/);
  assert.match(button, /aria-label="Tools"/);
  assert.match(button, /title="Tools · ⌘1"/);
  assert.match(html, /data-sidebar-tab="activity"[^>]*aria-label="Activity"[^>]*title="Activity · ⌘2"/);
  assert.match(html, /data-sidebar-tab="settings"[^>]*aria-label="Settings"[^>]*title="Settings · ⌘,"/);
});
