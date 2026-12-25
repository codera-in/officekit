import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { writeAppBundle } from '../../scripts/build-app-ui.mjs';
import { startAppPage } from './app-page.mjs';

// The app bundle started on the stand-in page (app-page.mjs), with two additions for tests that read what a screen
// draws. The bundle's own render functions write their markup to elements that keep it (looked up by selector), so a
// test reads the HTML the real code produced. And the names a test asks for are handed out of the start-up function,
// read and written live (the wire files wrap them as they load).
const SEAM = '\nOfficeKitWiring.finished();\n});';
const root = new URL('../..', import.meta.url).pathname;

// The bundle built from the sources in ui/, as the other app-* tests build it.
export async function buildBundle() {
  const out = await mkdtemp(path.join(os.tmpdir(), 'officekit-app-rendered-'));
  try {
    await writeAppBundle({ root, outDir: out });
    return await readFile(path.join(out, 'officekit-app.js'), 'utf8');
  } finally {
    await rm(out, { recursive: true, force: true });
  }
}

// An element that keeps what is written to it; anything else asked of it is a call that answers nothing.
function element(selector) {
  const classes = new Set(), attrs = new Map(), inside = new Map();
  const own = {
    selector, innerHTML: '', textContent: '', value: '', hidden: false, disabled: false, dataset: {}, style: loose({}), children: [], childNodes: [], scrolled: 0,
    classList: { add: (...n) => n.forEach(x => classes.add(x)), remove: (...n) => n.forEach(x => classes.delete(x)), contains: n => classes.has(n), toggle: (n, on = !classes.has(n)) => { if (on) classes.add(n); else classes.delete(n); return on; } },
    setAttribute: (k, v) => attrs.set(k, String(v)), getAttribute: k => attrs.get(k) ?? null, removeAttribute: k => attrs.delete(k), hasAttribute: k => attrs.has(k),
    // An element asked for inside this one is there too, as on the stand-in page; a list of them is empty.
    querySelector: s => { if (!inside.has(s)) inside.set(s, element(`${selector} ${s}`)); return inside.get(s); },
    querySelectorAll: () => [], closest: () => null, matches: () => false, contains: () => false,
    insertAdjacentHTML(_, html) { own.innerHTML += html; },
    scrollIntoView() { own.scrolled++; },
    getBoundingClientRect: () => ({ top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 }),
  };
  return loose(own);
}
function loose(own) {
  return new Proxy(own, { get: (t, k) => (k in t ? t[k] : typeof k === 'symbol' ? undefined : () => null), set: (t, k, v) => { t[k] = v; return true; } });
}

// Starts the bundle. `names` are names inside the start-up function (st, palRender, …), handed out as app.<name>.
// `fetch` answers the page's requests from then on (set page.__fetch to change it); the requests made while the bundle
// starts, the first catalogue read among them, are never answered.
export function startRendered(js, names, { fetch } = {}) {
  if (!js.includes(SEAM)) throw new Error('the bundle no longer ends its start-up with OfficeKitWiring.finished()');
  const expose = `\n;window.__app={${names.map(n => `get ${n}(){return ${n}},set ${n}(v){${n}=v}`).join(',')}};`;
  // Requests go to page.__fetch; timers and window listeners are kept (page.__timers, page.__listeners), never run by
  // themselves, so a test runs the one it means.
  const hold = `'use strict';window.__fetch=()=>new Promise(()=>{});window.fetch=(...a)=>window.__fetch(...a);`
    + `window.__timers=[];window.setTimeout=(fn,ms)=>{window.__timers.push({fn,ms:ms||0});return 0;};`
    + `window.__listeners=[];window.addEventListener=(type,fn)=>{window.__listeners.push({type,fn});};\n`;
  const started = startAppPage(hold + js.replace(SEAM, expose + SEAM));
  const { page } = started;
  if (fetch) page.__fetch = fetch;
  const els = new Map();
  const el = s => { if (!els.has(s)) els.set(s, element(s)); return els.get(s); };
  page.document.querySelector = el;
  page.document.getElementById = id => el(`#${id}`);
  page.document.querySelectorAll = () => [];
  page.document.documentElement = el(':root');
  page.document.body = el('body');
  return { ...started, app: page.__app, el };
}

export const tick = () => new Promise(resolve => setImmediate(resolve));

// The text of some markup, as a reader sees it.
export const textOf = html => String(html).replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();

// The rows of a drawn Settings pane, read out of its markup: each .srow, .checkrow and .pk, and each card heading.
// A row answers what the app asks of one when it opens Settings at a row (its <b>, scrollIntoView, focus).
export function settingsRows(html) {
  const out = [], open = /<(div|label|h2)([^>]*)>/g;
  let m;
  while ((m = open.exec(html))) {
    const [, tag, attrs] = m, cls = (/class="([^"]*)"/.exec(attrs) || [])[1] || '';
    const isRow = /(^| )(srow|checkrow|pk)( |$)/.test(cls), isHead = tag === 'h2';
    if (!isRow && !isHead) continue;
    const same = new RegExp(`<(/?)${tag}\\b`, 'g');
    same.lastIndex = open.lastIndex;
    let depth = 1, k;
    while (depth && (k = same.exec(html))) depth += k[1] ? -1 : 1;
    const inner = html.slice(open.lastIndex, k ? k.index : html.length), b = /<b[^>]*>([\s\S]*?)<\/b>/.exec(inner);
    // Its controls are not parsed: a row asked for them has none, so the focus it is given is its own (`focused`).
    const row = { kind: isHead ? 'head' : 'row', scrolled: 0, focused: 0, attrs: {}, textContent: textOf(inner), title: textOf(b ? b[1] : inner),
      querySelector: s => (s === 'b' ? (b ? { textContent: textOf(b[1]) } : null) : { focus() {} }), querySelectorAll: () => [], closest: () => null,
      hasAttribute: k => k in row.attrs, getAttribute: k => row.attrs[k] ?? null, setAttribute: (k, v) => { row.attrs[k] = String(v); },
      scrollIntoView() { row.scrolled++; }, classList: { add() {}, toggle() {} }, matches: () => false, focus() { row.focused++; } };
    out.push(row);
  }
  return out;
}
