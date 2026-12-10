// Static guard for the Settings card and row components (contract in assets/officekit-setup.css › Settings row).
//  1. A `.ok-gs-card` lays itself out (one column: heading, then rows). No other class on the same element may set
//     its own display or grid: a known-bad list, any class with a plain `.name { display|grid-… }` rule in
//     assets/*.css, and Tailwind layout utilities.
//  2. Every `.ok-gs-row` written by hand in index.html follows the row anatomy: a `.ok-setup-copy` (or
//     `.ok-gs-tool`) and controls the row contract covers: buttons are row actions, segments or text links, and
//     selects are compact daisyUI selects. Rows built in JavaScript come from assets/officekit-settings-row.js.
// Usage: node scripts/lint-settings-layout.mjs  (exit 1 and one line per finding when the tree breaks a rule)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Classes that once overrode a card's layout. Removed from the tree; listed so they cannot come back.
export const KNOWN_BAD_CARD_CLASSES = Object.freeze(['dictation-history-retention']);
const TAILWIND_LAYOUT = /^(?:[a-z0-9-]+:)*(?:block|inline-block|flex|inline-flex|grid|inline-grid|contents|table|flex-row|flex-col|grid-flow-[a-z-]+|grid-cols-[\w[\]().,%-]+|grid-rows-[\w[\]().,%-]+)$/;
const LAYOUT_DECLARATION = /(?:^|;)\s*(?:display|grid-template-columns|grid-template-rows|grid-template-areas|grid-template|grid-auto-flow)\s*:/;
const ROW_BUTTON_CLASSES = ['ok-row-action', 'ok-segment', 'ok-text-link'];

const tokens = value => value.split(/\s+/).filter(Boolean);
const lineOf = (text, index) => text.slice(0, index).split('\n').length;

/** Classes with a plain single-class rule (`.name { … }`) that sets display or grid layout. */
export function layoutClassesFromCss(cssTexts) {
  const found = new Set();
  for (const css of cssTexts) {
    const text = css.replace(/\/\*[\s\S]*?\*\//g, '');
    for (const [, selectors, declarations] of text.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      if (!LAYOUT_DECLARATION.test(declarations)) continue;
      for (const selector of selectors.split(',')) {
        const match = selector.trim().match(/^\.([A-Za-z0-9_-]+)$/);
        if (match) found.add(match[1]);
      }
    }
  }
  found.delete('ok-gs-card');
  return found;
}

/** Every class attribute (markup) or className assignment (script) in a source text, with its line. */
function classLists(text) {
  const lists = [];
  // The line is only worked out for a finding (index.html is large).
  const entry = (value, index) => ({ classes: tokens(value), index, get line() { return lineOf(text, index); } });
  for (const match of text.matchAll(/\bclass="([^"]*)"/g)) lists.push(entry(match[1], match.index));
  for (const match of text.matchAll(/\bclassName\s*=\s*(['"`])([^'"`]*)\1/g)) lists.push(entry(match[2], match.index));
  return lists;
}

/** The element that starts at `start` (an opening tag) and its inner markup, matched by tag depth. */
function elementAt(html, start) {
  const tag = html.slice(start).match(/^<([a-z][a-z0-9-]*)/i)[1].toLowerCase();
  const pattern = new RegExp(`<(/?)${tag}\\b[^>]*>`, 'gi');
  pattern.lastIndex = start;
  let depth = 0;
  let openEnd = -1;
  for (let match; (match = pattern.exec(html));) {
    if (openEnd < 0) openEnd = match.index + match[0].length;
    depth += match[1] ? -1 : 1;
    if (depth === 0) return { tag, inner: html.slice(openEnd, match.index) };
  }
  return { tag, inner: html.slice(openEnd) };
}

/** Findings for one index.html text, the assets/*.js texts and the assets/*.css texts. */
export function lintSettingsLayout({ html, scripts = {}, css = [] }) {
  const findings = [];
  const bad = new Set([...KNOWN_BAD_CARD_CLASSES, ...layoutClassesFromCss(css)]);
  for (const [file, text] of [['index.html', html], ...Object.entries(scripts)]) {
    for (const list of classLists(text)) {
      if (!list.classes.includes('ok-gs-card')) continue;
      for (const name of list.classes) {
        if (name !== 'ok-gs-card' && (bad.has(name) || TAILWIND_LAYOUT.test(name))) {
          findings.push(`${file}:${list.line}:.ok-gs-card also has "${name}", which sets its own layout; the card is one column (heading, then rows)`);
        }
      }
    }
  }
  for (const list of classLists(html)) {
    if (!list.classes.includes('ok-gs-row')) continue;
    const { line } = list;
    const start = html.lastIndexOf('<', list.index);
    const { inner } = elementAt(html, start);
    if (!/\bclass="[^"]*\b(?:ok-setup-copy|ok-gs-tool)\b/.test(inner)) findings.push(`index.html:${line}: .ok-gs-row has no .ok-setup-copy`);
    for (const button of inner.matchAll(/<button\b[^>]*>/gi)) {
      const names = tokens(button[0].match(/\bclass="([^"]*)"/)?.[1] || '');
      if (!ROW_BUTTON_CLASSES.some(name => names.includes(name))) findings.push(`index.html:${line}: a button in .ok-gs-row needs ok-row-action (or ok-segment / ok-text-link): ${button[0]}`);
    }
    for (const select of inner.matchAll(/<select\b[^>]*>/gi)) {
      const names = tokens(select[0].match(/\bclass="([^"]*)"/)?.[1] || '');
      if (!names.includes('select') || !names.includes('select-sm')) findings.push(`index.html:${line}: a select in .ok-gs-row needs "select select-sm": ${select[0]}`);
    }
  }
  return findings;
}

/** Reads the real tree: index.html, assets/*.js and assets/*.css. */
export function lintRepository(root = ROOT) {
  const assets = path.join(root, 'assets');
  const names = fs.readdirSync(assets);
  const read = name => fs.readFileSync(path.join(assets, name), 'utf8');
  return lintSettingsLayout({
    html: fs.readFileSync(path.join(root, 'index.html'), 'utf8'),
    scripts: Object.fromEntries(names.filter(name => name.endsWith('.js')).map(name => [`assets/${name}`, read(name)])),
    css: names.filter(name => name.endsWith('.css')).map(read),
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const findings = lintRepository();
  for (const finding of findings) process.stderr.write(`${finding}\n`);
  if (findings.length) process.exitCode = 1;
  else process.stdout.write('Settings layout: no findings\n');
}
