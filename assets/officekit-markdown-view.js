/* Developer utilities: the Markdown view (tools batch 1, TB-9).
   Write Markdown with a live preview, the escaped HTML and an outline. The preview is built from the typed block tree the
   sidecar returns (POST /api/developer/markdown-renderings) with textContent only, so nothing in a document can run or load:
   links are text with their address as a tooltip and open in the browser only on ⌘-click (external_link_open), images are
   labels. The bar holds Copy, Download… (an HTML page or a PDF, chosen in a native <dialog>) and Save .md. The draft lives
   in memory only. */
(function (global) {
  'use strict';

  const doc = global.document;
  const PATHS = Object.freeze({ render: '/api/developer/markdown-renderings', convert: '/api/developer/markdown-conversions', toc: '/api/developer/markdown-tocs' });
  const MAX_FILE_BYTES = 4 * 1024 * 1024;
  const MAX_TEXT_BYTES = 1048576;
  const MAX_TITLE_CHARS = 200;
  const MAX_TREE_DEPTH = 40;
  const DEBOUNCE_MS = 200;
  const FILE_EXTENSIONS = Object.freeze(['.md', '.markdown', '.txt']);
  const DEFAULT_NAME = 'Untitled.md';
  const LINK_SCHEMES = Object.freeze(['http:', 'https:', 'mailto:']);
  const BLOCK_TYPES = Object.freeze(['heading', 'paragraph', 'list', 'code', 'quote', 'rule', 'image', 'plain']);
  const SPAN_TYPES = Object.freeze(['text', 'strong', 'em', 'code', 'link']);
  const TOC_LEVELS = Object.freeze([['2', 'Level 2'], ['2-3', 'Levels 2 to 3'], ['2-4', 'Levels 2 to 4']]);
  const PAGES = Object.freeze([['a4', 'A4'], ['letter', 'US Letter']]);
  const MARGINS = Object.freeze([[15, 'Narrow (15 mm)'], [20, 'Normal (20 mm)'], [30, 'Wide (30 mm)']]);
  const PDF_FONT_SIZE = 11;
  const TABS = Object.freeze([['preview', 'Preview'], ['html', 'HTML'], ['outline', 'Outline']]);
  const MESSAGES = Object.freeze({
    invalid: 'Markdown input is invalid or exceeds supported limits.',
    fileType: 'Choose a .md, .markdown or .txt file.',
    fileSize: 'Choose a file up to 4 MiB.',
    fileRead: 'The file could not be read as UTF-8 text.',
    pdf: 'The PDF could not be made. Try again.',
    unsaved: 'The Markdown draft has changes that are not saved.',
    nothing: 'Write or open some Markdown first.',
    tooLong: 'The preview stops at 1 MiB of text. Shorten the document to see it.',
  });

  // ---------------------------------------------------------------- pure helpers
  const utf8Length = text => new TextEncoder().encode(text).length;
  const codePointOffset = (text, utf16Index) => Array.from(text.slice(0, utf16Index)).length;
  function lineOffset(text, line) {
    let offset = 0;
    for (let current = 1; current < line; current += 1) {
      const next = text.indexOf('\n', offset);
      if (next < 0) return text.length;
      offset = next + 1;
    }
    return offset;
  }
  function readingTime(words, minutes) {
    const count = `${Number(words).toLocaleString('en-US')} word${words === 1 ? '' : 's'}`;
    return minutes ? `${count} · ${minutes} min read` : count;
  }
  function safeLink(href) {
    if (typeof href !== 'string' || href.startsWith('#')) return null;
    try { return LINK_SCHEMES.includes(new URL(href).protocol) ? href : null; } catch (_) { return null; }
  }
  function baseName(name) {
    const clean = String(name || '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '').trim().replace(/\.(md|markdown|txt)$/i, '');
    return clean || 'Untitled';
  }
  const renderRequest = (markdown, fullPage = false, title = null) => ({ path: PATHS.render, body: fullPage ? { markdown, full_page: true, ...(title ? { title: title.slice(0, MAX_TITLE_CHARS) } : {}) } : { markdown } });
  const convertRequest = html => ({ path: PATHS.convert, body: { html } });
  const tocRequest = (markdown, cursor, levels) => ({ path: PATHS.toc, body: { markdown, cursor, levels } });
  // Options for the PDF slice's Documents to PDF request (its `documents` state shape).
  const pdfOptions = ({ page = 'a4', marginMm = 20, pageNumbers = true, toc = false, title = '' } = {}) => {
    const options = { page, marginMm: Number(marginMm), fontSize: PDF_FONT_SIZE, pageNumbers: Boolean(pageNumbers), toc: Boolean(toc) };
    if (title) options.title = String(title).slice(0, MAX_TITLE_CHARS);
    return options;
  };

  function checkSpans(spans, depth) {
    if (!Array.isArray(spans) || depth > MAX_TREE_DEPTH) throw new Error(MESSAGES.invalid);
    for (const span of spans) {
      if (!span || !SPAN_TYPES.includes(span.type)) throw new Error(MESSAGES.invalid);
      if (span.type === 'text' || span.type === 'code') { if (typeof span.text !== 'string') throw new Error(MESSAGES.invalid); }
      else checkSpans(span.children, depth + 1);
    }
  }
  function checkBlocks(blocks, depth = 0) {
    if (!Array.isArray(blocks) || depth > MAX_TREE_DEPTH) throw new Error(MESSAGES.invalid);
    for (const block of blocks) {
      if (!block || !BLOCK_TYPES.includes(block.type)) throw new Error(MESSAGES.invalid);
      if (block.type === 'heading' || block.type === 'paragraph') checkSpans(block.spans, depth + 1);
      if (block.type === 'quote') checkBlocks(block.blocks, depth + 1);
      if (block.type === 'list') { if (!Array.isArray(block.items)) throw new Error(MESSAGES.invalid); for (const item of block.items) checkBlocks(item?.blocks, depth + 1); }
    }
    return blocks;
  }
  function expectRender(data) {
    if (!data || typeof data.html !== 'string' || !Array.isArray(data.outline) || !Number.isSafeInteger(data.words) || !Number.isSafeInteger(data.reading_minutes)) throw new Error(MESSAGES.invalid);
    checkBlocks(data.blocks);
    return data;
  }

  // ---------------------------------------------------------------- blocks to DOM (textContent only)
  function el(tag, className, text) {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }
  function spanNodes(spans) {
    return spans.map(span => {
      if (span.type === 'text') return doc.createTextNode(span.text);
      if (span.type === 'code') return el('code', '', span.text);
      if (span.type === 'strong' || span.type === 'em') { const node = el(span.type); node.append(...spanNodes(span.children)); return node; }
      const node = el('span', span.href ? 'ok-md-link' : '');
      if (span.href) { node.title = span.href; node.setAttribute('title', span.href); node.dataset.href = span.href; }
      node.append(...spanNodes(span.children));
      return node;
    });
  }
  function blockNodes(blocks) {
    return blocks.map(block => {
      if (block.type === 'heading') { const node = el(`h${block.level}`, 'ok-md-heading'); node.dataset.anchor = block.anchor; node.append(...spanNodes(block.spans)); return node; }
      if (block.type === 'paragraph') { const node = el('p'); node.append(...spanNodes(block.spans)); return node; }
      if (block.type === 'list') {
        const node = el(block.ordered ? 'ol' : 'ul');
        if (block.ordered && block.start !== 1) node.setAttribute('start', String(block.start));
        for (const item of block.items) {
          const li = el('li');
          if (item.checked !== null && item.checked !== undefined) {
            const box = el('input', 'ok-md-task'); box.type = 'checkbox'; box.disabled = true; box.checked = Boolean(item.checked);
            box.setAttribute('aria-label', item.checked ? 'Done' : 'Not done');
            li.append(box);
          }
          li.append(...blockNodes(item.blocks));
          node.append(li);
        }
        return node;
      }
      if (block.type === 'code') { const pre = el('pre', 'ok-devlive-code'); pre.append(el('code', '', block.text)); return pre; }
      if (block.type === 'quote') { const node = el('blockquote'); node.append(...blockNodes(block.blocks)); return node; }
      if (block.type === 'rule') return el('hr');
      if (block.type === 'image') return el('p', 'ok-md-image', block.alt ? `[Image: ${block.alt}]` : '[Image]');
      return el('pre', 'ok-md-plain', block.text);
    });
  }

  // ---------------------------------------------------------------- state
  const md = { name: DEFAULT_NAME, saved: '', tab: 'preview', data: null, token: 0, parts: null, format: 'html' };
  const byId = id => doc.getElementById(id);
  const slice = () => global.OfficeKitDeveloperSlice;
  const editor = () => byId('devlive-md-input');
  const draft = () => editor()?.value ?? '';
  const hasUnsavedChanges = () => draft() !== md.saved;
  let renderTimer = 0;
  const scheduleRender = () => { syncFileBar(); global.clearTimeout(renderTimer); renderTimer = global.setTimeout(render, DEBOUNCE_MS); };
  const status = (text, bad = false) => md.parts?.setStatus('devlive-md-status', text, bad);
  const showError = message => md.parts?.showError('devlive-md-error', message);

  function syncFileBar() {
    const name = byId('devlive-md-name'); if (name) name.textContent = md.name;
    const dot = byId('devlive-md-dirty'); if (dot) dot.hidden = !hasUnsavedChanges();
    const empty = byId('devlive-md-empty'); if (empty) empty.hidden = draft() !== '';
  }
  function setTab(tab) {
    if (!TABS.some(([key]) => key === tab)) return;
    md.tab = tab;
    for (const [key] of TABS) {
      byId(`devlive-md-tab-${key}`)?.setAttribute('aria-selected', String(key === tab));
      const pane = byId(`devlive-md-pane-${key}`); if (pane) pane.hidden = key !== tab;
    }
  }
  function setPaste(on) {
    const box = byId('devlive-md-paste'); if (box) box.hidden = !on;
    const drop = byId('devlive-md-drop'); if (drop) drop.hidden = on;
    byId('devlive-md-mode-write')?.setAttribute('aria-pressed', String(!on));
    byId('devlive-md-mode-paste')?.setAttribute('aria-pressed', String(on));
    if (on) byId('devlive-md-html-input')?.focus();
  }

  function clearOutput() {
    md.data = null;
    byId('devlive-md-preview')?.replaceChildren();
    const html = byId('devlive-md-html'); if (html) html.textContent = '';
    byId('devlive-md-outline')?.replaceChildren();
    const words = byId('devlive-md-words'); if (words) words.textContent = '';
  }
  async function render() {
    const token = ++md.token;
    const text = draft();
    syncFileBar();
    if (!text.trim()) { clearOutput(); showError(''); return; }
    if (utf8Length(text) > MAX_TEXT_BYTES) { clearOutput(); showError(MESSAGES.tooLong); return; }
    try {
      const request = renderRequest(text, Boolean(byId('devlive-md-full-page')?.checked));
      const data = expectRender(await slice().postJson(request.path, request.body, MESSAGES.invalid));
      if (token !== md.token) return;
      md.data = data;
      byId('devlive-md-preview').replaceChildren(...blockNodes(data.blocks));
      byId('devlive-md-html').textContent = data.html;
      byId('devlive-md-outline').replaceChildren(...outlineNodes(data.outline));
      byId('devlive-md-words').textContent = readingTime(data.words, data.reading_minutes);
      showError('');
    } catch (error) {
      if (token !== md.token) return;
      showError(error?.message || MESSAGES.invalid);
    }
  }
  function outlineNodes(outline) {
    if (!outline.length) return [el('li', 'ok-devlive-hint', 'No headings yet.')];
    return outline.map(entry => {
      const li = el('li', `ok-md-outline-level-${entry.level}`);
      const go = el('button', 'ok-row-action', entry.text || '(untitled)'); go.type = 'button';
      go.onclick = () => goToLine(entry.line);
      li.append(go);
      return li;
    });
  }
  function goToLine(line) {
    const area = editor(); if (!area) return;
    const offset = lineOffset(area.value, line);
    setPaste(false);
    area.focus();
    area.setSelectionRange(offset, offset);
  }
  async function insertToc() {
    const area = editor(); if (!area) return;
    if (!area.value.trim()) { status(MESSAGES.nothing, true); return; }
    try {
      const request = tocRequest(area.value, codePointOffset(area.value, area.selectionStart || 0), byId('devlive-md-toc-levels').value);
      const data = await slice().postJson(request.path, request.body, MESSAGES.invalid);
      if (typeof data?.markdown !== 'string') throw new Error(MESSAGES.invalid);
      area.value = data.markdown;
      status(data.action === 'updated' ? 'Table of contents updated.' : 'Table of contents inserted.');
      render();
    } catch (error) { status(error?.message || MESSAGES.invalid, true); }
  }
  async function useHtml() {
    const html = byId('devlive-md-html-input')?.value || '';
    if (!html.trim()) return;
    if (hasUnsavedChanges() && draft() && !(await askReplace('Use the converted HTML', 'Replace'))) return;
    try {
      const request = convertRequest(html);
      const data = await slice().postJson(request.path, request.body, MESSAGES.invalid);
      if (typeof data?.markdown !== 'string' || !data.removed) throw new Error(MESSAGES.invalid);
      editor().value = data.markdown;
      const removed = Object.entries(data.removed).filter(([, count]) => count > 0).map(([kind, count]) => `${count} ${count === 1 ? kind.replace(/s$/, '') : kind}`);
      status(removed.length ? `Converted. Removed ${removed.join(', ')}.` : 'Converted.');
      setPaste(false);
      render();
    } catch (error) { status(error?.message || MESSAGES.invalid, true); }
  }

  // ---------------------------------------------------------------- files
  async function openFile(file) {
    if (!file) return;
    const name = String(file.name || '');
    if (!FILE_EXTENSIONS.some(ext => name.toLowerCase().endsWith(ext))) { status(MESSAGES.fileType, true); return; }
    if (file.size > MAX_FILE_BYTES) { status(MESSAGES.fileSize, true); return; }
    if (hasUnsavedChanges() && draft() && !(await askReplace(`Open ${name}`, 'Open file'))) return;
    let text;
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer()); }
    catch (_) { status(MESSAGES.fileRead, true); return; }
    editor().value = text.replace(/^﻿/, '');
    md.name = name; md.saved = editor().value;
    setPaste(false);
    status(`Opened ${name}.`);
    render();
  }
  // In-app, not window.confirm: in the desktop app that returns a promise, which reads as "yes".
  function askReplace(what, action) {
    byId('devlive-md-replace')?.close();
    const dialog = el('dialog', 'modal ok-md-dialog'); dialog.id = 'devlive-md-replace';
    dialog.setAttribute('aria-labelledby', 'devlive-md-replace-title');
    const title = el('h2', '', 'Replace the draft?'); title.id = 'devlive-md-replace-title';
    const cancel = el('button', 'btn btn-secondary', 'Cancel'); cancel.type = 'button'; cancel.id = 'devlive-md-replace-cancel';
    const open = el('button', 'btn btn-primary', action); open.type = 'button'; open.id = 'devlive-md-replace-open';
    const actions = el('div', 'ok-md-dialog-actions'); actions.append(cancel, open);
    const card = el('div', 'modal-box ok-md-dialog-card'); card.append(title, el('p', '', `${MESSAGES.unsaved} ${what} anyway?`), actions);
    dialog.append(card); global.document.body.append(dialog);
    return new Promise(resolve => {
      let replace = false;
      cancel.onclick = () => dialog.close();
      open.onclick = () => { replace = true; dialog.close(); };
      dialog.addEventListener('close', () => { dialog.remove(); resolve(replace); });
      dialog.showModal();
      cancel.focus();
    });
  }
  function wrapSelection(before, after = before, placeholder = '') {
    const area = editor();
    const start = area.selectionStart ?? 0; const end = area.selectionEnd ?? start;
    const chosen = area.value.slice(start, end) || placeholder;
    area.value = `${area.value.slice(0, start)}${before}${chosen}${after}${area.value.slice(end)}`;
    area.setSelectionRange(start + before.length, start + before.length + chosen.length);
    scheduleRender();
  }
  function prefixLines(prefix) {
    const area = editor();
    const start = area.value.lastIndexOf('\n', Math.max(0, (area.selectionStart ?? 0) - 1)) + 1;
    const endIndex = area.value.indexOf('\n', area.selectionEnd ?? start);
    const end = endIndex < 0 ? area.value.length : endIndex;
    const lines = area.value.slice(start, end).split('\n').map((line, index) => `${typeof prefix === 'function' ? prefix(index) : prefix}${line}`);
    const replaced = lines.join('\n');
    area.value = `${area.value.slice(0, start)}${replaced}${area.value.slice(end)}`;
    area.setSelectionRange(start, start + replaced.length);
    scheduleRender();
  }
  function onKey(event) {
    if (!(event.metaKey || event.ctrlKey)) return;
    const key = String(event.key || '').toLowerCase();
    let handled = true;
    if (event.shiftKey && event.code === 'Digit7') prefixLines(index => `${index + 1}. `);
    else if (event.shiftKey && event.code === 'Digit8') prefixLines('- ');
    else if (event.shiftKey) handled = false;
    else if (key === 'b') wrapSelection('**', '**', 'bold');
    else if (key === 'i') wrapSelection('*', '*', 'italic');
    else if (key === 'k') wrapSelection('[', '](https://)', 'link');
    else handled = false;
    if (handled) event.preventDefault();
  }
  function onPreviewClick(event) {
    const target = event.target?.closest?.('.ok-md-link');
    if (!target || !(event.metaKey || event.ctrlKey)) return;
    const url = safeLink(target.dataset.href);
    if (!url) return;
    event.preventDefault();
    const invoke = global.__TAURI__?.core?.invoke;
    if (typeof invoke === 'function') Promise.resolve(invoke('external_link_open', { url })).catch(() => status('The link could not be opened.', true));
  }

  // ---------------------------------------------------------------- bar and the Download dialog
  async function copyCurrent() {
    // The HTML tab copies exactly what it shows: the fragment, or the whole page when Full page is ticked.
    const text = md.tab === 'html' ? byId('devlive-md-html')?.textContent : draft();
    if (!text) { status(MESSAGES.nothing, true); return; }
    await md.parts.copy(text, 'devlive-md-status', md.tab === 'html' ? 'HTML copied.' : 'Markdown copied.');
  }
  async function saveMarkdown() {
    const text = draft();
    if (!text) { status(MESSAGES.nothing, true); return; }
    const name = `${baseName(md.name)}.md`;
    await md.parts.saveFile(new Blob([text], { type: 'text/markdown;charset=utf-8' }), name, 'devlive-md-status');
    if (byId('devlive-md-status')?.dataset.devliveTone !== 'bad') { md.name = name; md.saved = text; syncFileBar(); }
  }
  function setFormat(format) {
    md.format = format;
    for (const key of ['html', 'pdf']) byId(`devlive-md-format-${key}`)?.setAttribute('aria-pressed', String(key === format));
    const pdf = byId('devlive-md-pdf-options'); if (pdf) pdf.hidden = format !== 'pdf';
  }
  function openDialog() {
    if (!draft().trim()) { status(MESSAGES.nothing, true); return; }
    byId('devlive-md-download-name').value = baseName(md.name);
    setFormat(md.format);
    byId('devlive-md-dialog').showModal();
    byId('devlive-md-download-name').focus();
  }
  const closeDialog = () => byId('devlive-md-dialog')?.close();
  // Documents to PDF through the PDF slice, so the request is validated and the response's content type, size and
  // %PDF- signature are checked the same way. A refusal shows the route's fixed message; a server failure our own.
  async function postPdf(markdown, options) {
    const pdf = global.OfficeKitPdfSlice;
    if (!pdf) throw new Error(MESSAGES.pdf);
    const request = pdf.buildRequest('documents', [], { ...options, text: markdown, sourceFormat: 'markdown' });
    try {
      return (await pdf.send(request, (...args) => global.fetch(...args), path => global.officekitApiUrl(path))).blob;
    } catch (error) {
      if (error?.name !== 'PdfSliceError') throw new Error(slice().MESSAGES.network);
      throw new Error(Number(error.status) >= 500 ? MESSAGES.pdf : error.message);
    }
  }
  async function download() {
    const name = baseName(byId('devlive-md-download-name').value);
    const title = name === 'Untitled' ? '' : name;
    closeDialog();
    try {
      if (md.format === 'pdf') {
        const options = pdfOptions({ page: byId('devlive-md-page').value, marginMm: byId('devlive-md-margin').value, pageNumbers: byId('devlive-md-page-numbers').checked, toc: byId('devlive-md-pdf-toc').checked, title });
        const blob = await postPdf(draft(), options);
        await md.parts.saveFile(blob, `${name}.pdf`, 'devlive-md-status');
      } else {
        const request = renderRequest(draft(), true, title);
        const data = expectRender(await slice().postJson(request.path, request.body, MESSAGES.invalid));
        await md.parts.saveFile(new Blob([data.html], { type: 'text/html;charset=utf-8' }), `${name}.html`, 'devlive-md-status');
      }
    } catch (error) { status(error?.message || MESSAGES.pdf, true); }
  }
  function buildDialog(parts) {
    // Native <dialog> + showModal(): the focus stays inside and Escape closes it.
    const dialog = el('dialog', 'modal ok-md-dialog'); dialog.id = 'devlive-md-dialog';
    dialog.setAttribute('aria-labelledby', 'devlive-md-dialog-title');
    const formats = el('div', 'ok-segmented ok-devlive-seg'); formats.setAttribute('role', 'group'); formats.setAttribute('aria-label', 'Format');
    for (const [key, label] of [['html', 'HTML page'], ['pdf', 'PDF']]) {
      const segment = el('button', 'ok-segment', label); segment.type = 'button'; segment.id = `devlive-md-format-${key}`; segment.setAttribute('aria-pressed', String(key === md.format));
      segment.onclick = () => setFormat(key);
      formats.append(segment);
    }
    const pdf = el('div', 'ok-md-dialog-options'); pdf.id = 'devlive-md-pdf-options'; pdf.hidden = true;
    const margin = parts.select('devlive-md-margin', MARGINS, 'Margins'); margin.value = '20';
    pdf.append(parts.select('devlive-md-page', PAGES, 'Page size'), margin, checkbox('devlive-md-page-numbers', 'Page numbers', true), checkbox('devlive-md-pdf-toc', 'Table of contents', false));
    const nameLabel = el('label', 'ok-devlive-hint', 'File name ');
    const name = el('input', 'ok-devlive-select'); name.id = 'devlive-md-download-name'; name.type = 'text'; name.maxLength = MAX_TITLE_CHARS; name.autocomplete = 'off'; nameLabel.append(name);
    const cancel = parts.button('Cancel', 'devlive-md-dialog-cancel', 'btn btn-secondary'); cancel.onclick = closeDialog;
    const save = parts.button('Download', 'devlive-md-dialog-download'); save.onclick = download;
    const actions = el('div', 'ok-md-dialog-actions'); actions.append(cancel, save);
    const title = el('h2', '', 'Download'); title.id = 'devlive-md-dialog-title';
    const card = el('div', 'modal-box ok-md-dialog-card'); card.append(title, formats, pdf, nameLabel, actions);
    dialog.append(card);
    dialog.addEventListener('close', () => byId('devlive-md-download')?.focus());
    return dialog;
  }
  function checkbox(id, label, checked) {
    const wrap = el('label', 'ok-devlive-hint ok-dev-check');
    const box = el('input'); box.type = 'checkbox'; box.id = id; box.checked = checked;
    wrap.append(box, doc.createTextNode(` ${label}`));
    return wrap;
  }

  // ---------------------------------------------------------------- the view
  function build(panel, parts) {
    md.parts = parts;
    panel.setAttribute('aria-labelledby', 'devlive-md-title');
    const fileBar = el('div', 'ok-devlive-head ok-md-filebar');
    const name = el('span', 'ok-md-name', md.name); name.id = 'devlive-md-name';
    const dot = el('span', 'ok-md-dirty', '●'); dot.id = 'devlive-md-dirty'; dot.hidden = true; dot.setAttribute('aria-label', 'Unsaved changes'); dot.title = 'Unsaved changes';
    const words = el('span', 'ok-devlive-hint'); words.id = 'devlive-md-words';
    const picker = el('input'); picker.type = 'file'; picker.id = 'devlive-md-file'; picker.accept = FILE_EXTENSIONS.join(','); picker.hidden = true;
    picker.addEventListener('change', () => { openFile(picker.files?.[0]); picker.value = ''; });
    const openLink = parts.link('Open file…', 'devlive-md-open', () => picker.click());
    fileBar.append(name, dot, words, openLink, picker);

    const modes = el('div', 'ok-segmented ok-devlive-seg ok-md-modes'); modes.setAttribute('role', 'group'); modes.setAttribute('aria-label', 'Input');
    for (const [key, label] of [['write', 'Write Markdown'], ['paste', 'Paste HTML']]) {
      const segment = el('button', 'ok-segment', label); segment.type = 'button'; segment.id = `devlive-md-mode-${key}`; segment.setAttribute('aria-pressed', String(key === 'write'));
      segment.onclick = () => setPaste(key === 'paste');
      modes.append(segment);
    }

    const paste = el('div', 'ok-devlive-field ok-md-paste'); paste.id = 'devlive-md-paste'; paste.hidden = true;
    const htmlInput = el('textarea', 'ok-devlive-input'); htmlInput.id = 'devlive-md-html-input'; htmlInput.placeholder = 'Paste HTML here'; htmlInput.setAttribute('aria-label', 'HTML to convert'); htmlInput.spellcheck = false;
    paste.append(htmlInput, parts.link('Use in editor', 'devlive-md-use-html', useHtml));

    const drop = el('div', 'ok-devlive-field ok-md-drop'); drop.id = 'devlive-md-drop';
    const area = el('textarea', 'ok-devlive-input ok-md-editor'); area.id = 'devlive-md-input'; area.spellcheck = true; area.setAttribute('aria-label', 'Markdown');
    area.addEventListener('input', scheduleRender);
    area.addEventListener('keydown', onKey);
    drop.addEventListener('dragover', event => { event.preventDefault(); drop.dataset.dragging = 'true'; });
    drop.addEventListener('dragleave', () => { delete drop.dataset.dragging; });
    drop.addEventListener('drop', event => { event.preventDefault(); delete drop.dataset.dragging; openFile(event.dataTransfer?.files?.[0]); });
    // The empty state lies over the empty editor, so typing does not move anything.
    const empty = el('p', 'ok-devlive-hint ok-md-empty'); empty.id = 'devlive-md-empty';
    empty.append(el('span', '', 'Start typing, or drop a .md or .txt file '), parts.link('Open file…', 'devlive-md-empty-open', () => picker.click()), doc.createTextNode(' '),
      parts.link('Paste HTML to convert', 'devlive-md-empty-paste', () => setPaste(true)));
    drop.append(area, empty);
    const input = el('div', 'ok-devlive-field'); input.append(modes, drop, paste);

    const tabs = el('div', 'ok-segmented ok-devlive-seg'); tabs.setAttribute('role', 'tablist'); tabs.setAttribute('aria-label', 'Markdown output');
    for (const [key, label] of TABS) {
      const tab = el('button', 'ok-segment', label); tab.type = 'button'; tab.id = `devlive-md-tab-${key}`; tab.setAttribute('role', 'tab'); tab.setAttribute('aria-selected', String(key === md.tab));
      tab.onclick = () => setTab(key);
      tabs.append(tab);
    }
    const preview = el('article', 'ok-md-preview'); preview.id = 'devlive-md-preview';
    preview.addEventListener('click', onPreviewClick);
    const previewPane = el('div', 'ok-md-pane'); previewPane.id = 'devlive-md-pane-preview'; previewPane.append(preview);
    const html = el('pre', 'ok-devlive-code'); html.id = 'devlive-md-html'; html.tabIndex = 0; html.setAttribute('aria-label', 'HTML');
    const htmlPane = el('div', 'ok-md-pane'); htmlPane.id = 'devlive-md-pane-html'; htmlPane.hidden = true;
    const fullPage = checkbox('devlive-md-full-page', 'Full page', false);
    fullPage.querySelector('input').addEventListener('change', render);
    htmlPane.append(fullPage, html);
    const outline = el('ol', 'ok-md-outline'); outline.id = 'devlive-md-outline';
    const levels = parts.select('devlive-md-toc-levels', TOC_LEVELS, 'Table of contents levels'); levels.value = '2-3';
    const tocRow = el('p', 'ok-devlive-hint'); tocRow.append(levels, doc.createTextNode(' '), parts.link('Insert table of contents', 'devlive-md-insert-toc', insertToc));
    const outlinePane = el('div', 'ok-md-pane'); outlinePane.id = 'devlive-md-pane-outline'; outlinePane.hidden = true; outlinePane.append(outline, tocRow);
    const out = el('div', 'ok-devlive-field'); out.append(tabs, previewPane, htmlPane, outlinePane);

    const split = el('div', 'ok-dev-text-split'); split.append(input, out);
    const body = el('div', 'ok-devlive-body'); body.append(fileBar, parts.errorLine('devlive-md-error'), split);

    const copyButton = Object.assign(parts.button('Copy', 'devlive-md-copy', 'btn btn-secondary'), { onclick: copyCurrent });
    const downloadButton = Object.assign(parts.button('Download…', 'devlive-md-download', 'btn btn-secondary'), { onclick: openDialog });
    const saveButton = Object.assign(parts.button('Save .md', 'devlive-md-save'), { onclick: saveMarkdown });
    const about = [
      'Write Markdown with a live preview. Runs on this Mac; the draft is kept only while OfficeKit is open.',
      '⌘B bold, ⌘I italic, ⌘K link, ⌘⇧7 numbered list, ⌘⇧8 bulleted list. Files up to 4 MiB.',
      '⌘-click a link to open it in your browser. Images are not loaded.',
    ].map(text => parts.note(text));
    panel.append(parts.head('Developer utilities', 'devlive-md-title', about),
      body, parts.dock('Markdown actions', 'devlive-md-status', [copyButton, downloadButton, saveButton]));
    // Outside the panel, so a view that gets hidden cannot leave an invisible modal over the app.
    byId('devlive-md-dialog')?.remove();
    doc.body.append(buildDialog(parts));
    syncFileBar();
  }

  function applyPreset(preset) {
    if (!preset || typeof preset !== 'object' || !byId('devlive-dev-markdown-panel')) return;
    if (preset.view === 'html' || preset.view === 'outline' || preset.view === 'preview') setTab(preset.view);
    if (preset.paste === true) setPaste(true);
    if (preset.view === 'outline') byId('devlive-md-insert-toc')?.focus();
  }

  // The window close path: the main window only hides, so the draft survives; a reload or quit asks first.
  global.addEventListener?.('beforeunload', event => {
    if (!editor() || !hasUnsavedChanges()) return;
    event.preventDefault();
    event.returnValue = MESSAGES.unsaved;
  });

  global.OfficeKitMarkdownView = Object.freeze({ build, applyPreset, render, hasUnsavedChanges, blockNodes, expectRender, checkBlocks, renderRequest, convertRequest, tocRequest, pdfOptions, lineOffset, codePointOffset, readingTime, safeLink, baseName, PATHS, MESSAGES, MAX_TEXT_BYTES, utf8Length });
})(window);
