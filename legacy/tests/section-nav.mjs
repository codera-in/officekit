import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const css = readFileSync(new URL('../assets/officekit.input.css', import.meta.url), 'utf8');
const navSource = readFileSync(new URL('../assets/officekit-section-nav.js', import.meta.url), 'utf8');

function audioPage() {
  const start = html.indexOf('<section id="tab-dictate"');
  assert.notEqual(start, -1, 'the audio tools page exists');
  return html.slice(start, html.indexOf('<section id="tab-unlocker"', start));
}

// The audio tools are short pages with their own tabs now (approved 2026-12-04), so the Voice section list is gone.
test('the audio tools page uses tabs instead of a section list', () => {
  const page = audioPage();
  assert.doesNotMatch(page, /officekit-section-nav|data-section-nav/);
  assert.match(page, /id="audio-panel-tabs" class="ok-segmented ok-audio-tabs" role="tablist"/);
});

test('every in-page link on the audio tools page points at an element that exists', () => {
  for (const [, id] of audioPage().matchAll(/href="#([a-z][^"]+)"/g)) {
    assert.match(html, new RegExp(`id="${id}"`), `#${id} exists`);
  }
});

test('the section list is a left column on wide screens and a row on phones', () => {
  assert.match(css, /\.officekit-section-layout \{ display: grid;/);
  assert.match(css, /@media \(min-width: 1024px\) \{[\s\S]*?grid-template-columns: 13rem/);
  assert.match(css, /\.officekit-section-nav \{ display: flex; flex-direction: row; flex-wrap: wrap;/);
});

test('the section list script moves focus to the target heading and marks the current section', () => {
  assert.match(navSource, /event\.preventDefault\(\)/);
  assert.match(navSource, /aria-current/);
  assert.match(navSource, /matches\('h1, h2, h3'\)/);
});

test('the outcome helper is loaded before the Ergonomics module that uses it', () => {
  const outcomeAt = html.indexOf('officekit-outcome.js');
  const ergonomicsAt = html.indexOf('officekit-ergonomics.js');
  assert.notEqual(outcomeAt, -1);
  assert.ok(outcomeAt < ergonomicsAt, 'outcome helper loads first');
});
