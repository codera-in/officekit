import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import * as catalog from '../ui/look/catalog.mjs';
import { PICS } from '../ui/look/pics.mjs';

// "What do you want to do?" for files that were opened, dropped or picked (ui/proto/core.js CATALOGUE and unmet,
// ui/look/look.js intakeRender, ui/wire/intake.js openPick). These are the cases of the old page's intake tests
// (legacy/tests/file-intake-search.mjs, on assets/file-intake-capabilities.js) run against the new window's own code:
// the real sources are cut out by their first and last lines and run on a page that only keeps the HTML they write.
const read = file => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
function cut(source, from, to, file) {
  const a = source.indexOf(`\n${from}`), b = a < 0 ? -1 : source.indexOf(`\n${to}`, a + 1);
  assert.ok(a >= 0 && b > a, `${file}: “${from}” … “${to}” moved; update tests/app-intake-parity.test.mjs`);
  return source.slice(a + 1, b);
}
const core = read('ui/proto/core.js'), look = read('ui/look/look.js'), wire = read('ui/wire/intake.js');

function intakePage() {
  const view = { innerHTML: '' }, clicked = [];
  const tiles = () => [...view.innerHTML.matchAll(/<button class="tl ok-itile[^"]*" role="radio" aria-checked="false" data-ok-pick="([^"]+)" data-g="([^"]*)" (?:aria-disabled="true" title="([^"]*)")?>/g)]
    .map(([, id, group, why]) => ({ id, group, why: why === undefined ? '' : why.replace(/&amp;/g, '&') }));
  const page = {
    TOOLS: JSON.parse(read('ui/tools.json')), OfficeKitLook: { ...catalog, PICS }, st: { view: 'intake', intake: null, iq: '' }, hist: [],
    ico: () => '', nlArt: () => '', nlPic: id => id, nlLock: () => '', intakeStage() {},
    $: selector => {
      if (selector === '#v-intake') return view;
      const pick = /^#v-intake \[data-ok-pick="([^"]+)"\]$/.exec(selector);
      if (!pick) return null;
      const tile = tiles().find(t => t.id === pick[1]);
      return tile ? { getAttribute: name => (name === 'aria-disabled' && tile.why ? 'true' : null), click: () => clicked.push(tile.id) } : null;
    },
  };
  vm.createContext(page);
  vm.runInContext([
    cut(core, 'const esc=', 'const sleep=', 'ui/proto/core.js'),
    cut(core, 'const {LIST,FOLD,GROUP,CALLED,SAME,PAGES,TASKS,PICS}=OfficeKitLook;', 'const FA=', 'ui/proto/core.js'),
    cut(core, 'const BYID=', '/* A tool is in a group', 'ui/proto/core.js'),
    cut(core, 'const CATALOGUE=[', 'function intake(set){', 'ui/proto/core.js'),
    cut(core, 'const norm=', 'const toks=', 'ui/proto/core.js'),
    cut(look, 'const IT=', "document.addEventListener('toggle'", 'ui/look/look.js'),
    cut(wire, '  function openPick(set,at){', '  function present(set){', 'ui/wire/intake.js'),
  ].join('\n'), page);
  // The tiles the page shows for these files and this search, in the order shown.
  const show = (files, query = '') => {
    vm.runInContext('st', page).intake = { origin: 'Opened from Finder', files: files.map(f => (typeof f === 'string' ? { name: f, bytes: 1000, meta: '', on: true } : { meta: '', on: true, ...f })) };
    vm.runInContext('st', page).iq = query;
    vm.runInContext('intakeRender()', page);
    return tiles();
  };
  // What ui/wire/intake.js does with a tool picked in the launcher for the Finder selection: the id it opened, or null.
  const requested = (files, id) => {
    show(files); clicked.length = 0;
    page.asked = { set: { tool: id }, at: `[data-ok-pick="${id}"]` };
    vm.runInContext('openPick(asked.set,asked.at)', page);
    return clicked[0] ?? null;
  };
  return { show, requested, html: () => view.innerHTML, catalogue: () => JSON.parse(JSON.stringify(vm.runInContext('CATALOGUE', page))) };
}
const ids = (page, names, query) => page.show(names, query).map(tile => tile.id);

test('searching "remove" on a PDF lists removing the password', () => {
  const found = ids(intakePage(), ['statement.pdf'], 'remove');
  assert.ok(found.includes('pdf_unlock'), 'Unlock PDF is how a PDF password is removed');
  assert.ok(found.includes('pdf_delete_pages') && found.includes('pdf_metadata_strip'), 'the existing matches stay');
  assert.ok(!found.includes('pdf_protect'), 'adding a password is not a "remove" action');
});

test('password and decrypt find Unlock PDF, case and spacing do not matter', () => {
  const page = intakePage();
  for (const query of ['password', 'remove password', '  Decrypt ', 'unprotect']) {
    assert.ok(ids(page, ['a.pdf'], query).includes('pdf_unlock'), query);
  }
  assert.ok(ids(page, ['a.pdf'], 'add password').includes('pdf_protect'));
});

test('selected PDFs and documents are offered the PDF tools that take them, and images are not', () => {
  const page = intakePage();
  const forPdf = ids(page, ['a.pdf'], '');
  for (const id of ['pdf_n_up', 'pdf_booklet', 'pdf_crop_margins', 'pdf_header_footer', 'pdf_bates', 'pdf_compare', 'pdf_interleave']) {
    assert.ok(forPdf.includes(id), id);
  }
  assert.ok(ids(page, ['old.pdf', 'new.pdf'], 'compare').includes('pdf_compare'));
  assert.ok(ids(page, ['a.pdf'], 'booklet').includes('pdf_booklet'));
  for (const name of ['notes.md', 'readme.markdown', 'page.html', 'plain.txt']) {
    assert.ok(ids(page, [name], '').includes('pdf_from_documents'), name);
  }
  assert.ok(!forPdf.includes('pdf_from_documents'), 'a PDF is not a document source');
  assert.ok(!ids(page, ['photo.png'], '').some(id => id.startsWith('pdf_') && id !== 'pdf_from_documents'), 'images do not offer PDF page tools');
});

test('each group has one heading and each tool one tile, with or without the most-used row', () => {
  const page = intakePage();
  for (const [names, query] of [[['a.pdf'], ''], [['a.pdf', 'b.pdf'], ''], [['a.pdf'], 'pdf']]) {
    const shown = ids(page, names, query);
    assert.equal(new Set(shown).size, shown.length, `a tool is listed twice: ${shown.join(' ')}`);
    const headings = [...page.html().matchAll(/<div class="gh">([^<]*)<\/div>/g)].map(m => m[1]);
    assert.ok(headings.length > 0);
    assert.equal(new Set(headings).size, headings.length, headings.join(' | '));
  }
});

test('an empty search lists every compatible tool; no ticked file or no match lists none', () => {
  const page = intakePage();
  assert.equal(ids(page, ['a.pdf'], '').length, ids(page, ['a.pdf'], '   ').length);
  assert.ok(ids(page, ['a.pdf'], '').length > 10);
  assert.deepEqual(ids(page, [], 'remove'), []);
  assert.deepEqual(ids(page, [{ name: 'a.pdf', bytes: 1000, on: false }], ''), [], 'an unticked file offers nothing');
  assert.deepEqual(ids(page, ['a.pdf'], 'no-such-tool-xyz'), []);
  assert.match(page.html(), /No supported tools match this search\./);
});

test('a tool that cannot take the ticked files is shown switched off, and says why', () => {
  const page = intakePage();
  const why = (files, id) => page.show(files).find(tile => tile.id === id)?.why;
  assert.equal(why(['a.pdf', 'b.pdf'], 'pdf_merge'), '');
  assert.equal(why(['a.pdf'], 'pdf_merge'), 'Needs 2 compatible files');
  assert.equal(why(['a.pdf', 'b.pdf'], 'pdf_compress'), 'Choose at most 1 file');
  assert.equal(why([{ name: 'big.pdf', bytes: 65 * 1024 * 1024 }], 'pdf_compress'), 'A file exceeds this tool’s 64 MB limit');
  assert.equal(why([{ name: 'a.pdf', bytes: 40 * 1024 * 1024 }, { name: 'b.pdf', bytes: 40 * 1024 * 1024 }], 'pdf_merge'), 'Selected files exceed this tool’s 64 MB total limit');
  // The file utilities read the files where they are: no upload, so no upload limit.
  assert.equal(why([{ name: 'big.pdf', bytes: 65 * 1024 * 1024 }], 'zip_create'), '');
});

test('a tool chosen in the launcher for the Finder selection opens only while it still takes the files', () => {
  const page = intakePage();
  const pdfs = [{ name: 'invoice.pdf', bytes: 1000 }, { name: 'scan.pdf', bytes: 1000 }];
  assert.equal(page.requested(pdfs, 'pdf_merge'), 'pdf_merge');
  assert.equal(page.requested(pdfs, 'zip_create'), 'zip_create', 'the File utilities take any file');
  assert.equal(page.requested(pdfs, 'pdf_compress'), null, 'Compress takes one file: the usual choice shows');
  assert.equal(page.requested([pdfs[0]], 'pdf_merge'), null, 'Merge needs two');
  assert.equal(page.requested(pdfs, 'data_converter'), null, 'a tool for other types never opens');
  assert.equal(page.requested(pdfs, 'no_such_tool'), null);
  assert.equal(page.requested([{ name: 'big.pdf', bytes: 65 * 1024 * 1024 }], 'pdf_compress'), null, 'the 64 MB upload limit holds');
});

test('the window offers the tools, file types and counts of the catalogue the launcher reads', () => {
  const source = read('assets/file-intake-catalogue.js');
  const { groups } = JSON.parse(source.slice(source.indexOf('/* catalogue-json-start */') + 26, source.indexOf('/* catalogue-json-end */')));
  const shared = groups.map(g => ({ group: g.group, min: g.min, max: g.max, extensions: g.extensions, tools: g.tools.map(([id]) => id), upload: g.adapter === 'upload', lead: g.lead === true }));
  // Audio and video rows come from this Mac's media operations (ui/wire/media.js); the two speech tools are the redesign's.
  const mine = intakePage().catalogue().filter(([group]) => !['Audio / Video operations', 'Speech'].includes(group))
    .map(([group, min, max, extensions, tools, mode]) => ({ group, min, max, extensions, tools: tools.map(([id]) => id), upload: mode !== 'native', lead: mode === 'lead' }));
  assert.deepEqual(mine, shared);
});
