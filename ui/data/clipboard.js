// Clipboard & Snippets Studio (Phase D2b): the 1.0.190 client moved from assets/officekit-clipboard.js. The same
// queries, bodies and answers; nothing here reads the system clipboard, and no clip, snippet or value is ever logged.
(function (window) {
  'use strict';
  // The prototype's boards are 1.0.190's activeBoard values.
  const BOARDS = Object.freeze({ 'All Clips': 'all', 'Pinned Items': 'pinned', 'Code & JSON': 'code', 'Links & URLs': 'link', Images: 'image' });
  const VARIABLE = /\{\{([a-zA-Z0-9_:-]+)\}\}/g;
  const BUILTIN = v => { const l = v.toLowerCase(); return l.startsWith('date') || l.startsWith('time') || l === 'clipboard' || l === 'uuid'; };

  function historyPath({ board = 'All Clips', search = '' } = {}) {
    const params = new URLSearchParams();
    if (search.trim()) params.set('search', search.trim());
    const b = BOARDS[board] || 'all';
    if (b === 'pinned') params.set('pinned_only', 'true');
    else if (b !== 'all') params.set('category', b);
    params.set('limit', '100');
    return `/api/clipboard/history?${params}`;
  }
  function snippetsPath({ folderId = 'all', search = '' } = {}) {
    const params = new URLSearchParams();
    if (folderId && folderId !== 'all') params.set('folder_id', folderId);
    if (search.trim()) params.set('search', search.trim());
    return `/api/clipboard/snippets?${params}`;
  }
  // saveSnippetFromForm: Title and Content are required; the keyword and number are optional.
  function snippetBody({ title = '', content = '', folderId = 'default', trigger = '', shortcut = '', id = null } = {}) {
    if (!title.trim() || !content) throw new Error('Title and content are required');
    return {
      title: title.trim(), content, folder_id: folderId || 'default',
      trigger_key: trigger.trim() ? trigger.trim() : null,
      shortcut_number: shortcut ? parseInt(shortcut, 10) : null,
      snippet_id: id || null,
    };
  }
  const hasTemplate = text => new RegExp(VARIABLE.source).test(String(text || ''));
  // The variables a person fills in; date, time, clipboard and uuid are filled by the API.
  const templateVars = text => [...new Set((String(text || '').match(VARIABLE) || []).map(m => m.slice(2, -2)))].filter(v => !BUILTIN(v));
  const renderBody = (template, values, clipboard = '') => ({ template, values, current_clipboard: clipboard || '' });
  const exportName = (now = new Date()) => `officekit-snippets-${now.toISOString().slice(0, 10)}.json`;
  const many = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
  const stats = text => `${many(text.length, 'char')} · ${many(text.split(/\s+/).filter(Boolean).length, 'word')} · ${many(text.split('\n').length, 'line')}`;
  function relativeTime(timestamp, now = Date.now() / 1000) {
    if (!timestamp) return '';
    const diff = Math.max(0, Math.floor(now - timestamp));
    if (diff < 60) return 'Just now';
    if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
    if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
    return `${Math.floor(diff / 86400)}d ago`;
  }
  // Quick paste: snippets in the Snippets tab, clips otherwise; the first 25 are listed and 1–9 paste.
  function paletteItems(snippetsMode, clips, snippets, query = '') {
    const q = query.toLowerCase().trim();
    if (snippetsMode) return snippets.filter(s => !q || s.title.toLowerCase().includes(q) || s.content.toLowerCase().includes(q))
      .map(s => ({ id: s.id, type: 'snippet', title: s.title, text: s.content, raw: s }));
    return clips.filter(c => !q || String(c.text_content || '').toLowerCase().includes(q))
      .map(c => ({ id: c.id, type: 'clip', title: String(c.text_content || '').slice(0, 100).replace(/\n/g, ' '), text: c.text_content, pinned: !!c.pinned, kind: c.content_type, raw: c }));
  }
  // Answers are checked before they reach the page.
  const list = (data, key) => (data && Array.isArray(data[key]) ? data[key].filter(x => x && typeof x === 'object' && x.id !== undefined) : null);

  // One request: {ok, status, data}; status 0 when the API could not be reached. The detail of a refusal is kept.
  async function call(method, path, body, fetchImpl = window.fetch) {
    let response;
    try {
      response = await fetchImpl(window.OfficeKitApi.url(path), {
        method, cache: 'no-store', headers: { 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    } catch (_) { return { ok: false, status: 0, data: null }; }
    let data = null;
    try { data = await response.json(); } catch (_) { data = null; }
    return { ok: response.ok, status: response.status, data, detail: data && typeof data.detail === 'string' ? data.detail : '' };
  }

  window.OfficeKitClipboard = Object.freeze({ BOARDS, historyPath, snippetsPath, snippetBody, hasTemplate, templateVars, renderBody, exportName, stats, relativeTime, paletteItems, list, call });
})(window);
