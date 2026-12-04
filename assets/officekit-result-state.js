/* One result component for every PDF and image tool: ready, working and done look the same everywhere.
 * Ready is the tool's own form with one primary action. Working puts a spinner and a progress label on that
 * action and disables it. Done replaces the form with a green card (headline, details, "Your original is
 * unchanged", optional file row, per-file rows for a batch, optional text or table body) and a "Do another"
 * text link. The tool's action leaves the bar; the result's Download (and Copy for text or a table) takes it.
 * Approved mock: design/mocks/unlock-pdf-result.html (owner, 2026-12-04). Nothing here reads file contents. */
(function (global) {
  'use strict';
  const SAVED_FLASH_MS = 2000;
  const MAX_ROWS = 200;
  const MAX_TEXT = 300;

  const plural = (count, singular, many = `${singular}s`) => `${count.toLocaleString('en-US')} ${count === 1 ? singular : many}`;
  const clip = value => String(value ?? '').slice(0, MAX_TEXT);

  // Readable size for a byte count (KB/MB like the mock, decimal places only where they help).
  function size(bytes) {
    if (!Number.isSafeInteger(bytes) || bytes < 0) return '';
    if (bytes < 1024) return `${bytes.toLocaleString('en-US')} ${bytes === 1 ? 'byte' : 'bytes'}`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  }

  // "18.2 MB → 6.1 MB, 66% smaller." The direction is named, never hidden: a larger output says so.
  function saving(before, after) {
    if (!Number.isSafeInteger(before) || !Number.isSafeInteger(after) || before <= 0 || after < 0) return '';
    const change = Math.round(Math.abs(1 - after / before) * 100);
    const direction = after === before || change === 0 ? 'about the same size' : after < before ? `${change}% smaller` : `${change}% larger`;
    return `${size(before)} → ${size(after)}, ${direction}.`;
  }

  const original = count => (count > 1 ? 'Your originals are unchanged.' : 'Your original is unchanged.');

  // "4 of 5 PDFs compressed" when something failed, "3 images resized" when all worked.
  function batchHeadline({ ok, total, noun, verb, many }) {
    const okCount = Math.max(0, Number(ok) || 0), totalCount = Math.max(okCount, Number(total) || 0);
    const nouns = many || `${noun}s`;
    if (!okCount) return `No ${nouns} ${verb}`;
    if (okCount < totalCount) return `${okCount.toLocaleString('en-US')} of ${plural(totalCount, noun, nouns)} ${verb}`;
    return `${plural(okCount, noun, nouns)} ${verb}`;
  }

  // "Download PDF", "Download 4 PDFs", "Download 3 images".
  function downloadLabel(noun, count = 1, many) {
    return count > 1 ? `Download ${count.toLocaleString('en-US')} ${many || `${noun}s`}` : `Download ${noun}`;
  }

  // Working: the button names what is happening and cannot be pressed twice. ready() puts it back.
  function working(button, label) {
    if (!button) return;
    if (!('okReadyLabel' in button.dataset)) button.dataset.okReadyLabel = button.textContent.trim();
    button.disabled = true;
    button.setAttribute('aria-busy', 'true');
    button.classList.add('ok-result-working');
    const spinner = button.ownerDocument.createElement('span');
    spinner.className = 'ok-result-spinner';
    spinner.setAttribute('aria-hidden', 'true');
    button.replaceChildren(spinner, button.ownerDocument.createTextNode(clip(label) || 'Working…'));
  }

  function ready(button, label) {
    if (!button) return;
    const text = label ?? button.dataset.okReadyLabel;
    delete button.dataset.okReadyLabel;
    button.removeAttribute('aria-busy');
    button.classList.remove('ok-result-working');
    if (typeof text === 'string') button.textContent = text;
  }

  function el(doc, tag, className, text) {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function link(doc, text, onClick, extraClass = '') {
    const button = el(doc, 'button', `ok-text-link ${extraClass}`.trim(), clip(text));
    button.type = 'button';
    button.addEventListener('click', event => { event.preventDefault(); onClick?.(event); });
    return button;
  }

  function fileRow(doc, file) {
    const row = el(doc, 'div', 'ok-result-file');
    row.append(el(doc, 'span', 'ok-result-file__icon', file.icon || '📄'));
    const name = el(doc, 'span', 'ok-result-file__name', clip(file.name));
    name.title = clip(file.name);
    row.append(name);
    const meta = [file.size == null ? '' : size(file.size), file.meta || ''].filter(Boolean).join(' · ');
    if (meta) row.append(el(doc, 'span', 'ok-result-file__meta', meta));
    return row;
  }

  // Batch rows: a success shows its result, a failure shows the reason and a fix-it link. Failures never hide successes.
  function rowList(doc, rows) {
    const list = el(doc, 'ul', 'ok-result-rows');
    list.setAttribute('aria-label', 'Result for each file');
    for (const row of rows.slice(0, MAX_ROWS)) {
      const item = el(doc, 'li', 'ok-result-row');
      item.dataset.ok = String(Boolean(row.ok));
      item.append(el(doc, 'span', 'ok-result-row__mark', row.ok ? '✓' : '✕'));
      const body = el(doc, 'div', 'ok-result-row__body');
      const head = el(doc, 'div', 'ok-result-row__head');
      head.append(el(doc, 'span', 'ok-result-row__name', clip(row.name)));
      if (row.ok && row.detail) head.append(el(doc, 'span', 'ok-result-row__detail', clip(row.detail)));
      body.append(head);
      if (!row.ok) {
        const reason = el(doc, 'p', 'ok-result-row__error', clip(row.error || 'This file could not be processed.'));
        if (row.fix?.label && typeof row.fix.onClick === 'function') reason.append(' ', link(doc, row.fix.label, row.fix.onClick));
        body.append(reason);
      }
      item.append(body);
      list.append(item);
    }
    if (rows.length > MAX_ROWS) list.append(el(doc, 'li', 'ok-result-row ok-result-row--more', `${(rows.length - MAX_ROWS).toLocaleString('en-US')} more files`));
    return list;
  }

  /* Shows the done state in host and returns the card. spec:
   *   headline (required), detail, originals (count, adds "Your original(s) is unchanged."),
   *   file { name, size, meta, icon }, rows [{ ok, name, detail, error, fix: { label, onClick } }],
   *   body (a Node shown under the card, such as extracted text or a table), again { label, onClick }. */
  function show(host, spec = {}) {
    if (!host) return null;
    const doc = host.ownerDocument;
    clear(host);
    const card = el(doc, 'section', 'ok-result-done');
    card.setAttribute('role', 'status');
    card.setAttribute('aria-live', 'polite');
    card.setAttribute('aria-atomic', 'true');
    const top = el(doc, 'div', 'ok-result-done__top');
    top.append(el(doc, 'span', 'ok-result-done__tick', '✓'));
    const words = el(doc, 'div', 'ok-result-done__words');
    const heading = el(doc, 'h3', 'ok-result-done__headline', clip(spec.headline || 'Done'));
    words.append(heading);
    const lines = [spec.detail, spec.originals ? original(spec.originals) : ''].filter(Boolean).map(clip);
    if (lines.length) words.append(el(doc, 'p', 'ok-result-done__detail', lines.join(' ')));
    top.append(words);
    card.append(top);
    if (spec.file?.name) card.append(fileRow(doc, spec.file));
    host.append(card);
    if (Array.isArray(spec.rows) && spec.rows.length) host.append(rowList(doc, spec.rows));
    if (spec.body && typeof spec.body === 'object' && 'nodeType' in spec.body) {
      spec.body.classList?.add('ok-result-body');
      host.append(spec.body);
    }
    if (spec.again?.label) {
      const again = el(doc, 'p', 'ok-result-again');
      again.append(link(doc, spec.again.label, spec.again.onClick, 'ok-result-again__link'));
      host.append(again);
    }
    host.hidden = false;
    host.dataset.okResult = 'done';
    return card;
  }

  function clear(host) {
    if (!host) return;
    host.replaceChildren();
    host.hidden = true;
    delete host.dataset.okResult;
  }

  // Workspaces (PDF editor, Screenshot editor) do not get a done card: the bar status reads "Saved ✓" for 2 s.
  const flashTimers = new WeakMap();
  function flashSaved(slot, text = 'Saved ✓', ms = SAVED_FLASH_MS) {
    if (!slot) return;
    clearTimeout(flashTimers.get(slot));
    // 'info', not 'success': in the bar a success also raises a toast, and "Saved ✓" is the whole message.
    if (global.officekitOutcome?.show) global.officekitOutcome.show(slot, { state: 'info', text });
    else slot.textContent = text;
    slot.dataset.okSaved = 'true';
    flashTimers.set(slot, setTimeout(() => {
      delete slot.dataset.okSaved;
      if (slot.textContent === text) {
        if (global.officekitOutcome?.clear) global.officekitOutcome.clear(slot); else slot.textContent = '';
      }
    }, ms));
  }

  // After a native save the Download button becomes "Show in Finder". The path never comes from the page:
  // the native side reveals the file it just wrote.
  async function reveal() {
    const invoke = global.__TAURI__?.core?.invoke;
    if (typeof invoke !== 'function') throw Error('Show in Finder is available in the desktop app.');
    try { await invoke('result_reveal'); } catch { throw Error('Finder could not show the saved file.'); }
    return { state: 'revealed' };
  }
  // tests/result-state.test.mjs loads this file in a sandbox; everything else uses the frozen api below.
  const canReveal = () => typeof global.__TAURI__?.core?.invoke === 'function';

  const api = Object.freeze({ show, clear, working, ready, flashSaved, reveal, canReveal, size, saving, original, batchHeadline, downloadLabel, plural, SAVED_FLASH_MS });
  global.OfficeKitResultState = api;
})(typeof window !== 'undefined' ? window : globalThis);
