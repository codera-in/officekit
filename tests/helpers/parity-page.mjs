import fs from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { writeAppBundle } from '../../scripts/build-app-ui.mjs';

// A page on which the whole app bundle starts and then answers: unlike helpers/app-page.mjs (start-up only), the
// elements the app looks up by id keep what is written to them (innerHTML, textContent, value, class, hidden,
// attributes), native commands and API routes answer what the test says, timers are held until the test runs them,
// and a click reaches the app's own listeners. Nothing is laid out: an element is found when the markup written to
// its page says it is there. For what the licence, update and support screens decide and say.
const root = new URL('../..', import.meta.url).pathname;
const INDEX = fs.readFileSync(path.join(root, 'dist-ui/index.html'), 'utf8');
const SKELETON = new Set([...INDEX.matchAll(/\sid="([^"]+)"/g)].map(m => m[1]));
const VERSION = (INDEX.match(/name="officekit-version" content="([^"]+)"/) || [])[1] || '0.0.0';

// The bundle built from ui/ as it stands (not the committed dist-ui copy, which another change may be rebuilding).
export async function buildBundle() {
  const out = await mkdtemp(path.join(os.tmpdir(), 'officekit-parity-'));
  try {
    await writeAppBundle({ root, outDir: out });
    const js = await readFile(path.join(out, 'officekit-app.js'), 'utf8');
    // To see a test go red without touching ui/: OFFICEKIT_PARITY_BREAK='text in the bundle=>what to put there'.
    const swap = process.env.OFFICEKIT_PARITY_BREAK;
    if (!swap) return js;
    const [from, to] = swap.split('=>');
    if (!js.includes(from)) throw new Error(`parity-page: OFFICEKIT_PARITY_BREAK text is not in the bundle: ${from}`);
    return js.split(from).join(to);
  } finally { await rm(out, { recursive: true, force: true }); }
}

const escText = s => String(s ?? '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
const stripTags = s => String(s).replace(/<[^>]*>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"');

// One compound selector ("button.btn#x[data-a="b"]") as its parts.
function parts(token) {
  return {
    tag: (token.match(/^[a-z][a-z0-9]*/i) || [null])[0],
    id: (token.match(/#([\w-]+)/) || [])[1] || null,
    classes: [...token.matchAll(/\.([\w-]+)/g)].map(m => m[1]),
    attrs: [...token.matchAll(/\[([\w-]+)(?:[~^$*]?="?([^"\]]*)"?)?\]/g)].map(m => [m[1], m[2]]),
  };
}
const tokens = selector => selector.trim().split(/\s*[>\s]\s*/).filter(Boolean);
// Does markup hold an element this compound selector would find?
function inMarkup(html, token) {
  const p = parts(token);
  if (p.id && !new RegExp(`\\sid="${p.id}"`).test(html)) return false;
  if (!p.classes.every(c => new RegExp(`class="[^"]*\\b${c}\\b`).test(html))) return false;
  if (!p.attrs.every(([k, v]) => (v === undefined ? new RegExp(`\\s${k}(=|[\\s>])`).test(html) : html.includes(`${k}="${v}"`)))) return false;
  if (p.tag && !p.id && !p.classes.length && !p.attrs.length) return new RegExp(`<${p.tag}[\\s>]`, 'i').test(html);
  return true;
}

// `stored`: what this Mac's storage already holds when the window starts (a restart).
export function startParityPage(js, { invoke = null, routes = {}, search = '', stored: kept = {} } = {}) {
  const ready = [], thrown = [], timers = [], intervals = [], focused = [], calls = [], requests = [];
  const listeners = { document: {}, window: {} };
  const byKey = new Map();

  function loose(name) { // anything else asked of the page: answers anything, keeps what is set on it
    const own = new Map();
    return new Proxy(function () {}, {
      get(_, key) {
        if (own.has(key)) return own.get(key);
        if (key === Symbol.toPrimitive) return () => '';
        if (key === Symbol.iterator) return function* () {};
        if (key === 'then') return /\.(ready|finished)$/.test(name) ? () => new Promise(() => {}) : undefined;
        if (typeof key === 'symbol' || key === 'toJSON') return undefined;
        if (key === 'length' || key === 'size') return 0;
        if (key === 'nodeType') return 1;
        if (/^(parent(Node|Element)|(next|previous)(Element)?Sibling|(first|last)(Element)?Child|offsetParent)$/.test(key)) return null;
        const value = loose(`${name}.${key}`); own.set(key, value); return value;
      },
      set(_, key, value) { own.set(key, value); return true; },
      has: () => true,
      deleteProperty(_, key) { own.delete(key); return true; },
      apply() {
        const call = name.slice(name.lastIndexOf('.') + 1);
        if (/^(querySelectorAll|getElementsBy\w+|getClientRects|keys|values|entries)$/.test(call)) return [];
        if (/^(getItem|getAttribute)$/.test(call)) return null;
        if (/^(contains|hasAttribute|matches|toggle|includes|has)$/.test(call)) return false;
        return loose(`${name}()`);
      },
      construct: () => loose(`new ${name}`),
    });
  }

  // An element that keeps what is written to it. `key` is the selector it was found by ('' for a made element).
  function element(key) {
    const s = { innerHTML: null, textContent: '', className: '', hidden: false, disabled: false, checked: false, value: '', attrs: {}, dataset: {}, id: /^#[\w-]+$/.test(key) ? key.slice(1) : '', removed: false, key: key || 'made' };
    // The elements at the top of what was written here, each kept under the selector that finds it.
    const children = () => {
      const out = []; let depth = 0;
      for (const m of String(s.innerHTML || '').matchAll(/<(\/?)([a-zA-Z][\w-]*)([^>]*)>/g)) {
        const [, close, tag, attrs] = m, empty = /\/$/.test(attrs) || /^(input|br|img|hr|meta|link|path|circle|rect|use|line|polyline|stop)$/i.test(tag);
        if (close) { depth--; continue; }
        if (depth === 0) { const id = (attrs.match(/\sid="([^"]+)"/) || [])[1], cls = ((attrs.match(/\sclass="([^"]+)"/) || [])[1] || '').split(/\s+/)[0];
          out.push(id ? keep(`#${id}`) : keep(`${s.key} ${cls ? `.${cls}` : tag}`)); }
        if (!empty) depth++;
      }
      return out;
    };
    const rest = loose(`el(${key})`);
    const classes = () => new Set(String(s.className).split(/\s+/).filter(Boolean));
    const classList = {
      add: (...n) => { const c = classes(); n.forEach(x => c.add(x)); s.className = [...c].join(' '); },
      remove: (...n) => { const c = classes(); n.forEach(x => c.delete(x)); s.className = [...c].join(' '); },
      contains: n => classes().has(n),
      toggle: (n, force) => { const on = force ?? !classes().has(n); classList[on ? 'add' : 'remove'](n); return on; },
    };
    const api = {
      classList, dataset: s.dataset, isConnected: true, nodeType: 1, style: loose('style'),
      setAttribute: (k, v) => { s.attrs[k] = String(v); }, getAttribute: k => (k in s.attrs ? s.attrs[k] : null),
      removeAttribute: k => { delete s.attrs[k]; }, hasAttribute: k => k in s.attrs,
      querySelector: sel => find(sel, el), querySelectorAll: () => [], closest: () => null, contains: () => false, matches: () => false,
      focus: () => { focused.push(key || s.id); }, blur() {}, remove: () => { s.removed = true; }, append() {}, prepend() {}, before() {}, after() {},
      insertAdjacentHTML: (_, html) => { s.innerHTML = `${s.innerHTML || ''}${html}`; s.textContent = stripTags(s.innerHTML); },
      addEventListener() {}, removeEventListener() {}, animate: () => loose('animation'), getBoundingClientRect: () => ({ left: 0, top: 0, width: 0, height: 0, right: 0, bottom: 0 }),
      scrollIntoView() {}, click() {},
    };
    const el = new Proxy(function () {}, {
      get(_, k) {
        if (k === '__state') return s;
        if (k === 'outerHTML' || k === 'innerHTML') return s.innerHTML ?? '';
        if (k in s) return s[k];
        if (k === 'children') return children();
        if (k in api) return api[k];
        if (typeof k === 'symbol' || k === 'then' || k === 'toJSON') return undefined;
        if (/^(parent(Node|Element)|(next|previous)(Element)?Sibling|(first|last)(Element)?Child|offsetParent)$/.test(k)) return null;
        return rest[k];
      },
      set(_, k, v) {
        if (k === 'innerHTML' || k === 'outerHTML') { s.innerHTML = String(v); s.textContent = stripTags(s.innerHTML); return true; }
        if (k === 'textContent') { s.textContent = String(v); s.innerHTML = escText(v); return true; }
        if (k === 'id') { s.id = String(v); if (s.id) byKey.set(`#${s.id}`, el); return true; }
        if (k in s) { s[k] = v; return true; }
        rest[k] = v; return true;
      },
      has: () => true,
    });
    return el;
  }
  const keep = key => { if (!byKey.has(key)) byKey.set(key, element(key)); return byKey.get(key); };
  const written = id => [...byKey.values()].some(e => !e.__state.removed && typeof e.__state.innerHTML === 'string' && new RegExp(`\\sid="${id}"`).test(e.__state.innerHTML));

  // The element a selector finds, or null. A comma list finds the first. "#base.on rest": the base must exist and hold
  // every class asked of it, and the markup written to it must hold what `rest` names.
  function find(selector, scope) {
    for (const one of String(selector).split(',').map(x => x.trim()).filter(Boolean)) {
      const toks = tokens(one), first = parts(toks[0]);
      let base = scope || null, restToks = toks;
      if (!scope && first.id) {
        const known = byKey.get(`#${first.id}`);
        if (!(known && !known.__state.removed) && !SKELETON.has(first.id) && !written(first.id)) continue;
        base = keep(`#${first.id}`); base.__state.removed = false;
        if (!first.classes.every(c => base.classList.contains(c))) continue;
        restToks = toks.slice(1);
        if (!restToks.length) return base;
      }
      if (!base) { // no id to start from: found when any page written so far holds it
        const last = toks[toks.length - 1];
        if ([...byKey.values()].some(e => typeof e.__state.innerHTML === 'string' && inMarkup(e.__state.innerHTML, last))) return keep(one);
        if (inMarkup(INDEX, last)) { const el = keep(one); if (/officekit-version/.test(one)) el.content = VERSION; return el; } // in the window's own markup
        continue;
      }
      const html = base.__state.innerHTML;
      // Nothing was written to the base itself (it came inside its parent's markup): what it holds is not known, so it answers.
      if (typeof html === 'string' && !restToks.every(t => inMarkup(html, t))) continue;
      const last = parts(restToks[restToks.length - 1]);
      return last.id ? keep(`#${last.id}`) : keep(`${scope ? scope.__state.key : `#${first.id}`} ${restToks.join(' ')}`);
    }
    return null;
  }

  const listen = where => (type, fn, opts) => {
    if (where === 'document' && type === 'DOMContentLoaded') { ready.push(fn); return; }
    (listeners[where][type] ||= []).push({ fn, capture: opts === true || !!(opts && opts.capture) });
  };
  const document = loose('document');
  document.readyState = 'loading';
  document.visibilityState = 'visible';
  document.addEventListener = listen('document');
  document.removeEventListener = () => {};
  document.querySelector = sel => find(sel);
  // The 1.0.190 code run inside the bundle reaches its own elements by id and expects them: an id always answers.
  // The redesign's code asks with querySelector and checks for null: there an element must have been written.
  document.getElementById = id => keep(`#${id}`);
  document.querySelectorAll = () => [];
  document.createElement = () => element('');
  document.body = keep('body'); document.documentElement = keep('html'); document.activeElement = null;

  const stored = new Map(Object.entries(kept));
  let timerIds = 0;
  const storage = { getItem: k => (stored.has(k) ? stored.get(k) : null), setItem: (k, v) => { stored.set(k, String(v)); }, removeItem: k => { stored.delete(k); } };
  const observer = class { observe() {} disconnect() {} };
  const never = new Promise(() => {});
  const fetch = async input => {
    const url = new URL(typeof input === 'string' ? input : input.url, 'http://127.0.0.1/');
    requests.push(url.pathname);
    if (!(url.pathname in routes)) return never; // a route the test does not answer stays pending, as a slow API would
    const answer = typeof routes[url.pathname] === 'function' ? await routes[url.pathname](url) : routes[url.pathname];
    const status = answer && answer.__status ? answer.__status : 200, body = answer && answer.__status ? answer.body : answer;
    return { ok: status >= 200 && status < 300, status, headers: new Headers({ 'content-type': 'application/json' }), json: async () => body, text: async () => JSON.stringify(body), clone() { return this; } };
  };
  const page = {
    document, URL, URLSearchParams, Headers, Request, Blob, FormData, TextEncoder, TextDecoder, Intl, AbortController, atob, btoa, structuredClone, queueMicrotask,
    location: { protocol: 'http:', hostname: '127.0.0.1', search, hash: '', href: `http://127.0.0.1/${search}` }, localStorage: storage, sessionStorage: storage,
    navigator: { userAgent: 'node', platform: 'MacIntel', clipboard: {} }, crypto: globalThis.crypto, performance: { now: () => 0 }, fetch,
    // Every timer has an id of its own, also after earlier ones have run, so clearTimeout ends the one it names.
    setTimeout: (fn, ms = 0) => { const id = ++timerIds; timers.push({ fn, ms, id }); return id; }, clearTimeout: id => { const t = timers.find(x => x.id === id); if (t) t.fn = null; },
    setInterval: (fn, ms) => { intervals.push({ fn, ms }); return intervals.length; }, clearInterval() {},
    requestAnimationFrame: () => 0, cancelAnimationFrame() {},
    matchMedia: () => ({ matches: true, addEventListener() {}, addListener() {} }), getComputedStyle: () => loose('style'),
    addEventListener: listen('window'), removeEventListener() {}, devicePixelRatio: 2, innerWidth: 1440, innerHeight: 1000, open() {},
    MutationObserver: observer, ResizeObserver: observer, IntersectionObserver: observer, CSS: { escape: x => x, supports: () => false },
    Image: class {}, Audio: class {}, Event: class {}, CustomEvent: class {}, HTMLElement: class {}, Element: class {}, Node: class {},
  };
  const events = {};
  if (invoke) {
    page.__TAURI__ = {
      core: { invoke: (cmd, args) => { calls.push({ cmd, args }); return Promise.resolve().then(() => invoke(cmd, args)); } },
      event: { listen: async (name, fn) => { events[name] = fn; return () => {}; } },
    };
  }
  page.window = page; page.self = page;
  vm.createContext(page);
  // The app's own names (st, setLic, ACT, …) live inside its start-up function: `inside` reads and calls them there.
  const END = '\nOfficeKitWiring.finished();\n});';
  if (!js.includes(END)) throw new Error('parity-page: the bundle no longer ends its start-up with OfficeKitWiring.finished()');
  vm.runInContext(js.replace(END, `\nwindow.__inside=code=>eval(code);${END}`), page, { timeout: 30_000 });
  for (const listener of ready.slice()) { try { listener(); } catch (error) { thrown.push(error); } }

  const run = code => { if (typeof page.__inside !== 'function') throw new Error(`parity-page: the start-up did not finish (${thrown.map(e => e.message).join('; ')})`); return page.__inside(code); };
  // Runs the timers due within `ms` (0: the "after this script" ones the wiring uses to install its handlers).
  const runTimers = (ms = 0) => { for (const t of timers.splice(0).filter(x => (x.ms <= ms ? true : (timers.push(x), false)))) { if (t.fn) t.fn(); } };
  const tick = async (n = 6) => { for (let i = 0; i < n; i++) await new Promise(resolve => setImmediate(resolve)); };
  // An element described from itself outward ('button[data-x="1"]', '#qc', …ancestors), as a listener reads its target:
  // closest, matches, contains, dataset, getAttribute. A descendant selector needs each earlier part on an ancestor.
  function target(...chain) {
    const nodes = chain.map((d, i) => {
      const sel = typeof d === 'string' ? d : d.sel, p = parts(sel);
      const dataset = Object.fromEntries(p.attrs.filter(([k]) => k.startsWith('data-')).map(([k, v]) => [k.slice(5).replace(/-(\w)/g, (_, c) => c.toUpperCase()), v ?? '']));
      const fits = (q, at) => { const n = nodes[at].p; return (!q.tag || q.tag === n.tag) && (!q.id || q.id === n.id) && q.classes.every(c => n.classes.includes(c)) && q.attrs.every(([k, v]) => n.attrs.some(([a, x]) => a === k && (v === undefined || v === x))); };
      const node = { p, dataset, id: p.id || '', textContent: (typeof d === 'object' && d.text) || '', disabled: false, isConnected: true, value: '', checked: false,
        getAttribute: k => { const a = p.attrs.find(([n]) => n === k); return a ? a[1] ?? '' : null; }, hasAttribute: k => p.attrs.some(([n]) => n === k),
        matches: selector => String(selector).split(',').some(one => { const toks = tokens(one).map(parts); if (!toks.length || !fits(toks[toks.length - 1], i)) return false;
          let up = i + 1; for (let t = toks.length - 2; t >= 0; t--) { while (up < nodes.length && !fits(toks[t], up)) up++; if (up >= nodes.length) return false; up++; } return true; }),
        closest: selector => nodes.slice(i).find(n => n.matches(selector)) || null,
        contains: other => { const at = nodes.indexOf(other); return at >= 0 && at <= i; }, remove() {}, focus() {}, classList: { contains: c => p.classes.includes(c), add() {}, remove() {}, toggle() {} },
        querySelector: () => null, querySelectorAll: () => [] };
      return node;
    });
    return nodes[0];
  }
  // A click on such an element. It goes to the window's listeners, then the document's (capture first), in the order
  // the app registered them, until one stops it.
  function click(...chain) {
    const event = { type: 'click', target: target(...chain), stopped: false, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; },
      stopPropagation() { this.stopped = true; }, stopImmediatePropagation() { this.stopped = true; } };
    const all = [...(listeners.window.click || []).filter(l => l.capture), ...(listeners.document.click || []).filter(l => l.capture),
      ...(listeners.document.click || []).filter(l => !l.capture), ...(listeners.window.click || []).filter(l => !l.capture)];
    for (const l of all) { if (event.stopped) break; l.fn(event); }
    return event;
  }
  return { page, thrown, run, runTimers, tick, click, target, find, timers, intervals, focused, calls, requests, routes, events, listeners, stored, el: sel => find(sel) };
}
