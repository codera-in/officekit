(function (global) {
  'use strict';

  // One 42 px header row on every tool (UI item 7, approved 2026-12-04): "All tools › Tool name ⓘ".
  // The tool's own heading, eyebrow and description stay in the page for screen readers, but are visually hidden;
  // the description becomes the ⓘ text. Work-area tools (PDF editor, Screenshot editor) also carry their file,
  // page, zoom and Undo/Redo controls in this row and fill the window. Also sets the layout type on #app-main.
  const doc = global.document;
  if (!doc) return;

  // Pages that are not tools keep their own heading.
  const NON_TOOL = new Set(['tools', 'activity', 'history', 'settings', 'file-intake', 'quick-stats', 'pricing', 'global-launcher', 'ergonomics', 'clipboard']);
  const WORK_AREA = new Set(['pdf-editor', 'screenshot']);
  const NARROW_FORM = new Set(['converter', 'unlocker', 'dictate']);
  // Tools whose heading row already carries the breadcrumb-style header (info popover and tabs live in it).
  const OWN_HEAD = '.ok-devlive-head, .ok-color-head, .ok-sysov-head';
  const INTERACTIVE = 'button, a, input, select, textarea, details, summary, [tabindex]';
  const BACK = '[data-officekit-click="switchTab(\'tools\')"]';
  const SOURCE = 'ok-title-source';

  let bar = null;
  let titleNode = null;
  let infoNode = null;
  let tipNode = null;
  let slotNode = null;
  let scheduled = 0;
  let adopted = null; // the work-area head currently living in the bar slot

  const visible = el => Boolean(el && (el.offsetWidth || el.offsetHeight || el.getClientRects().length));
  const text = el => (el?.textContent || '').replace(/\s+/g, ' ').trim();

  function ensureBar() {
    if (bar) return bar;
    const column = doc.getElementById('officekit-workspace-column');
    const main = doc.getElementById('app-main');
    if (!column || !main) return null;
    bar = doc.createElement('div');
    bar.id = 'ok-toolbar';
    bar.className = 'ok-toolbar';
    bar.hidden = true;
    const crumb = doc.createElement('button');
    crumb.type = 'button';
    crumb.className = 'ok-text-link ok-toolbar__crumb';
    crumb.textContent = 'All tools';
    crumb.addEventListener('click', () => global.switchTab?.('tools'));
    const sep = doc.createElement('span');
    sep.className = 'ok-toolbar__sep';
    sep.setAttribute('aria-hidden', 'true');
    sep.textContent = '›';
    titleNode = doc.createElement('strong');
    titleNode.id = 'ok-toolbar-title';
    titleNode.className = 'ok-toolbar__title';
    const info = doc.createElement('span');
    info.className = 'ok-toolbar__info';
    infoNode = doc.createElement('span');
    infoNode.id = 'ok-toolbar-info';
    infoNode.className = 'ok-toolbar__i';
    infoNode.tabIndex = 0;
    infoNode.setAttribute('role', 'note');
    infoNode.textContent = 'i';
    tipNode = doc.createElement('span');
    tipNode.id = 'ok-toolbar-tip';
    tipNode.className = 'ok-toolbar__tip';
    tipNode.setAttribute('role', 'tooltip');
    info.append(infoNode, tipNode);
    slotNode = doc.createElement('div');
    slotNode.id = 'ok-toolbar-slot';
    slotNode.className = 'ok-toolbar__slot';
    bar.append(crumb, sep, titleNode, info, slotNode);
    column.insertBefore(bar, main);
    return bar;
  }

  function activeSection() {
    for (const section of doc.querySelectorAll('section[id^="tab-"]')) {
      if (section.parentElement?.closest('section[id^="tab-"]')) continue;
      if (visible(section)) return section;
    }
    return null;
  }

  function firstHeading(section) {
    for (const heading of section.querySelectorAll('h1')) {
      if (heading.closest('[hidden], .hidden')) continue;
      if (visible(heading)) return heading;
    }
    return null;
  }

  // The part of the page that only held the title: the heading, its eyebrow and description, and a back button.
  function titleBlock(heading, section) {
    let candidate = heading;
    for (;;) {
      const parent = candidate.parentElement;
      if (!parent || parent === section) break;
      const blocked = [...parent.querySelectorAll(INTERACTIVE)].some(el => !el.matches(BACK) && !el.closest(BACK));
      if (blocked) break;
      candidate = parent;
    }
    return candidate;
  }

  function describe(heading, block) {
    const parts = [];
    const eyebrow = heading.previousElementSibling;
    if (eyebrow && eyebrow.tagName === 'P') eyebrow.classList.add(SOURCE);
    const next = heading.nextElementSibling;
    if (next && next.tagName === 'P') {
      next.classList.add(SOURCE);
      parts.push(text(next));
    }
    for (const el of block.querySelectorAll('p')) {
      if (el !== next && el !== eyebrow && !el.classList.contains(SOURCE) && !el.querySelector(INTERACTIVE)) { el.classList.add(SOURCE); parts.push(text(el)); }
    }
    block.querySelectorAll(BACK).forEach(el => el.classList.add('ok-title-back'));
    return parts;
  }

  function extraInfo(section) {
    const parts = [];
    section.querySelectorAll('[data-ok-info]').forEach(el => {
      if (el.closest('.hidden, [hidden]')) return;
      const note = text(el);
      if (note) parts.push(note);
    });
    return parts;
  }

  function set(node, value) { if (node.textContent !== value) node.textContent = value; }

  // A head borrowed from a work-area tool goes back where it came from when the bar leaves.
  function release() {
    if (adopted && adopted.el.parentElement === slotNode) {
      if (adopted.parent?.isConnected) adopted.parent.insertBefore(adopted.el, adopted.before?.parentNode === adopted.parent ? adopted.before : null);
      else adopted.el.remove();
    }
    adopted = null;
    if (slotNode?.firstChild) slotNode.replaceChildren();
  }

  function placeBar(host) {
    const column = doc.getElementById('officekit-workspace-column');
    const main = doc.getElementById('app-main');
    if (!bar || !column || !main) return;
    if (host) {
      if (host.firstElementChild !== bar) host.prepend(bar);
    } else if (bar.parentElement !== column) column.insertBefore(bar, main);
  }

  function adoptHead(selector, host) {
    if (adopted && adopted.selector === selector && adopted.el.parentElement === slotNode && adopted.parent?.isConnected) return;
    release();
    const head = host.querySelector(selector);
    if (!head) return;
    adopted = { el: head, parent: head.parentElement, before: head.nextSibling, selector };
    slotNode.append(head);
  }

  function addCrumb(head) {
    if (head.querySelector(':scope > .ok-crumb')) return;
    const wrap = doc.createElement('span');
    wrap.className = 'ok-crumb';
    const link = doc.createElement('button');
    link.type = 'button';
    link.className = 'ok-text-link';
    link.textContent = 'All tools';
    link.addEventListener('click', () => global.switchTab?.('tools'));
    const sep = doc.createElement('span');
    sep.setAttribute('aria-hidden', 'true');
    sep.textContent = '›';
    wrap.append(link, sep);
    head.prepend(wrap);
  }

  function sync() {
    scheduled = 0;
    const main = doc.getElementById('app-main');
    if (!main || !ensureBar()) return;
    const section = activeSection();
    const id = section ? section.id.replace(/^tab-/, '') : '';
    doc.querySelectorAll('.ok-tool-section').forEach(el => { if (el !== section) el.classList.remove('ok-tool-section'); });
    const tool = Boolean(section) && !NON_TOOL.has(id) && !section.querySelector('.ok-invoices');
    const heading = tool ? firstHeading(section) : null;
    if (!tool || !heading) {
      main.dataset.okLayout = 'page';
      bar.hidden = true;
      release();
      placeBar(null);
      return;
    }
    section.classList.add('ok-tool-section');
    const layout = WORK_AREA.has(id) ? 'work' : id === 'calculators' ? 'calc' : NARROW_FORM.has(id) ? 'form' : 'wide';
    main.dataset.okLayout = layout;
    const ownHead = heading.parentElement?.matches(OWN_HEAD);
    if (ownHead) {
      addCrumb(heading.parentElement);
      bar.hidden = true;
      release();
      placeBar(null);
      return;
    }
    const block = titleBlock(heading, section);
    block.classList.add('ok-title-block');
    heading.classList.add(SOURCE);
    const parts = [...describe(heading, block), ...extraInfo(section)].filter(Boolean);
    set(titleNode, text(heading));
    const info = parts.join(' ');
    infoNode.hidden = !info;
    set(tipNode, info);
    infoNode.setAttribute('aria-label', info ? `About ${text(heading)}: ${info}` : '');
    infoNode.setAttribute('aria-describedby', 'ok-toolbar-tip');
    bar.hidden = false;
    bar.dataset.okLayout = layout;
    if (layout === 'work') {
      const host = id === 'pdf-editor' ? doc.getElementById('pdf-editor-workspace') : section;
      if (!host) { placeBar(null); return; }
      placeBar(host);
      if (id === 'pdf-editor') adoptHead('.ok-pdf-head', host);
      else adoptHead('#screenshot-filebar', host);
    } else {
      release();
      placeBar(null);
    }
  }

  function schedule() {
    if (scheduled) return;
    scheduled = global.requestAnimationFrame ? global.requestAnimationFrame(sync) : global.setTimeout(sync, 16);
  }

  // Which calculator layout: a table screen, a screen that is one answer, or a plain form.
  const TABLE_CALCS = new Set(['emi']);
  const ANSWER_CALCS = new Set(['simple-interest', 'compound', 'vat', 'freelance', 'margin', 'break-even', 'depreciation', 'percentages']);
  function calcKind() {
    const form = doc.querySelector('#tab-calculators [data-calc-form]:not(.hidden)');
    const key = form ? form.id.replace(/^calc-form-/, '') : '';
    return TABLE_CALCS.has(key) ? 'table' : ANSWER_CALCS.has(key) ? 'answer' : 'form';
  }

  function applyCalcKind() {
    const section = doc.getElementById('tab-calculators');
    if (!section) return;
    const kind = calcKind();
    if (section.dataset.okCalc !== kind) section.dataset.okCalc = kind;
    if (kind === 'form') return;
    // The method and the footnote live in the header's info text, not on the page.
    section.querySelectorAll('[data-calc-form]:not(.hidden) > p:not([data-ok-info])').forEach(p => p.setAttribute('data-ok-info', ''));
  }

  function init() {
    if (!ensureBar()) return;
    const main = doc.getElementById('app-main');
    const observer = new global.MutationObserver(() => { applyCalcKind(); schedule(); });
    observer.observe(main, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['class', 'hidden'] });
    doc.addEventListener('officekit:tab-shown', () => { applyCalcKind(); schedule(); });
    // Esc goes back to Tools, unless something else is using it.
    doc.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || event.metaKey || event.ctrlKey || event.altKey) return;
      if (!bar || bar.hidden) return;
      const target = event.target instanceof Element ? event.target : null;
      if (target && target.closest('input, textarea, select, [contenteditable="true"], dialog, details[open], [role="menu"], canvas, svg')) return;
      if (doc.querySelector('dialog[open]')) return;
      event.preventDefault();
      global.switchTab?.('tools');
    });
    applyCalcKind();
    sync();
  }

  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', init); else init();
  global.officekitToolLayout = { sync, calcKind };
})(typeof window === 'undefined' ? globalThis : window);
