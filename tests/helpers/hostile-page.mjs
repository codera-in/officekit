import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { writeAppBundle } from '../../scripts/build-app-ui.mjs';
import { startAppPage } from './app-page.mjs';

// For tests that hand the redesigned app hostile values (a file name, an API answer, a saved record) and read the
// markup its own render code writes. The bundle is built from ui/ as it ships and started on the stand-in page
// (app-page.mjs); one line is added before the start-up finishes so a test can reach the names inside the start-up
// function (esc, resultHTML, BESPOKE, …). Every selector the app asks for answers with one stand-in element per
// selector, so what the app wrote to `#v-tool` or `#status` can be read back.

// Markup, an attribute break in each quote style, and a script.
export const HOSTILE = Object.freeze({
  tag: '<img src=x onerror=alert(1)>',
  script: '"><script>alert(2)</script>',
  double: '" autofocus onfocus="alert(3)',
  single: "' onmouseover='alert(4)",
});
export const EVIL = Object.values(HOSTILE).join(' ');

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", '#39': "'", '#x27': "'", nbsp: '\u00a0' };
const decode = s => String(s).replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (all, name) => {
  const key = name.toLowerCase();
  if (key in ENTITIES) return ENTITIES[key];
  if (key[0] !== '#') return all;
  const code = key[1] === 'x' ? parseInt(key.slice(2), 16) : parseInt(key.slice(1), 10);
  return Number.isFinite(code) ? String.fromCodePoint(code) : all;
});

const RAW_TEXT = new Set(['script', 'style', 'textarea']);

// Reads markup the way a browser's tokenizer does, far enough to say which elements and attributes it would make:
// a tag name ends at whitespace, / or >; an attribute value is quoted with " or ', or runs to whitespace or >.
export function readMarkup(html) {
  const source = String(html), tags = [];
  let text = '', at = 0;
  while (at < source.length) {
    const lt = source.indexOf('<', at);
    if (lt < 0) { text += source.slice(at); break; }
    text += source.slice(at, lt);
    if (source.startsWith('<!--', lt)) { const end = source.indexOf('-->', lt + 4); at = end < 0 ? source.length : end + 3; continue; }
    const open = /^<(\/?)([a-zA-Z][^\s/>]*)/.exec(source.slice(lt, lt + 200));
    if (!open) { text += '<'; at = lt + 1; continue; }
    const name = open[2].toLowerCase(), attrs = {};
    let j = lt + open[0].length;
    for (;;) {
      while (j < source.length && /[\s/]/.test(source[j])) j++;
      if (j >= source.length) break;
      if (source[j] === '>') { j++; break; }
      let start = j;
      if (source[j] === '=') j++; // a stray = starts an attribute name, as the tokenizer has it
      while (j < source.length && !/[\s/>=]/.test(source[j])) j++;
      const attr = source.slice(start, j).toLowerCase();
      while (j < source.length && /\s/.test(source[j])) j++;
      let value = '';
      if (source[j] === '=') {
        j++;
        while (j < source.length && /\s/.test(source[j])) j++;
        const quote = source[j];
        if (quote === '"' || quote === "'") {
          const end = source.indexOf(quote, j + 1);
          value = source.slice(j + 1, end < 0 ? source.length : end);
          j = end < 0 ? source.length : end + 1;
        } else {
          start = j;
          while (j < source.length && !/[\s>]/.test(source[j])) j++;
          value = source.slice(start, j);
        }
      }
      if (attr && !(attr in attrs)) attrs[attr] = decode(value);
    }
    at = j;
    if (open[1]) continue;
    const tag = { name, attrs, raw: '' };
    tags.push(tag);
    if (RAW_TEXT.has(name)) {
      const close = source.toLowerCase().indexOf(`</${name}`, at);
      tag.raw = source.slice(at, close < 0 ? source.length : close);
      if (name === 'textarea') text += tag.raw;
      at = close < 0 ? source.length : close;
    }
  }
  return { tags, text: decode(text) };
}

const URL_ATTRS = ['href', 'src', 'action', 'formaction', 'xlink:href', 'data'];

// What in this markup would run or load something because of a hostile value: an element the payloads spell
// (script, an img of "x", iframe, object, embed), any on* attribute, autofocus, srcdoc, or a javascript: address.
export function liveParts(html) {
  const found = [];
  for (const { name, attrs } of readMarkup(html).tags) {
    if (['script', 'iframe', 'object', 'embed'].includes(name)) found.push(`<${name}>`);
    if (name === 'img' && attrs.src === 'x') found.push('<img src=x>');
    for (const [attr, value] of Object.entries(attrs)) {
      if (/^on/.test(attr)) found.push(`${name} ${attr}=`);
      if (attr === 'autofocus' || attr === 'srcdoc') found.push(`${name} ${attr}`);
      if (URL_ATTRS.includes(attr) && /^\s*javascript:/i.test(value)) found.push(`${name} ${attr}=javascript:`);
    }
  }
  return found;
}

// True when the value is on the page as words: in the text, or whole inside an attribute's value.
export function showsAsText(html, value) {
  const { tags, text } = readMarkup(html);
  return text.includes(value) || tags.some(tag => Object.values(tag.attrs).some(v => v.includes(value)));
}

const START_END = '\nOfficeKitWiring.finished();\n';
let built;

async function bundle() {
  if (!built) {
    built = (async () => {
      const out = await mkdtemp(path.join(os.tmpdir(), 'officekit-hostile-'));
      try {
        await writeAppBundle({ root: new URL('../..', import.meta.url).pathname, outDir: out });
        const js = await readFile(path.join(out, 'officekit-app.js'), 'utf8');
        if (!js.includes(START_END)) throw new Error('the bundle no longer ends its start-up with OfficeKitWiring.finished()');
        return js.replace(START_END, `\nwindow.__inside=code=>eval(code);${START_END}`);
      } finally { await rm(out, { recursive: true, force: true }); }
    })();
  }
  return built;
}

// Starts the app. `inside(code)` evaluates code inside the start-up function; `slot(selector)` is the element the app
// gets for that selector, and `wrote(selector)` the markup it last set there. `answer` replaces the page's fetch.
export async function openApp({ licence = 'active', edit = js => js } = {}) {
  const { page, thrown } = startAppPage(edit(await bundle()));
  if (thrown.length) throw thrown[0];
  const inside = page.__inside, slots = new Map(), lookup = page.document.querySelector;
  const slot = selector => { if (!slots.has(selector)) slots.set(selector, lookup(selector)); return slots.get(selector); };
  page.document.querySelector = slot;
  page.document.getElementById = id => slot(`#${id}`);
  // Elements the app makes itself (a notification card, a file input) are kept too.
  const made = [], create = page.document.createElement;
  page.document.createElement = tag => { const el = create(tag); el.madeAs = String(tag).toLowerCase(); made.push(el); return el; };
  inside('st').lic = licence;
  const markup = el => (typeof el.innerHTML === 'string' ? el.innerHTML : '');
  const wrote = selector => markup(slot(selector));
  // Everything the app has written since the last clear(), wherever it wrote it.
  const all = () => [...slots.values(), ...made].map(markup).filter(Boolean).join('\n');
  const clear = () => { slots.clear(); made.length = 0; };
  const said = selector => { const value = slot(selector).textContent; return typeof value === 'string' ? value : ''; };
  const answer = respond => { page.fetch = async (url, init) => respond(String(url), init || {}); };
  const json = (body, status = 200) => ({ ok: status >= 200 && status < 300, status, headers: new Headers({ 'content-type': 'application/json' }), json: async () => body, text: async () => JSON.stringify(body), blob: async () => new Blob([JSON.stringify(body)]) });
  const settle = async (turns = 12) => { for (let i = 0; i < turns; i++) await new Promise(resolve => setImmediate(resolve)); };
  return { page, inside, slot, wrote, said, all, clear, made, answer, json, settle };
}
