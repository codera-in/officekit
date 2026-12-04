/* Compare > Text (UI item 21): paste two texts. When both are JSON they are compared by structure and the changes are listed
   by path; otherwise it is a line diff. This replaces JSON Compare and Text Diff and reuses their engines
   (/api/developer/json-diffs and /api/developer/text-diffs). Nothing typed here is saved, logged or sent anywhere but the
   local API. Every result reaches the page through textContent. */
(function (global) {
  'use strict';

  const doc = global.document;
  const DEBOUNCE_MS = 150;
  const MAX_BYTES = 1048576;
  const VIEWS = Object.freeze([['changes', 'Changes'], ['side', 'Side by side'], ['plain', 'As plain text']]);
  const state = { original: '', changed: '', view: 'changes', format: 'patch', json: null, text: null, textError: '', jsonMode: false, token: 0, page: null, tooLarge: false };

  const slice = () => global.OfficeKitDeveloperSlice;
  const byId = id => doc.getElementById(id);
  const el = (tag, className, text) => {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  };
  const utf8 = value => new TextEncoder().encode(value).length;

  // ---------------------------------------------------------------- pure helpers
  // True only when the text is non-empty and parses as JSON.
  function parsesAsJson(value) {
    if (typeof value !== 'string' || value.trim() === '') return false;
    try { JSON.parse(value); return true; } catch (_) { return false; }
  }
  const bothJson = (original, changed) => parsesAsJson(original) && parsesAsJson(changed);
  const tooLarge = (original, changed) => utf8(original) > MAX_BYTES || utf8(changed) > MAX_BYTES;
  function changeText(change) {
    const show = value => (value === null || value === undefined ? '' : String(value));
    if (change.kind === 'added') return `added ${show(change.after)}`.trim();
    if (change.kind === 'removed') return 'removed';
    return `${show(change.before)} → ${show(change.after)}`.trim();
  }
  const where = change => (change.path === '' || change.path === undefined ? '(root)' : change.path);
  // The text copied by Copy changes: a patch or Markdown, as chosen in the ⓘ note.
  function exportText({ view, format, json, text, jsonMode }) {
    if (jsonMode && json && view === 'changes') {
      if (!json.changes.length) return '';
      if (format === 'markdown') {
        const cell = value => String(value).replaceAll('|', '\\|').replaceAll('\n', ' ');
        return `| Where | Change |\n| --- | --- |\n${json.changes.map(change => `| ${cell(where(change))} | ${cell(changeText(change))} |`).join('\n')}\n`;
      }
      return `${json.changes.map(change => `${where(change)}: ${changeText(change)}`).join('\n')}\n`;
    }
    if (!text || !text.patch) return '';
    return format === 'markdown' ? slice().markdownFence(text.patch) : text.patch;
  }
  function changeCount({ jsonMode, json, text }) {
    if (jsonMode && json) return json.changes.length;
    if (text && text.stats) return Number(text.stats.deleted) + Number(text.stats.changed) + Number(text.stats.inserted);
    return 0;
  }

  // ---------------------------------------------------------------- page
  function pane(id, label, key) {
    const wrap = el('div', 'ok-devlive-pane');
    const ph = el('div', 'ok-devlive-ph'); const b = el('b', '', label);
    const clear = el('button', 'ok-text-link', 'Clear'); clear.type = 'button'; clear.id = `${id}-clear`; clear.setAttribute('aria-label', `Clear ${label.toLowerCase()} text`);
    ph.append(b, clear);
    const area = el('textarea', 'ok-ct-area'); area.id = id; area.spellcheck = false; area.autocomplete = 'off'; area.value = state[key]; area.setAttribute('aria-label', `${label} text`); area.placeholder = key === 'original' ? 'Paste the original text' : 'Paste the changed text';
    area.addEventListener('input', () => { state[key] = area.value; schedule(); });
    clear.onclick = () => { area.value = ''; state[key] = ''; schedule(); area.focus(); };
    // The wrapper draws the one shared border-only focus cue (ok-composite-field), as the live developer editors do.
    const box = el('div', 'ok-composite-field ok-ct-box'); box.append(area);
    wrap.append(ph, box);
    return wrap;
  }
  let timer = 0;
  function schedule() { global.clearTimeout(timer); timer = global.setTimeout(run, DEBOUNCE_MS); }
  const setStatus = (text, bad = false) => { const node = state.page?.status; if (!node) return; node.textContent = text; if (bad) node.dataset.tone = 'bad'; else delete node.dataset.tone; };

  function render(page) {
    state.page = page;
    const about = page.body.parentElement?.querySelector('.ok-devlive-pop');
    if (about && !about.querySelector('#ct-format')) {
      const label = el('label', 'ok-devlive-hint', 'Copy changes as ');
      const select = el('select', 'ok-devlive-select'); select.id = 'ct-format'; select.setAttribute('aria-label', 'Copy changes as');
      for (const [value, text] of [['patch', 'Patch'], ['markdown', 'Markdown']]) { const option = el('option', '', text); option.value = value; select.append(option); }
      select.value = state.format; select.onchange = () => { state.format = select.value; };
      label.append(select); about.append(el('p', '', 'Pasted text is compared on this Mac and is not saved. JSON is compared by structure when both sides are JSON.'), label);
    }
    const note = el('p', 'ok-ct-note ok-devlive-hint'); note.id = 'ct-note'; note.setAttribute('aria-live', 'polite');
    const chips = el('div', 'ok-segmented ok-devlive-seg ok-ct-views'); chips.id = 'ct-views'; chips.setAttribute('role', 'group'); chips.setAttribute('aria-label', 'View');
    for (const [key, label] of VIEWS) {
      const b = el('button', 'ok-segment', label); b.type = 'button'; b.dataset.view = key; b.setAttribute('aria-pressed', String(state.view === key));
      b.onclick = () => { state.view = key; for (const x of chips.children) x.setAttribute('aria-pressed', String(x === b)); renderResult(); };
      chips.append(b);
    }
    const bar = el('div', 'ok-ct-bar'); bar.append(note, el('span', 'ok-devlive-spacer'), chips);
    const split = el('div', 'ok-devlive-split ok-ct-split'); split.append(pane('ct-original', 'Original', 'original'), pane('ct-changed', 'Changed', 'changed'));
    const result = el('div', 'ok-ct-result'); result.id = 'ct-result'; result.setAttribute('aria-live', 'polite');
    page.body.append(bar, split, result);
    const copyButton = el('button', 'btn btn-primary', 'Copy changes'); copyButton.type = 'button'; copyButton.id = 'ct-copy'; copyButton.disabled = true;
    copyButton.onclick = copyChanges;
    page.controls.append(copyButton);
    setStatus('Updates as you type');
    state.token += 1;
    if (state.original || state.changed) run();
    else renderResult();
  }

  async function run() {
    const token = ++state.token;
    const { original, changed } = state;
    state.json = null; state.text = null; state.textError = ''; state.tooLarge = false;
    if (!original && !changed) { state.jsonMode = false; renderResult(); return; }
    if (tooLarge(original, changed)) { state.tooLarge = true; renderResult(); return; }
    state.jsonMode = bothJson(original, changed);
    try {
      const requests = [];
      if (state.jsonMode) {
        const request = slice().jsonDiffRequest({ original, changed });
        requests.push(slice().postJson(request.path, request.body, slice().MESSAGES.json).then(slice().parseJsonDiffResponse).then(data => { state.json = data; }));
      }
      const textRequest = slice().textDiffRequest({ original, changed });
      requests.push(slice().postJson(textRequest.path, textRequest.body, slice().MESSAGES.text).then(slice().parseTextDiffResponse).then(data => { state.text = data; }).catch(error => { if (!state.jsonMode) throw error; state.textError = error.message; }));
      await Promise.all(requests);
    } catch (error) {
      if (token !== state.token) return;
      state.textError = error?.message || slice().MESSAGES.text;
      state.json = null; state.text = null;
    }
    if (token !== state.token) return;
    renderResult();
  }

  function table(headers, rows) {
    const t = el('table', 'ok-devlive-table'); const head = el('thead'); const tr = el('tr');
    for (const h of headers) tr.append(el('th', '', h)); head.append(tr);
    const body = el('tbody'); for (const row of rows) body.append(row); t.append(head, body);
    return t;
  }

  function renderResult() {
    const host = byId('ct-result'); const noteNode = byId('ct-note'); const copyButton = byId('ct-copy');
    if (!host) return;
    host.replaceChildren();
    copyButton.disabled = true;
    const chips = byId('ct-views');
    chips.hidden = !(state.original || state.changed);
    if (state.tooLarge) {
      noteNode.textContent = '';
      host.append(el('p', 'ok-devlive-bad ok-devlive-hint', 'Each side can be up to 1 MiB of text. Shorten it, or compare the files instead.'));
      setStatus('Too large to compare here', true);
      return;
    }
    if (!state.original && !state.changed) { noteNode.textContent = ''; host.append(el('p', 'ok-devlive-empty', 'Paste two texts to see what changed. JSON is noticed and compared by structure.')); setStatus('Updates as you type'); return; }
    if (state.textError && !state.json) { noteNode.textContent = ''; host.append(el('p', 'ok-devlive-bad ok-devlive-hint', state.textError)); setStatus(state.textError, true); return; }
    const count = changeCount(state);
    noteNode.textContent = state.jsonMode ? 'Both are JSON · compared by structure, key order ignored' : (state.original && state.changed ? 'Compared line by line' : 'Paste the other text to compare');
    for (const b of chips.children) b.textContent = b.dataset.view === 'changes' ? `Changes ${count}` : VIEWS.find(([key]) => key === b.dataset.view)[1];
    const equal = state.jsonMode ? state.json?.equal : state.text?.equal;
    if (equal) {
      host.append(el('p', 'ok-ct-verdict', state.jsonMode ? 'No differences. The two JSON texts are equal; key order is ignored.' : 'No differences. The two texts are the same.'));
      setStatus('Same');
      return;
    }
    if (state.jsonMode && state.view === 'changes' && state.json) {
      const rows = state.json.changes.map(change => { const tr = el('tr'); tr.append(el('td', 'mono', where(change)), el('td', 'mono', changeText(change))); return tr; });
      host.append(el('p', 'ok-ct-count', `${count} ${count === 1 ? 'change' : 'changes'}`), table(['Where', 'Change'], rows));
      if (state.json.truncated) host.append(el('p', 'ok-devlive-hint', 'Only the first 10,000 changes are shown.'));
      host.append(el('p', 'ok-devlive-hint', 'Key order can differ without counting as a change.'));
    } else if (state.text) {
      const layout = state.view === 'side' ? 'side' : 'unified';
      if (!state.jsonMode && state.view === 'plain') {
        const pre = el('pre', 'ok-devlive-code ok-ct-patch', state.text.patch); pre.tabIndex = 0; pre.setAttribute('aria-label', 'Changes as plain text');
        host.append(pre);
      } else {
        const rows = slice().textRowNodes(state.text.rows, layout);
        const box = el('div', 'ok-ct-lines'); box.setAttribute('role', layout === 'side' ? 'table' : 'region'); box.setAttribute('aria-label', 'Differences'); box.append(...rows);
        host.append(el('p', 'ok-ct-count', `${state.text.stats.deleted} removed · ${state.text.stats.changed} changed · ${state.text.stats.inserted} added`), box);
      }
    } else {
      host.append(el('p', 'ok-devlive-hint', state.textError || slice().MESSAGES.text));
    }
    copyButton.disabled = !exportText(state);
    setStatus(`${count} ${count === 1 ? 'change' : 'changes'} · updates as you type`);
  }

  async function copyChanges() {
    const text = exportText(state);
    if (!text) return;
    try { await global.officekitCopyResultText(text); setStatus(state.format === 'markdown' ? 'Changes copied as Markdown' : 'Changes copied as a patch'); }
    catch (_) { setStatus('Could not access the clipboard.', true); }
  }

  // Forgets what was typed once Compare is left for another tool.
  function reset() { global.clearTimeout(timer); state.original = ''; state.changed = ''; state.json = null; state.text = null; state.textError = ''; state.jsonMode = false; state.tooLarge = false; state.view = 'changes'; state.token += 1; }

  global.officekitCompareText = Object.freeze({ render, reset, parsesAsJson, bothJson, tooLarge, changeText, exportText, changeCount, state, MAX_BYTES });
})(window);
