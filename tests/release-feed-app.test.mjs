// What's new in the app (approved 2026-12-05, item 6): the feed check, the version filter, the text-only renderer,
// and the wiring on the main window and the Quick controls row.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { buildFeed } from '../scripts/release-notes.mjs';

const source = fs.readFileSync('assets/officekit-release-feed.js', 'utf8');
const index = fs.readFileSync('index.html', 'utf8');
const quick = fs.readFileSync('quick-controls.html', 'utf8');
const quickJs = fs.readFileSync('assets/quick-controls.js', 'utf8');
const lib = fs.readFileSync('src-tauri/src/lib.rs', 'utf8');
const gate = fs.readFileSync('src-tauri/src/license_gate.rs', 'utf8');
const build = fs.readFileSync('scripts/build-ui-assets.mjs', 'utf8');

function feedApi() {
  const context = { window: {}, console };
  vm.createContext(context);
  vm.runInContext(source, context);
  return context.window.OfficeKitReleaseFeed;
}
const feed = feedApi();
const toPlain = value => JSON.parse(JSON.stringify(value));

// A minimal DOM stand-in: createElement, append, replaceChildren, and the text it holds. No innerHTML anywhere.
function fakeDocument() {
  const make = tag => ({
    tag, children: [], textContent: '', className: '', dataset: {},
    append(...nodes) { this.children.push(...nodes); },
    replaceChildren(...nodes) { this.children = [...nodes]; },
  });
  return { createElement: make };
}

test('a feed built by the publisher passes the app check, and a malformed one does not', () => {
  const built = JSON.parse(JSON.stringify(buildFeed([
    { version: '1.0.154', date: '2026-12-05', pullRequests: [{ title: 'feat: a', body: '## Release notes\n- New: One line' }] },
  ])));
  assert.equal(feed.isValidFeed(built), true);
  assert.notEqual(feed.parseFeed(JSON.stringify(built)), null);
  assert.equal(feed.parseFeed('not json'), null);
  assert.equal(feed.parseFeed('{"schema":2,"versions":[]}'), null);
  assert.equal(feed.parseFeed(`{"schema":1,"versions":[{"version":"1.0.1","date":"2026-12-05","new":["${'x'.repeat(201)}"],"improved":[],"fixed":[]}]}`), null);
  assert.equal(feed.parseFeed('x'.repeat(256 * 1024 + 1)), null, 'an oversized feed is refused before parsing');
});

test('versions compare by number, so 1.0.10 is newer than 1.0.9', () => {
  assert.ok(feed.compareVersions('1.0.10', '1.0.9') > 0);
  assert.equal(feed.compareVersions('1.0.154', '1.0.154'), 0);
  assert.ok(feed.compareVersions('1.0.153', '1.0.154') < 0);
});

test('only the versions newer than the installed one are shown, newest first', () => {
  const sample = {
    schema: 1,
    versions: [
      { version: '1.0.154', date: '2026-12-05', new: ['a'], improved: [], fixed: [] },
      { version: '1.0.153', date: '2026-12-05', new: ['b'], improved: [], fixed: [] },
      { version: '1.0.152', date: '2026-12-04', new: ['c'], improved: [], fixed: [] },
    ],
  };
  assert.deepEqual(toPlain(feed.newerThan(sample, '1.0.152')).map(entry => entry.version), ['1.0.154', '1.0.153']);
  assert.deepEqual(toPlain(feed.newerThan(sample, '1.0.154')), []);
  assert.deepEqual(toPlain(feed.newerThan(sample, '')).map(entry => entry.version), ['1.0.154', '1.0.153', '1.0.152']);
  // The version just installed is not newer than itself. The Updated-to banner still has to show its notes.
  assert.deepEqual(toPlain(feed.installedAndNewer(sample, '1.0.154')).map(entry => entry.version), ['1.0.154']);
  assert.deepEqual(toPlain(feed.installedAndNewer(sample, '1.0.153')).map(entry => entry.version), ['1.0.154', '1.0.153']);
  assert.deepEqual(toPlain(feed.installedAndNewer(sample, '1.0.200')), []);
  assert.deepEqual(toPlain(feed.installedAndNewer(sample, '')).map(entry => entry.version), ['1.0.154', '1.0.153', '1.0.152']);
});

test('feed text is written with text nodes only, so nothing from a release can become markup', () => {
  const hostile = '<img src=x onerror=alert(1)>';
  const entry = { version: '1.0.154', date: '2026-12-05', new: [hostile], improved: [], fixed: [] };
  const container = fakeDocument().createElement('div');
  const count = feed.renderEntries(container, [entry], fakeDocument());
  assert.equal(count, 1);
  // The block is heading, group label, then the list of lines.
  const item = container.children[0].children[2].children[0];
  assert.equal(item.tag, 'li');
  assert.equal(item.textContent, hostile);
  assert.equal(item.innerHTML, undefined);
  assert.doesNotMatch(source, /innerHTML|insertAdjacentHTML|outerHTML/, 'the feed module never writes markup');
});

test('What\'s new reads as a list: a readable date, a labelled group per kind, lines that start with a capital', () => {
  // Approved mock whats-new-readable, 2026-12-13.
  const entry = { version: '1.0.174', date: '2026-12-13', new: ['cancel a running task'], improved: [], fixed: ['Read the current image'] };
  const container = fakeDocument().createElement('div');
  feed.renderEntries(container, [entry], fakeDocument());
  const [heading, newLabel, newList, fixedLabel, fixedList] = container.children[0].children;
  assert.equal(heading.textContent, '1.0.174');
  const date = heading.children.find(node => node?.className === 'ok-whatsnew__date');
  assert.equal(date.textContent, '13 Dec 2026');
  assert.equal(heading.children.includes(' '), true, 'a space keeps the version and date apart when styles are missing');
  assert.equal(newLabel.dataset.kind, 'new');
  assert.equal(newList.children[0].textContent, 'Cancel a running task');
  assert.equal(fixedLabel.dataset.kind, 'fixed');
  assert.equal(fixedList.children[0].textContent, 'Read the current image');
  assert.equal(feed.formatDate('2026-01-05'), '5 Jan 2026');
  assert.equal(feed.formatDate('2026-13-05'), '2026-13-05', 'a month out of range is shown as given');
  assert.equal(feed.displayLine('élan'), 'Élan');
});

test('the What\'s new list is styled: date at the right, coloured group labels in both themes, bullets', () => {
  const css = fs.readFileSync('assets/officekit.input.css', 'utf8');
  assert.match(css, /\.ok-whatsnew__version h3 \{[^}]*justify-content: space-between/);
  assert.match(css, /\.ok-whatsnew__date \{[^}]*color: var\(--ok-muted\)/);
  for (const kind of ['new', 'improved', 'fixed']) {
    assert.match(css, new RegExp(`\\.ok-whatsnew__group\\[data-kind="${kind}"\\] \\{ color: var\\(--ok-whatsnew-${kind}\\)`));
  }
  assert.match(css, /:root\[data-theme="dark"\] \.ok-whatsnew \{[^}]*--ok-whatsnew-new:[^}]*--ok-whatsnew-fixed:/);
  assert.match(css, /\.ok-whatsnew__version ul \{[^}]*list-style: disc/);
  assert.match(css, /\.ok-whatsnew__version \+ \.ok-whatsnew__version \{[^}]*border-top/);
});

test('the main window has a What\'s new list that loads the feed through Rust and checks it first', () => {
  assert.match(index, /<div id="whatsnew-dialog"[^>]*role="dialog"/);
  assert.match(index, /<div id="whatsnew-list"/);
  assert.match(index, /data-officekit-click="openWhatsNewFromBanner\(\)">What's new<\/button>/);
  assert.match(index, /'openWhatsNewFromBanner', 'closeWhatsNew'/, 'the page may run the banner link');
  const body = index.slice(index.indexOf('async function openWhatsNew('), index.indexOf('function closeWhatsNew'));
  assert.match(body, /officekitUpdateInvoke\('release_feed_fetch'\)/);
  assert.match(body, /OfficeKitReleaseFeed\?\.parseFeed\(text\)/);
  assert.match(body, /justUpdated \? 'installedAndNewer' : 'newerThan'/);
  assert.match(body, /Notes for this version aren't available yet\./);
  assert.match(index, /window\.__TAURI__\?\.event\?\.listen\?\.\('release-feed-open'/);
});

test('the Quick controls update row shows only when a newer release exists, and opens the main window\'s list', () => {
  assert.match(quick, /<div id="quick-update-row" class="quick-update" hidden>/);
  assert.match(quick, /<button type="button" id="quick-update-open" class="quick-link">What's new<\/button>/);
  assert.match(quickJs, /row\.hidden = newer\.length === 0;/);
  assert.match(quickJs, /OfficeKit \$\{newer\[0\]\.version\} is available/);
  assert.match(quickJs, /invoke\('quick_controls_open_whats_new'\)/);
});

test('the native commands are registered and gated, and the feed host is the approved one', () => {
  assert.match(lib, /fn release_feed_fetch\(\)/);
  assert.match(lib, /fn app_version\(\)/);
  assert.match(lib, /fn quick_controls_open_whats_new\(/);
  assert.match(gate, /\("release_feed_fetch", Paid\)/);
  assert.match(gate, /\("app_version", Exempt\)/);
  assert.match(gate, /\("quick_controls_open_whats_new", Paid\)/);
  assert.match(build, /officekit-release-feed\.js/);
});

// Update dialog release notes (approved mock update-dialog-release-notes, 2026-12-16).
test('the update dialog lists every version since the installed one, up to the one on offer', () => {
  const sample = {
    schema: 1,
    versions: ['1.0.188', '1.0.187', '1.0.185', '1.0.182', '1.0.181'].map(version => ({ version, date: '2026-12-16', new: ['a'], improved: [], fixed: [] })),
  };
  const versions = (installed, latest) => toPlain(feed.between(sample, installed, latest)).map(entry => entry.version);
  assert.deepEqual(versions('1.0.182', '1.0.187'), ['1.0.187', '1.0.185'], 'the installed one and anything past the offer are left out');
  assert.deepEqual(versions('1.0.187', '1.0.187'), []);
  assert.deepEqual(versions('', '1.0.187'), ['1.0.187'], 'with no installed version, only the offered one');
  assert.deepEqual(versions('1.0.182', 'latest'), [], 'an offer that is not a version gives nothing');
  assert.deepEqual(toPlain(feed.between(null, '1.0.182', '1.0.187')), []);
});

test('the manifest notes are read into New, Improved and Fixed, never shown as Markdown', () => {
  const body = '### New\n- Clean up lists **Android** emulators.\n- Clean up lists System Data.\n\n### Fixed\r\n* Copy text keeps `line` order.\n\n### Other\n- Not a group';
  assert.deepEqual(toPlain(feed.parseReleaseBody(body)), {
    new: ['Clean up lists Android emulators.', 'Clean up lists System Data.'],
    improved: [],
    fixed: ['Copy text keeps line order.'],
  });
  assert.equal(feed.parseReleaseBody('Notarized build.'), null, 'prose with no groups is left as it is');
  assert.equal(feed.parseReleaseBody('- a line with no heading'), null);
  assert.equal(feed.parseReleaseBody(''), null);
  assert.equal(feed.parseReleaseBody(null), null);
  assert.equal(feed.parseReleaseBody(`### New\n- ${'x'.repeat(16 * 1024)}`), null, 'oversized notes are refused');
  const long = feed.parseReleaseBody(`### New\n- ${'y'.repeat(300)}\n${Array.from({ length: 30 }, (_, index) => `- line ${index}`).join('\n')}`);
  assert.equal(long.new[0].length, feed.MAX_LINE_LENGTH);
  assert.equal(long.new.length, feed.MAX_LINES);
  assert.deepEqual(toPlain(feed.parseReleaseBody('### New\n- a\u0007b')).new, ['a b'], 'control characters are removed');
});

test('an entry with no date shows the version alone', () => {
  const container = fakeDocument().createElement('div');
  feed.renderEntries(container, [{ version: '1.0.187', date: '', new: ['One'], improved: [], fixed: [] }], fakeDocument());
  const heading = container.children[0].children[0];
  assert.equal(heading.textContent, '1.0.187');
  assert.deepEqual(heading.children, []);
});

test('the update dialog notes box is styled and scrolls', () => {
  const css = fs.readFileSync('assets/officekit.input.css', 'utf8');
  assert.match(css, /\.ok-update-notes \{[^}]*max-height: 300px; overflow: auto/);
  assert.match(css, /\.ok-update-notes--text \{[^}]*white-space: pre-wrap/);
  assert.match(index, /id="update-dialog-body" aria-live="polite" class="[^"]*max-w-lg/);
});
