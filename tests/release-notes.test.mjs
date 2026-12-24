// Release notes from pull requests (approved 2026-12-05, item 6).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import {
  FEED_MAX_LINE_LENGTH, FEED_MAX_LINES, FEED_MAX_VERSIONS, buildFeed, cleanLine, compareVersions, fallbackFromTitle,
  isReleasePullRequest, isValidFeed, newerThan, notesForRelease, parseReleaseNotes, pullNumbersFromSubjects,
  releaseBody, releaseNotesSection, withHistory,
} from '../scripts/release-notes.mjs';

test('the pull request numbers come from squash titles and from both merge-commit styles, not other merges', () => {
  assert.deepEqual(pullNumbersFromSubjects([
    'fix(app): thing (#40)',
    'Merge pull request #41 from codera-in/feature',
    'Merge #104: feat(app): run core features in the app',
    'Merge feat/core-in-rust into feat/background-work-rust [skip ci]',
    'Merge: run each test once for the same code [skip ci]',
  ]).sort((a, b) => a - b), [40, 41, 104]);
});

test('only a pull request merged into main is a release pull request', () => {
  assert.equal(isReleasePullRequest({ baseRefName: 'main' }), true);
  assert.equal(isReleasePullRequest({ baseRefName: 'feat/core-in-rust' }), false);
  assert.equal(isReleasePullRequest({}), false);
});

test('versions compare as numbers, so 1.1.10 is newer than 1.1.9', () => {
  assert.ok(compareVersions('1.1.10', '1.1.9') > 0);
  assert.equal(compareVersions('1.1.2', '1.1.2'), 0);
  assert.ok(compareVersions('1.0.193', '1.1.0') < 0);
});

test('published releases keep their frozen notes; only newer releases come from pull requests', () => {
  const frozen = { schema: 1, versions: [{ version: '1.1.2', date: '2026-12-24', new: ['a'], improved: [], fixed: [] },
    { version: '1.0.193', date: '2026-12-22', new: [], improved: [], fixed: ['old'] }] };
  const computed = { schema: 1, versions: [
    { version: '1.1.3', date: '2026-12-30', new: [], improved: [], fixed: ['new'] },
    { version: '1.1.2', date: '2026-12-24', new: ['rebuilt differently'], improved: [], fixed: [] },
    { version: '1.0.193', date: '2026-12-22', new: ['rebuilt differently'], improved: [], fixed: [] },
  ] };
  const merged = withHistory(frozen, computed);
  assert.deepEqual(merged.versions.map(v => v.version), ['1.1.3', '1.1.2', '1.0.193']);
  assert.deepEqual(merged.versions[1].new, ['a']);
  assert.deepEqual(merged.versions[2].fixed, ['old']);
  assert.equal(merged.versions.length, 3);
});

test('the history file is a valid feed with 1.1.2 published, and it keeps at most 20 versions', () => {
  const history = JSON.parse(fs.readFileSync(new URL('../scripts/release-notes-history.json', import.meta.url), 'utf8'));
  assert.equal(isValidFeed(history), true);
  assert.equal(history.versions[0].version, '1.1.2');
  assert.ok(history.versions.length <= FEED_MAX_VERSIONS);
});

const BODY = `## Summary
Tools page work.

## Release notes
- New: Tools page shows storage, memory, clipboard and dictation at a glance
- Fixed: Desktops "Go to" now switches to full-screen apps
- Improved: Quick controls open Window Manager shortcuts

## Review
Notes for reviewers.`;

test('the release-notes section is the text under its heading, up to the next heading', () => {
  const section = releaseNotesSection(BODY);
  assert.match(section, /Tools page shows storage/);
  assert.doesNotMatch(section, /Notes for reviewers/);
  assert.doesNotMatch(section, /Summary/);
});

test('a body with no release-notes section, or a non-string body, has no notes', () => {
  assert.equal(releaseNotesSection('## Summary\nNothing here'), '');
  assert.equal(releaseNotesSection(undefined), '');
  assert.equal(releaseNotesSection(null), '');
});

test('each New, Improved and Fixed line lands in its own group, in order', () => {
  assert.deepEqual(parseReleaseNotes(BODY), {
    new: ['Tools page shows storage, memory, clipboard and dictation at a glance'],
    improved: ['Quick controls open Window Manager shortcuts'],
    fixed: ['Desktops "Go to" now switches to full-screen apps'],
  });
});

test('"none" and unknown prefixes are ignored rather than guessed at', () => {
  const body = '## Release notes\n- none\n- Maybe: something\n- Random text';
  assert.deepEqual(parseReleaseNotes(body), { new: [], improved: [], fixed: [] });
});

test('the template placeholder left in a PR is not published as a note', () => {
  const body = '## Release notes\n- New: <!-- or none -->\n- Fixed: <!-- one line -->\n- Improved: Real line';
  assert.deepEqual(parseReleaseNotes(body), { new: [], improved: ['Real line'], fixed: [] });
});

test('prefixes are matched without caring about case, bullets or spacing', () => {
  const body = '## Release notes\n* new:   Spaced   out   line\n  FIXED : Another';
  assert.deepEqual(parseReleaseNotes(body), { new: ['Spaced out line'], improved: [], fixed: ['Another'] });
});

test('control characters, emphasis and over-long lines are cleaned before they reach a user', () => {
  assert.equal(cleanLine('a\u0007b\u001f  *bold* `code` _x_'), 'a b bold code x');
  assert.equal(cleanLine('x'.repeat(500)).length, FEED_MAX_LINE_LENGTH);
  assert.equal(cleanLine('   '), '');
});

test('a PR with no release notes falls back to its feat or fix title, and chores are left out', () => {
  assert.deepEqual(fallbackFromTitle('feat(tools): simpler Tools landing page'), { kind: 'new', line: 'Simpler Tools landing page' });
  assert.deepEqual(fallbackFromTitle('fix: traffic lights'), { kind: 'fixed', line: 'Traffic lights' });
  assert.deepEqual(fallbackFromTitle('feat!: breaking change'), { kind: 'new', line: 'Breaking change' });
  assert.equal(fallbackFromTitle('chore(release): v1.0.154 [skip ci]'), null);
  assert.equal(fallbackFromTitle('docs: notes'), null);
  assert.equal(fallbackFromTitle(undefined), null);
});

test('review-process subjects never reach What\'s new, and every fallback line starts with a capital', () => {
  // The 1.0.174 feed carried these as Fixed lines (owner report, 2026-12-13).
  for (const title of [
    'fix(screenshot): address review round 2 (background load races, echo label alone)',
    'fix(screenshot): review round 1 fixes for stamps, frames and Auto crop',
    'fix(dictation): address review round 1 for Parakeet vocabulary correction',
    'refactor: simplify pass before review',
    'fix: simplify pass before review',
    'fix: apply review comments',
  ]) assert.equal(fallbackFromTitle(title), null, title);
  assert.deepEqual(fallbackFromTitle('fix(screenshot): read the current image from a fresh render'), { kind: 'fixed', line: 'Read the current image from a fresh render' });
  // A product line that merely mentions reviewing stays.
  assert.deepEqual(fallbackFromTitle('feat: review PDFs side by side'), { kind: 'new', line: 'Review PDFs side by side' });
  assert.equal(fallbackFromTitle('fix: '), null);
});

test('a PR that says "none" under release notes is not given a fallback from its title', () => {
  const notes = notesForRelease([{ title: 'feat: internal refactor', body: '## Release notes\n- none' }]);
  assert.deepEqual(notes, { new: [], improved: [], fixed: [] });
});

test('a PR with release notes uses them, not its title; duplicates across PRs appear once', () => {
  const notes = notesForRelease([
    { title: 'feat: ignored', body: BODY },
    { title: 'fix: traffic lights', body: '## Release notes\n- Fixed: Window buttons line up with the title bar' },
    { title: 'fix: another', body: '## Release notes\n- Fixed: Window buttons line up with the title bar' },
  ]);
  assert.deepEqual(notes.new, ['Tools page shows storage, memory, clipboard and dictation at a glance']);
  assert.deepEqual(notes.fixed, ['Desktops "Go to" now switches to full-screen apps', 'Window buttons line up with the title bar']);
});

test('a group never holds more than the feed allows', () => {
  const lines = Array.from({ length: FEED_MAX_LINES + 5 }, (_, index) => `- New: line ${index}`).join('\n');
  assert.equal(notesForRelease([{ title: 'feat: x', body: `## Release notes\n${lines}` }]).new.length, FEED_MAX_LINES);
});

test('the feed is newest first, keeps only the last 20 versions, and drops releases with no notes', () => {
  const releases = Array.from({ length: 25 }, (_, index) => ({
    version: `1.0.${200 - index}`, date: '2026-12-05', pullRequests: [{ title: 'fix: x', body: '' }],
  }));
  releases.push({ version: '1.0.1', date: '2026-01-01', pullRequests: [{ title: 'chore: y', body: '' }] });
  const feed = buildFeed(releases);
  assert.equal(feed.schema, 1);
  assert.equal(feed.versions.length, FEED_MAX_VERSIONS);
  assert.equal(feed.versions[0].version, '1.0.200');
  assert.ok(feed.versions.every(entry => entry.version !== '1.0.1'));
});

test('a release with a malformed version or date is dropped, never guessed', () => {
  const feed = buildFeed([
    { version: 'v1.0.2', date: '2026-12-05', pullRequests: [{ title: 'fix: x' }] },
    { version: '1.0.3', date: 'yesterday', pullRequests: [{ title: 'fix: x' }] },
    { version: '1.0.4', date: '2026-12-05', pullRequests: [{ title: 'fix: x' }] },
  ]);
  assert.deepEqual(feed.versions.map(entry => entry.version), ['1.0.4']);
});

test('the app accepts a built feed and rejects anything outside its limits', () => {
  const feed = buildFeed([{ version: '1.0.154', date: '2026-12-05', pullRequests: [{ title: 'feat: a' }] }]);
  assert.equal(isValidFeed(feed), true);
  assert.equal(isValidFeed(null), false);
  assert.equal(isValidFeed({ schema: 2, versions: [] }), false);
  assert.equal(isValidFeed({ schema: 1, versions: Array(FEED_MAX_VERSIONS + 1).fill(feed.versions[0]) }), false);
  const longLine = { ...feed.versions[0], new: ['x'.repeat(FEED_MAX_LINE_LENGTH + 1)] };
  assert.equal(isValidFeed({ schema: 1, versions: [longLine] }), false);
  const emptyLine = { ...feed.versions[0], fixed: [''] };
  assert.equal(isValidFeed({ schema: 1, versions: [emptyLine] }), false);
  assert.equal(isValidFeed({ schema: 1, versions: [{ ...feed.versions[0], version: '1.0' }] }), false);
  assert.equal(isValidFeed({ schema: 1, versions: [{ version: '1.0.1', date: '2026-12-05', new: [], improved: [] }] }), false, 'a missing group is refused');
});

test('What\'s new shows only the versions newer than the installed one, newest first', () => {
  const feed = {
    schema: 1,
    versions: [
      { version: '1.0.154', date: '2026-12-05', new: ['a'], improved: [], fixed: [] },
      { version: '1.0.153', date: '2026-12-05', new: ['b'], improved: [], fixed: [] },
      { version: '1.0.152', date: '2026-12-04', new: ['c'], improved: [], fixed: [] },
    ],
  };
  assert.deepEqual(newerThan(feed, '1.0.152').map(entry => entry.version), ['1.0.154', '1.0.153']);
  assert.deepEqual(newerThan(feed, '1.0.154'), []);
  assert.deepEqual(newerThan(feed, '1.0.9').map(entry => entry.version), ['1.0.154', '1.0.153', '1.0.152']);
  assert.deepEqual(newerThan(null, '1.0.1'), []);
});

test('the GitHub release body groups the notes as the app does', () => {
  const body = releaseBody({ version: '1.0.154', date: '2026-12-05', new: ['A'], improved: [], fixed: ['B', 'C'] });
  assert.equal(body, '### New\n- A\n\n### Fixed\n- B\n- C');
  assert.equal(releaseBody({ version: '1.0.1', date: '2026-12-05', new: [], improved: [], fixed: [] }), '');
});

test('the release-notes workflow runs on published releases only, never on pull requests, and writes only release data', () => {
  const workflow = fs.readFileSync('.github/workflows/release-notes.yml', 'utf8');
  assert.match(workflow, /^on:\n {2}release:\n {4}types: \[published\]/m);
  assert.doesNotMatch(workflow, /pull_request/);
  assert.match(workflow, /^permissions:\n {2}contents: write\n {2}pull-requests: read/m);
  assert.match(workflow, /node scripts\/release-notes\.mjs "\$TAG" --out/);
  assert.match(workflow, /gh release upload "\$newest" ".*releases\.json" --clobber/);
  assert.match(workflow, /\^v\[0-9\]\{1,4\}/, 'the tag is checked before it is used');
});

test('the PR template asks for a release-notes section', () => {
  const template = fs.readFileSync('.github/PULL_REQUEST_TEMPLATE.md', 'utf8');
  assert.match(template, /^## Release notes$/m);
  assert.match(template, /New: |Fixed: /);
  assert.match(template, /none/);
  const section = releaseNotesSection(template);
  assert.ok(section.length > 0);
});
