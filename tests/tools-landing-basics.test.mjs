// Tools page basics, approved 2026-12-05 (docs/ui-research/2026-12-05-tools-landing-and-workspaces.md).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const html = fs.readFileSync('index.html', 'utf8');
const css = fs.readFileSync('assets/officekit.input.css', 'utf8');
const engine = fs.readFileSync('officekit/engines/engine_comms.py', 'utf8');

// The Tools section markup, from its opening tag to the next top-level tab.
function toolsSection() {
  const start = html.indexOf('<section id="tab-tools"');
  assert.ok(start > 0, 'the Tools tab exists');
  const end = html.indexOf('<section id="tab-history"', start);
  return html.slice(start, end > start ? end : start + 8000);
}

test('no tool count is shown anywhere on the Tools page or in the search bar', () => {
  const section = toolsSection();
  assert.doesNotMatch(section, /\d+ tools? ·|That's all \d+|Search \d+ tools/);
  // The count still exists for screen readers and for the UI tests that read the status line.
  assert.match(section, /<p id="tool-gallery-status" role="status" class="ok-visually-hidden">/);
  const refresh = html.slice(html.indexOf('function officekitRefreshToolCounts'), html.indexOf('function officekitRefreshToolCounts') + 320);
  assert.doesNotMatch(refresh, /Search \$\{total\}/);
  assert.match(refresh, /'Search tools, settings and tasks'/);
});

test('the visible "Tools" title is removed, the heading stays for screen readers, and the subtitle sits under it', () => {
  const section = toolsSection();
  assert.match(section, /<h1 id="tools-heading" class="ok-visually-hidden">Tools<\/h1>/);
  assert.doesNotMatch(section, /<h1 id="tools-heading">Tools<\/h1>/);
  assert.match(section, /<p class="ok-tools-sub">Everything runs on this Mac<\/p>/);
  assert.match(css, /\.ok-tools-head \.ok-tools-sub \{ margin-right: auto; \}/);
});

test('Favorites loses the "drag to reorder" note; each favourite shows a grip instead', () => {
  const section = toolsSection();
  assert.doesNotMatch(section, /drag to reorder/i);
  assert.match(html, /ok-tool-tile__grip" aria-hidden="true" title="Drag to reorder"/);
  assert.match(css, /\.ok-tool-tile__grip \{/);
});

test('the first-run welcome names three starting tools, each one in the real catalogue', () => {
  const section = toolsSection();
  assert.match(section, /<section id="tools-welcome"[^>]*hidden>/);
  assert.match(section, /<h2 id="tools-welcome-heading">Welcome to OfficeKit<\/h2>/);
  assert.match(section, /Everything runs on this Mac, and your files never leave it\./);
  const ids = html.match(/const OFFICEKIT_WELCOME_TOOL_IDS = \[([^\]]+)\]/)?.[1].match(/'[a-z_]+'/g)?.map(id => id.slice(1, -1)) || [];
  assert.equal(ids.length, 3, 'exactly three suggestions');
  for (const id of ids) assert.match(engine, new RegExp(`"id": "${id}"`), `${id} is a real tool`);
});

test('the welcome shows only on a first run and gives way to Recent and Favorites', () => {
  const body = html.slice(html.indexOf('function renderToolGallery()'), html.indexOf('function openToolCategory'));
  assert.match(body, /const firstRun = showHead && !officekitHasPersonalTools\(\);/);
  assert.match(body, /welcome\.hidden = !firstRun/);
  assert.match(body, /if \(favorites && firstRun\) favorites\.hidden = true;/);
  const has = html.slice(html.indexOf('function officekitHasPersonalTools'), html.indexOf('function officekitHasPersonalTools') + 320);
  assert.match(has, /officekitToolsFavoriteIds\(\)\.length/);
  assert.match(has, /loaded\?\.ok && loaded\.state\.recents\.length/);
});

test('the end of the list says so and sends people to the global search, and only when a full list is showing', () => {
  const section = toolsSection();
  assert.match(section, /<p id="tools-end" class="ok-tools-end" hidden>That's everything · <button type="button" class="ok-text-link" data-officekit-click="officekitFocusGlobalSearch\(\)">Can't find a tool\? Search ⌘K<\/button><\/p>/);
  const body = html.slice(html.indexOf('function renderToolGallery()'), html.indexOf('function openToolCategory'));
  assert.match(body, /if \(end && !query && !category\) end\.hidden = false;/);
  assert.match(html, /function officekitFocusGlobalSearch\(\) \{\s*document\.getElementById\('global-search-trigger'\)\?\.click\(\);/);
});

test('chips stay on one row and scroll sideways instead of wrapping', () => {
  assert.match(css, /#tool-gallery-chips \{ flex-wrap: nowrap; overflow-x: auto;/);
  assert.match(css, /#tool-gallery-chips \.ok-chip \{ flex: none; \}/);
});

test('tool sections are panels and tiles are four across on a wide window', () => {
  assert.match(css, /\.ok-tools-groups > \.ok-tools-section \{ padding: 12px 14px; border: 1px solid var\(--ok-line\); border-radius: 14px;/);
  assert.match(css, /\.ok-tool-tiles \{ display: grid; grid-template-columns: repeat\(4, minmax\(0, 1fr\)\);/);
  assert.match(css, /@media \(max-width: 1100px\) \{ \.ok-tool-tiles \{ grid-template-columns: repeat\(3,/);
});

test('the Tools page background is plain, without the large gradient shape behind the header', () => {
  assert.match(css, /\.ok-app:has\(#tab-tools:not\(\.hidden\)\) \{ background: var\(--ok-bg\);/);
});

test('the Tools page itself has no counted buttons (the mock check: 0 of 3)', () => {
  const section = toolsSection();
  // Static markup only: segmented toggles (aria-pressed) and text links are not counted.
  const staticButtons = [...section.matchAll(/<button\b[^>]*class="([^"]*)"/g)]
    .filter(([, cls]) => /\bbtn\b/.test(cls) && !/ok-text-link|ok-segment/.test(cls));
  assert.equal(staticButtons.length, 0);
});

test('the layout toggle (Grid/List) is a segmented control, not a button', () => {
  const section = toolsSection();
  assert.match(section, /<div class="ok-segmented ok-tools-view" role="group" aria-label="Tool layout">/);
  assert.match(section, /class="ok-segment" aria-pressed="true">Grid/);
});
