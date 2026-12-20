// Settings cards and rows keep one layout on every screen (owner report, 2026-12-10):
//  - Dictation › Transcript history: a stale `.dictation-history-retention` grid on the card squeezed the heading
//    into a narrow first column, where it wrapped and overlapped the first row.
//  - Dictation › Custom key combination: the row was flex with a growing copy and nothing stopped "Record
//    shortcut" from shrinking below its label, so the text overflowed the button.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { KNOWN_BAD_CARD_CLASSES, layoutClassesFromCss, lintRepository, lintSettingsLayout } from '../scripts/lint-settings-layout.mjs';

const read = name => fs.readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');
const html = read('index.html');
const setupCss = read('assets/officekit-setup.css');
const inputCss = read('assets/officekit.input.css');

/** Plain rules of a stylesheet: [{ selectors: ['.a', '.b > .c'], declarations: { prop: value } }]. */
function rules(css) {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, '');
  return [...text.matchAll(/([^{}@]+)\{([^{}]*)\}/g)].map(([, selectors, body]) => ({
    selectors: selectors.split(/,(?![^(]*\))/).map(selector => selector.trim().replace(/\s+/g, ' ')),
    declarations: Object.fromEntries(body.split(';').map(item => item.split(':')).filter(pair => pair.length >= 2).map(([key, ...value]) => [key.trim(), value.join(':').trim()])),
  }));
}
const declared = (css, selector, property) => rules(css).filter(rule => rule.selectors.includes(selector)).map(rule => rule.declarations[property]).filter(Boolean).at(-1);

function openingTag(id) {
  const match = html.match(new RegExp(`<[a-z]+ id="${id}"[^>]*>`));
  assert.ok(match, `#${id} exists`);
  return match[0];
}
const classesOf = tag => tag.match(/\bclass="([^"]*)"/)[1].split(/\s+/).filter(Boolean);

test('Transcript history is a plain settings card: no stale grid class on it', () => {
  const tag = openingTag('dictation-history-settings');
  assert.deepEqual(classesOf(tag), ['ok-gs-card', 'ok-settings-card']);
  assert.match(tag, /^<section id="dictation-history-settings" class="ok-gs-card ok-settings-card" aria-labelledby="dictation-history-settings-heading">$/);
});

test('the stale .dictation-history-retention grid is gone from the stylesheet; the rules still in use stay', () => {
  assert.doesNotMatch(inputCss, /\.dictation-history-retention(?![\w-])/, 'no rule targets the removed class');
  assert.doesNotMatch(inputCss, /\.dictation-history-retention-copy\b/, 'the unused -copy rule went with it');
  // Still used inside the card's "Keep for" row.
  assert.match(html, /class="ok-setup-copy dictation-history-days-label"/);
  assert.match(inputCss, /\.dictation-history-days-label \{/);
  assert.match(html, /<small class="dictation-history-retention-note">/);
  assert.match(inputCss, /\.dictation-history-retention-note \{/);
});

test('Transcript history: heading block first, then the two rows, each a direct child of the card', () => {
  const start = html.indexOf('<section id="dictation-history-settings"');
  const card = html.slice(start, html.indexOf('</section>', start));
  const children = [...card.matchAll(/\n {16}<(div|label) [^>]*class="([^"]*)"/g)].map(match => match[2]);
  assert.deepEqual(children, ['ok-gs-head', 'ok-gs-row', 'ok-gs-row']);
});

test('row contract: the copy grows and may shrink, controls never shrink, and buttons and selects never wrap their label', () => {
  assert.equal(declared(setupCss, '.ok-gs-row', 'display'), 'flex');
  assert.equal(declared(setupCss, '.ok-gs-row', 'flex-wrap'), 'wrap', 'a control that does not fit wraps below the copy');
  assert.match(declared(setupCss, '.ok-gs-row > .ok-setup-copy', 'flex'), /^1 1 \d+(?:\.\d+)?rem$/, 'the copy grows from a basis, so the row wraps before it squeezes');
  assert.equal(declared(setupCss, '.ok-gs-row > .ok-setup-copy', 'min-width'), '0');
  assert.equal(declared(setupCss, '.ok-gs-row > :not(.ok-setup-copy, .ok-gs-tool)', 'flex'), 'none', 'controls keep their natural width');
  assert.equal(declared(setupCss, '.ok-gs-tool > :not(.ok-setup-copy)', 'flex'), 'none', 'the key and toggle inside a switch row keep theirs');
  const nowrap = rules(setupCss).find(rule => rule.declarations['white-space'] === 'nowrap' && rule.selectors.some(selector => selector.startsWith('.ok-gs-row :is(')));
  assert.ok(nowrap, 'one nowrap rule covers the row controls');
  for (const control of ['button', '.btn', 'select', '.ok-segmented']) assert.ok(nowrap.selectors[0].includes(control), `nowrap covers ${control}`);
});

test('a row with the Tailwind hidden class is hidden (the row display must not beat the utility layer)', () => {
  assert.match(openingTag('dictation-custom-hotkey-controls'), /class="hidden ok-gs-row"/);
  assert.equal(declared(setupCss, '.ok-gs-row.hidden', 'display'), 'none');
});

test('Custom key combination: Record shortcut is a row action and a direct control of the row', () => {
  const start = html.indexOf('<div id="dictation-custom-hotkey-controls"');
  const row = html.slice(start, html.indexOf('</div>', start));
  assert.match(row, /^<div id="dictation-custom-hotkey-controls" class="hidden ok-gs-row"><span class="ok-setup-copy">[\s\S]*<\/span><button type="button" id="dictation-hotkey-record"[^>]*class="btn btn-sm ok-row-action">Record shortcut<\/button>$/);
});

test('settings layout lint: no findings on the tree', () => {
  assert.deepEqual(lintRepository(), []);
});

test('settings layout lint catches a card with its own layout class (known, from CSS, or a Tailwind utility)', () => {
  assert.deepEqual(KNOWN_BAD_CARD_CLASSES, ['dictation-history-retention']);
  const css = ['.ok-gs-card { display: grid; }', '.card-grid { display: grid; grid-template-columns: 1fr auto; }', '.ok-x[hidden] { display: none; }', '@media (max-width: 760px) { .narrow-grid { grid-template-columns: 1fr; } }'];
  assert.deepEqual([...layoutClassesFromCss(css)].sort(), ['card-grid', 'narrow-grid']);
  const card = classes => `<section class="${classes}"><div class="ok-gs-head"><h2>T</h2></div></section>`;
  assert.equal(lintSettingsLayout({ html: card('ok-gs-card ok-settings-card dictation-history-retention'), css }).length, 1);
  assert.equal(lintSettingsLayout({ html: card('ok-gs-card card-grid'), css }).length, 1);
  assert.equal(lintSettingsLayout({ html: card('ok-gs-card narrow-grid'), css }).length, 1);
  assert.equal(lintSettingsLayout({ html: card('ok-gs-card sm:grid-cols-2'), css }).length, 1);
  assert.equal(lintSettingsLayout({ html: '', scripts: { 'assets/x.js': "el.className = 'ok-gs-card flex';" }, css }).length, 1);
  // Not layout: a card class, a compound [hidden] rule, spacing and colour utilities.
  assert.deepEqual(lintSettingsLayout({ html: card('ok-gs-card ok-settings-card ok-x rounded-2xl border p-5 sm:p-6'), css }), []);
});

test('settings layout lint catches a hand-written row that breaks the anatomy', () => {
  const lint = row => lintSettingsLayout({ html: row });
  const copy = '<span class="ok-setup-copy"><strong>Custom key combination</strong></span>';
  assert.deepEqual(lint(`<div class="ok-gs-row">${copy}<button type="button" class="btn btn-sm ok-row-action">Record shortcut</button></div>`), []);
  assert.match(lint(`<div class="ok-gs-row">${copy}<button type="button" class="btn btn-sm">Record shortcut</button></div>`)[0], /needs ok-row-action/);
  assert.match(lint('<div class="ok-gs-row"><strong>Key</strong><select class="select select-sm"></select></div>')[0], /no \.ok-setup-copy/);
  assert.match(lint(`<div class="ok-gs-row">${copy}<select class="select"><option>x</option></select></div>`)[0], /select select-sm/);
  // A nested div does not end the row early: the button after it is still checked.
  assert.equal(lint(`<div class="ok-gs-row">${copy}<div class="ok-segmented"></div><button class="btn">x</button></div>`).length, 1);
});
