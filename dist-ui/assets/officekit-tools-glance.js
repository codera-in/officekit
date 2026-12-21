/* "At a glance" row on the Tools page (approved 2026-12-05, docs/ui-research/2026-12-05-tools-landing-and-workspaces.md).
   Four live tiles: storage, CPU and memory, clipboard, dictation. Each tile opens its tool. The data loads once
   when the page opens; nothing is sent anywhere. The formatting functions are pure so the tests can run them. */
(function (global) {
  'use strict';

  const DAY_MS = 24 * 60 * 60 * 1000;

  // Storage: the metrics API gives the percentage used and the volume name (no byte counts yet).
  function formatStorage(metrics) {
    const percent = Number(metrics?.storage_percent);
    if (!Number.isFinite(percent)) return null;
    const used = Math.round(Math.min(100, Math.max(0, percent)));
    return { value: `${used}%`, unit: 'used', meter: used, sub: metrics.volume_label || 'Startup disk' };
  }

  // CPU and memory: memory is the headline, CPU is the sub line.
  function formatCpuMemory(metrics) {
    const memory = Number(metrics?.memory_percent);
    const cpu = Number(metrics?.cpu_percent);
    if (!Number.isFinite(memory) || !Number.isFinite(cpu)) return null;
    const memoryUsed = Math.round(Math.min(100, Math.max(0, memory)));
    return { value: `${memoryUsed}%`, unit: 'memory used', meter: memoryUsed, sub: `CPU ${Math.round(Math.min(100, Math.max(0, cpu)))}%` };
  }

  // "Copied 4 min ago", in the same short words everywhere (never the copied text).
  function relativeTime(then, now) {
    const seconds = Math.max(0, Math.floor((now - then) / 1000));
    if (seconds < 60) return 'just now';
    const minutes = Math.floor(seconds / 60);
    if (minutes < 60) return `${minutes} min ago`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `${hours} ${hours === 1 ? 'hour' : 'hours'} ago`;
    const days = Math.floor(hours / 24);
    return `${days} ${days === 1 ? 'day' : 'days'} ago`;
  }

  // Clipboard: how many clips were copied since local midnight, and when the last one was copied.
  // Only counts and times are shown; the copied text never appears on this page.
  function formatClipboard(clips, now, startOfToday = startOfDay(now)) {
    if (!Array.isArray(clips)) return null;
    // The history stores created_at as epoch seconds; a date string is accepted too.
    const toMillis = value => (typeof value === 'number' ? value * 1000 : Date.parse(value));
    const times = clips.map(clip => toMillis(clip?.created_at ?? clip?.createdAt)).filter(Number.isFinite);
    if (!times.length) return { value: '0', unit: 'clips today', sub: 'Nothing copied yet' };
    const today = times.filter(time => time >= startOfToday).length;
    const latest = Math.max(...times);
    return { value: String(today), unit: today === 1 ? 'clip today' : 'clips today', sub: `Last copied ${relativeTime(latest, now)}` };
  }

  function startOfDay(now) {
    const date = new Date(now);
    date.setHours(0, 0, 0, 0);
    return date.getTime();
  }

  // Dictation: ready when the shortcut is on, with the key named in words.
  // `labelOf` names the key the way the rest of the app does ("Right ⌥"); the page passes its own helper.
  function formatDictation(status, labelOf = () => 'the shortcut') {
    if (!status || typeof status !== 'object') return null;
    if (status.state === 'disabled') return { value: 'Off', unit: '', sub: 'Turn on the shortcut in Settings' };
    const key = labelOf(status) || 'the shortcut';
    return { value: 'Ready', unit: '', sub: `Hold ${key} to dictate` };
  }

  const TILES = [
    { id: 'storage', title: 'Storage', icon: 'fa-hard-drive', tone: 'amber', tool: 'storage_analyzer', meter: true },
    { id: 'cpu-memory', title: 'CPU & memory', icon: 'fa-gauge', tone: 'sky', tool: 'system_resources', meter: true },
    { id: 'clipboard', title: 'Clipboard', icon: 'fa-clipboard', tone: 'teal', tool: 'clipboard_manager' },
    { id: 'dictation', title: 'Dictation', icon: 'fa-microphone', tone: 'rose', tool: 'voice_transcription' },
  ];

  const escapeHtml = value => String(value).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);

  // One tile: a title, the headline value, an optional meter, and the sub line. Unavailable data reads as a dash.
  // Without data the meter and sub line still take their space: the row must not grow when the numbers arrive,
  // or every tool tile below it moves under the pointer.
  function tileMarkup(tile, data) {
    const value = data ? `${escapeHtml(data.value)}${data.unit ? ` <small>${escapeHtml(data.unit)}</small>` : ''}` : '—';
    const meter = data && Number.isFinite(data.meter)
      ? `<span class="ok-glance__meter" aria-hidden="true"><i style="width:${Math.round(data.meter)}%"></i></span>`
      : (!data && tile.meter ? '<span class="ok-glance__meter" style="visibility:hidden" aria-hidden="true"></span>' : '');
    const sub = data?.sub ? `<span class="ok-glance__sub">${escapeHtml(data.sub)}</span>` : (data ? '' : '<span class="ok-glance__sub" aria-hidden="true">&nbsp;</span>');
    return `<button type="button" class="ok-glance__tile" data-glance-tool="${escapeHtml(tile.tool)}" data-glance-id="${tile.id}" aria-label="Open ${escapeHtml(tile.title)}">`
      + `<span class="ok-glance__head"><i class="fa-solid ${tile.icon} ok-glance__icon ok-tone-${tile.tone}" aria-hidden="true"></i>${escapeHtml(tile.title)}<i class="fa-solid fa-arrow-right ok-glance__go" aria-hidden="true"></i></span>`
      + `<span class="ok-glance__value">${value}</span>${meter}${sub}</button>`;
  }

  async function load(invoke, fetchJson, labelOf) {
    const [metrics, clips, dictation] = await Promise.all([
      fetchJson('/api/system/metrics').catch(() => null),
      // The history list is the GET route; /api/clipboard/clips is POST-only and would answer 405 here.
      fetchJson('/api/clipboard/history?limit=100&include_images=false').catch(() => null),
      invoke ? invoke('dictation_hotkey_status').catch(() => null) : Promise.resolve(null),
    ]);
    const now = Date.now();
    return {
      storage: formatStorage(metrics),
      'cpu-memory': formatCpuMemory(metrics),
      clipboard: formatClipboard(clips?.clips ?? null, now),
      dictation: formatDictation(dictation, labelOf),
    };
  }

  // Renders the row into `container` and returns a promise that resolves once the tiles are filled.
  function render(container, options = {}) {
    if (!container) return Promise.resolve(null);
    const invoke = options.invoke ?? global.__TAURI__?.core?.invoke;
    // The desktop webview is not served from the API's origin: a bare "/api/…" fails there (every tile read a dash),
    // so requests go through officekitApiUrl, which the authenticated fetch wrapper recognises.
    const apiUrl = path => (typeof global.officekitApiUrl === 'function' ? global.officekitApiUrl(path) : path);
    const fetchJson = options.fetchJson ?? (path => global.fetch(apiUrl(path)).then(response => { if (!response.ok) throw new Error('unavailable'); return response.json(); }));
    // A later visit keeps the last numbers until the new ones arrive.
    if (!container.innerHTML) container.innerHTML = TILES.map(tile => tileMarkup(tile, null)).join('');
    return load(invoke, fetchJson, options.labelOf).then(data => {
      container.innerHTML = TILES.map(tile => tileMarkup(tile, data[tile.id])).join('');
      return data;
    });
  }

  global.OfficeKitToolsGlance = Object.freeze({
    TILES, formatStorage, formatCpuMemory, formatClipboard, formatDictation, relativeTime, render, tileMarkup,
  });
})(typeof window !== 'undefined' ? window : globalThis);
