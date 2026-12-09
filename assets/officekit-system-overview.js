/*
 * System overview (approved mock design/mocks/system-overview.html, 2026-12-04).
 * Loads fully on open and stays live every 2 s while the page is on screen in a focused window;
 * nothing is read while the page is closed. Copy summary is the only button.
 * The pure model functions below are exported for node tests; values are always written as text.
 */
(function officekitSystemOverview(global) {
  'use strict';

  const LIVE_MS = 2000;
  const TREND_POINTS = 12;
  const TABLE_ROWS = 8;
  const GIB = 1024 ** 3;
  const GB = 1000 ** 3;
  // Suggestion thresholds (spec item 12): disk over 90% full; one app over a quarter of memory.
  const DISK_FULL_PERCENT = 90;
  const APP_MEMORY_SHARE = 0.25;
  // An Intel Mac needs macOS 15: the PDF library has no earlier Intel build (owner decision, 2026-12-09).
  const INTEL_MIN_MACOS = 15;
  const SORTS = ['cpu', 'memory', 'energy'];
  const PRESSURE = { normal: ['Normal', 'ok'], warning: ['Warning', 'warn'], critical: ['Critical', 'bad'] };

  const finite = value => typeof value === 'number' && Number.isFinite(value);
  const plural = (count, word) => `${count} ${word}${count === 1 ? '' : /s$/.test(word) ? 'es' : 's'}`;

  /** "32" for a whole number, otherwise one decimal: "27.3". */
  function trimNumber(value, digits = 1) {
    const fixed = value.toFixed(digits);
    return fixed.replace(/\.0+$/, '');
  }

  /** Disk sizes as Finder shows them (decimal): "43 GB", "1.2 TB", "8.5 GB". */
  function formatDisk(bytes) {
    if (!finite(bytes) || bytes < 0) return '—';
    const tb = bytes / (GB * 1000);
    if (tb >= 1) return `${trimNumber(tb, 1)} TB`;
    const gb = bytes / GB;
    return `${gb >= 10 ? Math.round(gb) : trimNumber(gb, 1)} GB`;
  }

  /** Memory sizes in binary units like Activity Monitor: "4.7 GB", "982 MB". */
  function formatMemory(bytes) {
    if (!finite(bytes) || bytes < 0) return '—';
    if (bytes >= GIB) return `${(bytes / GIB).toFixed(1)} GB`;
    return `${Math.max(0, Math.round(bytes / 1024 ** 2))} MB`;
  }

  /** "3 days 4 h", "5 h 12 min", "7 min". */
  function formatUptime(seconds) {
    if (!finite(seconds) || seconds < 0) return null;
    const days = Math.floor(seconds / 86400);
    const hours = Math.floor((seconds % 86400) / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    if (days > 0) return `${plural(days, 'day')} ${hours} h`;
    if (hours > 0) return `${hours} h ${minutes} min`;
    return `${minutes} min`;
  }

  /** Average of the CPU die sensors, or null. Sensor names come from the hardware, e.g. "PMU tdie3". */
  function cpuTemperature(sensors) {
    if (!Array.isArray(sensors)) return null;
    const readings = sensors
      .filter(sensor => sensor && typeof sensor.name === 'string' && /tdie|cpu/i.test(sensor.name) && finite(sensor.current_c) && sensor.current_c > 0 && sensor.current_c < 150)
      .map(sensor => sensor.current_c);
    return readings.length ? readings.reduce((sum, value) => sum + value, 0) / readings.length : null;
  }

  function diskUsage(metrics) {
    const disk = metrics?.disk;
    if (!disk || !finite(disk.total_bytes) || disk.total_bytes <= 0 || !finite(disk.used_bytes)) return null;
    const used = Math.min(disk.used_bytes, disk.total_bytes);
    return { total: disk.total_bytes, free: disk.total_bytes - used, percent: Math.round(used / disk.total_bytes * 100) };
  }

  /** The four tiles. Battery is null on a Mac without one, and the page hides that tile. */
  function buildTiles(metrics, temperature = null) {
    const cpuPercent = finite(metrics?.cpu_percent) ? metrics.cpu_percent : null;
    const load = Array.isArray(metrics?.load_average) && finite(metrics.load_average[0]) ? metrics.load_average[0] : null;
    const cpuDetail = [finite(temperature) ? `${Math.round(temperature)} °C` : null, load === null ? null : `load ${load.toFixed(1)}`].filter(Boolean).join(' · ');

    const memory = metrics?.memory;
    const hasBytes = memory && finite(memory.total_bytes) && memory.total_bytes > 0 && finite(memory.used_bytes);
    const memoryPercent = hasBytes ? memory.used_bytes / memory.total_bytes * 100 : finite(metrics?.memory_percent) ? metrics.memory_percent : null;
    const pressure = PRESSURE[metrics?.memory_pressure] || null;
    const swapBytes = finite(metrics?.swap?.used_bytes) ? metrics.swap.used_bytes : null;
    const memoryDetail = [pressure ? `${pressure[0]} pressure` : null, swapBytes === null ? null : `swap ${formatMemory(swapBytes)}`].filter(Boolean).join(' · ');

    const disk = diskUsage(metrics);
    const battery = metrics?.battery;
    let batteryTile = null;
    if (battery && finite(battery.percent)) {
      const source = battery.state === 'charging' ? 'Charging' : battery.power_source === 'ac' ? 'On power' : battery.power_source === 'battery' ? 'On battery' : null;
      batteryTile = {
        value: `${Math.round(battery.percent)}%`,
        detail: [source, finite(battery.health_percent) ? `health ${Math.round(battery.health_percent)}%` : null,
          Number.isInteger(battery.cycle_count) ? plural(battery.cycle_count, 'cycle') : null].filter(Boolean).join(' · '),
        percent: Math.min(100, Math.max(0, battery.percent)),
        tone: battery.percent <= 15 && battery.state !== 'charging' ? 'warn' : 'ok',
      };
    }
    return {
      cpu: { value: cpuPercent === null ? '—' : `${Math.round(cpuPercent)}%`, detail: cpuDetail, percent: cpuPercent },
      memory: {
        value: hasBytes ? trimNumber(memory.used_bytes / GIB) : memoryPercent === null ? '—' : `${Math.round(memoryPercent)}%`,
        unit: hasBytes ? `of ${trimNumber(memory.total_bytes / GIB)} GB` : '',
        detail: memoryDetail,
        swap: swapBytes === null ? '' : `swap ${formatMemory(swapBytes)}`,
        pressureWord: pressure ? `${pressure[0]} pressure` : '',
        tone: pressure ? pressure[1] : null,
        percent: memoryPercent,
      },
      disk: disk ? {
        value: formatDisk(disk.free).replace(/ (GB|TB)$/, ''),
        unit: `${formatDisk(disk.free).split(' ')[1]} free`,
        detail: `${disk.percent}% full`,
        percent: disk.percent,
        tone: disk.percent > DISK_FULL_PERCENT ? 'warn' : 'ok',
      } : { value: '—', unit: '', detail: 'Unavailable', percent: 0, tone: null },
      battery: batteryTile,
    };
  }

  function macosMajor(info) {
    return Number(String(info?.os_version || '').split('.')[0]) || 0;
  }

  function chipName(info, metrics) {
    const topology = metrics?.cpu_topology;
    const name = typeof topology?.model === 'string' && topology.model.trim() ? topology.model.trim() : /^arm64$/i.test(info?.architecture || '') ? 'Apple silicon' : info?.architecture || null;
    if (!name) return null;
    const cores = Number.isInteger(topology?.performance_cores) && Number.isInteger(topology?.efficiency_cores)
      ? topology.performance_cores + topology.efficiency_cores
      : Number.isInteger(info?.physical_cpu_count) ? info.physical_cpu_count : Number.isInteger(info?.logical_cpu_count) ? info.logical_cpu_count : null;
    const gpu = Number.isInteger(metrics?.gpu?.core_count) ? metrics.gpu.core_count : null;
    return [name, cores ? `${cores} CPU` : null, gpu ? `${gpu} GPU cores` : null].filter(Boolean).join(' · ');
  }

  /** "This Mac": model, chip, memory, storage, macOS and uptime. No serial, user name or network details. */
  function thisMacRows(info, metrics) {
    const rows = [];
    if (info?.model_name) rows.push(['Model', info.model_name]);
    const chip = chipName(info, metrics);
    if (chip) rows.push(['Chip', chip]);
    if (finite(info?.memory_total_gb)) rows.push(['Memory', `${trimNumber(info.memory_total_gb)} GB`]);
    const disk = diskUsage(metrics);
    if (disk) rows.push(['Storage', `${formatDisk(disk.total)} · ${formatDisk(disk.free)} free`]);
    if (info?.os_version) rows.push(['macOS', info.os_version]);
    const uptime = formatUptime(metrics?.uptime_seconds);
    if (uptime) rows.push(['Up for', uptime]);
    return rows;
  }

  /**
   * "For this Mac": local rules only. Each has a plain sentence and, where possible, one fix-it link.
   * Things to look at come first; passing checks are listed last with a tick.
   */
  function buildSuggestions({ info, metrics, topMemoryApp, unavailable } = {}) {
    const items = [];
    const disk = diskUsage(metrics);
    if (disk) {
      items.push(disk.percent > DISK_FULL_PERCENT
        ? { tone: 'warn', id: 'disk', title: `Disk is ${disk.percent}% full`, detail: `Only ${formatDisk(disk.free)} free.`, link: { label: 'Review in Storage', tool: 'storage_analyzer' } }
        : { tone: 'ok', id: 'disk', title: 'Disk has room', detail: `${formatDisk(disk.free)} free · ${disk.percent}% full` });
    }
    const totalMemory = finite(metrics?.memory?.total_bytes) ? metrics.memory.total_bytes : finite(info?.memory_total_bytes) ? info.memory_total_bytes : null;
    if (totalMemory && topMemoryApp && finite(topMemoryApp.memory_bytes)) {
      if (topMemoryApp.memory_bytes > totalMemory * APP_MEMORY_SHARE) {
        const processes = Number.isInteger(topMemoryApp.process_count) && topMemoryApp.process_count > 1 ? `${plural(topMemoryApp.process_count, 'process')}. ` : '';
        items.push({ tone: 'warn', id: 'app-memory', title: `${topMemoryApp.name} is using ${formatMemory(topMemoryApp.memory_bytes)} of memory`, detail: `${processes}Closing windows or tabs you don't need frees most of it.` });
      } else {
        items.push({ tone: 'ok', id: 'app-memory', title: 'No app is using more than a quarter of memory', detail: `Largest: ${topMemoryApp.name}, ${formatMemory(topMemoryApp.memory_bytes)}` });
      }
    }
    if (info && /^x86_64$/i.test(info.architecture || '')) {
      // Intel Macs (approved 2026-12-09): supported from macOS 15, with what needs Apple silicon listed once.
      items.push(macosMajor(info) >= INTEL_MIN_MACOS
        ? { tone: 'ok', id: 'compatibility', title: 'OfficeKit runs on this Mac', detail: `macOS ${info.os_version} · Intel` }
        : { tone: 'warn', id: 'compatibility', title: "This Mac is below OfficeKit's requirements", detail: `OfficeKit needs macOS ${INTEL_MIN_MACOS} or later on an Intel Mac.` });
      const labels = Array.isArray(unavailable) ? unavailable.map(feature => feature?.label).filter(label => typeof label === 'string' && label) : [];
      if (labels.length) {
        items.push({ tone: 'note', id: 'unavailable-features', title: `${labels.length} ${labels.length === 1 ? 'feature needs' : 'features need'} Apple silicon`, list: labels, detail: 'Everything else works on this Mac.' });
      }
    } else if (info) {
      const major = macosMajor(info);
      const appleSilicon = /^arm64$/i.test(info.architecture || '');
      const chip = metrics?.cpu_topology?.model || (appleSilicon ? 'This Mac' : null);
      if (appleSilicon && major >= 15) items.push({ tone: 'ok', id: 'dictation', title: 'Ready for on-device dictation', detail: `${chip} runs every speech model offline.` });
      else if (appleSilicon) items.push({ tone: 'warn', id: 'dictation', title: 'Some speech models need macOS 15', detail: 'Parakeet works on this Mac; Qwen3 needs macOS 15 or later.' });
      else items.push({ tone: 'warn', id: 'dictation', title: 'On-device dictation needs Apple silicon', detail: 'The other tools still work on this Mac.' });
      items.push(appleSilicon && major >= 14
        ? { tone: 'ok', id: 'compatibility', title: 'All OfficeKit tools are supported', detail: `macOS ${info.os_version} · Apple silicon` }
        : { tone: 'warn', id: 'compatibility', title: "This Mac is below OfficeKit's requirements", detail: 'OfficeKit needs macOS 14 or later on Apple silicon.' });
    }
    return [...items.filter(item => item.tone === 'warn'), ...items.filter(item => item.tone !== 'warn')];
  }

  /** Copy summary: "This Mac" plus the four tile values. Never app names, serials, user names or addresses. */
  function summaryText(rows, tiles) {
    const lines = ['This Mac', ...rows.map(([label, value]) => `${label}: ${value}`), ''];
    lines.push(`CPU: ${[tiles.cpu.value, tiles.cpu.detail].filter(Boolean).join(' · ')}`);
    lines.push(`Memory: ${[[tiles.memory.value, tiles.memory.unit].filter(Boolean).join(' '), tiles.memory.detail].filter(Boolean).join(' · ')}`);
    lines.push(`Disk: ${[[tiles.disk.value, tiles.disk.unit].filter(Boolean).join(' '), tiles.disk.detail].filter(Boolean).join(' · ')}`);
    if (tiles.battery) lines.push(`Battery: ${[tiles.battery.value, tiles.battery.detail].filter(Boolean).join(' · ')}`);
    return lines.join('\n');
  }

  function aboutText(resources) {
    const base = 'Read from this Mac only, while this page is open. Nothing is sent anywhere or kept.';
    return Number.isInteger(resources?.optimal_workers)
      ? `${base} Suggested concurrent jobs: ${resources.optimal_workers} (a rough estimate from free memory and cores, not a benchmark).`
      : base;
  }

  const model = { buildTiles, buildSuggestions, thisMacRows, summaryText, aboutText, cpuTemperature, formatDisk, formatMemory, formatUptime, DISK_FULL_PERCENT, APP_MEMORY_SHARE, SORTS };
  global.OfficeKitSystemOverview = model;
  if (typeof module === 'object' && module.exports) module.exports = model;
  if (typeof document === 'undefined') return;

  // ---- Page --------------------------------------------------------------------------------
  const el = id => document.getElementById(id);
  const apiUrl = path => (typeof global.officekitApiUrl === 'function' ? global.officekitApiUrl(path) : path);
  const state = { sort: 'cpu', info: null, resources: null, timer: null, busy: false, cpuTrend: [], memoryTrend: [], tiles: null, rows: [], apps: [], quitting: null };

  const pageVisible = () => {
    const page = el('tab-system');
    return !!page && !page.classList.contains('hidden');
  };

  async function getJson(path) {
    const response = await fetch(apiUrl(path), { cache: 'no-store' });
    let body = null;
    try { body = await response.json(); } catch { body = null; }
    if (!response.ok) throw new Error(typeof body?.detail === 'string' ? body.detail : 'This Mac could not be read. Try again.');
    if (!body || typeof body !== 'object') throw new Error('OfficeKit received an incomplete system report.');
    return body;
  }

  async function nativeTemperature() {
    const invoke = global.__TAURI__?.core?.invoke;
    if (typeof invoke !== 'function') return null;
    try { return cpuTemperature(await invoke('system_sensor_metrics')); } catch { return null; }
  }

  function make(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function pushTrend(series, value) {
    if (!finite(value)) return;
    series.push(Math.min(100, Math.max(0, value)));
    if (series.length > TREND_POINTS) series.splice(0, series.length - TREND_POINTS);
  }

  function renderSpark(host, series) {
    if (!host) return;
    // Always twelve slots, newest on the right, so the first sample is one thin bar rather than a block.
    const slots = [...Array(Math.max(0, TREND_POINTS - series.length)).fill(null), ...series];
    host.replaceChildren(...slots.map(value => {
      const bar = make('i');
      if (value === null) bar.dataset.empty = 'true';
      else bar.style.height = `${Math.max(4, value)}%`;
      return bar;
    }));
  }

  function renderTiles(tiles) {
    el('system-cpu-value').textContent = tiles.cpu.value;
    el('system-cpu-detail').textContent = tiles.cpu.detail;
    renderSpark(el('system-cpu-trend'), state.cpuTrend);
    el('system-memory-value').textContent = tiles.memory.value;
    el('system-memory-unit').textContent = tiles.memory.unit ? ` ${tiles.memory.unit}` : '';
    const pressure = el('system-memory-pressure');
    pressure.textContent = tiles.memory.pressureWord;
    if (tiles.memory.tone) pressure.dataset.tone = tiles.memory.tone; else delete pressure.dataset.tone;
    const swap = tiles.memory.swap;
    el('system-memory-swap').textContent = swap ? `${tiles.memory.pressureWord ? ' · ' : ''}${swap}` : '';
    renderSpark(el('system-memory-trend'), state.memoryTrend);
    el('system-disk-value').textContent = tiles.disk.value;
    el('system-disk-unit').textContent = tiles.disk.unit ? ` ${tiles.disk.unit}` : '';
    el('system-disk-detail').textContent = tiles.disk.detail;
    const diskTile = el('system-tile-disk');
    if (tiles.disk.tone) diskTile.dataset.tone = tiles.disk.tone; else delete diskTile.dataset.tone;
    el('system-disk-bar').style.width = `${tiles.disk.percent}%`;
    const battery = el('system-tile-battery');
    battery.hidden = !tiles.battery;
    if (tiles.battery) {
      el('system-battery-value').textContent = tiles.battery.value;
      el('system-battery-detail').textContent = tiles.battery.detail;
      el('system-battery-bar').style.width = `${tiles.battery.percent}%`;
      battery.dataset.tone = tiles.battery.tone;
    }
    el('system-tiles').dataset.count = tiles.battery ? '4' : '3';
  }

  function renderSuggestions(items) {
    const host = el('system-suggestions');
    const warnings = items.filter(item => item.tone === 'warn').length;
    el('system-suggestion-count').textContent = items.length ? (warnings ? `· ${plural(warnings, 'suggestion')}` : '· all good') : '';
    host.replaceChildren(...items.map(item => {
      const row = make('div', 'ok-sysov-rec');
      row.dataset.suggestion = item.id;
      row.dataset.tone = item.tone;
      const icon = make('span', 'ok-sysov-rec-icon', item.tone === 'warn' ? '!' : item.tone === 'note' ? 'i' : '✓');
      icon.setAttribute('aria-hidden', 'true');
      const body = make('div');
      body.append(make('b', '', item.title));
      if (Array.isArray(item.list)) {
        const list = make('ul', 'ok-sysov-rec-list');
        item.list.forEach(label => list.append(make('li', '', label)));
        body.append(list);
      }
      const detail = make('small', '', item.detail);
      if (item.link) {
        const link = make('button', 'ok-text-link link', item.link.label);
        link.type = 'button';
        link.dataset.systemOpenTool = item.link.tool;
        detail.append(' ', link);
      }
      body.append(detail);
      row.append(icon, body);
      return row;
    }));
  }

  function renderThisMac(rows) {
    const host = el('system-this-mac');
    host.replaceChildren(...rows.flatMap(([label, value]) => [make('dt', '', label), make('dd', '', value)]));
  }

  function renderApps(apps) {
    const body = el('system-apps-body');
    const empty = el('system-apps-empty');
    empty.hidden = apps.length > 0;
    body.replaceChildren(...apps.slice(0, TABLE_ROWS).map(app => {
      const row = make('tr');
      row.dataset.pid = String(app.pid);
      const name = make('td', 'ok-sysov-app');
      name.append(make('span', '', app.name || 'App'));
      if (Number.isInteger(app.process_count) && app.process_count > 1) name.append(make('small', '', String(app.process_count)));
      const cpu = make('td', 'ok-sysov-num');
      const meter = make('span', 'ok-sysov-mini');
      const fill = make('i');
      fill.style.width = `${Math.min(100, Math.max(0, app.cpu_percent || 0))}%`;
      meter.append(fill);
      cpu.append(meter, document.createTextNode(`${Math.round(app.cpu_percent || 0)}%`));
      const memory = make('td', 'ok-sysov-num', formatMemory(app.memory_bytes));
      const action = make('td', 'ok-sysov-quit-cell');
      if (app.is_killable === true) {
        const quit = make('button', 'ok-row-action ok-sysov-quit', state.quitting === app.pid ? 'Quitting…' : 'Quit');
        quit.type = 'button';
        quit.dataset.systemQuit = String(app.pid);
        quit.dataset.systemQuitName = app.name || 'this app';
        quit.disabled = state.quitting === app.pid;
        quit.setAttribute('aria-label', `Quit ${app.name || 'this app'}`);
        action.append(quit);
      }
      row.append(name, cpu, memory, action);
      return row;
    }));
  }

  function showStatus(text, kind = 'info') {
    const status = el('system-status');
    if (!status) return;
    if (global.officekitOutcome?.show && kind !== 'info') global.officekitOutcome.show(status, { state: kind, text });
    else status.textContent = text;
  }

  async function loadStatic() {
    if (!state.info) {
      try { state.info = await getJson('/api/system/info'); } catch { state.info = null; }
    }
    if (!state.release) {
      // The features this Mac cannot run; the list is empty on Apple silicon. A failed read shows no card.
      try { state.release = await getJson('/api/release'); } catch { state.release = null; }
    }
    if (!state.resources) {
      try { state.resources = await getJson('/api/system/resources'); } catch { state.resources = null; }
      const about = el('system-about');
      if (about) { const text = aboutText(state.resources); about.title = text; about.setAttribute('aria-label', text); }
    }
  }

  async function tick() {
    if (state.busy || !pageVisible()) return;
    state.busy = true;
    try {
      const sortPath = `/api/system/processes?limit=${TABLE_ROWS}&sort_by=${state.sort}`;
      const [metrics, temperature, list, memoryList] = await Promise.all([
        getJson('/api/system/metrics'),
        nativeTemperature(),
        getJson(sortPath).catch(() => null),
        state.sort === 'memory' ? Promise.resolve(null) : getJson('/api/system/processes?limit=1&sort_by=memory').catch(() => null),
      ]);
      await loadStatic();
      pushTrend(state.cpuTrend, metrics.cpu_percent);
      const tiles = buildTiles(metrics, temperature);
      pushTrend(state.memoryTrend, tiles.memory.percent);
      state.tiles = tiles;
      state.rows = thisMacRows(state.info, metrics);
      renderTiles(tiles);
      renderThisMac(state.rows);
      const apps = Array.isArray(list?.applications) ? list.applications : [];
      if (list) { state.apps = apps; renderApps(apps); }
      const topMemoryApp = (state.sort === 'memory' ? apps : memoryList?.applications || [])[0] || null;
      renderSuggestions(buildSuggestions({ info: state.info, metrics, topMemoryApp, unavailable: state.release?.unavailable_features }));
      el('tab-system').dataset.loaded = 'true';
      el('system-copy-summary').disabled = false;
      const status = el('system-status');
      if (status && status.dataset.state !== 'success' && status.dataset.state !== 'error') status.textContent = 'Read from this Mac · nothing sent';
    } catch (error) {
      showStatus(error?.message || 'This Mac could not be read. Try again.', 'error');
    } finally {
      state.busy = false;
    }
  }

  function schedule() {
    clearTimeout(state.timer);
    state.timer = null;
    if (!pageVisible()) return;
    state.timer = setTimeout(async () => {
      // Paused while the window is hidden or in the background; the next tick resumes it.
      if (!document.hidden && document.hasFocus()) await tick();
      schedule();
    }, LIVE_MS);
  }

  async function onShown() {
    if (!pageVisible()) { clearTimeout(state.timer); state.timer = null; return; }
    if (state.timer) return;
    await tick();
    schedule();
  }

  function setSort(sort) {
    if (!SORTS.includes(sort) || sort === state.sort) return;
    state.sort = sort;
    document.querySelectorAll('[data-system-sort]').forEach(tab => {
      const selected = tab.dataset.systemSort === sort;
      tab.setAttribute('aria-selected', String(selected));
      tab.tabIndex = selected ? 0 : -1;
    });
    tick();
  }

  async function quit(pid, name) {
    if (!Number.isInteger(pid) || pid < 2 || state.quitting) return;
    if (!global.confirm(`Quit ${name}?\n\nAny unsaved changes in ${name} may be lost.`)) return;
    state.quitting = pid;
    renderApps(state.apps);
    try {
      const response = await fetch(apiUrl('/api/system/processes/terminate'), {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pid, force: false }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(typeof body.detail === 'string' ? body.detail : `Could not quit ${name}.`);
      showStatus(`${name} quit.`, 'success');
    } catch (error) {
      showStatus(error?.message || `Could not quit ${name}.`, 'error');
    } finally {
      state.quitting = null;
      await tick();
    }
  }

  async function copySummary() {
    if (!state.tiles) return;
    const text = summaryText(state.rows, state.tiles);
    try {
      if (typeof global.officekitCopyResultText === 'function') await global.officekitCopyResultText(text);
      else if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(text);
      else throw new Error('Clipboard access is unavailable.');
      showStatus('Summary copied.', 'success');
    } catch {
      showStatus('Could not copy the summary. Try again.', 'error');
    }
  }

  function bind() {
    const page = el('tab-system');
    if (!page || page.dataset.bound === 'true') return;
    page.dataset.bound = 'true';
    el('system-copy-summary')?.addEventListener('click', copySummary);
    page.addEventListener('click', event => {
      const target = event.target instanceof Element ? event.target : null;
      const sortTab = target?.closest('[data-system-sort]');
      if (sortTab) { setSort(sortTab.dataset.systemSort); return; }
      const quitButton = target?.closest('[data-system-quit]');
      if (quitButton) { quit(Number(quitButton.dataset.systemQuit), quitButton.dataset.systemQuitName); return; }
      const openTool = target?.closest('[data-system-open-tool]');
      if (openTool && typeof global.selectSearchTool === 'function') global.selectSearchTool(openTool.dataset.systemOpenTool);
    });
    page.querySelector('[role="tablist"]')?.addEventListener('keydown', event => {
      if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
      const index = SORTS.indexOf(state.sort);
      const next = SORTS[(index + (event.key === 'ArrowRight' ? 1 : SORTS.length - 1)) % SORTS.length];
      setSort(next);
      page.querySelector(`[data-system-sort="${next}"]`)?.focus();
      event.preventDefault();
    });
    document.addEventListener('officekit:tab-shown', onShown);
    document.addEventListener('visibilitychange', () => { if (!document.hidden && pageVisible()) tick(); });
    onShown();
  }

  global.officekitSystemOverviewTick = tick;
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bind, { once: true });
  else bind();
})(typeof window !== 'undefined' ? window : globalThis);
