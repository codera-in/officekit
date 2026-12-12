// A small DOM for view tests that build panels with createElement/textContent (no innerHTML).
// Selectors: one compound selector, optionally after ":scope > ": tag, .class, #id, [attr] and [attr="value"].

class FakeText {
  constructor(data) { this.nodeType = 3; this.data = String(data); this.parentNode = null; }
  get textContent() { return this.data; }
  set textContent(value) { this.data = String(value); }
  remove() { if (this.parentNode) this.parentNode.removeChild(this); }
}

function parseSelector(selector) {
  let text = selector.trim();
  const direct = text.startsWith(':scope >');
  if (direct) text = text.slice(':scope >'.length).trim();
  const tag = text.match(/^[a-z][a-z0-9-]*/i)?.[0]?.toLowerCase() || null;
  const classes = [...text.matchAll(/\.([A-Za-z0-9_-]+)/g)].map(match => match[1]);
  const id = text.match(/#([A-Za-z0-9_-]+)/)?.[1] || null;
  const attributes = [...text.matchAll(/\[([a-z-]+)(?:="([^"]*)")?\]/g)].map(match => [match[1], match[2]]);
  return { direct, tag, classes, id, attributes };
}

function matches(node, parsed) {
  if (node.nodeType !== 1) return false;
  if (parsed.tag && node.localName !== parsed.tag) return false;
  if (parsed.id && node.id !== parsed.id) return false;
  const names = new Set(node.className.split(/\s+/).filter(Boolean));
  if (!parsed.classes.every(name => names.has(name))) return false;
  return parsed.attributes.every(([name, value]) => {
    const actual = node.getAttribute(name);
    return actual !== null && (value === undefined || actual === value);
  });
}

export class FakeElement {
  constructor(tag, ownerDocument) {
    this.nodeType = 1;
    this.localName = tag.toLowerCase();
    this.tagName = tag.toUpperCase();
    this.ownerDocument = ownerDocument;
    this.attributes = new Map();
    this.childNodes = [];
    this.listeners = {};
    this.parentNode = null;
    this.hidden = false;
    this.disabled = false;
    this.checked = false;
    this.className = '';
    this.dataset = {};
    this.style = {};
    this.value = '';
    this.selectionStart = 0;
    this.selectionEnd = 0;
    this.focused = 0;
  }
  get children() { return this.childNodes.filter(node => node.nodeType === 1); }
  get childElementCount() { return this.children.length; }
  get id() { return this.getAttribute('id') ?? ''; }
  set id(value) { this.setAttribute('id', value); }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  getAttribute(name) { return this.attributes.has(name) ? this.attributes.get(name) : null; }
  hasAttribute(name) { return this.attributes.has(name); }
  removeAttribute(name) { this.attributes.delete(name); }
  get textContent() { return this.childNodes.map(child => child.textContent).join(''); }
  set textContent(value) { this.replaceChildren(); if (value !== '' && value !== null && value !== undefined) this.append(String(value)); }
  get classList() {
    const node = this;
    const read = () => new Set(node.className.split(/\s+/).filter(Boolean));
    return {
      add: (...names) => { const set = read(); names.forEach(name => set.add(name)); node.className = [...set].join(' '); },
      remove: (...names) => { const set = read(); names.forEach(name => set.delete(name)); node.className = [...set].join(' '); },
      contains: name => read().has(name),
      toggle: (name, force) => { const set = read(); const on = force ?? !set.has(name); if (on) set.add(name); else set.delete(name); node.className = [...set].join(' '); return on; },
    };
  }
  append(...nodes) {
    for (const node of nodes.flat()) {
      if (node === null || node === undefined || node === false) continue;
      const child = typeof node === 'object' ? node : new FakeText(node);
      if (child.parentNode) child.parentNode.removeChild(child);
      child.parentNode = this;
      this.childNodes.push(child);
    }
  }
  appendChild(node) { this.append(node); return node; }
  prepend(...nodes) {
    const existing = this.childNodes;
    this.childNodes = [];
    this.append(...nodes);
    this.childNodes.push(...existing);
  }
  after(...nodes) {
    const parent = this.parentNode;
    if (!parent) return;
    const index = parent.childNodes.indexOf(this);
    const holder = new FakeElement('div', this.ownerDocument);
    holder.append(...nodes);
    for (const node of holder.childNodes) node.parentNode = parent;
    parent.childNodes.splice(index + 1, 0, ...holder.childNodes);
  }
  removeChild(node) { this.childNodes = this.childNodes.filter(child => child !== node); node.parentNode = null; return node; }
  remove() { if (this.parentNode) this.parentNode.removeChild(this); }
  replaceChildren(...nodes) { for (const child of this.childNodes) child.parentNode = null; this.childNodes = []; this.append(...nodes); }
  contains(node) { for (let current = node; current; current = current.parentNode) if (current === this) return true; return false; }
  closest(selector) { const parsed = parseSelector(selector); for (let current = this; current && current.nodeType === 1; current = current.parentNode) if (matches(current, parsed)) return current; return null; }
  querySelectorAll(selector) {
    const parsed = parseSelector(selector);
    const found = [];
    const walk = node => {
      for (const child of node.children) {
        if (matches(child, parsed)) found.push(child);
        if (!parsed.direct) walk(child);
      }
    };
    walk(this);
    return found;
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  addEventListener(type, handler) { (this.listeners[type] ||= []).push(handler); }
  removeEventListener(type, handler) { this.listeners[type] = (this.listeners[type] || []).filter(item => item !== handler); }
  dispatch(type, init = {}) {
    const event = { type, target: this, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, stopPropagation() {}, ...init };
    if (typeof this[`on${type}`] === 'function') this[`on${type}`](event);
    for (const handler of this.listeners[type] || []) handler(event);
    return event;
  }
  click() { if (!this.disabled) this.dispatch('click'); }
  focus() { this.focused += 1; if (this.ownerDocument) this.ownerDocument.activeElement = this; }
  blur() {}
  // <dialog>: showModal() opens it; close() closes it and fires 'close', which is also what the native Escape does.
  showModal() { this.open = true; this.modalOpens = (this.modalOpens || 0) + 1; }
  close() { if (!this.open) return; this.open = false; this.dispatch('close'); }
  select() {}
  scrollIntoView() { this.scrolled = true; }
  setSelectionRange(start, end) { this.selectionStart = start; this.selectionEnd = end; }
}

export class FakeDocument {
  constructor() {
    this.all = [];
    this.listeners = {};
    this.activeElement = null;
    this.body = this.createElement('body');
  }
  createElement(tag) { const node = new FakeElement(tag, this); this.all.push(node); return node; }
  createTextNode(text) { return new FakeText(text); }
  getElementById(id) { return this.all.find(node => node.id === id && (node === this.body || this.body.contains(node))) || null; }
  querySelectorAll(selector) { return this.body.querySelectorAll(selector); }
  querySelector(selector) { return this.body.querySelector(selector); }
  addEventListener(type, handler) { (this.listeners[type] ||= []).push(handler); }
  removeEventListener(type, handler) { this.listeners[type] = (this.listeners[type] || []).filter(item => item !== handler); }
}

const shown = node => { for (let current = node; current && current.nodeType === 1; current = current.parentNode) if (current.hidden || (current.localName === 'dialog' && !current.open)) return false; return true; };

/** Buttons that count toward the 3-button limit: shown, and not text links, segments, tabs, row actions or toggles. */
export function countedButtons(root) {
  return root.querySelectorAll('button').filter(node => shown(node)
    && !/ok-text-link|ok-segment|ok-row-action/.test(node.className)
    && node.getAttribute('role') !== 'tab'
    && node.getAttribute('aria-pressed') === null);
}

/** Every element under root, root included. */
export function allElements(root, found = []) {
  if (root.nodeType === 1) found.push(root);
  for (const child of root.children || []) allElements(child, found);
  return found;
}
