/* What's new (approved 2026-12-05, item 6). The feed comes from Rust (release_feed_fetch) as text. This file checks
   its shape with the same limits the publisher uses (scripts/release-notes.mjs), keeps only the versions newer than
   the installed one, and renders them with text nodes only, so nothing from the feed is ever written as markup. */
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

  // Builds the list as DOM nodes. Every feed string goes in through textContent.
  function renderEntries(container, entries, documentRef = global.document) {
    container.replaceChildren();
    for (const entry of entries) {
      const block = documentRef.createElement('section');
      block.className = 'ok-whatsnew__version';
      const heading = documentRef.createElement('h3');
      heading.textContent = entry.version;
      const date = documentRef.createElement('span');
      date.className = 'ok-whatsnew__date';
      date.textContent = formatDate(entry.date);
      heading.append(' ', date);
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
    SCHEMA, MAX_VERSIONS, MAX_LINES, MAX_LINE_LENGTH, compareVersions, isValidFeed, parseFeed, newerThan, formatDate, displayLine, renderEntries,
  });
})(typeof window !== 'undefined' ? window : globalThis);
