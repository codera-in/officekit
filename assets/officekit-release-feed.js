/* What's new (approved 2026-12-05, item 6). The feed comes from Rust (release_feed_fetch) as text. This file checks
   its shape with the same limits the publisher uses (scripts/release-notes.mjs), keeps the versions newer than
   the installed one (or that version too, after an update), and renders them with text nodes only, so nothing
   from the feed is ever written as markup. */
(function (global) {
  'use strict';

  const SCHEMA = 1;
  const MAX_VERSIONS = 20;
  const MAX_LINES = 20;
  const MAX_LINE_LENGTH = 200;
  const VERSION = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/;
  const DATE = /^\d{4}-\d{2}-\d{2}$/;
  const GROUPS = [['new', 'New'], ['improved', 'Improved'], ['fixed', 'Fixed']];

  // Compares "1.0.154" with "1.0.153": negative, zero or positive, numerically per part.
  function compareVersions(a, b) {
    const x = String(a).split('.').map(Number);
    const y = String(b).split('.').map(Number);
    for (let index = 0; index < 3; index += 1) {
      if (x[index] !== y[index]) return x[index] - y[index];
    }
    return 0;
  }

  function isValidEntry(entry) {
    return Boolean(entry) && typeof entry === 'object'
      && typeof entry.version === 'string' && VERSION.test(entry.version)
      && typeof entry.date === 'string' && DATE.test(entry.date)
      && GROUPS.every(([key]) => Array.isArray(entry[key])
        && entry[key].length <= MAX_LINES
        && entry[key].every(line => typeof line === 'string' && line.length > 0 && line.length <= MAX_LINE_LENGTH));
  }

  // The whole feed is refused unless every part of it is as the publisher writes it.
  function isValidFeed(feed) {
    return Boolean(feed) && typeof feed === 'object' && feed.schema === SCHEMA
      && Array.isArray(feed.versions) && feed.versions.length <= MAX_VERSIONS
      && feed.versions.every(isValidEntry);
  }

  // Parses the text the native side returns. Anything that is not a valid feed gives null.
  function parseFeed(text) {
    if (typeof text !== 'string' || text.length > 256 * 1024) return null;
    let feed;
    try { feed = JSON.parse(text); } catch { return null; }
    return isValidFeed(feed) ? feed : null;
  }

  // The versions newer than the installed one, newest first. With no installed version known, the newest three.
  function newerThan(feed, installed) {
    const versions = feed?.versions || [];
    if (!installed || !VERSION.test(String(installed))) return versions.slice(0, 3);
    return versions.filter(entry => compareVersions(entry.version, installed) > 0);
  }

  // The installed version and anything newer, newest first. The "Updated to" banner's What's new uses this,
  // because the version just installed is not newer than itself.
  function installedAndNewer(feed, installed) {
    const versions = feed?.versions || [];
    if (!installed || !VERSION.test(String(installed))) return versions.slice(0, 3);
    return versions.filter(entry => compareVersions(entry.version, installed) >= 0);
  }

  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  // "2026-12-13" reads as "13 Dec 2026". The date was checked against DATE when the feed was parsed.
  function formatDate(date) {
    const [year, month, day] = String(date).split('-').map(Number);
    return MONTHS[month - 1] ? `${day} ${MONTHS[month - 1]} ${year}` : String(date);
  }

  // Older feeds carry raw commit subjects ("cancel a task…"); a line always starts with a capital.
  function displayLine(line) {
    const text = String(line);
    return text.charAt(0).toUpperCase() + text.slice(1);
  }

  // The versions between the installed one and the one on offer (both ends checked), newest first. The update
  // dialog lists these so nothing in between is skipped. An unknown installed version gives just the offered one.
  function between(feed, installed, latest) {
    if (!VERSION.test(String(latest))) return [];
    const offered = (feed?.versions || []).filter(entry => compareVersions(entry.version, latest) <= 0);
    if (!VERSION.test(String(installed))) return offered.filter(entry => entry.version === latest);
    return offered.filter(entry => compareVersions(entry.version, installed) > 0);
  }

  // The update manifest's notes are the release body the publisher writes (scripts/release-notes.mjs releaseBody):
  // "### New" / "### Improved" / "### Fixed" headings over "- " lines. Gives { new, improved, fixed } with the same
  // limits as the feed, or null when the text has none of those groups (plain prose is then shown as it is).
  function parseReleaseBody(text) {
    if (typeof text !== 'string' || !text.trim() || text.length > 16 * 1024) return null;
    const notes = { new: [], improved: [], fixed: [] };
    let kind = null;
    for (const raw of text.replace(/\r\n/g, '\n').split('\n')) {
      const heading = /^\s*#{1,6}\s+(.+?)\s*$/.exec(raw);
      if (heading) {
        const match = GROUPS.find(([, title]) => title.toLowerCase() === heading[1].toLowerCase());
        kind = match ? match[0] : null;
        continue;
      }
      const item = /^\s*[-*]\s+(.+)$/.exec(raw);
      if (!kind || !item) continue;
      const line = item[1].replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/[*_`]/g, '').replace(/\s+/g, ' ').trim().slice(0, MAX_LINE_LENGTH);
      if (line && notes[kind].length < MAX_LINES) notes[kind].push(line);
    }
    return notes.new.length + notes.improved.length + notes.fixed.length ? notes : null;
  }

  // Builds the list as DOM nodes. Every feed string goes in through textContent. An entry with no date
  // (notes read from the update manifest) shows the version alone.
  function renderEntries(container, entries, documentRef = global.document) {
    container.replaceChildren();
    for (const entry of entries) {
      const block = documentRef.createElement('section');
      block.className = 'ok-whatsnew__version';
      const heading = documentRef.createElement('h3');
      heading.textContent = entry.version;
      if (entry.date) {
        const date = documentRef.createElement('span');
        date.className = 'ok-whatsnew__date';
        date.textContent = formatDate(entry.date);
        heading.append(' ', date);
      }
      block.append(heading);
      for (const [key, title] of GROUPS) {
        if (!entry[key].length) continue;
        const label = documentRef.createElement('p');
        label.className = 'ok-whatsnew__group';
        label.dataset.kind = key;
        label.textContent = title;
        const list = documentRef.createElement('ul');
        for (const line of entry[key]) {
          const item = documentRef.createElement('li');
          item.textContent = displayLine(line);
          list.append(item);
        }
        block.append(label, list);
      }
      container.append(block);
    }
    return entries.length;
  }

  global.OfficeKitReleaseFeed = Object.freeze({
    SCHEMA, MAX_VERSIONS, MAX_LINES, MAX_LINE_LENGTH, compareVersions, isValidFeed, parseFeed, newerThan, installedAndNewer, between, parseReleaseBody, formatDate, displayLine, renderEntries,
  });
})(typeof window !== 'undefined' ? window : globalThis);
