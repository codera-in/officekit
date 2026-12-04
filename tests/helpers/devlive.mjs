// Loads the pure helpers of the live developer views (assets/officekit-slice-developer.js) without a DOM,
// and reads a panel's counted buttons from index.html (AGENTS.md button limit).
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const sliceSource = fs.readFileSync(path.join(root, 'assets/officekit-slice-developer.js'), 'utf8');

export function coreSource() {
  const start = sliceSource.indexOf('// ---- Live developer views: pure helpers');
  const end = sliceSource.indexOf('// ---- Live developer views: page logic');
  if (start < 0 || end < start) throw new Error('live developer helpers are missing from the developer slice');
  return sliceSource.slice(start, end);
}

export function loadDevLiveCore() {
  const window = { atob, crypto: webcrypto };
  const context = { window, TextEncoder, TextDecoder, URL, URLSearchParams, Date, Intl };
  vm.createContext(context);
  vm.runInContext(coreSource(), context, { filename: 'officekit-slice-developer.js' });
  return window.OfficeKitDevLiveCore;
}

/** The HTML of one <section id="…"> panel up to its own closing footer. */
export function panelSource(html, id) {
  const start = html.indexOf(`<section id="${id}"`);
  if (start < 0) throw new Error(`${id} is missing`);
  const end = html.indexOf('</footer>', start);
  return html.slice(start, end + '</footer>'.length);
}

/** Labels of buttons that count toward the 3-button limit: not text links, segments, tabs or row actions. */
export function countedButtons(source) {
  return [...source.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)]
    .filter(([, attrs]) => !/role="tab"|ok-text-link|ok-segment|ok-row-action|aria-pressed/.test(attrs))
    .map(([, , label]) => label.replace(/<[^>]+>/g, '').trim());
}
