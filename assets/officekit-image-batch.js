/* Resize, convert & compress (UI item 20): one ordered list of steps run in a single pass over a batch of photos.
   The photos are read on this Mac through the native chooser and the file-job API, a new folder is written next to the
   originals (or where the person picks with Change…), and the originals are never changed. No file path is shown,
   stored or logged here and nothing is uploaded. */
(function (global) {
  'use strict';

  const ROOT_ID = 'tab-image-batch';
  const NO_DESKTOP = 'Choosing photos requires the OfficeKit desktop app. No files have been copied.';
  const MINE_KEY = 'officekit.image-batch.my-settings';
  const PHOTO_NAME = /\.(jpe?g|png|webp|bmp|tiff?|gif|heic|heif)$/i;
  const MAX_LISTED = 500;
  const PAGE = 200;
  const DEBOUNCE_MS = 300;

  // Steps, in the order the person sees them in "+ Add a step". The first four are the presets' steps.
  const STEP_META = Object.freeze({
    resize: { title: 'Resize', icon: '⇲' },
    format: { title: 'Format', icon: '⇄' },
    compress: { title: 'Compress', icon: '⤓' },
    strip: { title: 'Remove location & camera info', icon: '⛨' },
    rotate_flip: { title: 'Rotate & flip', icon: '↻' },
    grayscale: { title: 'Black & white', icon: '◐' },
    adjust: { title: 'Brightness & colour', icon: '☀' },
    border: { title: 'Border & corners', icon: '▢' },
    density: { title: 'DPI', icon: '⌗' },
  });
  const STEP_ORDER = Object.freeze(Object.keys(STEP_META));
  const RESIZE_EDGES = Object.freeze([800, 1080, 1280, 1600, 1920, 2560, 3840]);
  const QUALITIES = Object.freeze([60, 70, 80, 85, 90, 95]);
  const DPIS = Object.freeze([72, 96, 150, 300, 600]);
  const FORMATS = Object.freeze([['jpeg', 'JPEG'], ['png', 'PNG'], ['webp', 'WebP']]);

  const PRESETS = Object.freeze({
    email: { label: 'Smaller for email', steps: [{ type: 'resize', max_edge: 1600 }, { type: 'format', format: 'jpeg' }, { type: 'compress', quality: 80 }, { type: 'strip' }] },
    web: { label: 'For the web (WebP)', steps: [{ type: 'resize', max_edge: 1920 }, { type: 'format', format: 'webp' }, { type: 'compress', quality: 80 }, { type: 'strip' }] },
    instagram: { label: 'Instagram 1080', steps: [{ type: 'resize', max_edge: 1080 }, { type: 'format', format: 'jpeg' }, { type: 'compress', quality: 85 }] },
    print: { label: 'Print 300 DPI', steps: [{ type: 'density', dpi: 300 }] },
  });
  // Old tool names open this tool with only their step (the person can add more).
  const ENTRY_STEPS = Object.freeze({
    convert: [{ type: 'format', format: 'jpeg' }], resize: [{ type: 'resize', max_edge: 1600 }], compress: [{ type: 'compress', quality: 80 }],
    rotate: [{ type: 'rotate_flip', degrees_cw: 90, flip: 'none' }], grayscale: [{ type: 'grayscale' }], adjust: [{ type: 'adjust', brightness: 10, contrast: 0, saturation: 0 }],
    border: [{ type: 'border', width: 20, corner_radius: 0, fill: '#FFFFFF', fill_opacity: 100 }], dpi: [{ type: 'density', dpi: 300 }], strip: [{ type: 'strip' }],
  });
  const DEFAULTS = Object.freeze({
    resize: { type: 'resize', max_edge: 1600 }, format: { type: 'format', format: 'jpeg' }, compress: { type: 'compress', quality: 80 }, strip: { type: 'strip' },
    rotate_flip: { type: 'rotate_flip', degrees_cw: 90, flip: 'none' }, grayscale: { type: 'grayscale' }, adjust: { type: 'adjust', brightness: 10, contrast: 0, saturation: 0 },
    border: { type: 'border', width: 20, corner_radius: 0, fill: '#FFFFFF', fill_opacity: 100 }, density: { type: 'density', dpi: 300 },
  });

  const state = {
    root: null, selection: null, owned: true, files: [], index: 0, steps: structuredCloneSafe(PRESETS.email.steps), preset: 'email',
    preview: null, previewError: '', estimate: null, grant: null, busy: false, report: null, timer: null, run: 0, jobs: new Set(), status: '', statusTone: '',
  };

  function structuredCloneSafe(value) { return JSON.parse(JSON.stringify(value)); }
  const el = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  };
  const link = (text, onclick, id) => { const node = el('button', 'ok-text-link', text); node.type = 'button'; if (id) node.id = id; node.onclick = onclick; return node; };
  const bytesText = bytes => {
    if (!Number.isFinite(bytes)) return '—';
    if (bytes < 1024) return `${bytes} B`;
    let value = bytes / 1024, unit = 0;
    while (value >= 1024 && unit < 3) { value /= 1024; unit += 1; }
    return `${value >= 100 || unit === 0 ? value.toFixed(0) : value.toFixed(1)} ${['KB', 'MB', 'GB', 'TB'][unit]}`;
  };
  const photos = n => `${n.toLocaleString('en-US')} ${n === 1 ? 'photo' : 'photos'}`;
  const baseName = name => String(name).split('/').pop();
  const native = () => typeof global.__TAURI__?.core?.invoke === 'function' ? global.__TAURI__.core.invoke : null;
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

  // "86 MB → about 7.4 MB" once measured; just the size before that.
  function estimateText(total, estimated) {
    return Number.isFinite(estimated) ? `${bytesText(total)} → about ${bytesText(estimated)}` : bytesText(total);
  }
  function readMine() {
    try {
      const saved = JSON.parse(global.localStorage.getItem(MINE_KEY) || 'null');
      return Array.isArray(saved) && saved.length ? saved : null;
    } catch (_) { return null; }
  }
  function writeMine(steps) { try { global.localStorage.setItem(MINE_KEY, JSON.stringify(steps)); } catch (_) { /* storage unavailable */ } }
  function sameSteps(a, b) { return JSON.stringify(a) === JSON.stringify(b); }
  // A step list that matches a preset is that preset; anything else is "My settings".
  function presetFor(steps) {
    for (const [key, preset] of Object.entries(PRESETS)) if (sameSteps(preset.steps, steps)) return key;
    return 'mine';
  }
  // Steps run in the order shown, so a step added later goes last; each step type can be used once.
  function addableSteps(steps) {
    const used = new Set(steps.map(step => step.type));
    return STEP_ORDER.filter(type => !used.has(type));
  }

  // ---------------------------------------------------------------- API
  async function api(path, options) {
    const response = await global.fetch(global.officekitApiUrl(path), options);
    if (!response.ok) {
      let detail; try { detail = (await response.json()).detail; } catch (_) { /* no body */ }
      const error = Error(typeof detail === 'string' ? detail : 'The photos could not be processed. Review the selection and try again.');
      error.status = response.status;
      throw error;
    }
    return response;
  }
  async function dropSelection(id) { if (id) { try { await api(`/api/file-selections/${id}`, { method: 'DELETE' }); } catch (_) { /* already gone */ } } }
  async function runJob(kind, selectionIds, options, grant = null, hooks = {}) {
    const request = { kind, selectionIds, options };
    if (grant) request.outputGrantId = grant.id;
    const created = await (await api('/api/file-jobs', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(request) })).json();
    state.jobs.add(created.id); hooks.onCreated?.(created.id);
    try {
      for (;;) {
        const progress = await (await api(`/api/file-jobs/${created.id}`)).json();
        hooks.onProgress?.(progress);
        if (progress.state === 'ready') return { id: created.id, report: await (await api(`/api/file-jobs/${created.id}/results?format=json`)).json() };
        if (progress.state === 'failed') throw Error(progress.error || 'The photos could not be processed.');
        if (progress.state === 'cancelled') { const error = Error('Cancelled.'); error.cancelled = true; throw error; }
        await sleep(progress.state === 'queued' ? 40 : 100);
      }
    } finally { state.jobs.delete(created.id); }
  }
  const cancelJob = id => api(`/api/file-jobs/${id}/cancellations`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }).catch(() => {});

  // ---------------------------------------------------------------- Page
  function ensureRoot() {
    if (state.root && state.root.isConnected) return state.root;
    let root = document.getElementById(ROOT_ID);
    if (!root) {
      root = el('section', 'hidden ok-devlive ok-ib'); root.id = ROOT_ID; root.setAttribute('aria-labelledby', 'image-batch-title');
      (document.getElementById('tab-image-tools') || document.getElementById('tab-workspace') || document.body).insertAdjacentElement(document.getElementById('tab-image-tools') ? 'beforebegin' : 'afterend', root);
    } else root.classList.add('ok-devlive', 'ok-ib');
    state.root = root;
    return root;
  }
  function setStatus(text, tone = '') { state.status = text; state.statusTone = tone; paintStatus(); }
  function paintStatus() {
    const node = state.root?.querySelector('#image-batch-status');
    if (!node) return;
    node.replaceChildren();
    node.dataset.tone = state.statusTone;
    node.setAttribute('role', state.statusTone === 'bad' ? 'alert' : 'status');
    if (state.status) { node.append(state.status); return; }
    if (!state.files.length) return;
    const total = state.files.reduce((sum, file) => sum + file.size_bytes, 0);
    const summary = el('strong', '', estimateText(total, state.estimate?.estimated_bytes));
    summary.id = 'image-batch-estimate';
    node.append(summary, state.grant ? ` · saved to “${state.grant.displayName}”` : ' · saved to a new folder next to the originals', ' · ', link('Change…', changeOutput, 'image-batch-change'));
  }

  function render() {
    const root = ensureRoot();
    const head = el('div', 'ok-devlive-head');
    const title = el('h1', '', 'Resize, convert & compress'); title.id = 'image-batch-title';
    const about = el('details', 'ok-devlive-about');
    const summary = el('summary', '', 'i'); summary.setAttribute('aria-label', 'About this tool');
    const pop = el('div', 'ok-devlive-pop'); pop.setAttribute('role', 'note');
    pop.append(el('p', '', 'Every step runs in order on each photo in one pass, so you get one saved copy, not three. Copies go into a new folder; the originals are never changed. The size in the bar is measured on up to 3 of your photos, so it says “about”.'));
    about.append(summary, pop); head.append(title, about, el('span', 'ok-devlive-spacer'), presetBar());
    const body = el('div', 'ok-devlive-body ok-ft-body ok-ib-body');
    // Before anything is chosen the steps can already be set up, next to the drop zone.
    if (!state.files.length) { const start = el('div', 'ok-ib-start'); start.append(zone(), stepsPanel()); body.append(start); }
    else body.append(workArea());
    const status = el('p', 'ok-action-dock__status'); status.id = 'image-batch-status'; status.setAttribute('aria-live', 'polite');
    const controls = el('div', 'ok-action-dock__controls');
    const save = el('button', 'btn btn-primary', state.files.length ? `Save ${photos(state.files.length)}` : 'Save'); save.type = 'button'; save.id = 'image-batch-save';
    save.disabled = !state.files.length || !state.steps.length || state.busy || !native();
    save.onclick = save_;
    controls.append(save);
    const dock = el('footer', 'ok-action-dock'); dock.setAttribute('aria-label', 'Resize, convert & compress actions'); dock.append(status, controls);
    root.replaceChildren(head, body, dock);
    paintStatus();
  }

  function presetBar() {
    const group = el('div', 'ok-segmented ok-devlive-seg'); group.setAttribute('role', 'group'); group.setAttribute('aria-label', 'Presets');
    const entries = Object.entries(PRESETS).map(([key, preset]) => [key, preset.label]);
    if (readMine() || state.preset === 'mine') entries.push(['mine', 'My settings']);
    for (const [key, text] of entries) {
      const button = el('button', 'ok-segment', text); button.type = 'button'; button.dataset.preset = key;
      button.setAttribute('aria-pressed', String(state.preset === key));
      button.onclick = () => applyPreset(key);
      group.append(button);
    }
    return group;
  }
  function applyPreset(key) {
    const steps = key === 'mine' ? readMine() : PRESETS[key]?.steps;
    if (!steps) return;
    state.steps = structuredCloneSafe(steps); state.preset = key; state.report = null;
    render(); schedule();
  }

  function zone() {
    const node = el('div', 'ok-ft-zone'); node.dataset.empty = 'true';
    node.append(el('span', 'ok-ft-zone-text', 'Drop photos or a folder here, or choose them'));
    const row = el('span', 'ok-ft-zone-links');
    row.append(link('Choose files…', () => choose('files'), 'image-batch-choose-files'), link('Choose folder…', () => choose('folder'), 'image-batch-choose-folder'));
    node.append(row);
    const hint = el('p', 'ok-devlive-hint', 'Pick a preset, or build your own list of steps. HEIC photos are opened on a Mac.');
    const wrap = el('div'); wrap.append(node, hint);
    return wrap;
  }

  function workArea() {
    const layout = el('div', 'ok-ib-layout');
    // Photos: the list of what was chosen.
    const side = el('div', 'ok-ib-side');
    const list = el('ul', 'ok-ft-list ok-ib-list'); list.setAttribute('aria-label', 'Photos');
    state.files.forEach((file, index) => {
      const li = el('li'); const pick = el('button', 'ok-row-action', baseName(file.name)); pick.type = 'button'; pick.title = file.name;
      pick.setAttribute('aria-pressed', String(index === state.index));
      pick.onclick = () => { state.index = index; render(); schedule(true); };
      li.append(pick); list.append(li);
    });
    const total = state.files.reduce((sum, file) => sum + file.size_bytes, 0);
    const more = el('p', 'ok-ib-count', `${photos(state.files.length)} · ${bytesText(total)}`);
    const links = el('p', 'ok-ib-more'); links.append(link('Choose files…', () => choose('files'), 'image-batch-choose-files'), ' ', link('Choose folder…', () => choose('folder'), 'image-batch-choose-folder'), ' or drop more');
    side.append(list, more, links);
    // The selected photo before and after.
    const center = el('div', 'ok-ib-center'); center.id = 'image-batch-preview';
    fillPreview(center);
    // Steps, in order.
    layout.append(side, center, stepsPanel());
    return layout;
  }

  function fillPreview(center) {
    center.replaceChildren();
    const file = state.files[state.index];
    const name = el('p', 'ok-ib-name'); name.append(el('strong', '', baseName(file.name)));
    if (state.preview) name.append(` · ${state.preview.before.width} × ${state.preview.before.height}`);
    center.append(name);
    if (state.previewError) { const note = el('p', 'ok-devlive-hint', state.previewError); note.dataset.tone = 'bad'; center.append(note); return; }
    if (!state.preview) { center.append(el('p', 'ok-devlive-hint', 'Preparing the preview…')); return; }
    const pair = el('div', 'ok-ib-pair');
    const figure = (side, caption) => {
      const wrap = el('figure', 'ok-ib-figure'); const image = el('img'); image.alt = `${side === 'before' ? 'Before' : 'After'} ${baseName(file.name)}`; image.src = state.preview[side].data_uri;
      wrap.append(image, el('figcaption', '', caption)); return wrap;
    };
    const after = state.preview.after;
    pair.append(figure('before', `Before · ${bytesText(state.preview.before.size_bytes)}`), figure('after', `After · ${after.width} × ${after.height} · ${bytesText(after.size_bytes)}`));
    center.append(pair, el('p', 'ok-devlive-hint', 'Click a photo in the list to preview it.'));
  }

  // ---------------------------------------------------------------- Steps
  function selectField(label, id, options, value, onPick) {
    const wrap = el('label', 'ok-ib-field', label); const select = el('select'); select.id = id;
    for (const [optionValue, text] of options) { const option = el('option', '', text); option.value = String(optionValue); option.selected = String(optionValue) === String(value); select.append(option); }
    select.onchange = () => onPick(select.value); wrap.append(select); return wrap;
  }
  function numberField(label, id, value, min, max, onPick) {
    const wrap = el('label', 'ok-ib-field', label); const input = el('input'); input.id = id; input.type = 'number'; input.min = String(min); input.max = String(max); input.value = String(value);
    input.onchange = () => { const number = Math.round(Number(input.value)); onPick(Number.isFinite(number) ? Math.min(max, Math.max(min, number)) : value); };
    wrap.append(input); return wrap;
  }
  function stepEditor(step) {
    const box = el('div', 'ok-ib-step-body');
    const set = (key, value) => { step[key] = value; edited(); };
    if (step.type === 'resize') {
      box.append(selectField('Fit within', 'ib-resize-edge', RESIZE_EDGES.concat(RESIZE_EDGES.includes(step.max_edge) ? [] : [step.max_edge]).sort((a, b) => a - b).map(edge => [edge, `${edge} px`]), step.max_edge, value => set('max_edge', Number(value))), el('span', 'ok-ib-note', 'never enlarge'));
    } else if (step.type === 'format') {
      box.append(selectField('Save as', 'ib-format', FORMATS, step.format, value => set('format', value)));
      box.append(el('span', 'ok-ib-note', step.format === 'jpeg' ? 'HEIC isn’t opened by every email app' : step.format === 'webp' ? 'small, for websites' : 'lossless, larger files'));
    } else if (step.type === 'compress') {
      box.append(selectField('Quality', 'ib-quality', QUALITIES.concat(QUALITIES.includes(step.quality) ? [] : [step.quality]).sort((a, b) => a - b).map(quality => [quality, String(quality)]), step.quality, value => set('quality', Number(value))), el('span', 'ok-ib-note', 'looks the same, much smaller (JPEG and WebP)'));
    } else if (step.type === 'strip') {
      box.append(el('span', 'ok-ib-note', 'GPS location, camera and phone details are left out of the copies'));
    } else if (step.type === 'rotate_flip') {
      box.append(selectField('Turn', 'ib-turn', [[0, 'None'], [90, '90° right'], [180, '180°'], [270, '90° left']], step.degrees_cw, value => set('degrees_cw', Number(value))),
        selectField('Flip', 'ib-flip', [['none', 'None'], ['horizontal', 'Left–right'], ['vertical', 'Top–bottom']], step.flip, value => set('flip', value)));
    } else if (step.type === 'grayscale') {
      box.append(el('span', 'ok-ib-note', 'keeps transparency'));
    } else if (step.type === 'adjust') {
      box.append(numberField('Brightness', 'ib-brightness', step.brightness, -100, 100, value => set('brightness', value)), numberField('Contrast', 'ib-contrast', step.contrast, -100, 100, value => set('contrast', value)), numberField('Colour', 'ib-saturation', step.saturation, -100, 100, value => set('saturation', value)));
    } else if (step.type === 'border') {
      box.append(numberField('Width px', 'ib-border-width', step.width, 0, 2000, value => set('width', value)), numberField('Corner px', 'ib-border-radius', step.corner_radius, 0, 5000, value => set('corner_radius', value)));
      const colour = el('label', 'ok-ib-field', 'Colour'); const input = el('input'); input.type = 'color'; input.id = 'ib-border-colour'; input.value = step.fill.toLowerCase();
      input.onchange = () => set('fill', input.value.toUpperCase()); colour.append(input); box.append(colour);
    } else if (step.type === 'density') {
      box.append(selectField('Print density', 'ib-dpi', DPIS.concat(DPIS.includes(step.dpi) ? [] : [step.dpi]).sort((a, b) => a - b).map(dpi => [dpi, `${dpi} DPI`]), step.dpi, value => set('dpi', Number(value))), el('span', 'ok-ib-note', 'sets the tag, keeps every pixel'));
    }
    return box;
  }
  function stepsPanel() {
    const panel = el('div', 'ok-ib-steps'); panel.id = 'image-batch-steps';
    panel.append(el('h2', 'ok-ib-steps-title', 'Steps, in order'));
    state.steps.forEach((step, index) => {
      const card = el('div', 'ok-ib-step'); card.dataset.step = step.type;
      const head = el('div', 'ok-ib-step-head');
      head.append(el('span', 'ok-ib-step-icon', STEP_META[step.type].icon), el('strong', '', STEP_META[step.type].title));
      const remove = el('button', 'ok-row-action', '×'); remove.type = 'button'; remove.setAttribute('aria-label', `Remove ${STEP_META[step.type].title}`);
      remove.onclick = () => { state.steps.splice(index, 1); edited(true); };
      head.append(remove); card.append(head, stepEditor(step)); panel.append(card);
    });
    const addable = addableSteps(state.steps);
    if (addable.length) {
      const add = el('label', 'ok-ib-add'); const select = el('select'); select.id = 'image-batch-add'; select.setAttribute('aria-label', 'Add a step');
      const first = el('option', '', '+ Add a step'); first.value = ''; select.append(first);
      for (const type of addable) { const option = el('option', '', STEP_META[type].title); option.value = type; select.append(option); }
      select.onchange = () => { if (select.value) { state.steps.push(structuredCloneSafe(DEFAULTS[select.value])); edited(true); } };
      add.append(select); panel.append(add);
    }
    if (!state.steps.length) panel.append(el('p', 'ok-devlive-hint', 'Add a step, or pick a preset above.'));
    return panel;
  }
  // Changing any step makes it "My settings", which is remembered for next time.
  function edited(rerender = false) {
    state.report = null;
    state.preset = presetFor(state.steps);
    if (state.preset === 'mine' && state.steps.length) writeMine(state.steps);
    if (rerender) render();
    else {
      const bar = state.root.querySelector('.ok-devlive-seg');
      if (bar) bar.replaceWith(presetBar());
    }
    schedule();
  }

  // ---------------------------------------------------------------- Preview and estimate
  function schedule(previewOnly = false) {
    clearTimeout(state.timer);
    state.run += 1;
    for (const id of state.jobs) void cancelJob(id);
    if (!state.selection || !state.files.length || !state.steps.length) { state.preview = null; state.estimate = null; return; }
    const run = state.run;
    if (!previewOnly) state.estimate = null;
    state.preview = null; state.previewError = '';
    const center = state.root?.querySelector('#image-batch-preview'); if (center) fillPreview(center);
    paintStatus();
    state.timer = setTimeout(() => refresh(run, previewOnly), DEBOUNCE_MS);
  }
  async function refresh(run, previewOnly) {
    const selection = state.selection, file = state.files[state.index];
    const jobs = [
      runJob('image-preview', [selection.id], { steps: state.steps, file_id: file.id }).then(({ report }) => { if (run === state.run) { state.preview = report; state.previewError = ''; } },
        error => { if (run === state.run && !error.cancelled) { state.preview = null; state.previewError = error.message; } }),
    ];
    if (!previewOnly || !state.estimate) {
      jobs.push(runJob('image-estimate', [selection.id], { steps: state.steps }).then(({ report }) => { if (run === state.run) state.estimate = report; },
        error => { if (run === state.run && !error.cancelled) state.estimate = null; }));
    }
    await Promise.all(jobs);
    if (run !== state.run) return;
    const center = state.root?.querySelector('#image-batch-preview'); if (center) fillPreview(center);
    paintStatus();
  }

  // ---------------------------------------------------------------- Choosing and saving
  async function choose(mode) {
    const invoke = native();
    if (!invoke) { setStatus(NO_DESKTOP, 'bad'); return; }
    try { const selection = await invoke('file_selection_open', { mode, access: 'read' }); if (selection) await accept(selection, true); }
    catch (error) { setStatus(error?.message || 'The photos could not be opened.', 'bad'); }
  }
  async function accept(selection, owned = true) {
    ensureRoot();
    const files = [];
    try {
      for (let offset = 0; files.length < MAX_LISTED * 4; offset += PAGE) {
        const page = await (await api(`/api/file-selections/${selection.id}?offset=${offset}&limit=${PAGE}`)).json();
        files.push(...page.files.filter(file => PHOTO_NAME.test(file.name)));
        if (!page.hasMore || files.length > MAX_LISTED) break;
      }
    } catch (error) { if (owned) await dropSelection(selection.id); setStatus(error.message, 'bad'); return false; }
    if (!files.length) { if (owned) await dropSelection(selection.id); setStatus('No photos found in that selection. Choose JPEG, PNG, WebP, HEIC, GIF, TIFF or BMP files.', 'bad'); return false; }
    if (files.length > MAX_LISTED) { if (owned) await dropSelection(selection.id); setStatus(`That is more than ${MAX_LISTED} photos. Choose a smaller batch.`, 'bad'); return false; }
    const previous = state.selection;
    if (previous && previous.id !== selection.id && state.owned) await dropSelection(previous.id);
    files.sort((a, b) => a.name.localeCompare(b.name));
    Object.assign(state, { selection, owned, files, index: 0, preview: null, estimate: null, grant: null, report: null, status: '', statusTone: '' });
    render(); schedule();
    return true;
  }
  async function changeOutput() {
    const invoke = native();
    if (!invoke) { setStatus(NO_DESKTOP, 'bad'); return; }
    try {
      const grant = await invoke('file_output_choose', { kind: 'directory', suggestedName: 'Smaller photos', jobKind: 'image-batch', overwrite: false });
      if (grant) { state.grant = grant; paintStatus(); }
    } catch (error) { setStatus(error?.message || 'The folder could not be chosen.', 'bad'); }
  }
  async function save_() {
    if (state.busy || !state.selection || !state.steps.length) return;
    clearTimeout(state.timer); state.run += 1;
    for (const id of state.jobs) void cancelJob(id);
    state.busy = true; render(); setStatus('Saving…');
    const grant = state.grant; state.grant = null;
    try {
      const { report } = await runJob('image-batch', [state.selection.id], { steps: state.steps }, grant, {
        onProgress: progress => { if (progress.total) setStatus(`Saving ${Math.min(progress.progress, progress.total)} of ${progress.total}…`); },
      });
      state.report = report; state.busy = false; render();
      const skipped = report.skipped?.length ? ` ${photos(report.skipped.length)} couldn’t be processed: ${report.skipped.slice(0, 3).map(item => `${item.name} (${item.reason})`).join('; ')}${report.skipped.length > 3 ? '…' : ''}` : '';
      setStatus(`Saved ${photos(report.count)} · ${bytesText(report.total_in_bytes)} → ${bytesText(report.size_bytes)} in “${report.displayName}”. Originals unchanged.${skipped}`, report.skipped?.length ? 'bad' : '');
    } catch (error) {
      state.busy = false; render();
      setStatus(error.cancelled ? 'Cancelled. Nothing was saved.' : `${error.message} Nothing was saved.`, 'bad');
      schedule(true);
    }
  }

  // ---------------------------------------------------------------- Entry points
  // view: '' (the tool), or "batch:<entry>" for an old tool name that opens it with only that step.
  function openView(view = '') {
    ensureRoot().classList.remove('hidden');
    const entry = String(view || '').split(':')[1] || '';
    if (entry && ENTRY_STEPS[entry]) { state.steps = structuredCloneSafe(ENTRY_STEPS[entry]); state.preset = presetFor(state.steps); state.entry = true; }
    else if (!state.root.firstChild || state.entry) {
      // The plain tool opens on what was used last ("My settings"), else on Smaller for email.
      const mine = readMine();
      state.steps = structuredCloneSafe(mine || PRESETS.email.steps); state.preset = mine ? 'mine' : 'email'; state.entry = false;
    }
    state.report = null; state.status = ''; state.statusTone = '';
    render();
    if (state.selection) schedule();
    return true;
  }
  // Another tool hands over its own selection (the File inspector's "Make a clean copy…"); it stays that tool's to release.
  async function useSelection(selection) { return accept(selection, false); }
  async function acceptSelection(selection) { return accept({ ...selection }, true); }

  global.officekitImageBatch = Object.freeze({
    openView, useSelection, acceptSelection, PRESETS, ENTRY_STEPS, STEP_ORDER, estimateText, bytesText, presetFor, addableSteps, state,
  });
})(typeof window === 'undefined' ? globalThis : window);
