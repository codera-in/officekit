/* The six Files tools (UI item 19): File inspector, Find files, Compare, ZIP & archives, Rename files, Split & join.
   Each page reads or writes only what the person picked in the native chooser, through the file-job API. No file path
   is ever shown, stored or logged here, and file contents never leave this Mac. */
(function (global) {
  'use strict';

  const ROOT_ID = 'file-tools';
  const NO_DESKTOP = 'Direct file access requires the OfficeKit desktop app. No files have been copied.';
  const SEARCH_VIEWS = Object.freeze({
    // Old tool names open the merged tool in the matching mode or chip.
    file_info: ['inspect', ''], file_type: ['inspect', ''], file_hash: ['inspect', ''], file_inspector: ['inspect', ''],
    file_age_finder: ['find', 'old'], empty_file_finder: ['find', 'empty-files'], empty_folder_finder: ['find', 'empty-folders'],
    symlink_inspector: ['find', 'links'], find_files: ['find', 'old'],
    // Compare has tabs (UI item 21): Text, Files & folders, Images. JSON Compare and Text Diff open the Text tab.
    file_compare: ['compare', 'files'], folder_compare: ['compare', ''], json_compare: ['compare', 'text'], text_diff: ['compare', 'text'],
    zip_create: ['zip', 'make'], zip_extract: ['zip', 'open'], archive_inspector: ['zip', 'open'], archive_manager: ['zip', ''],
    batch_rename: ['rename', ''], file_split_join: ['split', ''],
  });
  const FILE_TOOL_ALIASES = Object.freeze({
    inspect: 'inspect', file_hash: 'inspect', file_type: 'inspect', file_info: 'inspect', find: 'find', compare: 'compare', folder_compare: 'compare',
    file_compare: 'compare', zip: 'zip', archive: 'zip', rename: 'rename', split: 'split', split_join: 'split',
  });
  const TITLES = Object.freeze({
    inspect: 'File inspector', find: 'Find files', compare: 'Compare', zip: 'ZIP & archives', rename: 'Rename files', split: 'Split & join',
  });
  const ABOUT = Object.freeze({
    inspect: 'Reads the file on this Mac and shows what it really is. Nothing is uploaded and the file is not changed. A link is shown as a link, never followed.',
    find: 'Searches one folder in a single pass. It only lists what it finds: nothing is moved or deleted. App packages are skipped and links are not followed.',
    compare: 'Compare text, JSON, files, folders or images. Files and folders are compared by content (SHA-256). Nothing is merged or changed.',
    zip: 'Makes a new ZIP or extracts into a new folder. The files you chose and the archive are never changed.',
    rename: 'Renames the originals in their own folder. Names that would clash are flagged before anything runs, and the last rename can be undone this session.',
    split: 'Splits one file into parts with a SHA-256 checksum each, or joins them again after checking every part. The original is not changed.',
  });
  const PART_SIZES = Object.freeze([
    ['4gb', '4 GB (USB drive, FAT32)', 4 * 1024 ** 3 - 1],
    ['2gb', '2 GB (email services)', 2 * 1024 ** 3],
    ['100mb', '100 MB', 100 * 1024 ** 2],
    ['25mb', '25 MB (Gmail attachment)', 25 * 1024 ** 2],
    ['custom', 'Custom size…', null],
  ]);
  const MIN_PART_BYTES = 1024;
  const MAX_PART_BYTES = 4 * 1024 ** 3 - 1;
  const AGE_CHOICES = Object.freeze([[30, '1 month'], [90, '3 months'], [180, '6 months'], [365, '1 year'], [730, '2 years']]);
  const ROW_PREVIEW_LIMIT = 200;
  const ARCHIVE_PAGE = 100;
  const ARCHIVE_PICK_LIMIT = 500;
  const state = { tool: null, root: null, page: null, token: 0, busy: false, statusNode: null, primary: null, undo: [] };

  const el = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  };
  const link = (text, onclick, id) => {
    const node = el('button', 'ok-text-link', text);
    node.type = 'button'; if (id) node.id = id; node.onclick = onclick;
    return node;
  };
  const rowAction = (text, onclick, label) => {
    const node = el('button', 'ok-row-action', text);
    node.type = 'button'; node.onclick = onclick; if (label) node.setAttribute('aria-label', label);
    return node;
  };
  const primaryButton = (text, id, onclick) => {
    const node = el('button', 'btn btn-primary', text);
    node.type = 'button'; node.id = id; node.onclick = onclick;
    return node;
  };
  const bytesText = bytes => {
    if (!Number.isFinite(bytes)) return '—';
    if (bytes < 1024) return `${bytes.toLocaleString('en-US')} bytes`;
    let value = bytes / 1024, unit = 0;
    while (value >= 1024 && unit < 3) { value /= 1024; unit += 1; }
    return `${value.toFixed(1)} ${['KB', 'MB', 'GB', 'TB'][unit]}`;
  };
  const whenText = iso => {
    const time = Date.parse(iso);
    return Number.isFinite(time) ? new Date(time).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : 'Unavailable';
  };
  const dayText = iso => {
    const time = Date.parse(iso);
    return Number.isFinite(time) ? new Date(time).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '—';
  };
  const count = (n, one, many) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many || one + 's'}`;
  const baseName = name => String(name).split('/').pop();
  const folderOf = name => { const parts = String(name).split('/'); parts.pop(); return parts.join('/'); };
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const native = () => typeof global.__TAURI__?.core?.invoke === 'function' ? global.__TAURI__.core.invoke : null;

  async function api(path, options) {
    const response = await global.fetch(global.officekitApiUrl(path), options);
    if (!response.ok) {
      let detail; try { detail = (await response.json()).detail; } catch (_) { /* no body */ }
      const error = Error(typeof detail === 'string' ? detail : 'The file operation failed. Review the selection and try again.');
      error.status = response.status;
      throw error;
    }
    return response;
  }
  async function dropSelection(id) {
    if (!id || state.undo.some(entry => entry.selectionId === id)) return;
    try { await api(`/api/file-selections/${id}`, { method: 'DELETE' }); } catch (_) { /* already gone */ }
  }

  // One job: create, poll, and return the complete report.
  async function runJob(kind, selectionIds, options = {}, grant = null, hooks = {}) {
    const request = { kind, selectionIds, options };
    if (grant) request.outputGrantId = grant.id;
    const created = await (await api('/api/file-jobs', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(request) })).json();
    hooks.onCreated?.(created.id);
    for (;;) {
      const progress = await (await api(`/api/file-jobs/${created.id}`)).json();
      hooks.onProgress?.(progress);
      if (progress.state === 'ready' || (progress.state === 'failed' && progress.resultRef)) {
        const report = await (await api(`/api/file-jobs/${created.id}/results?format=json`)).json();
        if (progress.state === 'failed') { const error = Error(progress.error || 'Partial operation. Review the recovery report.'); error.report = report; throw error; }
        return { id: created.id, report };
      }
      if (progress.state === 'failed') throw Error(progress.error || 'The file operation failed.');
      if (progress.state === 'cancelled') { const error = Error('Cancelled.'); error.cancelled = true; throw error; }
      await sleep(progress.state === 'queued' ? 60 : 120);
    }
  }
  const cancelJob = id => api(`/api/file-jobs/${id}/cancellations`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }).catch(() => {});

  async function choose(mode, access = 'read') {
    const invoke = native();
    if (!invoke) { setStatus(NO_DESKTOP, 'bad'); return null; }
    try { return await invoke('file_selection_open', { mode, access }) || null; }
    catch (error) { setStatus(error?.message || 'Selection could not be opened.', 'bad'); return null; }
  }
  async function reveal(jobId, itemId) {
    try { await native()('file_job_reveal', { jobId, itemId }); setStatus('Revealed in Finder.'); }
    catch (error) { setStatus(error?.message || 'This item could not be revealed. Run a fresh search.', 'bad'); }
  }
  async function copyText(text, done = 'Copied to clipboard.') {
    try { await global.officekitCopyResultText(text); setStatus(done); }
    catch (_) { setStatus('Could not access the clipboard.', 'bad'); }
  }

  // fixable: a mistake the person corrects on this page, so no Report bug link is added to it.
  function setStatus(text, tone, { fixable = false } = {}) {
    const node = state.statusNode;
    if (!node) return;
    node.toggleAttribute('data-officekit-no-bug-report', fixable);
    node.replaceChildren(); node.textContent = text || '';
    if (tone) node.dataset.tone = tone; else delete node.dataset.tone;
    node.setAttribute('role', tone === 'bad' ? 'alert' : 'status');
  }

  // Page chrome: head with the ⓘ note, optional tabs, work area and a bar with one main button.
  function buildPage(tool, { segments = null } = {}) {
    const head = el('div', 'ok-devlive-head');
    const title = el('h1', '', TITLES[tool]); title.id = 'file-tool-title';
    const about = el('details', 'ok-devlive-about');
    const summary = el('summary', '', 'i'); summary.setAttribute('aria-label', 'About this tool');
    const pop = el('div', 'ok-devlive-pop'); pop.setAttribute('role', 'note'); pop.append(el('p', '', ABOUT[tool]));
    about.append(summary, pop); head.append(title, about);
    if (segments) head.append(el('span', 'ok-devlive-spacer'), segments);
    const body = el('div', 'ok-devlive-body ok-ft-body');
    const status = el('p', 'ok-action-dock__status'); status.id = 'file-tool-status'; status.setAttribute('role', 'status'); status.setAttribute('aria-live', 'polite');
    const controls = el('div', 'ok-action-dock__controls');
    const dock = el('footer', 'ok-action-dock'); dock.setAttribute('aria-label', `${TITLES[tool]} actions`); dock.append(status, controls);
    state.statusNode = status;
    state.root.replaceChildren(head, body, dock);
    return { body, controls, status };
  }
  function segmentGroup(label, items, current, onPick) {
    const group = el('div', 'ok-segmented ok-devlive-seg'); group.setAttribute('role', 'group'); group.setAttribute('aria-label', label);
    for (const [value, text] of items) {
      const button = el('button', 'ok-segment', text); button.type = 'button'; button.dataset.value = value;
      button.setAttribute('aria-pressed', String(value === current));
      button.onclick = () => { if (value !== current) onPick(value); };
      group.append(button);
    }
    return group;
  }
  // The drop area: what is chosen, or the invitation, with the choosers as links in the work area (never in the bar).
  function zone(summaryText, links, empty) {
    const node = el('div', 'ok-ft-zone'); node.dataset.empty = String(Boolean(empty));
    node.append(el('span', 'ok-ft-zone-text', summaryText));
    const row = el('span', 'ok-ft-zone-links'); row.append(...links); node.append(row);
    return node;
  }

  function stale() { state.token += 1; return state.token; }
  const current = token => token === state.token;

  // ---------------------------------------------------------------- File inspector
  const inspect = { selection: null, rows: [], index: 0, jobId: null, check: '', view: null, ownedSelection: null, photos: {}, loading: new Set() };
  // A file that may be a photo gets a Photo section (UI item 20). The location is only read when the person presses Show.
  const PHOTO_NAME = /\.(jpe?g|png|webp|bmp|tiff?|gif|heic|heif)$/i;
  const exifDate = text => {
    const match = /^(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2})/.exec(text || '');
    if (!match) return text || '';
    const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), Number(match[4]), Number(match[5]));
    return date.toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  };
  async function photoLoad(row, includeLocation = false) {
    const key = row.id;
    if (!inspect.selection || inspect.loading.has(key)) return;
    inspect.loading.add(key);
    const token = state.token;
    try {
      const { report } = await runJob('photo-details', [inspect.selection.id], { file_id: key, include_location: includeLocation });
      if (token !== state.token || !inspect.selection) return;
      inspect.photos[key] = report.photo || null;
    } catch (_) { inspect.photos[key] = null; }
    finally { inspect.loading.delete(key); }
    if (token === state.token && state.tool === 'inspect' && inspectRow()?.id === key) {
      // The photo details arrive late; redrawing must not wipe a message the person is reading (for example "Renamed to …").
      const kept = state.statusNode ? { text: state.statusNode.textContent, tone: state.statusNode.dataset.tone } : null;
      inspectRender();
      if (kept && kept.text) setStatus(kept.text, kept.tone);
    }
  }
  function photoCard(row) {
    if (!PHOTO_NAME.test(row.name)) return null;
    if (!Object.hasOwn(inspect.photos, row.id)) { void photoLoad(row); return null; }
    const photo = inspect.photos[row.id];
    if (!photo) return null;
    const card = el('section', 'ok-devlive-card'); card.id = 'ft-photo'; card.append(el('h2', '', 'Photo'));
    const table = el('table', 'ok-devlive-table'); const body = el('tbody');
    const add = (label, value, extra) => {
      const tr = el('tr'); tr.append(el('td', 'key', label)); const cell = el('td'); cell.append(value); if (extra) cell.append(' ', extra);
      tr.append(cell); body.append(tr); return cell;
    };
    if (photo.taken) add('Taken', exifDate(photo.taken));
    if (photo.camera) add('Camera', photo.camera);
    add('Size', `${photo.width} × ${photo.height}${photo.dpi ? ` · ${photo.dpi} DPI` : ''}`);
    if (!photo.location.present) add('Location', 'None');
    else if (photo.location.text) add('Location', photo.location.text, link('Hide', () => { photo.location = { present: true }; inspectRender(); }, 'ft-photo-hide'));
    else add('Location', 'Hidden', link('Show', () => photoShow(row), 'ft-photo-show'));
    if (photo.colors.length) {
      const swatches = el('span', 'ok-ft-swatches');
      for (const color of photo.colors) { const chip = el('i'); chip.style.background = color.hex; chip.title = color.hex; swatches.append(chip); }
      add('Colours', swatches, link('Copy HEX', () => copyText(photo.colors.map(color => color.hex).join(', '), 'Colours copied to clipboard.'), 'ft-photo-copy-hex'));
    }
    table.append(body); card.append(table);
    const clean = el('p', 'ok-devlive-hint', 'Remove location and camera info: ');
    clean.append(link('Make a clean copy…', () => photoCleanCopy(), 'ft-photo-clean'));
    card.append(clean);
    return card;
  }
  async function photoShow(row) {
    inspect.loading.delete(row.id);
    delete inspect.photos[row.id];
    await photoLoad(row, true);
  }
  function photoCleanCopy() {
    const batch = global.officekitImageBatch;
    if (!batch || !inspect.selection) return;
    global.selectSearchTool('image_exif_strip');
    void batch.useSelection(inspect.selection);
  }

  async function inspectAccept(selection) {
    const token = stale();
    const previous = inspect.selection;
    inspect.selection = selection; inspect.rows = []; inspect.index = 0; inspect.check = ''; inspect.photos = {}; inspect.loading = new Set();
    if (previous && previous.id !== selection.id) dropSelection(previous.id);
    inspectRender();
    setStatus('Reading…');
    try {
      const { id, report } = await runJob('file-inspect', [selection.id], { includeSubfolders: false });
      if (!current(token)) return;
      inspect.jobId = id; inspect.rows = [...report.files].sort((a, b) => a.name.localeCompare(b.name)); inspect.report = report;
      setStatus(report.files.length ? 'Read on this Mac · the file isn’t changed' : 'No files found in this selection.');
    } catch (error) { if (current(token)) setStatus(error.message, 'bad'); return; }
    inspectRender();
  }
  async function inspectChoose(mode) { const selection = await choose(mode); if (selection) await inspectAccept(selection); }
  function inspectRow() { return inspect.rows[inspect.index] || null; }
  function checksumMatch(row, input) {
    const wanted = input.replace(/[\s:]/g, '').toLowerCase();
    if (!wanted) return null;
    if (![32, 64, 128].includes(wanted.length) || /[^0-9a-f]/.test(wanted)) return { ok: false, text: 'That doesn’t look like a checksum. Expected 32, 64 or 128 hex characters.' };
    for (const [key, label] of [['sha256', 'SHA-256'], ['sha512', 'SHA-512'], ['md5', 'MD5']]) {
      if (row[key] === wanted) return { ok: true, text: `✓ matches ${label}${key === 'md5' ? ' (not for security)' : ''}` };
    }
    return { ok: false, text: '✗ doesn’t match this file’s SHA-256, SHA-512 or MD5' };
  }
  function inspectDetails(row) {
    const lines = [`Name: ${baseName(row.name)}`, `Real type: ${row.detected_type} (${row.mime_type})`, `Size: ${row.size_bytes.toLocaleString('en-US')} bytes`,
      `Created: ${row.created_at ? whenText(row.created_at) : 'Unavailable'}`, `Modified: ${whenText(row.modified_at)}`, `Permissions: ${permissionText(row)} · ${row.mode}`,
      `SHA-256: ${row.sha256}`, `SHA-512: ${row.sha512}`, `MD5 (not for security): ${row.md5}`];
    if (row.extension_matches === false) lines.splice(2, 0, `Name says ${row.extension || 'no extension'}: doesn’t match`);
    return lines.join('\n');
  }
  const permissionText = row => `You can ${row.readable && row.writable ? 'read and write' : row.readable ? 'read' : 'not read'}`;
  async function inspectFixExtension(row) {
    const extension = row.suggested_extension;
    if (!extension) return;
    const selection = await choose('files', 'read-write');
    if (!selection) return;
    if (selection.displayNames.length !== 1 || selection.displayNames[0] !== baseName(row.name)) {
      await dropSelection(selection.id);
      setStatus(`Choose ${baseName(row.name)} again to rename it.`, 'bad'); return;
    }
    setStatus('Renaming…');
    try {
      const preview = await runJob('rename-preview', [selection.id], { pattern_type: 'extension', new_extension: extension });
      const planned = preview.report.files[0];
      if (preview.report.clashes) throw Error(`A file named ${planned.newName} already exists here.`);
      await runJob('rename-apply', [selection.id], { previewId: preview.report.previewId });
      row.name = folderOf(row.name) ? `${folderOf(row.name)}/${planned.newName}` : planned.newName;
      row.extension = extension; row.extension_matches = true; row.suggested_extension = null;
      inspectRender();
      setStatus(`Renamed to ${planned.newName}.`);
    } catch (error) { setStatus(error.message, 'bad'); }
    finally { await dropSelection(selection.id); }
  }
  function inspectRender() {
    const page = buildPage('inspect');
    const row = inspectRow();
    const links = [link('Choose files…', () => inspectChoose('files'), 'ft-choose-files'), link('Choose folder…', () => inspectChoose('folder'), 'ft-choose-folder')];
    if (!row) {
      page.body.append(zone(inspect.selection ? 'Reading…' : 'Drop a file here, or choose one', links, true));
      page.body.append(el('p', 'ok-devlive-hint', 'It shows the real type, size, dates, permissions and checksums at once. Drop several files to get a list.'));
      return;
    }
    const multi = inspect.rows.length > 1;
    page.body.append(zone(`${baseName(row.name)} · ${bytesText(row.size_bytes)}${multi ? ` · ${count(inspect.rows.length, 'file')}` : ''}`, links, false));
    const layout = el('div', multi ? 'ok-ft-split' : '');
    if (multi) {
      const list = el('ul', 'ok-ft-list'); list.setAttribute('aria-label', 'Inspected files');
      inspect.rows.forEach((item, index) => {
        const li = el('li'); const pick = el('button', 'ok-row-action', baseName(item.name)); pick.type = 'button';
        pick.setAttribute('aria-pressed', String(index === inspect.index)); pick.title = item.name;
        pick.onclick = () => { inspect.index = index; inspect.check = ''; inspectRender(); };
        li.append(pick); list.append(li);
      });
      layout.append(list);
    }
    const detail = el('div', 'ok-ft-detail');
    const what = el('section', 'ok-devlive-card'); what.append(el('h2', '', 'What it is'));
    const table = el('table', 'ok-devlive-table'); const tbody = el('tbody');
    const addRow = (label, value, action) => {
      const tr = el('tr'); tr.append(el('td', 'key', label)); const cell = el('td'); cell.append(typeof value === 'string' ? document.createTextNode(value) : value);
      if (action) { cell.append(' ', action); }
      tr.append(cell); tbody.append(tr); return tr;
    };
    addRow('Real type', `${row.detected_type}${row.mime_type && row.mime_type !== 'application/octet-stream' ? ` · ${row.mime_type}` : ''}`);
    if (row.extension_matches === false) {
      const note = `Name says ${row.extension || 'no extension'} · doesn’t match`;
      addRow('', note, row.suggested_extension ? link(`Rename to ${row.suggested_extension}…`, () => inspectFixExtension(row), 'ft-fix-extension') : null).dataset.mismatch = 'true';
    }
    addRow('Size', `${row.size_bytes.toLocaleString('en-US')} bytes · ${bytesText(row.size_bytes)}`);
    addRow('Created', row.created_at ? whenText(row.created_at) : 'Unavailable on this system');
    addRow('Modified', whenText(row.modified_at));
    addRow('Permissions', `${permissionText(row)} · ${row.mode}`);
    const where = native() ? link('Show in Finder', () => reveal(inspect.jobId, row.id), 'ft-reveal') : 'Not available outside the desktop app';
    addRow('Location', typeof where === 'string' ? where : 'In the folder you chose', typeof where === 'string' ? null : where);
    table.append(tbody); what.append(table);
    const sums = el('section', 'ok-devlive-card'); sums.append(el('h2', '', 'Checksums'));
    const sumTable = el('table', 'ok-devlive-table'); const sumBody = el('tbody');
    for (const [key, label, note] of [['sha256', 'SHA-256', ''], ['sha512', 'SHA-512', ''], ['md5', 'MD5', ' · not for security']]) {
      const tr = el('tr'); tr.append(el('td', 'key', label));
      const value = el('td', 'mono'); const code = el('code', 'ok-ft-digest', row[key]); code.title = row[key]; value.append(code, note);
      const act = el('td', 'act'); act.append(rowAction('Copy', () => copyText(row[key], `${label} copied to clipboard.`), `Copy ${label} checksum`));
      tr.append(value, act); sumBody.append(tr);
    }
    sumTable.append(sumBody); sums.append(sumTable);
    const checkWrap = el('div', 'ok-devlive-field ok-ft-check');
    const checkLabel = el('label', '', 'Check against'); checkLabel.htmlFor = 'ft-check-against';
    const checkInput = el('input'); checkInput.id = 'ft-check-against'; checkInput.type = 'text'; checkInput.autocomplete = 'off'; checkInput.spellcheck = false;
    checkInput.placeholder = 'Paste the expected checksum'; checkInput.value = inspect.check;
    const verdict = el('p', 'ok-ft-verdict'); verdict.id = 'ft-check-result'; verdict.setAttribute('role', 'status');
    const update = () => {
      inspect.check = checkInput.value;
      const result = checksumMatch(row, checkInput.value);
      verdict.textContent = result ? result.text : ''; verdict.dataset.tone = result ? (result.ok ? 'ok' : 'bad') : '';
    };
    checkInput.addEventListener('input', update); update();
    checkWrap.append(checkLabel, checkInput, verdict); sums.append(checkWrap);
    const photo = photoCard(row);
    detail.append(...(photo ? [photo] : []), what, sums);
    const extras = [];
    if (inspect.report?.skipped_links) extras.push(`${count(inspect.report.skipped_links, 'link')} not followed.`);
    if (inspect.report?.denied_folders) extras.push(`${count(inspect.report.denied_folders, 'folder')} could not be opened (permission denied).`);
    for (const note of inspect.report?.platform_limits || []) extras.push(note);
    if (extras.length) detail.append(el('p', 'ok-devlive-hint', extras.join(' ')));
    layout.append(detail); page.body.append(layout);
    page.controls.append(primaryButton('Copy details', 'ft-copy-details', () => copyText(inspectDetails(row), 'Details copied to clipboard.')));
    if (!state.statusNode.textContent) setStatus('Read on this Mac · the file isn’t changed');
  }
  function inspectOpen() { if (inspect.rows.length) inspectRender(); else inspectRender(); }

  // ---------------------------------------------------------------- Find files
  const find = { selection: null, jobId: null, report: null, chip: 'old', age: 365, from: '', to: '', busy: false };
  const FIND_CHIPS = Object.freeze([
    ['old', 'Not opened in'], ['empty-files', 'Empty files'], ['empty-folders', 'Empty folders'], ['links', 'Broken links'], ['types', 'Wrong extension'], ['range', 'Modified between…'],
  ]);
  const epochDay = (value, end) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
    const date = new Date(`${value}T${end ? '23:59:59' : '00:00:00'}`);
    return Number.isFinite(date.getTime()) ? Math.floor(date.getTime() / 1000) : undefined;
  };
  async function findRun() {
    if (!find.selection) return;
    const token = stale();
    const options = { includeSubfolders: true };
    const from = epochDay(find.from, false), to = epochDay(find.to, true);
    if (from !== undefined) options.modifiedFrom = from;
    if (to !== undefined) options.modifiedTo = to;
    if (from !== undefined && to !== undefined && from > to) { setStatus('The start date is after the end date.', 'bad'); return; }
    find.busy = true; find.report = null; findRender();
    setStatus('Searching this folder…');
    try {
      const { id, report } = await runJob('find-files', [find.selection.id], options);
      if (!current(token)) return;
      find.jobId = id; find.report = report;
    } catch (error) { if (current(token)) { find.busy = false; setStatus(error.message, 'bad'); findRender(); } return; }
    find.busy = false; findRender();
  }
  async function findChoose() {
    const selection = await choose('folder');
    if (!selection) return;
    const previous = find.selection; find.selection = selection; find.report = null;
    if (previous) dropSelection(previous.id);
    await findRun();
  }
  function findRows() {
    const report = find.report; if (!report) return { columns: [], rows: [] };
    const cutoff = Date.now() - find.age * 86_400_000;
    switch (find.chip) {
      case 'old': return { columns: ['Name', 'Folder', 'Last opened'], rows: report.old_files.filter(row => Date.parse(row.opened_at) <= cutoff).map(row => ({ id: row.id, name: row.name, cells: [baseName(row.name), folderOf(row.name) || '—', dayText(row.opened_at)] })) };
      case 'empty-files': return { columns: ['Name', 'Folder', 'Modified'], rows: report.empty_files.map(row => ({ id: row.id, name: row.name, cells: [baseName(row.name), folderOf(row.name) || '—', dayText(row.modified_at)] })) };
      case 'empty-folders': return { columns: ['Name', 'Folder'], rows: report.empty_folders.map(row => ({ id: row.id, name: row.name, cells: [baseName(row.name), folderOf(row.name) || '—'] })) };
      case 'links': return { columns: ['Name', 'Points to'], rows: report.broken_links.map(row => ({ id: null, name: row.name, cells: [row.name, row.points_to || '—'] })) };
      case 'types': return { columns: ['Name', 'Folder', 'Modified'], rows: report.wrong_extension.map(row => ({ id: row.id, name: row.name, cells: [baseName(row.name), folderOf(row.name) || '—', dayText(row.modified_at)] })) };
      default: return { columns: ['Name', 'Folder', 'Modified'], rows: report.modified_between.map(row => ({ id: row.id, name: row.name, cells: [baseName(row.name), folderOf(row.name) || '—', dayText(row.modified_at)] })) };
    }
  }
  function findCount(key) {
    const counts = find.report?.counts; if (!counts) return null;
    if (key === 'old') return findRowsFor('old').length;
    return { 'empty-files': counts.empty_files, 'empty-folders': counts.empty_folders, links: counts.broken_links, types: counts.wrong_extension, range: (find.from || find.to) ? counts.modified_between : null }[key];
  }
  function findRowsFor(key) { const saved = find.chip; find.chip = key; const rows = findRows().rows; find.chip = saved; return rows; }
  function findRender() {
    const page = buildPage('find');
    const choose = link(find.selection ? 'Change folder…' : 'Choose folder…', findChoose, 'ft-choose-folder');
    const name = find.selection?.displayNames?.[0];
    page.body.append(zone(name ? `${name}${find.report ? ` · ${count(find.report.scanned, 'file')}` : ''}` : 'Drop a folder here, or choose one', [choose], !name));
    if (!find.selection) { page.body.append(el('p', 'ok-devlive-hint', 'Choose a folder once. Every search runs in one pass and each chip shows its count.')); return; }
    if (!find.report) return;
    const chips = el('div', 'ok-ft-chips'); chips.setAttribute('role', 'group'); chips.setAttribute('aria-label', 'What to look for');
    for (const [key, label] of FIND_CHIPS) {
      const group = el('span', 'ok-ft-chip');
      const button = el('button', 'ok-segment', label); button.type = 'button'; button.dataset.chip = key; button.setAttribute('aria-pressed', String(find.chip === key));
      button.onclick = () => { find.chip = key; findRender(); };
      group.append(button);
      if (key === 'old') {
        const select = el('select', 'ok-devlive-select'); select.id = 'ft-age'; select.setAttribute('aria-label', 'Not opened in');
        for (const [days, text] of AGE_CHOICES) { const option = el('option', '', text); option.value = String(days); option.selected = days === find.age; select.append(option); }
        select.onchange = () => { find.age = Number(select.value); find.chip = 'old'; findRender(); };
        group.append(select);
      }
      const total = findCount(key);
      if (total !== null) { const badge = el('span', 'ok-ft-count', total.toLocaleString('en-US')); badge.dataset.count = key; group.append(badge); }
      chips.append(group);
    }
    page.body.append(chips);
    if (find.chip === 'range') {
      const range = el('div', 'ok-ft-range');
      for (const [id, label, field] of [['ft-from', 'From', 'from'], ['ft-to', 'To', 'to']]) {
        const wrap = el('label', '', label); const input = el('input'); input.type = 'date'; input.id = id; input.value = find[field];
        input.onchange = () => { find[field] = input.value; findRun(); };
        wrap.append(input); range.append(wrap);
      }
      range.append(el('span', 'ok-devlive-hint', 'Uses this Mac’s time zone, both days included.'));
      global.OfficeKitDatePicker?.initialize(range);
      page.body.append(range);
    }
    const { columns, rows } = findRows();
    const tableWrap = el('div', 'ok-ft-table');
    if (!rows.length) tableWrap.append(el('p', 'ok-devlive-empty', find.chip === 'range' && !(find.from || find.to) ? 'Choose a start or end date.' : 'Nothing found.'));
    else {
      const table = el('table', 'ok-devlive-table'); const head = el('tr');
      for (const column of columns) head.append(el('th', '', column)); head.append(el('th'));
      const thead = el('thead'); thead.append(head); const tbody = el('tbody');
      for (const row of rows.slice(0, ROW_PREVIEW_LIMIT)) {
        const tr = el('tr'); row.cells.forEach((cell, index) => { const td = el('td', index === columns.length - 1 && find.chip === 'links' ? 'mono' : '', cell); if (index === 0) td.title = row.name; tr.append(td); });
        const act = el('td', 'act'); if (row.id && native()) act.append(rowAction('Show in Finder', () => reveal(find.jobId, row.id), `Show ${baseName(row.name)} in Finder`));
        tr.append(act); tbody.append(tr);
      }
      table.append(thead, tbody); tableWrap.append(table);
      if (rows.length > ROW_PREVIEW_LIMIT) tableWrap.append(el('p', 'ok-devlive-hint', `Showing ${ROW_PREVIEW_LIMIT} of ${rows.length.toLocaleString('en-US')}. Copy list includes all of them.`));
    }
    page.body.append(tableWrap);
    const notes = ['App packages are skipped and links are not followed.'];
    if (find.report.lists_capped) notes.push('Each list is limited to 2,000 rows; the counts are complete.');
    if (find.report.denied_folders) notes.push(`${count(find.report.denied_folders, 'folder')} could not be opened (permission denied).`);
    page.body.append(el('p', 'ok-devlive-hint', notes.join(' ')));
    setStatus('Review only · nothing is moved or deleted');
    const copy = primaryButton('Copy list', 'ft-copy-list', () => copyText(rows.map(row => row.name).join('\n'), `${count(rows.length, 'name')} copied to clipboard.`));
    copy.disabled = !rows.length; page.controls.append(copy);
  }

  // ---------------------------------------------------------------- Compare
  // tab: 'text' (paste two texts), 'files' (two files or two folders) or 'images' (opens Compare images).
  const compare = { tab: 'text', mode: 'folders', slots: [null, null], report: null, jobId: null, chip: 'different' };
  // The Text tab uses the developer engines, which a private beta build does not ship.
  const textCompareAllowed = () => typeof global.officekitReleaseAllowsTool !== 'function' || global.officekitReleaseAllowsTool('text_diff');
  function compareSetTab(tab) {
    if (tab === 'images') { if (typeof global.selectSearchTool === 'function') global.selectSearchTool('image_compare'); return; }
    if (tab === compare.tab) return;
    stale();
    if (tab !== 'files') for (const slot of compare.slots) if (slot) dropSelection(slot.id);
    if (tab !== 'files') { compare.slots = [null, null]; compare.report = null; }
    compare.tab = tab; compareRender();
  }
  function compareTabs() {
    const strip = el('div', 'ok-segmented ok-devlive-seg'); strip.setAttribute('role', 'tablist'); strip.setAttribute('aria-label', 'Compare');
    const tabs = [['text', 'Text'], ['files', 'Files & folders'], ['images', 'Images']].filter(([key]) => key !== 'text' || textCompareAllowed());
    for (const [key, text] of tabs) {
      const tab = el('button', 'ok-segment', text); tab.type = 'button'; tab.setAttribute('role', 'tab'); tab.dataset.tab = key; tab.id = `ft-compare-tab-${key}`;
      tab.setAttribute('aria-selected', String(key === compare.tab)); tab.tabIndex = key === compare.tab ? 0 : -1; tab.onclick = () => compareSetTab(key);
      strip.append(tab);
    }
    strip.addEventListener('keydown', event => {
      if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
      const all = [...strip.children]; const at = all.indexOf(document.activeElement); if (at < 0) return;
      event.preventDefault(); const next = all[(at + (event.key === 'ArrowRight' ? 1 : all.length - 1)) % all.length]; next.focus(); next.click();
    });
    return strip;
  }
  const COMPARE_CHIPS = Object.freeze([['different', 'Different', 'different'], ['only-left', 'Only left', 'only-left'], ['only-right', 'Only right', 'only-right'], ['equal', 'Same', 'equal']]);
  const csvCell = value => {
    // A name that starts like a formula would run when the CSV is opened in a spreadsheet.
    const text = global.officekitCsvFormulaGuard(value === null || value === undefined ? '' : String(value));
    return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
  };
  function compareCsv(report) {
    const status = { different: 'Different', 'only-left': 'Only left', 'only-right': 'Only right', equal: 'Same' };
    const lines = [['File', 'Status', 'Left size (bytes)', 'Left modified', 'Right size (bytes)', 'Right modified'].map(csvCell).join(',')];
    for (const row of report.files) lines.push([row.name, status[row.status], row.left?.size_bytes, row.left?.modified_at, row.right?.size_bytes, row.right?.modified_at].map(csvCell).join(','));
    return lines.join('\r\n') + '\r\n';
  }
  async function compareChoose(index) {
    const pair = compare.mode === 'files';
    const selection = await choose(pair ? 'files' : 'folder');
    if (!selection) return;
    if (pair && selection.displayNames.length !== 1) { await dropSelection(selection.id); setStatus('Choose one file for each side.', 'bad'); return; }
    const previous = compare.slots[index]; compare.slots[index] = selection; compare.report = null;
    if (previous) dropSelection(previous.id);
    await compareRun();
  }
  async function compareSetMode(mode) {
    stale(); compare.tab = 'files';
    for (const slot of compare.slots) if (slot) dropSelection(slot.id);
    compare.mode = mode; compare.slots = [null, null]; compare.report = null; compareRender();
  }
  async function compareRun() {
    if (!compare.slots[0] || !compare.slots[1]) { compareRender(); return; }
    const token = stale(); compare.report = null; compareRender(); setStatus('Comparing…');
    try {
      const kind = compare.mode === 'files' ? 'compare-files' : 'compare-folders';
      const { id, report } = await runJob(kind, compare.slots.map(slot => slot.id));
      if (!current(token)) return;
      compare.jobId = id; compare.report = report;
      if (compare.mode === 'folders') compare.chip = report.counts.different ? 'different' : report.counts['only-left'] ? 'only-left' : report.counts['only-right'] ? 'only-right' : 'equal';
    } catch (error) { if (current(token)) { setStatus(error.message, 'bad'); compareRender(); } return; }
    compareRender();
  }
  function sideBySide(report) {
    const wrap = el('div', 'ok-ft-diff'); wrap.setAttribute('role', 'region'); wrap.setAttribute('aria-label', 'Differences');
    for (const hunk of report.hunks) {
      const left = [], right = [];
      let removed = [], added = [];
      const flush = () => {
        for (let i = 0; i < Math.max(removed.length, added.length); i += 1) { left.push(removed[i] === undefined ? null : ['-', removed[i]]); right.push(added[i] === undefined ? null : ['+', added[i]]); }
        removed = []; added = [];
      };
      for (const line of hunk.lines) {
        if (line.op === '-') removed.push(line.text); else if (line.op === '+') added.push(line.text);
        else { flush(); left.push([' ', line.text]); right.push([' ', line.text]); }
      }
      flush();
      left.forEach((cell, index) => {
        for (const [side, item] of [['left', cell], ['right', right[index]]]) {
          const node = el('div', `ok-ft-diff-line${item?.[0] === '-' ? ' ok-diff-line-remove' : item?.[0] === '+' ? ' ok-diff-line-add' : ''}`, item ? item[1] : '');
          node.dataset.side = side; wrap.append(node);
        }
      });
      wrap.append(el('div', 'ok-ft-diff-gap'), el('div', 'ok-ft-diff-gap'));
    }
    return wrap;
  }
  function compareRender() {
    if (compare.tab === 'text' && !textCompareAllowed()) compare.tab = 'files';
    const heads = el('span', 'ok-ft-compare-head'); heads.append(compareTabs());
    if (compare.tab === 'files') heads.append(segmentGroup('Compare', [['folders', 'Folders'], ['files', 'Files']], compare.mode, compareSetMode));
    const page = buildPage('compare', { segments: heads });
    if (compare.tab === 'text') { global.officekitCompareText.render(page); return; }
    const files = compare.mode === 'files';
    const slotsWrap = el('div', 'ok-ft-pair');
    ['A', 'B'].forEach((letter, index) => {
      const slot = compare.slots[index];
      const text = slot ? slot.displayNames.join(', ') : `${files ? 'File' : 'Folder'} ${letter}`;
      slotsWrap.append(zone(text, [link(slot ? `Change ${files ? 'file' : 'folder'} ${letter}…` : `Choose ${files ? 'file' : 'folder'} ${letter}…`, () => compareChoose(index), `ft-choose-${letter.toLowerCase()}`)], !slot));
    });
    page.body.append(slotsWrap);
    const report = compare.report;
    if (!report) { page.body.append(el('p', 'ok-devlive-hint', files ? 'Drop two files to see if they are identical, or where they first differ.' : 'Drop two folders to see what differs, what is only on one side and what is the same.')); return; }
    if (files) { compareFilesRender(page, report); return; }
    const chips = el('div', 'ok-ft-chips'); chips.setAttribute('role', 'group'); chips.setAttribute('aria-label', 'Show');
    for (const [key, label, countKey] of COMPARE_CHIPS) {
      const group = el('span', 'ok-ft-chip'); const button = el('button', 'ok-segment', label); button.type = 'button'; button.dataset.chip = key; button.setAttribute('aria-pressed', String(compare.chip === key));
      button.onclick = () => { compare.chip = key; compareRender(); };
      const badge = el('span', 'ok-ft-count', report.counts[countKey].toLocaleString('en-US')); badge.dataset.count = key; group.append(button, badge); chips.append(group);
    }
    page.body.append(chips);
    const rows = report.files.filter(row => row.status === compare.chip);
    const tableWrap = el('div', 'ok-ft-table');
    if (!rows.length) tableWrap.append(el('p', 'ok-devlive-empty', 'Nothing here.'));
    else {
      const table = el('table', 'ok-devlive-table'); const thead = el('thead'); const head = el('tr');
      for (const label of ['File', 'Left', 'Right']) head.append(el('th', '', label)); thead.append(head);
      const side = value => value ? `${bytesText(value.size_bytes)} · ${dayText(value.modified_at)}` : '—';
      const tbody = el('tbody');
      for (const row of rows.slice(0, ROW_PREVIEW_LIMIT)) { const tr = el('tr'); const name = el('td', '', row.name); tr.append(name, el('td', '', side(row.left)), el('td', '', side(row.right))); tbody.append(tr); }
      table.append(thead, tbody); tableWrap.append(table);
      if (rows.length > ROW_PREVIEW_LIMIT) tableWrap.append(el('p', 'ok-devlive-hint', `Showing ${ROW_PREVIEW_LIMIT} of ${rows.length.toLocaleString('en-US')}. Download CSV has every row.`));
    }
    page.body.append(tableWrap);
    setStatus('Compared by content (SHA-256)');
    page.controls.append(primaryButton('Download CSV', 'ft-download-csv', async () => {
      try { await global.officekitDownloadResultBlob(new Blob([compareCsv(report)], { type: 'text/csv;charset=utf-8' }), 'compare-folders.csv'); setStatus('Saved compare-folders.csv.'); }
      catch (error) { setStatus(error?.message || 'The CSV could not be saved.', 'bad'); }
    }));
  }
  function compareFilesRender(page, report) {
    const verdict = report.same_file ? 'Same file chosen twice.' : report.equal ? 'Identical' : `Differ from byte ${report.first_difference_offset.toLocaleString('en-US')}`;
    const summary = el('p', 'ok-ft-verdict'); summary.id = 'ft-compare-verdict'; summary.dataset.tone = report.equal ? 'ok' : 'bad'; summary.textContent = verdict;
    page.body.append(summary);
    const table = el('table', 'ok-devlive-table'); const thead = el('thead'); const head = el('tr');
    for (const label of ['', 'File A', 'File B']) head.append(el('th', '', label)); thead.append(head);
    const tbody = el('tbody');
    for (const [label, a, b] of [['Size', bytesText(report.size_a), bytesText(report.size_b)], ['SHA-256', report.sha256_a === report.sha256_b ? 'Match' : 'Differ', report.sha256_a === report.sha256_b ? 'Match' : 'Differ'], ['Text encoding', report.encoding_a, report.encoding_b], ['Line endings', report.line_endings_a, report.line_endings_b]]) {
      const tr = el('tr'); tr.append(el('td', 'key', label), el('td', '', a ?? '—'), el('td', '', b ?? '—')); tbody.append(tr);
    }
    table.append(thead, tbody); page.body.append(table);
    if (report.mode === 'text' && report.hunks.length) page.body.append(sideBySide(report));
    if (report.mode === 'text-too-large') page.body.append(el('p', 'ok-devlive-hint', 'The text view is limited to 2 MB per file. The byte comparison above is complete.'));
    if (report.mode === 'binary' && report.bytes_a !== null) {
      const spaced = hex => hex ? hex.match(/../g).join(' ') : '—';
      const bytes = el('table', 'ok-devlive-table'); const row = el('tr'); row.append(el('td', 'key', 'Bytes from the first difference'), el('td', 'mono', spaced(report.bytes_a)), el('td', 'mono', spaced(report.bytes_b)));
      const body = el('tbody'); body.append(row); bytes.append(body); page.body.append(bytes);
    }
    if (report.truncated) page.body.append(el('p', 'ok-devlive-hint', 'Some differences are not shown.'));
    setStatus('Compared by content · nothing is changed');
    page.controls.append(primaryButton('Copy result', 'ft-copy-result', () => copyText(`${verdict}\nSize: ${bytesText(report.size_a)} / ${bytesText(report.size_b)}\nSHA-256: ${report.sha256_a === report.sha256_b ? 'match' : 'differ'}`, 'Result copied to clipboard.')));
  }

  // ---------------------------------------------------------------- ZIP & archives
  const zip = { mode: 'make', selection: null, entries: [], total: 0, picked: new Set(), format: null, notice: '', makeName: 'archive', capabilities: null, items: 0 };
  async function zipCapabilities() {
    if (zip.capabilities) return zip.capabilities;
    try { zip.capabilities = (await (await api('/api/archive-formats')).json()).formats; } catch (_) { zip.capabilities = []; }
    return zip.capabilities;
  }
  async function zipLoadEntries(selectionId) {
    zip.entries = []; zip.total = 0; zip.format = null; zip.notice = ''; zip.picked = new Set();
    let offset = 0, hasMore = true;
    while (hasMore && offset < ARCHIVE_PICK_LIMIT) {
      const listing = await (await api(`/api/file-selections/${selectionId}/archive-entries?offset=${offset}&limit=${ARCHIVE_PAGE}`)).json();
      zip.format = listing.format; zip.total = listing.total; zip.entries.push(...listing.entries);
      hasMore = listing.hasMore; offset += ARCHIVE_PAGE;
    }
    for (const entry of zip.entries) if (entry.extractable) zip.picked.add(entry.id);
  }
  async function zipAccept(selection, forced) {
    const token = stale();
    const previous = zip.selection; zip.selection = selection; zip.entries = []; zip.notice = ''; zip.picked = new Set();
    if (previous && previous.id !== selection.id) dropSelection(previous.id);
    zip.items = selection.displayNames.length;
    const caps = await zipCapabilities();
    let archive = false, hint = null;
    if (selection.mode !== 'folder' && selection.displayNames.length === 1) {
      try { await zipLoadEntries(selection.id); archive = true; }
      catch (_) {
        const name = selection.displayNames[0].toLowerCase();
        hint = caps.find(format => format.extensions?.some(extension => name.endsWith(extension))) || null;
      }
    }
    if (!current(token)) return;
    if (forced === 'make') zip.mode = 'make';
    else if (archive || (hint && hint.read === 'unsupported')) zip.mode = 'open';
    else if (forced === 'open') zip.mode = 'open';
    else zip.mode = 'make';
    if (hint?.read === 'unsupported') { zip.format = hint.id; zip.notice = `${hint.id.toUpperCase()} files aren’t supported yet. OfficeKit can’t open or extract this format. Choose a supported archive such as ZIP, 7z, or TAR.`; }
    else if (zip.mode === 'open' && !archive) zip.notice = 'This file couldn’t be opened as an archive.';
    else if (archive) {
      const capability = caps.find(format => format.id === zip.format);
      if (capability && capability.extract !== 'supported') zip.notice = `Browsing ${zip.format.toUpperCase()} is available, but extraction is not currently supported for this format.`;
    }
    zip.makeName = defaultZipName(selection);
    zipRender();
  }
  const defaultZipName = selection => (selection.displayNames.length === 1 ? selection.displayNames[0].replace(/\.[^.]*$/, '') : 'archive') || 'archive';
  async function zipChoose(mode) {
    const selection = await choose(mode);
    if (selection) await zipAccept(selection, zip.mode);
  }
  function zipSetMode(mode) {
    zip.mode = mode;
    // Switching by hand re-reads the same selection in the other mode.
    if (zip.selection) { zipAccept(zip.selection, mode); return; }
    zipRender();
  }
  const zipSafeName = value => {
    const stem = String(value || '').replace(/\.zip$/i, '').replace(/[\\/:\x00-\x1f]/g, '-').trim();
    return `${stem || 'archive'}.zip`;
  };
  async function zipRun() {
    const invoke = native();
    if (!invoke || !zip.selection || state.busy) return;
    const open = zip.mode === 'open';
    let grant;
    try {
      grant = open
        ? await invoke('file_output_choose', { kind: 'directory', suggestedName: baseName(zip.selection.displayNames[0]).replace(/\.[^.]*$/, '') || 'extracted-files', jobKind: 'archive-extract', overwrite: false })
        : await invoke('file_output_choose', { kind: 'file', suggestedName: zipSafeName(zip.makeName), jobKind: 'archive-create', overwrite: false });
    } catch (error) { setStatus(error?.message || 'The destination could not be chosen.', 'bad'); return; }
    if (!grant) return;
    const options = open ? (zip.picked.size === zip.entries.filter(entry => entry.extractable).length ? { all: true, entryIds: [] } : { all: false, entryIds: [...zip.picked] }) : { format: 'zip' };
    await withBusy(open ? 'Extracting…' : 'Making the ZIP…', async hooks => {
      const { report } = await runJob(open ? 'archive-extract' : 'archive-create', [zip.selection.id], options, grant, hooks);
      setStatus(open ? `Extracted into ${report.displayName || grant.displayName}. The archive wasn’t changed.` : `Saved ${report.displayName || grant.displayName} · ${bytesText(report.size_bytes)}. Originals unchanged.`);
    });
  }
  // Runs one long job with a Cancel link in the status line; the bar button waits meanwhile.
  async function withBusy(text, task) {
    state.busy = true; markBusy(true); let jobId = null, cancelled = false;
    // Kept when it is pressed between two jobs or before the first one has its id.
    const cancel = link('Cancel', () => { cancelled = true; if (jobId) cancelJob(jobId); }, 'ft-cancel');
    setStatus(text); state.statusNode.append(' ', cancel);
    if (state.primary) state.primary.disabled = true;
    try { await task({ cancelled: () => cancelled, onCreated: id => { jobId = id; if (cancelled) cancelJob(id); }, onProgress: progress => { const node = state.statusNode.firstChild; if (node && node.nodeType === 3) node.textContent = `${text} ${progress.progress ? `${progress.progress.toLocaleString('en-US')} done` : ''}`.trim(); } }); }
    catch (error) { setStatus(error.cancelled ? 'Cancelled. Nothing was changed.' : error.message, error.cancelled ? '' : 'bad'); }
    finally { state.busy = false; markBusy(false); if (state.primary) state.primary.disabled = false; }
  }
  // The tray refuses to quit, and Restore from Trash waits, while a file job runs (officekitDirectFilesState lives in officekit-files.js).
  function markBusy(on) { if (typeof officekitDirectFilesState !== 'undefined') officekitDirectFilesState.busy = on; }
  function zipRender() {
    const page = buildPage('zip', { segments: segmentGroup('Mode', [['make', 'Make a ZIP'], ['open', 'Open an archive']], zip.mode, zipSetMode) });
    const open = zip.mode === 'open';
    const links = [link(zip.selection ? 'Change files…' : 'Choose files…', () => zipChoose('files'), 'ft-choose-files'), link('Choose folder…', () => zipChoose('folder'), 'ft-choose-folder')];
    const name = zip.selection ? zip.selection.displayNames.join(', ') : '';
    const summary = zip.selection
      ? (open && zip.entries.length ? `${name} · ${count(zip.total, 'entry', 'entries')}${zip.format ? ` · ${zip.format.toUpperCase()}` : ''}` : name)
      : (open ? 'Drop an archive here, or choose one' : 'Drop files or folders here, or choose them');
    page.body.append(zone(summary, links, !zip.selection));
    if (zip.notice) { const alert = el('div', 'ok-dev-alert ok-dev-alert-warn', zip.notice); alert.setAttribute('role', 'alert'); page.body.append(alert); }
    let ready = false;
    if (open) {
      if (zip.entries.length) {
        const table = el('table', 'ok-devlive-table'); const thead = el('thead'); const head = el('tr');
        const all = el('input'); all.type = 'checkbox'; all.id = 'ft-select-all'; all.setAttribute('aria-label', 'Select all entries');
        const extractable = zip.entries.filter(entry => entry.extractable);
        const sync = () => { all.checked = extractable.length > 0 && zip.picked.size === extractable.length; all.indeterminate = zip.picked.size > 0 && zip.picked.size < extractable.length; };
        const th = el('th'); th.append(all); head.append(th, el('th', '', 'Name'), el('th', '', 'Size')); thead.append(head);
        const tbody = el('tbody'); const boxes = [];
        for (const entry of zip.entries) {
          const tr = el('tr'); const cell = el('td'); const box = el('input'); box.type = 'checkbox'; box.className = 'ft-entry'; box.value = entry.id; box.disabled = !entry.extractable; box.checked = zip.picked.has(entry.id);
          box.setAttribute('aria-label', `Select ${entry.name}`);
          box.onchange = () => { if (box.checked) zip.picked.add(entry.id); else zip.picked.delete(entry.id); sync(); updateBar(); };
          boxes.push(box); cell.append(box); tr.append(cell, el('td', '', `${entry.kind === 'directory' ? '📁 ' : ''}${entry.name}`), el('td', '', entry.kind === 'directory' ? '—' : bytesText(entry.size_bytes))); tbody.append(tr);
        }
        all.onchange = () => { zip.picked = all.checked ? new Set(extractable.map(entry => entry.id)) : new Set(); boxes.forEach(box => { if (!box.disabled) box.checked = all.checked; }); sync(); updateBar(); };
        table.append(thead, tbody); const wrap = el('div', 'ok-ft-table'); wrap.append(table); page.body.append(wrap); sync();
        if (zip.total > zip.entries.length) page.body.append(el('p', 'ok-devlive-hint', `Archives with more than ${ARCHIVE_PICK_LIMIT} entries list the first ${zip.entries.length} and extract everything.`));
        ready = true;
      }
    } else if (zip.selection) {
      const field = el('div', 'ok-devlive-field ok-ft-name'); const label = el('label', '', `Make ZIP of ${count(zip.items, 'item')}`); label.htmlFor = 'ft-zip-name';
      const input = el('input'); input.id = 'ft-zip-name'; input.type = 'text'; input.maxLength = 100; input.value = zip.makeName; input.autocomplete = 'off';
      input.oninput = () => { zip.makeName = input.value; };
      field.append(label, input); page.body.append(field);
      page.body.append(el('p', 'ok-devlive-hint', 'Saved wherever you choose next. The files you picked are not changed.'));
      ready = true;
    }
    if (!zip.selection) page.body.append(el('p', 'ok-devlive-hint', 'What you drop picks the mode: an archive opens so you can browse, pick and extract; files or folders make a ZIP. The toggle switches by hand.'));
    const primary = primaryButton('', 'ft-primary', zipRun); state.primary = primary;
    function updateBar() {
      const extractable = zip.entries.filter(entry => entry.extractable).length;
      primary.textContent = open ? `Extract ${zip.picked.size === extractable ? extractable : zip.picked.size} ${zip.picked.size === 1 ? 'file' : 'files'}` : 'Make ZIP';
      primary.disabled = !ready || state.busy || !native() || (open && (zip.picked.size === 0 || (zip.format && zip.notice.includes('extraction is not currently supported') || zip.notice.includes('aren’t supported yet'))));
      if (ready && open && !state.busy) setStatus(`${zip.picked.size.toLocaleString('en-US')} of ${extractable.toLocaleString('en-US')} selected · extracts into a new folder you choose`);
    }
    page.controls.append(primary); updateBar();
    if (!open && zip.selection) setStatus(`Make ZIP of ${count(zip.items, 'item')}`);
  }

  // ---------------------------------------------------------------- Rename files
  const rename = { selection: null, mode: 'content', template: '{n:3}', start: 1, find: '', replace: '', casing: 'kebab', prefix: '', suffix: '', datePattern: 'datetime', preview: null, timer: null, applying: false };
  const RENAME_MODES = Object.freeze([['content', 'By content'], ['number', 'Number'], ['replace', 'Find & replace'], ['case', 'Change case'], ['text', 'Add text'], ['date', 'Use date taken']]);
  const CASE_CHOICES = Object.freeze([['kebab', 'kebab-case'], ['snake', 'snake_case'], ['camel', 'camelCase'], ['title', 'Title Case'], ['lower', 'lowercase'], ['upper', 'UPPERCASE']]);
  const CLASH_TEXT = Object.freeze({ exists: 'name already taken', duplicate: 'same as another new name', invalid: 'not a valid name', changed: 'changed since it was read' });
  function renameOptions(mode = rename.mode) {
    switch (mode) {
      case 'number': {
        const match = /\{n(?::(\d{1,2}))?\}/.exec(rename.template);
        const digits = Math.min(12, Math.max(1, match?.[1] ? Number(match[1]) : 1));
        const prefix = match ? rename.template.slice(0, match.index) : rename.template;
        const suffix = match ? rename.template.slice(match.index + match[0].length) : '';
        return { pattern_type: 'sequence', prefix, suffix, start_num: Math.max(0, Math.min(1_000_000, Math.trunc(Number(rename.start) || 0))), digits };
      }
      case 'replace': return { pattern_type: 'replace', find_text: rename.find, replace_text: rename.replace };
      case 'case': return { pattern_type: 'casing', casing: rename.casing };
      case 'text': return { pattern_type: 'affix', prefix: rename.prefix, suffix: rename.suffix };
      default: return { pattern_type: 'date', date_pattern: rename.datePattern, prefix: rename.prefix, suffix: rename.suffix };
    }
  }
  async function renameChoose(mode) {
    if (state.busy) { contentNotice('Stop reading before you choose other files.'); return; }
    const selection = await choose(mode, 'read-write');
    if (!selection) return;
    const previous = rename.selection; rename.selection = selection; rename.preview = null; contentReset();
    if (previous) dropSelection(previous.id);
    renameRender(); renameStart();
  }
  // By content reads the files; every other mode previews its pattern.
  function renameStart() {
    if (rename.mode !== 'content') return renamePreview();
    return content.phase === 'ready' ? contentChanged() : contentRead();
  }
  function renameSchedule() { clearTimeout(rename.timer); rename.timer = setTimeout(renamePreview, 220); }
  async function renamePreview() {
    if (!rename.selection) return;
    const token = stale();
    try {
      const { report } = await runJob('rename-preview', [rename.selection.id], renameOptions());
      if (!current(token)) return;
      rename.preview = report;
    } catch (error) { if (current(token)) { rename.preview = { error: error.message }; } }
    renamePaint();
  }
  function renamePaint() {
    const body = document.getElementById('ft-rename-preview');
    if (!body) return;
    const preview = rename.preview;
    body.replaceChildren();
    const bar = state.primary;
    const status = state.statusNode;
    if (!preview) { status.textContent = 'Building the preview…'; if (bar) bar.disabled = true; return; }
    if (preview.error) { setStatus(preview.error, 'bad'); if (bar) bar.disabled = true; body.append(el('p', 'ok-devlive-empty', 'Fix the options or choose files again.')); return; }
    const changing = preview.files.filter(row => !row.unchanged);
    const table = el('table', 'ok-devlive-table ok-ft-rename-table'); const thead = el('thead'); const head = el('tr');
    head.append(el('th', '', 'Now'), el('th', '', 'After')); thead.append(head); const tbody = el('tbody');
    for (const row of preview.files.slice(0, ROW_PREVIEW_LIMIT)) {
      const tr = el('tr'); if (row.clash) tr.dataset.clash = row.clash;
      const after = el('td', row.clash ? 'ok-ft-clash' : '', row.newName);
      if (row.clash) after.append(' ', el('small', '', CLASH_TEXT[row.clash] || 'clash'));
      tr.append(el('td', '', baseName(row.oldName)), after); tbody.append(tr);
    }
    table.append(thead, tbody); body.append(table);
    if (preview.files.length > ROW_PREVIEW_LIMIT) body.append(el('p', 'ok-devlive-hint', `Showing ${ROW_PREVIEW_LIMIT} of ${preview.files.length.toLocaleString('en-US')}. Every file is renamed.`));
    const clashes = preview.clashes;
    const summary = `${count(preview.files.length, 'file')} · ${clashes ? `${count(clashes, 'clash', 'clashes')}: fix before renaming` : 'no clashes'}${state.undo.length ? ' · undo with ⌘Z' : ''}`;
    setStatus(summary, clashes ? 'bad' : '');
    if (state.undo.length && !clashes) appendUndoLink();
    if (bar) { bar.textContent = `Rename ${changing.length.toLocaleString('en-US')} ${changing.length === 1 ? 'file' : 'files'}`; bar.disabled = Boolean(clashes) || changing.length === 0 || state.busy; }
  }
  function appendUndoLink() { state.statusNode.append(' ', link('Undo', renameUndo, 'ft-undo')); }
  async function renameApply() {
    const preview = rename.preview;
    if (!preview?.previewId || preview.clashes || !rename.selection || state.busy) return;
    const selectionId = rename.selection.id;
    await withBusy('Renaming…', async hooks => {
      const { report } = await runJob('rename-apply', [selectionId], { previewId: preview.previewId }, null, hooks);
      if (report.undoId) state.undo.push({ undoId: report.undoId, selectionId, count: report.renamed });
      contentReset();
      // The chosen items now have new names, so the old selection no longer describes them: choose again to rename more.
      rename.selection = null; rename.preview = null;
      renameRender();
      setStatus(`Renamed ${count(report.renamed, 'file')}. `);
      if (report.undoId) appendUndoLink();
      state.statusNode.append(' Choose files again to rename more.');
    });
  }
  async function renameUndo() {
    const last = state.undo[state.undo.length - 1];
    if (!last || state.busy) return;
    await withBusy('Undoing…', async hooks => {
      const { report } = await runJob('rename-undo', [last.selectionId], { previewId: last.undoId }, null, hooks);
      state.undo.pop();
      dropSelection(last.selectionId);
      renameRender();
      const gone = report.missing ? `${count(report.missing, 'file')} moved, replaced or deleted since.` : '';
      setStatus(report.renamed || !gone ? `Undone: ${count(report.renamed, 'file')} have their old names back. ${gone}`.trim() : `Nothing left to undo: ${gone}`);
    });
  }
  function renameRender() {
    const page = buildPage('rename', { segments: segmentGroup('Rename mode', RENAME_MODES, rename.mode, mode => {
      if (state.busy) { contentNotice('Stop reading before you change the mode.'); return; }
      rename.mode = mode; rename.preview = null; clearTimeout(content.timer); clearTimeout(rename.timer); renameRender(); if (rename.selection) renameStart();
    }) });
    const links = [link(rename.selection ? 'Change files…' : 'Choose files…', () => renameChoose('files'), 'ft-choose-files'), link('Choose folder…', () => renameChoose('folder'), 'ft-choose-folder')];
    const name = rename.selection?.displayNames?.join(', ');
    if (rename.mode === 'content') { contentRender(page, name, links); return; }
    page.body.append(zone(name || 'Drop files here, or choose them', links, !name));
    const options = el('div', 'ok-ft-options'); options.id = 'ft-rename-options';
    const field = (id, label, value, onInput, attrs = {}) => {
      const wrap = el('label', '', label); const input = el('input'); input.id = id; input.type = attrs.type || 'text'; input.value = value; input.autocomplete = 'off'; input.spellcheck = false;
      for (const [key, val] of Object.entries(attrs)) if (key !== 'type') input.setAttribute(key, val);
      input.maxLength = attrs.maxLength || 100;
      input.addEventListener('input', () => { onInput(input.value); renameSchedule(); });
      wrap.append(input); options.append(wrap); return input;
    };
    const picker = (id, label, choices, value, onChange) => {
      const wrap = el('label', '', label); const select = el('select'); select.id = id;
      for (const [val, text] of choices) { const option = el('option', '', text); option.value = val; option.selected = val === value; select.append(option); }
      select.onchange = () => { onChange(select.value); renameSchedule(); };
      wrap.append(select); options.append(wrap);
    };
    if (rename.mode === 'number') {
      field('ft-rename-template', 'Name', rename.template, value => { rename.template = value; });
      field('ft-rename-start', 'Start at', String(rename.start), value => { rename.start = value; }, { type: 'number', min: '0', max: '1000000' });
      options.append(el('span', 'ok-devlive-hint', 'Use {n} for the number and {n:3} for three digits. The extension is kept.'));
    } else if (rename.mode === 'replace') {
      field('ft-rename-find', 'Find', rename.find, value => { rename.find = value; });
      field('ft-rename-replace', 'Replace with', rename.replace, value => { rename.replace = value; });
    } else if (rename.mode === 'case') picker('ft-rename-case', 'Change to', CASE_CHOICES, rename.casing, value => { rename.casing = value; });
    else if (rename.mode === 'text') {
      field('ft-rename-prefix', 'Add before the name', rename.prefix, value => { rename.prefix = value; });
      field('ft-rename-suffix', 'Add after the name', rename.suffix, value => { rename.suffix = value; });
    } else {
      picker('ft-rename-date', 'Name by', [['datetime', 'Date and time taken'], ['date', 'Date taken']], rename.datePattern, value => { rename.datePattern = value; });
      field('ft-rename-prefix', 'Before the date', rename.prefix, value => { rename.prefix = value; });
      options.append(el('span', 'ok-devlive-hint', 'Uses the photo’s capture time; files without one use the date they were modified.'));
    }
    page.body.append(options);
    const preview = el('div', 'ok-ft-table'); preview.id = 'ft-rename-preview'; page.body.append(preview);
    if (!rename.selection) preview.append(el('p', 'ok-devlive-empty', 'Choose files to see each old name become its new name before anything changes.'));
    const primary = primaryButton('Rename', 'ft-primary', renameApply); primary.disabled = true; state.primary = primary;
    page.controls.append(primary);
    if (rename.selection) renamePaint();
    else if (state.undo.length) { setStatus(`Last rename: ${count(state.undo[state.undo.length - 1].count, 'file')}. `); appendUndoLink(); }
  }

  // ---------------------------------------------------------------- Split & join
  const split = { mode: 'split', selection: null, size: null, bytes: null, choice: '4gb', customMb: '100', jobKind: null };
  function splitChunk() {
    if (split.choice === 'custom') {
      const mb = Number(split.customMb);
      const bytes = Math.trunc(mb * 1024 * 1024);
      return Number.isFinite(mb) && bytes >= MIN_PART_BYTES && bytes <= MAX_PART_BYTES ? bytes : null;
    }
    return PART_SIZES.find(item => item[0] === split.choice)?.[2] ?? null;
  }
  async function splitChoose() {
    const selection = await choose('files');
    if (!selection) return;
    const token = stale();
    try {
      const manifest = await (await api(`/api/file-selections/${selection.id}`)).json();
      if (!current(token)) return;
      if (manifest.files.length !== 1) { await dropSelection(selection.id); setStatus(split.mode === 'split' ? 'Choose one file to split.' : 'Choose one split archive to join.', 'bad'); return; }
      const previous = split.selection; split.selection = selection; split.size = manifest.files[0].size_bytes; split.name = manifest.files[0].name;
      if (previous) dropSelection(previous.id);
    } catch (error) { setStatus(error.message, 'bad'); return; }
    splitRender();
  }
  function splitSetMode(mode) {
    split.mode = mode;
    if (split.selection) dropSelection(split.selection.id);
    split.selection = null; split.size = null; splitRender();
  }
  async function splitRun() {
    const invoke = native();
    if (!invoke || !split.selection || state.busy) return;
    const joining = split.mode === 'join';
    const chunk = splitChunk();
    if (!joining && chunk === null) { setStatus('Choose a part size between 1 KB and 4 GB.', 'bad'); return; }
    let grant;
    try {
      grant = await invoke('file_output_choose', { kind: 'file', suggestedName: joining ? split.name.replace(/\.split\.zip$/i, '').replace(/\.zip$/i, '') || 'joined-file' : `${split.name}.split.zip`, jobKind: joining ? 'join' : 'split', overwrite: false });
    } catch (error) { setStatus(error?.message || 'The destination could not be chosen.', 'bad'); return; }
    if (!grant) return;
    await withBusy(joining ? 'Joining and checking every part…' : 'Splitting…', async hooks => {
      const { report } = await runJob(joining ? 'join' : 'split', [split.selection.id], joining ? {} : { chunkSize: chunk }, grant, hooks);
      setStatus(joining ? `Joined and verified · saved ${report.displayName || grant.displayName} (${bytesText(report.size_bytes)}).` : `Saved ${report.displayName || grant.displayName} · ${bytesText(report.size_bytes)}, with a SHA-256 checksum for every part.`);
    });
  }
  function splitRender() {
    const page = buildPage('split', { segments: segmentGroup('Mode', [['split', 'Split'], ['join', 'Join']], split.mode, splitSetMode) });
    const joining = split.mode === 'join';
    const links = [link(split.selection ? 'Change file…' : 'Choose files…', splitChoose, 'ft-choose-files')];
    page.body.append(zone(split.selection ? `${split.name} · ${bytesText(split.size)}` : (joining ? 'Drop a split archive here, or choose it' : 'Drop a file here, or choose one'), links, !split.selection));
    const primary = primaryButton(joining ? 'Join' : 'Split', 'ft-primary', splitRun); state.primary = primary;
    if (!joining) {
      const row = el('div', 'ok-ft-options');
      const wrap = el('label', '', 'Parts of'); const select = el('select'); select.id = 'ft-part-size';
      for (const [key, text] of PART_SIZES) { const option = el('option', '', text); option.value = key; option.selected = key === split.choice; select.append(option); }
      wrap.append(select); row.append(wrap);
      const custom = el('label', '', 'Size in MB'); const input = el('input'); input.id = 'ft-part-custom'; input.type = 'number'; input.min = '0.001'; input.max = String(Math.floor(MAX_PART_BYTES / 1024 / 1024)); input.step = 'any'; input.value = split.customMb;
      custom.append(input); custom.hidden = split.choice !== 'custom'; row.append(custom);
      const outcome = el('span', 'ok-ft-parts'); outcome.id = 'ft-part-summary'; row.append(outcome);
      const update = () => {
        split.choice = select.value; split.customMb = input.value; custom.hidden = split.choice !== 'custom';
        const chunk = splitChunk();
        if (chunk === null) { outcome.textContent = 'Choose a size between 1 KB and 4 GB.'; primary.disabled = true; primary.textContent = 'Split'; return; }
        if (!split.selection) { outcome.textContent = ''; primary.disabled = true; primary.textContent = 'Split'; return; }
        const parts = Math.max(1, Math.ceil(split.size / chunk));
        outcome.textContent = `→ ${count(parts, 'part')} + a checksum for each`;
        primary.textContent = `Split into ${count(parts, 'part')}`; primary.disabled = state.busy || !native();
      };
      select.onchange = update; input.oninput = update;
      page.body.append(row); page.controls.append(primary); update();
      page.body.append(el('p', 'ok-devlive-hint', 'Part sizes say what they are for. The parts and their checksums are saved together in one split archive (.zip), so they travel as one file.'));
    } else {
      primary.disabled = !split.selection || !native(); page.controls.append(primary);
      page.body.append(el('p', 'ok-devlive-hint', 'Choose the split archive. OfficeKit checks every part against its SHA-256 and rebuilds the file only if all of them match.'));
    }
    if (!state.statusNode.textContent) setStatus(split.selection ? 'Saved wherever you choose next. The original is not changed.' : '');
  }
  // By content: read the start of each file, suggest names where the current one doesn't fit, rename only what is ticked.
  const content = { subfolders: true, phase: 'idle', rows: [], report: null, sourceId: null, timer: null, body: null, readyAt: 0, scroll: 0, edits: new Map() };
  // Stop turns into Rename in the same place; a click meant for Stop must not rename.
  const CLICK_GUARD_MS = 500;
  // Progress arrives several times a second, so it waits while a message like this is read.
  const NOTICE_MS = 3000;
  function contentNotice(text) { content.noticeUntil = Date.now() + NOTICE_MS; setStatus(text, 'bad', { fixable: true }); }
  const BASIS_TEXT = Object.freeze({ ai: 'Text, local AI', title: 'Title', heading: 'First line', table: 'Sheet and column names', image: 'Text in image', scan: 'Text in image', date: 'Date taken', archive: 'Files inside' });
  const GROUPS = Object.freeze([['random', 'Names that say nothing', ''], ['mismatch', 'Name doesn’t match the contents', ', tick the ones you agree with']]);
  const SKIP_TEXT = Object.freeze({ media: 'audio and video', password: 'password-protected', cloud: 'only in iCloud', unfinished: 'unfinished downloads', unreadable: 'couldn’t be read', other: 'other types' });
  const MODEL_TEXT = Object.freeze({ off: 'Apple Intelligence is turned off', preparing: 'Apple Intelligence is still getting ready', unsupported: 'Apple Intelligence isn’t available' });
  // `edits` outlives a new reading of the same files.
  function contentReset(sameFiles = false) { clearTimeout(content.timer); if (!sameFiles) content.edits = new Map(); content.phase = 'idle'; content.rows = []; content.report = null; content.sourceId = null; content.scroll = 0; }
  const contentRow = row => ({ ...row, suggested: row.newName, on: row.group === 'random', clash: null, note: null, input: null });
  const contentChosen = () => content.rows.filter(row => row.on);
  const contentClash = row => (row.on && !row.newName.trim() ? 'invalid' : row.clash);
  const contentClashes = () => content.rows.filter(row => row.on && contentClash(row)).length;
  const contentSaveScroll = () => { content.scroll = content.body?.querySelector('.ok-ft-table')?.scrollTop || 0; };
  // Ticks and names the person changed, by file, with those of files the last reading left out. A name listed twice (two
  // chosen folders) is ambiguous and is not carried over.
  function contentChanges() {
    const seen = new Map();
    for (const row of content.rows) seen.set(row.oldName, seen.has(row.oldName) ? null : row);
    for (const [name, row] of seen) {
      if (row && (row.on !== (row.group === 'random') || row.newName !== row.suggested)) content.edits.set(name, { on: row.on, newName: row.newName, suggested: row.suggested });
      else content.edits.delete(name);
    }
    return content.edits;
  }
  function contentRestore(changes) {
    const times = new Map();
    for (const row of content.rows) times.set(row.oldName, (times.get(row.oldName) || 0) + 1);
    for (const row of content.rows) {
      const old = times.get(row.oldName) === 1 && changes.get(row.oldName);
      if (!old) continue;
      row.on = old.on; if (old.newName !== old.suggested) row.newName = old.newName;
    }
  }

  // What the scan left alone, in words.
  function contentSummary(report) {
    const lines = [];
    const skipped = Object.entries(report.skipped || {}).filter(([, n]) => n > 0);
    if (skipped.length) lines.push(`${skipped.reduce((sum, [, n]) => sum + n, 0).toLocaleString('en-US')} skipped: ${skipped.map(([key, n]) => `${n.toLocaleString('en-US')} ${SKIP_TEXT[key] || SKIP_TEXT.other}`).join(', ')}`);
    if (report.nothing) lines.push(`${count(report.nothing, 'file')} had nothing to name ${report.nothing === 1 ? 'it' : 'them'} by and ${report.nothing === 1 ? 'was' : 'were'} left alone`);
    if (report.overLimit) lines.push(`${count(report.overLimit, 'more file')} could be renamed. Rename these first, then choose the folder again.`);
    return lines;
  }
  async function contentRead() {
    if (!rename.selection || state.busy) return;
    const changes = contentChanges(); const refocus = document.activeElement?.id === 'ft-rename-subfolders';
    contentReset(true);
    const token = stale(); const selectionId = rename.selection.id;
    let jobId = null, stopping = false;
    state.busy = true; markBusy(true); content.phase = 'reading';
    content.stop = () => { stopping = true; state.primary.disabled = true; setStatus('Stopping…'); if (jobId) cancelJob(jobId); };
    renameRender();
    let failure = null;
    try {
      const { id, report } = await runJob('rename-suggest', [selectionId], { includeSubfolders: content.subfolders }, null, {
        onCreated: created => { jobId = created; if (stopping) cancelJob(created); },
        onProgress: progress => {
          if (!current(token) || stopping) return;
          const live = progress.insights || {};
          if (Array.isArray(live.rows) && live.rows.length !== content.rows.length) { contentSaveScroll(); content.rows = live.rows.map(contentRow); contentPaint(); }
          if (Date.now() < (content.noticeUntil || 0)) return;
          setStatus(progress.total ? `Read ${(progress.progress || 0).toLocaleString('en-US')} of ${count(progress.total, 'file')} · ${count(live.suggested || 0, 'suggestion')} so far` : 'Looking for files…');
        },
      });
      contentSaveScroll();
      content.rows = report.files.map(contentRow); contentRestore(changes); content.report = report; content.sourceId = id; content.phase = 'ready'; content.readyAt = Date.now();
    } catch (error) { contentReset(true); failure = error.cancelled ? null : error.message; }
    finally { state.busy = false; markBusy(false); content.stop = null; }
    if (!current(token) || state.tool !== 'rename') return;
    renameRender();
    // Reading disabled the box, which drops its focus; give it back unless the person moved on.
    if (refocus && document.activeElement === document.body) document.getElementById('ft-rename-subfolders')?.focus();
    if (failure) setStatus(failure, 'bad');
    else if (changes.size && content.phase === 'ready') contentChanged();
  }
  function contentStatus() {
    if (content.phase !== 'ready') return;
    const chosen = contentChosen(); const clashes = contentClashes();
    // Written only when it differs, so a screen reader is not interrupted on every key.
    const show = (text, tone = '') => { if (state.statusNode?.textContent !== text) setStatus(text, tone, { fixable: true }); };
    if (!content.rows.length) show(content.report.stopped ? 'Stopped before anything was found.' : 'Nothing to rename.');
    else {
      const selected = `${chosen.length.toLocaleString('en-US')} of ${content.rows.length.toLocaleString('en-US')} selected`;
      if (clashes) show(`${count(clashes, 'clash', 'clashes')} to fix · ${selected}`, 'bad');
      else show(`${content.report.stopped ? 'Stopped early · ' : ''}${selected} · no clashes`);
    }
    if (!state.primary) return;
    state.primary.textContent = chosen.length ? `Rename ${count(chosen.length, 'file')}` : 'Rename';
    state.primary.disabled = !chosen.length || Boolean(clashes) || state.busy;
  }
  // The names as they stand now, checked by the engine. Marks each clash beside its name.
  async function contentCheck(hooks = {}) {
    const run = content.check = (content.check || 0) + 1;
    const chosen = contentChosen().filter(row => row.newName.trim());
    for (const row of content.rows) row.clash = null;
    let plan = null;
    if (chosen.length) {
      plan = (await runJob('rename-choices', [rename.selection.id], { sourceJobId: content.sourceId, names: chosen.map(row => ({ fileId: row.id, name: row.newName.trim() })), declined: content.rows.filter(row => !row.on).map(row => row.id) }, null, { onCreated: hooks.onCreated })).report;
      if (run !== content.check) return plan;
      const clashes = new Map(plan.files.map(file => [file.id, file.clash]));
      for (const row of chosen) row.clash = clashes.get(row.id) || null;
    }
    for (const row of content.rows) contentMark(row);
    return plan;
  }
  function contentMark(row) {
    if (!row.input) return;
    const clash = row.on ? contentClash(row) : null;
    row.note.textContent = clash ? CLASH_TEXT[clash] || 'clash' : '';
    if (clash) row.input.setAttribute('aria-invalid', 'true'); else row.input.removeAttribute('aria-invalid');
  }
  function contentChanged() {
    clearTimeout(content.timer);
    contentStatus();
    const source = content.sourceId;
    content.timer = setTimeout(async () => {
      if (state.busy || content.sourceId !== source || state.tool !== 'rename' || rename.mode !== 'content') return;
      const token = stale();
      try { await contentCheck(); if (current(token) && content.sourceId === source) contentStatus(); }
      catch (error) { if (current(token)) setStatus(error.message, 'bad'); }
    }, 300);
  }
  // What is being renamed is what was on screen at the click.
  function contentLock(on) { for (const node of state.root.querySelectorAll('#ft-rename-content input, #ft-rename-subfolders')) node.disabled = on; }
  async function contentApply() {
    if (state.busy || content.phase !== 'ready' || !contentChosen().length || contentClashes() || Date.now() - content.readyAt < CLICK_GUARD_MS) return;
    clearTimeout(content.timer); stale();
    const selectionId = rename.selection.id; let clashed = false;
    await withBusy('Renaming…', async hooks => {
      contentLock(true);
      const plan = await contentCheck(hooks);
      if (hooks.cancelled()) throw Object.assign(Error('Cancelled.'), { cancelled: true });
      if (!plan || plan.clashes || contentClashes()) { clashed = true; return; }
      const { report } = await runJob('rename-apply', [selectionId], { previewId: plan.previewId }, null, hooks);
      if (report.undoId) state.undo.push({ undoId: report.undoId, selectionId, count: report.renamed });
      rename.selection = null; contentReset(); renameRender();
      setStatus(`Renamed ${count(report.renamed, 'file')}. `);
      if (report.undoId) appendUndoLink();
    });
    if (content.phase === 'ready') contentLock(false);
    if (clashed) contentStatus();
  }
  function contentPaint() {
    const body = content.body; if (!body) return;
    body.replaceChildren();
    const reading = content.phase === 'reading'; const report = content.report;
    if (report && MODEL_TEXT[report.model]) body.append(el('p', 'ok-ft-note', `${MODEL_TEXT[report.model]}, so names come only from titles, headings and dates.`));
    if (content.rows.length) {
      const table = el('table', 'ok-devlive-table ok-ft-content-table'); const thead = el('thead'); const head = el('tr');
      head.append(el('th', 'tick'), el('th', '', 'Now'), el('th', '', 'New name'), el('th', '', 'Based on')); thead.append(head); table.append(thead);
      for (const [key, title, hint] of GROUPS) {
        const rows = content.rows.filter(row => row.group === key); if (!rows.length) continue;
        const tbody = el('tbody'); const top = el('tr', 'ok-ft-group'); const all = el('input'); all.type = 'checkbox'; all.disabled = reading; all.setAttribute('aria-label', `All in ${title}`);
        const sync = () => { const on = rows.filter(row => row.on).length; all.checked = on === rows.length; all.indeterminate = on > 0 && on < rows.length; };
        const boxes = [];
        all.onchange = () => { rows.forEach((row, index) => { row.on = all.checked; boxes[index].checked = all.checked; }); contentChanged(); };
        const tick = el('td', 'tick'); tick.append(all); const label = el('td'); label.colSpan = 3;
        label.append(el('b', '', title), ' ', el('span', '', `${count(rows.length, 'file')}${reading ? ' so far' : hint}`)); top.append(tick, label); tbody.append(top);
        for (const row of rows) {
          const tr = el('tr'); const box = el('input'); box.type = 'checkbox'; box.checked = row.on; box.disabled = reading; box.setAttribute('aria-label', `Rename ${row.oldName}`); boxes.push(box);
          box.onchange = () => { row.on = box.checked; sync(); contentChanged(); };
          const boxCell = el('td', 'tick'); boxCell.append(box);
          const now = el('td', 'now', baseName(row.oldName)); if (folderOf(row.oldName)) now.append(el('small', '', folderOf(row.oldName)));
          const input = el('input'); input.type = 'text'; input.value = row.newName; input.maxLength = 240; input.disabled = reading; input.autocomplete = 'off'; input.spellcheck = false; input.setAttribute('aria-label', `New name for ${row.oldName}`);
          input.addEventListener('input', () => { row.newName = input.value; if (!row.on) { row.on = true; box.checked = true; sync(); } contentChanged(); });
          row.note = el('small', 'ok-ft-clash'); row.note.id = `ft-clash-${row.id}`; input.setAttribute('aria-describedby', row.note.id); row.input = input; contentMark(row);
          const next = el('td', 'next'); next.append(input, row.note);
          tr.append(boxCell, now, next, el('td', 'from', BASIS_TEXT[row.basis] || 'Text')); tbody.append(tr);
        }
        sync(); table.append(tbody);
      }
      const wrap = el('div', 'ok-ft-table'); wrap.append(table); body.append(wrap); wrap.scrollTop = content.scroll;
    } else if (report) body.append(el('p', 'ok-devlive-empty', report.fineCount && !report.nothing ? 'Every name already fits its file.' : 'No better names were found.'));
    if (!report) return;
    if (report.fineCount) {
      const fine = el('details', 'ok-ft-more'); const list = el('ul');
      for (const name of report.fine) list.append(el('li', '', name));
      if (report.fineCount > report.fine.length) list.append(el('li', '', `and ${(report.fineCount - report.fine.length).toLocaleString('en-US')} more`));
      fine.append(el('summary', '', `${count(report.fineCount, 'name')} already fine`), list); body.append(fine);
    }
    for (const line of contentSummary(report)) body.append(el('p', 'ok-devlive-hint', line));
  }
  function contentRender(page, name, links) {
    page.body.append(zone(name || 'Drop files or a folder here, or choose them', links, !name));
    const label = el('label', 'ok-ft-sub'); const box = el('input'); box.type = 'checkbox'; box.id = 'ft-rename-subfolders'; box.checked = content.subfolders; box.disabled = content.phase === 'reading';
    box.onchange = () => { content.subfolders = box.checked; contentRead(); };
    label.append(box, ' Include subfolders'); page.body.append(label);
    if (!name) page.body.append(el('p', 'ok-devlive-hint', 'Finds files whose names don’t match what’s inside and suggests better ones. Reads only the beginning of each file, on this Mac. Nothing is renamed until you say so.'));
    content.body = el('div', 'ok-ft-content'); content.body.id = 'ft-rename-content'; page.body.append(content.body);
    state.primary = null;
    if (content.phase === 'reading') { state.primary = primaryButton('Stop', 'ft-primary', () => content.stop?.()); setStatus('Looking for files…'); }
    else if (content.phase === 'ready' && content.rows.length) state.primary = primaryButton('Rename', 'ft-primary', contentApply);
    if (state.primary) page.controls.append(state.primary);
    contentPaint();
    if (content.phase === 'ready') contentStatus();
    else if (content.phase === 'idle' && state.undo.length) { setStatus(`Last rename: ${count(state.undo[state.undo.length - 1].count, 'file')}. `); appendUndoLink(); }
  }

  // ---------------------------------------------------------------- Shell
  const OPENERS = { inspect: inspectOpen, find: findRender, compare: compareRender, zip: zipRender, rename: renameRender, split: splitRender };
  function ensureRoot() {
    if (state.root) return state.root;
    const host = document.getElementById('tab-workspace');
    const root = el('section', 'ok-devlive ok-ft'); root.id = ROOT_ID; root.hidden = true;
    root.setAttribute('aria-labelledby', 'file-tool-title');
    host.append(root); state.root = root;
    return root;
  }
  // The Files workspace also hosts Storage and Restore from Trash. Their pieces hide while a file tool shows, and come back after.
  function show(on) {
    const root = ensureRoot();
    root.hidden = !on;
    // System pages (Storage, Applications, Startup items, Security check) only hide here; their own open shows them again.
    const systemPages = ['storage-system', 'applications-system', 'startup-system', 'security-system'];
    for (const id of ['direct-file-title', 'direct-file-description', ...systemPages]) {
      const node = document.getElementById(id); if (!node) continue;
      if (on) node.hidden = true; else if (!systemPages.includes(id)) node.hidden = false;
    }
    const trash = document.getElementById('trash-restore'); if (on && trash) trash.hidden = true;
  }
  function open(tool, view = '') {
    const key = FILE_TOOL_ALIASES[tool];
    if (!key) return false;
    if (state.busy) { setStatus('Wait for this operation or cancel it before switching file tools.', 'bad'); return false; }
    ensureRoot(); show(true);
    clearTimeout(content.timer); stale(); state.tool = key; state.primary = null;
    if (key === 'find' && view) find.chip = view;
    if (key !== 'compare') global.officekitCompareText?.reset();
    if (key === 'compare' && view === 'text') compare.tab = 'text';
    if (key === 'compare' && (view === 'files' || view === 'folders')) {
      compare.tab = 'files';
      if (compare.mode !== view) { for (const slot of compare.slots) if (slot) dropSelection(slot.id); compare.mode = view; compare.slots = [null, null]; compare.report = null; }
    }
    if (key === 'zip' && (view === 'make' || view === 'open')) zip.mode = view;
    OPENERS[key]();
    return true;
  }
  function openView(view) {
    const target = SEARCH_VIEWS[view] || (String(view).includes(':') ? String(view).split(':') : null);
    if (!target) return false;
    return open(target[0], target[1] || '');
  }
  async function acceptSelection(selection) {
    if (!selection || typeof selection.id !== 'string') return false;
    if (!state.tool) open('inspect');
    const tool = state.tool;
    const picked = { ...selection, mode: selection.mode || 'files' };
    if (tool === 'inspect') await inspectAccept(picked);
    else if (tool === 'find') { const previous = find.selection; find.selection = picked; if (previous) dropSelection(previous.id); await findRun(); }
    else if (tool === 'zip') await zipAccept(picked, '');
    else if (tool === 'rename' && state.busy) { dropSelection(picked.id); contentNotice('Stop reading before you choose other files.'); }
    else if (tool === 'rename') { const previous = rename.selection; rename.selection = picked; rename.preview = null; contentReset(); if (previous) dropSelection(previous.id); renameRender(); await renameStart(); }
    else if (tool === 'split') { const previous = split.selection; try { const manifest = await (await api(`/api/file-selections/${picked.id}`)).json(); if (manifest.files.length !== 1) throw Error('Choose one file.'); split.selection = picked; split.size = manifest.files[0].size_bytes; split.name = manifest.files[0].name; if (previous) dropSelection(previous.id); splitRender(); } catch (error) { setStatus(error.message, 'bad'); return false; } }
    else if (tool === 'compare') {
      // A single drop fills the first empty side; dropping files on the Text tab switches to Files & folders.
      if (compare.tab !== 'files') { compare.tab = 'files'; compare.mode = picked.mode === 'folder' || picked.mode === 'folders' ? 'folders' : 'files'; compare.slots = [null, null]; compare.report = null; }
      const index = compare.slots[0] ? 1 : 0; const previous = compare.slots[index]; compare.slots[index] = picked; if (previous) dropSelection(previous.id); await compareRun();
    }
    return true;
  }
  async function acceptPair(selections) {
    if (!Array.isArray(selections) || selections.length !== 2 || selections.some(item => !item || typeof item.id !== 'string')) return false;
    ensureRoot(); show(true); stale(); state.tool = 'compare';
    for (const slot of compare.slots) if (slot) dropSelection(slot.id);
    compare.tab = 'files'; compare.mode = 'files'; compare.slots = selections.map(item => ({ ...item, mode: 'files' })); compare.report = null;
    await compareRun();
    return true;
  }
  global.addEventListener('keydown', event => {
    if (state.tool !== 'rename' || !state.root || state.root.hidden || !(event.metaKey || event.ctrlKey) || event.shiftKey || event.key.toLowerCase() !== 'z') return;
    if (event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable]')) return;
    if (!state.undo.length) return;
    event.preventDefault(); renameUndo();
  });

  global.officekitFileTools = Object.freeze({ open, openView, show, notice: text => setStatus(text, 'bad'), acceptSelection, acceptPair, aliases: FILE_TOOL_ALIASES, viewFor: id => SEARCH_VIEWS[id] || null,
    csv: compareCsv, checksumMatch, renameOptions: mode => renameOptions(mode), contentSummary, state });
})(window);
