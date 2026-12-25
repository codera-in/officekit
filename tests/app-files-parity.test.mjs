import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { csvFormulaGuardSource, fileToolsCodeSource } from '../scripts/build-app-ui.mjs';

// The File utilities in the new window (ui/wire/files.js on OfficeKitFileCode, the record store in ui/data/records.js,
// the data converter in ui/wire/editors.js). These are the cases of the old page's file tests (legacy/tests/
// file-tools.mjs, folder-comparison-ui.mjs, workspace-ui.mjs, file-converter-matrix-ui.mjs) that the new window still
// owes, run against its own code: the real sources run on a page that keeps only what they draw and what they send.
const read = file => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
const plain = value => JSON.parse(JSON.stringify(value));
function cut(source, from, to, file) {
  const a = source.indexOf(`\n${from}`), b = a < 0 ? -1 : source.indexOf(`\n${to}`, a + 1);
  assert.ok(a >= 0 && b > a, `${file}: “${from}” … “${to}” moved; update tests/app-files-parity.test.mjs`);
  return source.slice(a + 1, b);
}
const until = async (ready, what) => { for (let i = 0; i < 400; i++) { if (ready()) return; await new Promise(r => setTimeout(r, 10)); } assert.fail(`timed out waiting for ${what}`); };

// The File utilities page: ui/wire/files.js whole, on the file-tool code the bundle gives it, the real specs and the
// prototype's wiring of every tool id to its screen. `fetch` and `invoke` stand in for the local API and the shell.
function filesPage({ fetch, invoke }) {
  const names = /const FILE_TOOL_NAMES = '([^']+)'/.exec(read('scripts/build-app-ui.mjs'))[1];
  const proto = read('ui/proto/parity-fix-miscfiles.js');
  const page = { view: { innerHTML: '', onclick: null }, bar: { status: '', buttons: [], cls: '' }, saved: [], toasts: [],
    fetch, invoke, tools: JSON.parse(read('ui/tools.json')), setTimeout, console, Blob, crypto: globalThis.crypto };
  vm.createContext(page);
  vm.runInContext(`'use strict';
const window={fetch:(...a)=>fetch(...a),__TAURI__:{core:{invoke:(...a)=>invoke(...a)}}};
const localStorage={getItem:()=>null,setItem(){}}, document={addEventListener(){}};
const OfficeKitData={source:'real'}, OfficeKitApi={url:p=>p}, OfficeKitAppsCode={filesState:{busy:false}};
const OfficeKitFileCode=(()=>{
${csvFormulaGuardSource(read('assets/officekit-results.js'))}
const global={officekitCsvFormulaGuard:csvFormulaGuard};
${fileToolsCodeSource(read('assets/officekit-file-tools.js'))}
return Object.freeze({${names}});
})();
const SPECS={}; function SPEC(s){ SPECS[s.id]=s; }
${read('ui/specs/specs-files.js')}
const BYID=Object.fromEntries(tools.map(t=>[t.id,t])), BESPOKE={}, NB={drops:{}};
const st={view:'start',spec:null,intake:null,fromIntake:null};
${cut(read('ui/proto/core.js'), 'const esc=', 'const sleep=', 'ui/proto/core.js')}
const ico=()=>'', hydrate=()=>{}, mfKeepFocus=(v,draw)=>draw(), lockLine=()=>'', canRun=()=>true, gate=()=>true, toolIcon=()=>'', paidOr=(t,label,fn)=>fn;
const $=s=>s==='#v-tool'?view:null;
const ownBar=(status,buttons,cls)=>{ Object.assign(bar,{status:status||'',buttons,cls:cls||''}); };
const toast=text=>{ toasts.push(text); };
const resultSave=async(blob,name)=>{ saved.push({blob,name}); return {state:'saved',name}; };
const resultCopy=async()=>{};
${cut(proto, 'const mfLinks=', 'const mfNoDesk=', 'ui/proto/parity-fix-miscfiles.js')}
${cut(proto, "[['mf-inspect',[", '/* Switching file tools while a long job runs', 'ui/proto/parity-fix-miscfiles.js')}
let openTool=function(id){ const spec=SPECS[id]; st.view='tool'; st.spec=spec; BESPOKE[spec.custom](spec,view,BYID[id]); };
${read('ui/wire/files.js')}
const api={open:id=>openTool(id),custom:id=>SPECS[id]&&SPECS[id].custom,code:OfficeKitFileCode,busy:()=>window.OfficeKitFilesBusy()};`, page);
  const api = vm.runInContext('api', page);
  const click = (selector, dataset) => page.view.onclick({ target: { closest: s => (s === selector ? { dataset } : null) } });
  const pressed = () => [...page.view.innerHTML.matchAll(/<button aria-pressed="true" data-mfmode="([^"]+)"/g)].map(m => m[1]);
  return { ...api, page, click, pressed };
}

// A file job that is ready at once: POST /api/file-jobs, GET its state, GET its results.
function jobApi(report, calls = []) {
  return async (url, init = {}) => {
    calls.push({ url, method: init.method || 'GET', body: init.body ? JSON.parse(init.body) : undefined });
    const json = data => ({ ok: true, status: 200, json: async () => data });
    if (url === '/api/file-jobs') return json({ id: 'job-1' });
    if (url === '/api/file-jobs/job-1') return json({ state: 'ready' });
    if (url === '/api/file-jobs/job-1/results?format=json') return typeof report === 'function' ? report() : json(report);
    return json({});
  };
}

test('every old file-tool name opens the tool it was merged into, on the right list or mode', () => {
  const files = filesPage({ fetch: jobApi({}), invoke: async () => null });
  const screens = { 'mf-inspect': ['file_inspector', 'file_hash', 'file_type', 'file_info'],
    'mf-find': ['find_files', 'file_age_finder', 'empty_file_finder', 'empty_folder_finder', 'symlink_inspector'],
    'mf-compare': ['file_compare', 'folder_compare'], 'mf-zip': ['archive_manager', 'zip_create', 'zip_extract', 'archive_inspector'],
    'mf-rename': ['batch_rename'], 'mf-split': ['file_split_join'] };
  for (const [screen, ids] of Object.entries(screens)) for (const id of ids) assert.equal(files.custom(id), screen, id);
  // Find files opens on the list the old name stood for (1.0.190 viewFor).
  for (const [id, chip] of Object.entries({ file_age_finder: 'old', empty_file_finder: 'empty-files', empty_folder_finder: 'empty-folders', symlink_inspector: 'links', find_files: 'old' })) {
    files.open('file_inspector'); files.open(id);
    assert.equal(files.code.find.chip, chip, id);
  }
  // ZIP & archives opens making or opening.
  for (const [id, mode] of Object.entries({ zip_create: 'make', zip_extract: 'open', archive_inspector: 'open' })) {
    files.open('file_inspector'); files.open(id);
    assert.deepEqual(files.pressed(), [mode], id);
  }
  // Compare opens on two files.
  files.open('file_inspector'); files.open('file_compare');
  assert.deepEqual(files.pressed(), ['files']);
});

test('comparing two folders sends only the two chosen selections, and shows hostile names as text', async () => {
  const report = { counts: { different: 1, 'only-left': 1, 'only-right': 0, equal: 1 }, files: [
    { name: '<img src=x onerror=alert(1)>', status: 'different', left: { size_bytes: 2000, modified_at: '2026-01-02T00:00:00Z' }, right: { size_bytes: 3000, modified_at: '2026-01-03T00:00:00Z' } },
    { name: '=HYPERLINK("x")', status: 'only-left', left: { size_bytes: 1, modified_at: '2026-01-02T00:00:00Z' }, right: null },
    { name: 'same.txt', status: 'equal', left: { size_bytes: 4, modified_at: '2026-01-02T00:00:00Z' }, right: { size_bytes: 4, modified_at: '2026-01-02T00:00:00Z' } },
  ] };
  const calls = [], asked = [], folders = [{ id: 'sel-before', displayNames: ['before'] }, { id: 'sel-after', displayNames: ['after'] }];
  const files = filesPage({ fetch: jobApi(report, calls), invoke: async (command, args) => { asked.push([command, args]); return folders[asked.length - 1]; } });
  files.open('folder_compare');
  files.click('[data-mfmode]', { mfmode: 'folders' });
  files.click('[data-mfpick]', { mfpick: 'side0' });
  await until(() => files.page.view.innerHTML.includes('before'), 'folder A');
  files.click('[data-mfpick]', { mfpick: 'side1' });
  await until(() => files.page.bar.buttons.some(b => b.l === 'Download CSV'), 'the comparison');

  assert.deepEqual(plain(asked), [['file_selection_open', { mode: 'folder', access: 'read' }], ['file_selection_open', { mode: 'folder', access: 'read' }]]);
  const created = calls.filter(c => c.url === '/api/file-jobs');
  assert.equal(created.length, 1);
  assert.equal(created[0].method, 'POST');
  assert.deepEqual(created[0].body, { kind: 'compare-folders', selectionIds: ['sel-before', 'sel-after'], options: {} });

  const html = files.page.view.innerHTML;
  assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;'), 'the name is shown as text');
  assert.ok(!html.includes('<img src=x'), 'and never becomes markup');
  assert.match(html, /<button aria-pressed="true" data-mfchip="different">Different <span class="mf-count" data-count="different">1<\/span>/, 'it opens on what differs');
  assert.ok(!html.includes('same.txt'), 'only the chosen list is shown');
  assert.equal(files.page.bar.status, 'Compared by content (SHA-256)');

  await files.page.bar.buttons[0].fn();
  assert.equal(files.page.saved.length, 1);
  assert.equal(files.page.saved[0].name, 'compare-folders.csv');
  const lines = (await files.page.saved[0].blob.text()).split('\r\n');
  assert.equal(lines[0], 'File,Status,Left size (bytes),Left modified,Right size (bytes),Right modified');
  assert.equal(lines[2], '"\'=HYPERLINK(""x"")",Only left,1,2026-01-02T00:00:00Z,,', 'a name that starts like a formula is neutralised');
  assert.equal(lines.length, 5, 'every row, not only the list on screen');
});

test('a refused file job shows the reason the service gave, and a failure without one a plain line', async () => {
  const refuse = (status, body) => async url => (url === '/api/file-jobs' ? { ok: false, status, json: async () => { if (body === undefined) throw new SyntaxError('no body'); return body; } } : { ok: true, status: 200, json: async () => ({}) });
  const folders = [{ id: 'a', displayNames: ['docs'] }, { id: 'b', displayNames: ['docs/old'] }];
  for (const [status, body, shown] of [
    [422, { detail: 'One folder is inside the other. Choose two <separate> folders.' }, 'One folder is inside the other. Choose two &lt;separate&gt; folders.'],
    [500, undefined, 'The file operation failed. Review the selection and try again.'],
  ]) {
    let n = 0;
    const files = filesPage({ fetch: refuse(status, body), invoke: async () => folders[n++] });
    files.open('folder_compare');
    files.click('[data-mfmode]', { mfmode: 'folders' });
    files.click('[data-mfpick]', { mfpick: 'side0' });
    await until(() => files.page.view.innerHTML.includes('docs'), 'folder A');
    files.click('[data-mfpick]', { mfpick: 'side1' });
    await until(() => files.page.bar.cls === 'bad', 'the refusal');
    assert.equal(files.page.bar.status, shown);
    assert.equal(files.page.bar.buttons.length, 0, 'nothing to download');
    assert.equal(files.busy(), false);
  }
});

test('saved favourites and recents follow a merged file tool to its new id, once', () => {
  const window = {};
  vm.runInNewContext(read('ui/data/records.js'), { window });
  const uuid = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  const stamp = '2026-10-06T12:00:00.000Z';
  const saved = { version: 1, favorites: ['file_hash', 'pdf_merge', 'file_type', 'zip_create', 'zip_extract'], recents: [
    { id: uuid(1), toolId: 'file_age_finder', usedAt: stamp }, { id: uuid(2), toolId: 'pdf_merge', usedAt: stamp }, { id: uuid(3), toolId: 'empty_file_finder', usedAt: stamp }, { id: uuid(4), toolId: 'file_compare', usedAt: stamp },
  ], savedResults: [] };
  const values = new Map([['officekit.records.v1', JSON.stringify(saved)]]);
  const store = window.OfficeKitRecords.create({ getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) }, () => uuid(99), () => stamp);
  const state = plain(store.read().state);
  assert.deepEqual(state.favorites, ['file_inspector', 'pdf_merge', 'archive_manager']);
  assert.deepEqual(state.recents.map(item => item.toolId), ['find_files', 'pdf_merge', 'folder_compare']);
  assert.equal(state.recents[0].id, uuid(1), 'the most recent use of a merged group is kept');
  assert.equal(plain(store.toggleFavorite('file_hash')).favorites.includes('file_inspector'), false, 'starring an old name toggles the merged tool');
});

test('the data converter offers every output the engine writes, except the file’s own format', () => {
  const editors = read('ui/wire/editors.js');
  const page = { DX: { mode: 'Convert', to: 'json' } };
  vm.runInNewContext(`${cut(editors, '  const FROM=[', '  const label=', 'ui/wire/editors.js')}
${cut(editors, '  const extOf=name=>', '  function dataSource(){', 'ui/wire/editors.js')}
${cut(editors, '  const targetFor=src=>', '  async function convertBlob(', 'ui/wire/editors.js')}
this.targets=name=>{ const ext=extOf(name); return TO.map(x=>x[0]).filter(k=>k!==ext); };
this.pick=(name,to)=>{ DX.to=to; return targetFor({ext:extOf(name)}); };
this.sources=FROM.map(x=>x[0]); this.all=TO.map(x=>x[0]);`, page);
  const expected = ['csv', 'tsv', 'xlsx', 'json', 'yaml', 'html', 'sql'];
  assert.deepEqual([...page.all].sort(), [...expected].sort());
  const same = { tab: 'tsv', yml: 'yaml', txt: 'csv' };
  for (const source of ['csv', 'txt', 'tsv', 'tab', 'xlsx', 'xls', 'json', 'yaml', 'yml']) {
    assert.deepEqual([...page.targets(`report.${source}`)].sort(), expected.filter(format => format !== (same[source] || source)).sort(), source);
  }
  // A target left on the file's own format moves to another one before anything is sent.
  assert.notEqual(page.pick('ledger.csv', 'csv'), 'csv');
  assert.notEqual(page.pick('notes.yml', 'yaml'), 'yaml');
  assert.equal(page.pick('ledger.csv', 'sql'), 'sql');
  // The engine reads every source and writes every target the page lists.
  const engine = read('officekit/engines/engine_file_converter.py');
  const write = engine.slice(engine.indexOf('def write_table('), engine.indexOf('def convert_data_file('));
  assert.ok(write.length > 100, 'write_table is where the engine writes a table');
  for (const format of expected) assert.match(write,new RegExp(`target_ext (==|in) [^\\n]*'${format}'`), `the engine writes ${format}`);
  for (const format of page.sources.filter(k => k !== 'auto')) assert.match(engine, new RegExp(`source_ext (==|in) [^\\n]*'${format}'`), `the engine reads ${format}`);
});
