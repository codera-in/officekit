import fs from 'node:fs';
import { startAppPage } from './app-page.mjs';

// The shipped bundle (dist-ui/assets/officekit-app.js) started on the stand-in page, with a way in: the app and its
// wiring run inside one start-up function, so one line is added to the bundle text before it runs that lets a test
// ask for a name from inside it (BESPOKE, st, SPECS…). Product code is run as shipped; only the test's copy of the text
// has the extra line. A page is opened as the app opens it (its BESPOKE page function on #v-tool), the local API and the
// native shell are the test's, and what the page drew is read back as the HTML it wrote.
const bundle = fs.readFileSync(new URL('../../dist-ui/assets/officekit-app.js', import.meta.url), 'utf8');
const END = '\nOfficeKitWiring.finished();\n});';

// `withoutEscaping` takes the shared escaper out of the test's copy of the bundle: it is how a hostile-input test shows
// that it goes red when a value is written unescaped.
const ESC = "const esc=s=>String(s??'').replace(/[&<>\"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','\"':'&quot;',\"'\":'&#39;'}[c]));";
export function openApp({ lic = 'active', fetch = async () => ({ ok: false, status: 404, json: async () => ({ detail: 'Not found.' }) }), native = null, withoutEscaping = false, broken = null } = {}) {
  // `broken` is [shipped text, text to run instead]: a test breaks one rule in its copy to show it would notice.
  let js = bundle.replace(END, `\nwindow.__inside=code=>eval(code);${END}`);
  if (broken) {
    if (!js.includes(broken[0])) throw new Error(`system-parity-page: the bundle no longer has ${broken[0]}`);
    js = js.replace(broken[0], broken[1]);
  }
  if (js === bundle) throw new Error('system-parity-page: the end of the start-up moved; update END');
  if (withoutEscaping) {
    if (!js.includes(ESC)) throw new Error('system-parity-page: the shared escaper changed; update ESC');
    js = js.replace(ESC, "const esc=s=>String(s??'');");
  }
  // The stand-in page watches nothing; the watchers the app registers are kept so a test can say "the page changed".
  js = js.replace("'use strict';", "'use strict';\nwindow.__watchers=[];window.MutationObserver=class{constructor(fn){window.__watchers.push(fn);}observe(){}disconnect(){}};");
  const { page, thrown } = startAppPage(js);
  if (thrown.length) throw thrown[0];
  const inside = page.__inside;
  // One element per selector, so a handler the page sets on #sto-go is the one a test presses.
  const elements = new Map();
  const make = page.document.createElement;
  const find = selector => { if (!elements.has(selector)) elements.set(selector, make('div')); return elements.get(selector); };
  page.document.querySelector = find;
  page.document.getElementById = id => find(`#${id}`);
  page.document.hidden = false;
  page.document.hasFocus = () => true;
  const requests = [], invokes = [];
  page.fetch = async (url, init = {}) => {
    const path = String(url).replace(/^https?:\/\/[^/]+/, '');
    requests.push({ path, method: init.method || 'GET', body: typeof init.body === 'string' ? JSON.parse(init.body) : null });
    return fetch(path, init);
  };
  if (native) {
    page.__TAURI__ = { core: { invoke: async (command, args) => {
      invokes.push({ command, args: args === undefined ? undefined : JSON.parse(JSON.stringify(args)) });
      if (!Object.hasOwn(native, command)) throw 'Unknown command';
      return native[command](args);
    } }, event: { listen: async () => () => {} } };
  }
  // What the page says in the action bar, in a sheet and in a toast.
  page.__seen = { bar: null, sheets: [], toasts: [] };
  inside(`(()=>{ const b=ownBar, s=sheet, t=toast;
    ownBar=function(status,btns,cls){ window.__seen.bar={status,btns:(btns||[]).filter(Boolean),cls}; return b.apply(this,arguments); };
    sheet=function(html){ window.__seen.sheets.push(html); return s.apply(this,arguments); };
    toast=function(msg){ window.__seen.toasts.push(String(msg)); return t.apply(this,arguments); };
    st.lic=${JSON.stringify(lic)}; })()`);
  const view = find('#v-tool');
  let seq = 0;
  // Opens a tool's page as openTool does once the catalogue is in: the tool, its spec, the view, then its page function.
  function open(id, tool = {}) {
    page.__tool = { id, n: tool.n || id, c: tool.c || 'System', d: '', free: tool.free === true };
    return inside(`(()=>{ const t=window.__tool, spec=SPECS[t.id]; if(!spec) throw Error('no spec for '+t.id);
      BYID[t.id]=t; st.view='tool'; st.tool=t.id; st.spec=spec; st.openSeq=${++seq}+1000;
      BESPOKE[spec.custom](spec,document.querySelector('#v-tool'),t); return spec.custom; })()`);
  }
  // A press on the element that carries these attributes (data-su="…"), as a delegated click handler reads it.
  function target(attributes) {
    const dataset = {};
    for (const [name, value] of Object.entries(attributes)) if (name.startsWith('data-')) dataset[name.slice(5).replace(/-(\w)/g, (_, c) => c.toUpperCase())] = value;
    const names = Object.keys(attributes);
    const hit = selector => names.some(name => selector.includes(`[${name}]`) || selector.includes(`[${name}=`));
    const el = { dataset, getAttribute: name => (name in attributes ? attributes[name] : null), closest: selector => (hit(selector) ? el : null), matches: hit, click() {}, focus() {} };
    return el;
  }
  const press = attributes => view.onclick({ target: target(attributes), preventDefault() {}, stopPropagation() {}, stopImmediatePropagation() {} });
  const settle = async (rounds = 30) => { for (let i = 0; i < rounds; i += 1) await new Promise(resolve => setImmediate(resolve)); };
  // The page's watchers run as they do after the view changed; what one of them adds to `selector` is returned.
  function added(selector) {
    const html = [], el = find(selector);
    el.dataset = {};
    el.insertAdjacentHTML = (_, text) => html.push(String(text));
    for (const watcher of page.__watchers) { try { watcher([]); } catch { /* a watcher of another page, with nothing to read here */ } }
    return html.join('');
  }
  const labels = () => Array.from(page.__seen.bar.btns, button => String(button.l));
  return { page, inside, view, find, open, press, settle, added, labels, requests, invokes, seen: page.__seen, html: () => String(view.innerHTML) };
}

// What a hostile value must never become once it is written as HTML: an element or an attribute of its own.
export const HOSTILE = ['<img src=x onerror=alert(1)>', '"><script>alert(1)</script>', `x" onmouseover="alert(1)`, `x' onfocus='alert(1)`];
// The tags and attributes the page wrote, read as a browser's tokenizer would: quoted attribute values are skipped whole.
export function liveMarkup(html) {
  const tags = [], attributes = [];
  const re = /<([a-zA-Z][\w:-]*)((?:\s+[^\s"'<>\/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'<>]+))?)*)\s*\/?>/g;
  for (const m of html.matchAll(re)) {
    tags.push(m[1].toLowerCase());
    for (const a of m[2].matchAll(/([^\s"'<>\/=]+)(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'<>]+))?/g)) attributes.push(a[1].toLowerCase());
  }
  return { tags, attributes };
}
// Nothing from a payload is live: no script, img, svg or iframe element the page does not draw itself, no on* handler.
export function assertInert(html, label = 'markup') {
  const { tags, attributes } = liveMarkup(html);
  const handlers = attributes.filter(name => /^on/.test(name));
  if (handlers.length) throw new Error(`${label}: a payload became a live handler (${handlers.join(', ')})`);
  for (const tag of ['script', 'iframe', 'object', 'embed']) if (tags.includes(tag)) throw new Error(`${label}: a payload became a live <${tag}>`);
  if (/<img\b[^>]*\bsrc\s*=\s*x\b/i.test(html.replace(/"[^"]*"/g, '""'))) throw new Error(`${label}: a payload became a live <img>`);
}
