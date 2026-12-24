// Release notes from pull requests (approved 2026-12-05, item 6). Each PR says what users will notice in a
// "## Release notes" section; this module reads those lines and builds the feed the app and website read.
// Pure functions only, so tests can run them. The CLI (`node scripts/release-notes.mjs <tag>`) is run by the
// release-notes workflow, which writes the GitHub release body and uploads releases.json.

export const SECTION_TITLE = 'Release notes';
export const SECTIONS = Object.freeze({ New: 'new', Improved: 'improved', Fixed: 'fixed' });
export const FEED_MAX_VERSIONS = 20;
export const FEED_MAX_LINES = 20;
export const FEED_MAX_LINE_LENGTH = 200;
const VERSION = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/;

// The text under "## Release notes" in a PR body, up to the next heading. Empty when there is no such section.
export function releaseNotesSection(body) {
  if (typeof body !== 'string') return '';
  const lines = body.replace(/\r\n/g, '\n').split('\n');
  const start = lines.findIndex(line => /^##\s+Release notes\s*$/i.test(line.trim()));
  if (start < 0) return '';
  const rest = lines.slice(start + 1);
  const end = rest.findIndex(line => /^#{1,6}\s/.test(line));
  return (end < 0 ? rest : rest.slice(0, end)).join('\n');
}

// Strips control characters and markdown emphasis, collapses spaces, and caps the length.
export function cleanLine(text) {
  return String(text)
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/[*_`]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, FEED_MAX_LINE_LENGTH);
}

// Reads "New: …", "Improved: …", "Fixed: …" lines. "none" (or nothing) means no user-facing change.
// A line with no known prefix is ignored rather than guessed at.
export function parseReleaseNotes(body) {
  const notes = { new: [], improved: [], fixed: [] };
  for (const raw of releaseNotesSection(body).split('\n')) {
    const match = /^\s*[-*]?\s*(New|Improved|Fixed)\s*:\s*(.+)$/i.exec(raw);
    if (!match) continue;
    const kind = Object.values(SECTIONS).find(value => value === match[1].toLowerCase());
    // The template's placeholder ("New: <!-- or none -->") is a comment, not a note, so it is removed first.
    const line = cleanLine(match[2].replace(/<!--[\s\S]*?-->/g, ''));
    if (kind && line) notes[kind].push(line);
  }
  return notes;
}

// Subjects about the review process, not the product ("address review round 2", "simplify pass before review").
const INTERNAL_SUBJECT = /\breview round\b|\bsimplify pass\b|\breview (?:fixes|comments|feedback)\b/i;

// Commit subjects like "feat(tools): …" or "fix: …" give a fallback when a PR has no release notes.
// Internal subjects are left out, and the line starts with a capital so the list reads as sentences.
export function fallbackFromTitle(title) {
  const match = /^(feat|fix)(?:\([^)]*\))?!?:\s*(.+)$/i.exec(String(title || '').trim());
  if (!match || INTERNAL_SUBJECT.test(match[2])) return null;
  const line = cleanLine(match[2]);
  if (!line) return null;
  return { kind: match[1].toLowerCase() === 'feat' ? 'new' : 'fixed', line: line.charAt(0).toUpperCase() + line.slice(1) };
}

// Notes for one release: the PRs merged for it, each either its release-notes lines or its title fallback.
// `pullRequests` is [{ body, title }]. Chores, docs, tests and CI with no notes are left out.
export function notesForRelease(pullRequests) {
  const notes = { new: [], improved: [], fixed: [] };
  for (const pr of pullRequests) {
    const parsed = parseReleaseNotes(pr.body);
    const hasAny = parsed.new.length + parsed.improved.length + parsed.fixed.length > 0;
    const explicitNone = /^##\s+Release notes[\s\S]*?^\s*[-*]?\s*none\s*$/im.test(String(pr.body || ''));
    if (hasAny) {
      for (const kind of ['new', 'improved', 'fixed']) notes[kind].push(...parsed[kind]);
    } else if (!explicitNone) {
      const fallback = fallbackFromTitle(pr.title);
      if (fallback) notes[fallback.kind].push(fallback.line);
    }
  }
  for (const kind of ['new', 'improved', 'fixed']) notes[kind] = [...new Set(notes[kind])].slice(0, FEED_MAX_LINES);
  return notes;
}

// The feed the app and the website read: newest first, at most FEED_MAX_VERSIONS, validated.
// `releases` is [{ version, date, pullRequests }]. A release that fails validation is dropped, never guessed.
export function buildFeed(releases) {
  const versions = [];
  for (const release of releases) {
    if (!VERSION.test(String(release.version || '')) || !/^\d{4}-\d{2}-\d{2}$/.test(String(release.date || ''))) continue;
    const notes = notesForRelease(release.pullRequests || []);
    if (!notes.new.length && !notes.improved.length && !notes.fixed.length) continue;
    versions.push({ version: release.version, date: release.date, ...notes });
    if (versions.length === FEED_MAX_VERSIONS) break;
  }
  return { schema: 1, versions };
}

// What the app checks before it shows anything from the feed.
export function isValidFeed(feed) {
  if (!feed || feed.schema !== 1 || !Array.isArray(feed.versions) || feed.versions.length > FEED_MAX_VERSIONS) return false;
  return feed.versions.every(entry => VERSION.test(String(entry?.version || ''))
    && /^\d{4}-\d{2}-\d{2}$/.test(String(entry?.date || ''))
    && ['new', 'improved', 'fixed'].every(kind => Array.isArray(entry[kind])
      && entry[kind].length <= FEED_MAX_LINES
      && entry[kind].every(line => typeof line === 'string' && line.length > 0 && line.length <= FEED_MAX_LINE_LENGTH)));
}

// The versions newer than the installed one, for the What's new dialog.
export function newerThan(feed, installed) {
  const key = version => version.split('.').map(Number);
  const compare = (a, b) => {
    const x = key(a), y = key(b);
    for (let index = 0; index < 3; index += 1) if (x[index] !== y[index]) return x[index] - y[index];
    return 0;
  };
  return (feed?.versions || []).filter(entry => compare(entry.version, installed) > 0);
}

// Markdown for the GitHub release body, grouped as the app shows it.
export function releaseBody(entry) {
  const parts = [];
  for (const [title, kind] of [['New', 'new'], ['Improved', 'improved'], ['Fixed', 'fixed']]) {
    if (entry[kind].length) parts.push(`### ${title}\n${entry[kind].map(line => `- ${line}`).join('\n')}`);
  }
  return parts.join('\n\n');
}

// ---- Command line: used by .github/workflows/release-notes.yml. Runs gh and git with argument lists (no shell). ----

// Squash titles end "(#40)"; merge commits say "Merge pull request #40 from …" or "Merge #40: …".
const MERGE_NUMBER = /\(#(\d{1,6})\)|\bMerge (?:pull request )?#(\d{1,6})\b/g;

// The PR numbers in the commit subjects between two tags.
export function pullNumbersFromSubjects(subjects) {
  const numbers = new Set();
  for (const subject of subjects) {
    for (const [, squash, merge] of String(subject).matchAll(MERGE_NUMBER)) numbers.add(Number(squash || merge));
  }
  return [...numbers];
}

// Only pull requests merged into main reach users. A pull request merged into a feature branch is part of the
// one that later merged to main, and that one carries its notes.
export function isReleasePullRequest(pr) {
  return String(pr?.baseRefName || '') === 'main';
}

// Compares "X.Y.Z" versions: negative, zero or positive.
export function compareVersions(a, b) {
  const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number);
  for (let index = 0; index < 3; index += 1) if (x[index] !== y[index]) return x[index] - y[index];
  return 0;
}

// Releases already published keep the notes they were published with (the history file). Only releases newer
// than the newest one in that file are built from pull requests.
export function withHistory(history, computed) {
  const frozen = history.versions;
  const newest = frozen[0]?.version;
  const fresh = computed.versions.filter(entry => !newest || compareVersions(entry.version, newest) > 0);
  return { schema: 1, versions: [...fresh, ...frozen].slice(0, FEED_MAX_VERSIONS) };
}

async function runCli(argv) {
  const { execFileSync } = await import('node:child_process');
  const fs = await import('node:fs');
  const path = await import('node:path');
  const run = (command, args) => execFileSync(command, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const tag = argv[0];
  const outIndex = argv.indexOf('--out');
  const outDir = outIndex >= 0 ? argv[outIndex + 1] : '.';
  if (!/^v\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(tag || '')) throw new Error('Usage: node scripts/release-notes.mjs vX.Y.Z [--out dir]');

  const releases = JSON.parse(run('gh', ['release', 'list', '--limit', '60', '--json', 'tagName,publishedAt']))
    .filter(release => /^v\d/.test(release.tagName))
    .sort((a, b) => (a.publishedAt < b.publishedAt ? 1 : -1));
  const history = JSON.parse(fs.readFileSync(new URL('./release-notes-history.json', import.meta.url), 'utf8'));
  if (!isValidFeed(history)) throw new Error('scripts/release-notes-history.json is not a valid feed');
  const newest = history.versions[0]?.version;
  const feedInput = [];
  for (let index = 0; index < releases.length && feedInput.length < FEED_MAX_VERSIONS; index += 1) {
    const release = releases[index];
    if (newest && compareVersions(release.tagName.slice(1), newest) <= 0) break;
    const previous = releases[index + 1]?.tagName;
    const range = previous ? `${previous}..${release.tagName}` : release.tagName;
    const subjects = run('git', ['log', '--format=%s', range]).split('\n').filter(Boolean);
    const pullRequests = [];
    for (const number of pullNumbersFromSubjects(subjects)) {
      try {
        const pr = JSON.parse(run('gh', ['pr', 'view', String(number), '--json', 'title,body,baseRefName']));
        if (isReleasePullRequest(pr)) pullRequests.push(pr);
      } catch { /* a PR that cannot be read is skipped, never guessed */ }
    }
    if (!pullRequests.length) {
      for (const subject of subjects) pullRequests.push({ title: subject, body: '' });
    }
    feedInput.push({ version: release.tagName.slice(1), date: release.publishedAt.slice(0, 10), pullRequests });
  }
  const feed = withHistory(history, buildFeed(feedInput));
  const current = feed.versions.find(entry => entry.version === tag.slice(1));
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'releases.json'), `${JSON.stringify(feed, null, 2)}\n`);
  fs.writeFileSync(path.join(outDir, 'release-body.md'), current ? releaseBody(current) : '');
  console.log(`Wrote ${feed.versions.length} release(s); ${current ? 'release body written' : 'no notes for this release'}.`);
}

if (process.argv[1]?.endsWith('release-notes.mjs')) {
  runCli(process.argv.slice(2)).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
