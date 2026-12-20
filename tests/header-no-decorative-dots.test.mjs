import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const read = path => fs.readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

// Redesign (2026-12-19): the brand moved to the sidebar head; the top bar is Back, the title, search and ?.
const sidebarHead = html => html.slice(html.indexOf('<nav id="officekit-sidebar"'), html.indexOf('</nav>', html.indexOf('<nav id="officekit-sidebar"')));

test('the sidebar head and the header draw no fake window buttons; the real ones are in the macOS title bar', () => {
  const html = read('index.html');
  const header = html.slice(html.indexOf('<header'), html.indexOf('</header>'));
  assert.ok(sidebarHead(html).includes('ok-side__brand'), 'the sidebar and its brand button are found');
  assert.doesNotMatch(header + sidebarHead(html), /traffic-(?:lights|dot)|dot-(?:red|yellow|green)/);
  assert.doesNotMatch(read('assets/officekit.input.css'), /\.traffic-(?:lights|dot)|\.dot-(?:red|yellow|green)/);
});

test('the brand button is the first control in the sidebar and opens Tools', () => {
  const html = read('index.html');
  const head = sidebarHead(html);
  const first = head.slice(head.indexOf('<button'), head.indexOf('</button>'));
  assert.ok(first.includes('aria-label="OfficeKit, open Tools"'), 'nothing sits before the brand button');
  assert.ok(first.includes(`switchTab('tools')`));
});

test('the bar holds exactly Back, search, the licence pill and ? (and nothing that was removed)', () => {
  const html = read('index.html');
  const header = html.slice(html.indexOf('<header'), html.indexOf('</header>'));
  const bar = header.slice(0, header.indexOf('id="officekit-help-menu"'));
  const ids = [...bar.matchAll(/<button[^>]*?(?:id="([^"]+)"|data-sidebar-tab="([^"]+)")/g)].map(match => match[1] || match[2]);
  assert.deepEqual(ids, ['officekit-back', 'global-search-trigger', 'license-badge-btn', 'officekit-help-button']);
  assert.match(bar, /id="officekit-title"/, 'the screen title sits in the bar');
  // Every screen has its own h1; the bar's title repeats it (or is empty on tool pages), so it is not a heading.
  assert.doesNotMatch(bar, /<h[1-6]\b/, 'the bar title is not a second, sometimes empty, heading');
  for (const removed of ['officekit-tour-trigger', 'officekit-theme-toggle', 'officekit-window-snap', 'update-check-button', 'officekit-privacy-badge', 'Help &amp; Bug Report']) {
    assert.ok(!header.includes(removed), `${removed} is gone from the bar`);
  }
});

test('the ? menu holds the tour, shortcuts, report a problem, appearance, the version with licence state, and the privacy line', () => {
  const html = read('index.html');
  const menu = html.slice(html.indexOf('id="officekit-help-menu"'), html.indexOf('</header>'));
  assert.match(menu, /id="officekit-help-update"[^>]*hidden/, 'the update entry starts hidden');
  // Approved 2026-12-09: a manual check shares the top slot; it starts hidden until the licence and profile are known.
  assert.match(menu, /id="officekit-help-check-update" type="button" role="menuitem" hidden data-officekit-click="checkAppUpdates\(true\)">Check for updates…<\/button>/);
  assert.ok(menu.indexOf('id="officekit-help-check-update"') < menu.indexOf('startAppTour()'), 'the check sits above the tour');
  assert.doesNotMatch(html, /click the refresh button/, 'no copy points at the removed refresh button');
  assert.match(html, /Close this and the download continues; choose Check for updates… in the Help menu to see it again\./, 'the download hint names the new entry');
  assert.match(html, /check\.hidden = ready \|\| officekitLicenseState !== 'active' \|\| !officekitReleaseAllowsUpdates\(\);/, 'the item shows only while the licence is active');
  assert.match(menu, /startAppTour\(\)">Take the tour/);
  assert.match(menu, /id="officekit-help-shortcuts"[^>]*>Keyboard shortcuts<kbd>⌘\/<\/kbd>/);
  assert.match(menu, /openSupportModal\(\)">Report a problem…/);
  for (const choice of ['light', 'dark', 'system']) assert.match(menu, new RegExp(`data-theme-choice="${choice}"`));
  assert.match(menu, /id="app-build-version"/);
  assert.match(menu, /Files stay on this Mac/);
  assert.match(html, /placeholder|everything runs on this Mac/);
});
