/* The Files workspace shell. Storage analyser and Restore from Trash live here, and it opens the Applications, Startup
   items and Security check pages (officekit-applications.js, officekit-startup.js, officekit-security.js); the six file tools (File inspector, Find files,
   Compare, ZIP & archives, Rename files, Split & join) are in officekit-file-tools.js. Desktop filesystem tools reference
   native-authorized originals, never cloned inputs. */
// Only the Storage page asks whether a file operation is running (the tray refuses to quit during one).
let officekitDirectFilesState = { action: 'storage', busy: false };
// Catalogue actions this shell still owns. The old duplicate and similar-photo entries open the Storage results (UI/UX item 9).
const officekitFilesShellActions = new Set(['storage', 'trash_restore', 'duplicates', 'similar_images', 'applications', 'startup_items', 'security_check']);
// Applications, Startup items and Security check are direct pages here too, like Restore from Trash (approved mock
// storage-cleanup.html, frames 5–7). Each page shows its own root and hides the others: [show, open] function names.
const officekitSystemToolPages = Object.freeze({
  applications: ['officekitApplicationsShow', 'officekitApplicationsOpen'],
  startup_items: ['officekitStartupShow', 'officekitStartupOpen'],
  security_check: ['officekitSecurityShow', 'officekitSecurityOpen'],
});
function officekitSystemToolPagesShow(action) {
  for (const [id, [show]] of Object.entries(officekitSystemToolPages)) if (typeof globalThis[show] === 'function') globalThis[show](id === action);
}
function officekitDirectNode(tag, text, className) { const node = document.createElement(tag); if (text) node.textContent = text; if (className) node.className = className; if (tag === 'button') node.classList.add('btn', className?.includes('primary') ? 'btn-primary' : 'btn-outline'); if (tag === 'select') node.classList.add('select'); if (tag === 'input') node.classList.add('input'); return node; }
// A button element drawn as an in-text link, exempt from the three-button count (AGENTS.md Button Limit).
function officekitAsTextLink(node) { node.className = 'ok-text-link'; return node; }
function officekitTextLink(text, id, onclick) { const link = officekitAsTextLink(document.createElement('button')); link.id = id; link.type = 'button'; link.textContent = text; link.onclick = onclick; return link; }
async function officekitDirectFetch(path, options) {
  const response = await fetch(officekitApiUrl(path), options);
  if (!response.ok) {
    let detail; try { detail = (await response.json()).detail; } catch {}
    const error = Error(typeof detail === 'string' ? detail : 'The file operation failed. Review the selection and try again.');
    error.status = response.status;
    throw error;
  }
  return response;
}

function officekitBindDirectFiles() {
  const container = document.getElementById('tab-workspace');
  container.replaceChildren();
  const heading = officekitDirectNode('h1', 'Storage analyser & cleaner'); heading.id = 'direct-file-title';
  const description = officekitDirectNode('p', 'Find what takes up space, then review what to remove.'); description.id = 'direct-file-description';
  // The Storage page hides this panel; it holds nothing else now that the file tools have their own pages.
  const selections = officekitDirectNode('section', '', 'ok-file-panel'); selections.id = 'direct-selections'; selections.hidden = true;
  container.append(heading, description, selections);
  // The old converter ZIP panel's buttons open the ZIP & archives tool.
  document.getElementById('zip-select-button').onclick = () => { switchTab('workspace'); officekitFileTools.open('zip', 'open'); };
  document.getElementById('zip-extract-button').onclick = () => { switchTab('workspace'); officekitFileTools.open('zip', 'open'); };
  document.getElementById('zip-download-button').hidden = true;
  document.getElementById('zip-clear-button').hidden = true;
  const zipStatus = document.getElementById('zip-workspace-status'); if (zipStatus) officekitOutcome.show(zipStatus, { state: 'success', text: 'Choose the original archive and an extraction folder. No input copy is created.' });
  window.officekitDirectFilesReady = true;
}
function officekitOpenDirectFileTool(action) {
  // The six file tools (and every old name for them) open from officekit-file-tools.js; an open one hides the
  // Applications, Startup items and Security check pages as it hides Storage and Restore from Trash.
  const fileTool = officekitFileTools.viewFor(action) ? officekitFileTools.openView(action)
    : Object.hasOwn(officekitFileTools.aliases, action) ? officekitFileTools.open(action) : null;
  if (fileTool !== null) { if (fileTool) officekitSystemToolPagesShow(null); return fileTool; }
  if (!officekitFilesShellActions.has(action)) return false;
  if (officekitDirectFilesState.busy) { officekitFileTools.notice('Wait for this operation or cancel it before switching file tools.'); return false; }
  officekitFileTools.show(false);
  // The Fast Duplicate Finder and Find Similar Images pages are gone (UI/UX item 9): their catalogue entries and old
  // links open the storage results on the matching "Your files" group.
  const storageGroup = { duplicates: 'duplicates', similar_images: 'similar' }[action] || null;
  officekitSystemToolPagesShow(action);
  if (action === 'trash_restore') { officekitTrashRestoreOpen(); return true; }
  officekitTrashRestoreShow(false);
  if (Object.hasOwn(officekitSystemToolPages, action)) {
    const storage = document.getElementById('storage-system'); if (storage) storage.hidden = true;
    const open = globalThis[officekitSystemToolPages[action][1]];
    if (typeof open === 'function') void open();
    return true;
  }
  action = officekitDirectFilesState.action = 'storage';
  if (typeof officekitStorageOpen === 'function') officekitStorageOpen(action, storageGroup);
  return true;
}
function officekitAcceptDirectSelection(selection) {
  // Photos chosen in the drop-anywhere flow go to Resize, convert & compress (UI item 20).
  if (globalThis.officekitActiveToolId === 'image_batch' && window.officekitImageBatch) return window.officekitImageBatch.acceptSelection(selection);
  return window.officekitDirectFilesReady ? officekitFileTools.acceptSelection(selection) : Promise.resolve(false);
}
function officekitAcceptDirectPair(selections) { return window.officekitDirectFilesReady ? officekitFileTools.acceptPair(selections) : false; }

// The Trash ledger disclosure (approved mock v5, 2026-10-23). Storage review draws it boxed with its title; the duplicate
// finder and the Restore screen draw the short line alone. “What is kept” opens in place.
const officekitTrashCopy = {
  disclosureTitle: 'You can put these back for 30 days',
  disclosureShort: 'OfficeKit keeps a private list of what it moves to Trash, so you can put items back for 30 days. The list stays on this Mac.',
  disclosureOpen: 'Open Restore from Trash to put items back or forget them.',
  disclosureKept: 'To let you put items back, OfficeKit keeps a private list of what it moves to Trash: each item’s name, original folder, size and when it was moved. The list stays on this Mac, is readable only by your account, and is never logged, exported or sent anywhere. Entries are removed after 30 days, or sooner when you choose Forget.',
};
function officekitTrashDisclosure(boxed) {
  const kept = officekitDirectNode('p', officekitTrashCopy.disclosureKept, 'ok-trash-kept');
  kept.hidden = true;
  const toggle = officekitTextLink('What is kept', '', () => { kept.hidden = !kept.hidden; toggle.setAttribute('aria-expanded', String(!kept.hidden)); });
  toggle.setAttribute('aria-expanded', 'false');
  const line = officekitDirectNode('p');
  line.append(officekitDirectNode('span', boxed ? `${officekitTrashCopy.disclosureShort} ${officekitTrashCopy.disclosureOpen}` : officekitTrashCopy.disclosureShort), toggle);
  const block = officekitDirectNode('div', '', boxed ? 'ok-trash-disclosure boxed' : 'ok-trash-disclosure');
  if (boxed) block.append(officekitDirectNode('b', officekitTrashCopy.disclosureTitle));
  block.append(line, kept);
  return block;
}
// S06 Restore from Trash (approved mock v5). The webview only reads the list (GET). Every change goes through native
// commands that hold the grants, so this screen never calls the mutating routes. Original folders are shown here and never logged.
const officekitTrashPageSize = 200;
const officekitTrashMaxRecords = 10000;
const officekitTrashStates = {
  restorable: ['Restorable', 'badge-success'],
  'name-taken': ['Name taken', 'badge-warning'],
  changed: ['Folder changed', 'badge-warning'],
  missing: ['Not in Trash', 'badge-error'],
};
const officekitTrashReasons = { 'name-taken': 'Name taken. Nothing was replaced.', changed: 'Folder changed. Nothing was replaced.', missing: 'Not in Trash.' };
const officekitTrashState = { records: [], selected: new Set(), busy: false, loading: false, loadError: null, message: '', result: null, screen: null, view: null };
function officekitTrashCount(count) { return `${count.toLocaleString()} ${count === 1 ? 'item' : 'items'}`; }
// moved_at arrives as epoch seconds (API-CONTRACT.md), not as an ISO string.
function officekitTrashWhen(seconds) { return Number.isFinite(seconds) ? new Date(seconds * 1000).toLocaleString() : 'Unavailable'; }
// The dock status line: plain text is a status; an error is an alert, so assistive tech announces it.
function officekitTrashStatusLine(node, text, alert) { node.textContent = text; node.setAttribute('role', alert ? 'alert' : 'status'); }
// Fixed copy only: the server detail is never shown. Native errors carry a status when the command refuses a grant.
function officekitTrashMessage(error, fallback) {
  if (error?.status === 403) return 'Choose the items again.';
  if (error?.status === 404) return 'That item is no longer in the list.';
  return fallback;
}
async function officekitTrashFetch(path) {
  const response = await fetch(officekitApiUrl(path));
  if (!response.ok) { const error = Error('The Trash list request failed.'); error.status = response.status; throw error; }
  return response;
}
function officekitTrashRoot() {
  if (!officekitTrashState.screen) {
    const screen = officekitDirectNode('section', '', 'ok-trash-restore');
    screen.id = 'trash-restore'; screen.hidden = true;
    document.getElementById('tab-workspace').append(screen);
    officekitTrashState.screen = screen;
  }
  return officekitTrashState.screen;
}
// Shows the Restore screen in place of the direct-file workspace, or hands the workspace back to the other tools.
function officekitTrashRestoreShow(on) {
  if (!on && !officekitTrashState.screen) return;
  officekitTrashRoot().hidden = !on;
  for (const id of ['direct-file-title', 'direct-file-description', 'direct-selections']) { const node = document.getElementById(id); if (node) node.hidden = on; }
  const storage = document.getElementById('storage-system'); if (on && storage) storage.hidden = true;
}
async function officekitTrashRestoreOpen() {
  officekitTrashRestoreShow(true);
  officekitTrashState.result = null;
  officekitTrashState.message = '';
  await officekitTrashLoad();
}
// Reads every page of GET /api/trash-records until hasMore is false, capped at the server's 10,000 entries.
async function officekitTrashLoad() {
  const state = officekitTrashState;
  state.loading = true; state.loadError = null; officekitTrashRender();
  const records = [];
  try {
    while (records.length < officekitTrashMaxRecords) {
      const body = await (await officekitTrashFetch(`/api/trash-records?offset=${records.length}&limit=${officekitTrashPageSize}`)).json();
      const batch = Array.isArray(body?.records) ? body.records : [];
      records.push(...batch);
      if (!body?.hasMore || !batch.length) break;
    }
    state.records = records;
    state.selected = new Set(records.filter(record => record.state === 'restorable').map(record => record.id));
  } catch (error) {
    state.records = []; state.selected = new Set();
    state.loadError = officekitTrashMessage(error, 'The Trash list could not be loaded. Try again.');
  } finally { state.loading = false; officekitTrashRender(); }
}
function officekitTrashItem(record) { return { id: record.id, name: record.name, folder: record.original_folder_display }; }
// Runs one native flow at a time.
async function officekitTrashRun(task, fallback) {
  const state = officekitTrashState;
  if (state.busy) return;
  state.busy = true; state.message = ''; officekitTrashSync();
  try { await task(); }
  catch (error) { state.message = officekitTrashMessage(error, fallback); }
  finally { state.busy = false; officekitTrashRender(); }
}
// Confirm (native dialog), then apply with the returned grant. A null grant means the user cancelled: nothing is applied.
async function officekitTrashApply(records, destination) {
  const invoke = tauriInvoke();
  // The destination is the planned target inside the folder the user chose; its parent is the folder shown to the user.
  const chosen = destination ? destination.path.slice(0, destination.path.lastIndexOf('/')) : null;
  const items = records.map(officekitTrashItem).map(item => (chosen ? { ...item, folder: chosen } : item));
  // While macOS asks, nothing is being restored yet.
  officekitTrashState.asking = true; officekitTrashSync(); officekitTrashRender();
  let grant;
  try { grant = await invoke('trash_restore_confirm', { items, destinationGrantId: destination?.id ?? null }); }
  finally { officekitTrashState.asking = false; }
  if (!grant) return;
  officekitTrashRender();
  const outcome = await invoke('trash_restore_apply', { restoreGrantId: grant, recordIds: items.map(item => item.id) });
  if (!Array.isArray(outcome?.items)) throw Error('OfficeKit returned an unexpected restore result.');
  const byId = new Map(outcome.items.map(row => [row.id, row]));
  const rows = items.map(item => {
    const restored = byId.get(item.id)?.state === 'restored';
    const path = restored ? (byId.get(item.id)?.restored_to ?? null) : null;
    const folder = path ? path.slice(0, path.lastIndexOf('/')) : (chosen ?? item.folder);
    return { id: item.id, name: item.name, folder, path, restored, reason: restored ? '' : (officekitTrashReasons[byId.get(item.id)?.reason] ?? 'Not restored. Nothing was replaced.') };
  });
  officekitTrashState.result = { rows, restoredBytes: Number(outcome.restored_bytes) || 0 };
}
async function officekitTrashRestoreSelected() {
  const state = officekitTrashState;
  const items = state.records.filter(record => state.selected.has(record.id) && record.state === 'restorable');
  if (!items.length) return;
  await officekitTrashRun(() => officekitTrashApply(items, null), 'The items could not be restored. Try again.');
}
// Restore to… for one item that is name-taken or in a changed folder: the native folder chooser supplies the destination grant.
async function officekitTrashRestoreTo(record) {
  await officekitTrashRun(async () => {
    const output = await tauriInvoke()('file_output_choose', { kind: 'directory', suggestedName: record.name, jobKind: 'trash-restore', overwrite: false });
    if (!output) return;
    await officekitTrashApply([record], output);
  }, 'The items could not be restored. Try again.');
}
async function officekitTrashForget(record) {
  await officekitTrashRun(async () => {
    const removed = await tauriInvoke()('trash_record_forget', { recordId: record.id, name: record.name });
    if (removed !== true) return;
    officekitTrashState.selected.delete(record.id);
    await officekitTrashLoad();
  }, 'The item could not be removed from this list. Try again.');
}
async function officekitTrashReveal(path) {
  await officekitTrashRun(() => tauriInvoke()('trash_restore_reveal', { path }), 'The item could not be shown in Finder. Try again.');
}
function officekitTrashDone() {
  officekitTrashState.result = null;
  officekitTrashState.message = '';
  return officekitTrashLoad();
}
// Updates the summary, the dock status and the Restore selected button in place, so focus stays on a checkbox.
function officekitTrashSync() {
  const state = officekitTrashState, view = state.view;
  if (!view) return;
  const chosen = state.records.filter(record => state.selected.has(record.id));
  view.summary.textContent = `${officekitTrashCount(state.records.length)} moved by OfficeKit in the last 30 days · ${chosen.length} selected`;
  // An error from the last action replaces the selection line in the dock, so the list above does not move.
  const text = state.busy ? 'Restoring…' : (state.message || `${chosen.length} selected · ${officekitInspectBytes(chosen.reduce((sum, record) => sum + record.size_bytes, 0))}`);
  officekitTrashStatusLine(view.status, text, !state.busy && Boolean(state.message));
  view.action.disabled = state.busy || chosen.length === 0;
}
function officekitTrashRow(record) {
  const state = officekitTrashState;
  const [label, tone] = officekitTrashStates[record.state] ?? officekitTrashStates.missing;
  const tr = document.createElement('tr');
  const selectCell = officekitDirectNode('td', '', 'sel');
  if (record.state !== 'missing') {
    const box = document.createElement('input');
    box.type = 'checkbox'; box.className = 'checkbox checkbox-sm';
    box.checked = state.selected.has(record.id); box.disabled = record.state !== 'restorable';
    box.setAttribute('aria-label', `Select ${record.name}`);
    if (box.disabled) box.title = 'Use Restore to… for this item';
    box.onchange = () => { if (state.busy) { box.checked = state.selected.has(record.id); return; } if (box.checked) state.selected.add(record.id); else state.selected.delete(record.id); officekitTrashSync(); };
    selectCell.append(box);
  }
  const item = officekitDirectNode('td', '', 'item');
  item.append(officekitDirectNode('span', record.name), officekitDirectNode('small', `${record.original_folder_display} · ${officekitTrashWhen(record.moved_at)} · ${officekitInspectBytes(record.size_bytes)}`, 'ok-phone-show'));
  const stateCell = officekitDirectNode('td', '', 'state');
  stateCell.append(officekitDirectNode('span', label, `badge badge-sm badge-outline ${tone}`));
  const acts = officekitDirectNode('td', '', 'acts');
  if (record.state === 'name-taken' || record.state === 'changed') acts.append(officekitTextLink('Restore to…', '', () => officekitTrashRestoreTo(record)));
  acts.append(officekitTextLink('Forget', '', () => officekitTrashForget(record)));
  tr.append(selectCell, item, officekitDirectNode('td', record.original_folder_display, 'mono ok-phone-hide'), officekitDirectNode('td', officekitTrashWhen(record.moved_at), 'ok-phone-hide'), officekitDirectNode('td', officekitInspectBytes(record.size_bytes), 'ok-phone-hide'), stateCell, acts);
  return tr;
}
function officekitTrashListView(panel, status, action) {
  const state = officekitTrashState;
  if (!state.records.length) {
    panel.append(officekitDirectNode('p', 'Nothing to restore.', 'ok-file-summary'), officekitDirectNode('p', 'Items OfficeKit moves to Trash from Duplicate finder or Storage cleanup appear here for 30 days.', 'text-sm text-base-content/70'), officekitTrashDisclosure(false));
    officekitTrashStatusLine(status, state.message || 'No items', Boolean(state.message)); action.disabled = true;
    return;
  }
  const summary = officekitDirectNode('p', '', 'ok-file-summary');
  const wrap = officekitDirectNode('div', '', 'ok-file-report-scroll');
  const table = document.createElement('table'); table.className = 'table ok-file-report-table ok-trash-table';
  const head = document.createElement('tr');
  for (const [label, className] of [['', 'sel'], ['Item', ''], ['Original folder', 'ok-phone-hide'], ['Moved', 'ok-phone-hide'], ['Size', 'ok-phone-hide'], ['State', ''], ['', 'acts']]) head.append(officekitDirectNode('th', label, className));
  const thead = officekitDirectNode('thead'); thead.append(head);
  const body = officekitDirectNode('tbody');
  for (const record of state.records) body.append(officekitTrashRow(record));
  table.append(thead, body); wrap.append(table);
  panel.append(summary, wrap, officekitTrashDisclosure(false));
  state.view = { summary, status, action };
  officekitTrashSync();
}
function officekitTrashResultView(panel, status, action) {
  const state = officekitTrashState, result = state.result;
  const restored = result.rows.filter(row => row.restored);
  panel.append(officekitDirectNode('h2', 'Result', 'text-xl font-bold'));
  panel.append(officekitDirectNode('p', `${restored.length.toLocaleString()} restored to their original folders · ${officekitInspectBytes(result.restoredBytes)}`, 'ok-file-summary'));
  const wrap = officekitDirectNode('div', '', 'ok-file-report-scroll');
  const table = document.createElement('table'); table.className = 'table ok-file-report-table ok-trash-table';
  const head = document.createElement('tr');
  table.classList.add('ok-trash-result');
  for (const [label, className] of [['Item', ''], ['Restored to', 'ph ok-phone-hide'], ['Result', 'acts']]) head.append(officekitDirectNode('th', label, className));
  const thead = officekitDirectNode('thead'); thead.append(head);
  const body = officekitDirectNode('tbody');
  for (const row of result.rows) {
    const item = officekitDirectNode('td', '', 'item');
    item.append(officekitDirectNode('span', row.name), officekitDirectNode('small', row.folder, 'ok-phone-show'));
    const outcome = officekitDirectNode('td', '', 'acts');
    if (row.restored) {
      outcome.append(officekitDirectNode('span', 'Restored', 'badge badge-sm badge-success badge-outline'));
      if (row.path) outcome.append(officekitTextLink('Show in Finder', '', () => officekitTrashReveal(row.path)));
    } else outcome.append(officekitDirectNode('span', 'Skipped', 'badge badge-sm badge-warning badge-outline'), officekitDirectNode('small', row.reason, 'ok-trash-reason'));
    const tr = document.createElement('tr');
    tr.append(item, officekitDirectNode('td', row.folder, 'mono ok-phone-hide'), outcome);
    body.append(tr);
  }
  table.append(thead, body); wrap.append(table);
  panel.append(wrap);
  // Shown only when a row was skipped: skipped items stay in the list, so Restore to… is there after Done.
  if (result.rows.length > restored.length) panel.append(officekitDirectNode('p', 'Skipped items stay in the list, where you can use Restore to…', 'text-sm text-base-content/70'));
  officekitTrashStatusLine(status, `Done · ${restored.length.toLocaleString()} restored`, false);
  action.textContent = 'Done'; action.disabled = state.busy; action.onclick = officekitTrashDone;
}
function officekitTrashRender() {
  const state = officekitTrashState, screen = officekitTrashRoot();
  state.view = null;
  const heading = officekitDirectNode('h1', 'Restore from Trash'); heading.id = 'trash-restore-title';
  const description = officekitDirectNode('p', 'Put back files and folders that OfficeKit moved to Trash.', 'desc');
  const panel = officekitDirectNode('section', '', 'ok-file-panel');
  const status = officekitDirectNode('span', '', 'status');
  const action = officekitDirectNode('button', 'Restore selected', 'btn-primary'); action.id = 'trash-restore-selected'; action.type = 'button'; action.onclick = officekitTrashRestoreSelected;
  const dock = officekitDirectNode('div', '', 'ok-trash-dock');
  dock.append(status, action);
  if (state.result) officekitTrashResultView(panel, status, action);
  else if (state.loading) { panel.append(officekitDirectNode('p', 'Loading…', 'ok-file-summary')); status.textContent = 'Loading…'; action.disabled = true; }
  else if (state.loadError) { officekitTrashStatusLine(status, state.loadError, true); action.disabled = true; }
  else officekitTrashListView(panel, status, action);
  screen.replaceChildren(heading, description, panel, dock);
}


function officekitInspectBytes(bytes) {
  if (!Number.isFinite(bytes)) return '—';
  if (bytes < 1000) return `${bytes.toLocaleString()} bytes`;
  let value = bytes / 1000, unit = 0;
  while (value >= 1000 && unit < 3) { value /= 1000; unit += 1; }
  return `${value.toFixed(1)} ${['KB', 'MB', 'GB', 'TB'][unit]}`;
}
function officekitInspectWhen(iso) { const time = Date.parse(iso); return Number.isFinite(time) ? new Date(time).toLocaleString() : 'Unavailable'; }
