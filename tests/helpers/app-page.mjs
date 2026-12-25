import vm from 'node:vm';

// A stand-in page on which the whole app bundle (dist-ui/assets/officekit-app.js) starts in Node: its top level, then
// its DOMContentLoaded listeners, as a browser runs them (one listener that throws does not stop the next). Nothing is
// drawn: every element answers anything asked of it with another stand-in, a list with an empty list, and a lookup of a
// stored value with nothing. Timers never fire and requests never answer, so only the start-up itself runs. It is for
// what the start-up decides (which wiring steps ran, how each tool is wired), not for what a page looks like.
function standIn(name) {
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
      const value = standIn(`${name}.${key}`);
      own.set(key, value);
      return value;
    },
    set(_, key, value) { own.set(key, value); return true; },
    has: () => true,
    deleteProperty(_, key) { own.delete(key); return true; },
    apply() {
      const call = name.slice(name.lastIndexOf('.') + 1);
      if (/^(querySelectorAll|getElementsBy\w+|getClientRects|keys|values|entries)$/.test(call)) return [];
      if (/^(getItem|getAttribute)$/.test(call)) return null;
      if (/^(contains|hasAttribute|matches|toggle|includes|has)$/.test(call)) return false;
      return standIn(`${name}()`);
    },
    construct: () => standIn(`new ${name}`),
  });
}

// Starts the bundle. Returns the page's globals (OfficeKitWiring, SPECS, …) and the errors its start-up threw.
export function startAppPage(js) {
  const ready = [], thrown = [];
  const document = standIn('document');
  document.readyState = 'loading';
  document.addEventListener = (type, listener) => { if (type === 'DOMContentLoaded') ready.push(listener); };
  const storage = { getItem: () => null, setItem() {}, removeItem() {} };
  const never = () => new Promise(() => {});
  const observer = class { observe() {} disconnect() {} };
  const page = {
    document, URL, URLSearchParams, Headers, Request, Blob, FormData, TextEncoder, TextDecoder, Intl, AbortController, atob, btoa, structuredClone, queueMicrotask,
    location: { protocol: 'http:', hostname: '127.0.0.1', search: '', hash: '', href: 'http://127.0.0.1/' }, localStorage: storage, sessionStorage: storage,
    navigator: { userAgent: 'node', platform: 'MacIntel', clipboard: {} }, crypto: globalThis.crypto, performance: { now: () => 0 }, fetch: never,
    setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0, clearInterval() {}, requestAnimationFrame: () => 0, cancelAnimationFrame() {},
    matchMedia: () => ({ matches: true, addEventListener() {}, addListener() {} }), getComputedStyle: () => standIn('style'),
    addEventListener() {}, removeEventListener() {}, devicePixelRatio: 2, innerWidth: 1440, innerHeight: 1000,
    MutationObserver: observer, ResizeObserver: observer, IntersectionObserver: observer, CSS: { escape: s => s, supports: () => false },
    Image: class {}, Audio: class {}, Event: class {}, CustomEvent: class {}, HTMLElement: class {}, Element: class {}, Node: class {},
  };
  page.window = page; page.self = page;
  vm.createContext(page);
  // `const` and `function` at the bundle's top level are not properties of the page: the names tests ask for are handed over.
  vm.runInContext(`${js}\n;Object.assign(window,{SPECS,TOOLS});`, page, { timeout: 30_000 });
  for (const listener of ready.slice()) {
    try { listener(); } catch (error) { thrown.push(error); }
  }
  return { page, thrown };
}
