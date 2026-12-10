// The one settings-row component (assets/officekit-settings-row.js): markup and DOM builders for the
// rows every Settings screen uses, with all text escaped and the label wiring in one place.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { FakeDocument } from './helpers/fake-dom.mjs';

const source = fs.readFileSync(new URL('../assets/officekit-settings-row.js', import.meta.url), 'utf8');

function load() {
  const document = new FakeDocument();
  const context = { document };
  context.window = context;
  vm.createContext(context);
  vm.runInContext(source, context);
  return { row: context.OfficeKitSettingsRow, document };
}

const HOSTILE = `<img src=x onerror="alert('x')"> & co`;
const ESCAPED = '&lt;img src=x onerror=&quot;alert(&#39;x&#39;)&quot;&gt; &amp; co';

test('the builder is one frozen object on window', () => {
  const { row } = load();
  assert.ok(Object.isFrozen(row));
  for (const name of ['escape', 'attrs', 'copy', 'row', 'switchRow', 'select', 'selectRow', 'actionButton', 'actionRow', 'segmented', 'subHeading', 'rowElement', 'subHeadingElement']) {
    assert.equal(typeof row[name], 'function', `${name} is exported`);
  }
});

test('escape covers the five HTML-significant characters and stringifies values', () => {
  const { row } = load();
  assert.equal(row.escape(HOSTILE), ESCAPED);
  assert.equal(row.escape(42), '42');
});

test('attrs escapes values, writes true as a bare attribute, skips null, undefined and false, and refuses bad names', () => {
  const { row } = load();
  assert.equal(row.attrs({ id: 'a"b', 'data-x': true, hidden: false, title: null, 'aria-label': undefined }), ' id="a&quot;b" data-x');
  assert.equal(row.attrs(), '');
  // The builder runs in its own realm here, so the error is matched by name.
  assert.throws(() => row.attrs({ 'onclick="x"': 'y' }), { name: 'TypeError' });
  assert.throws(() => row.attrs({ 'a b': 'y' }), { name: 'TypeError' });
});

test('switch row: label wraps copy, key and toggle; the toggle is named by the label; every text is escaped', () => {
  const { row } = load();
  const markup = row.switchRow({ label: HOSTILE, note: HOSTILE, noteClass: 'warn', key: '⌥<Space>', input: { 'data-gs-tool': 'x"y' }, checked: true, disabled: true, after: '<a href="#">Configure</a>' });
  assert.equal(markup, `<div class="ok-gs-row"><label class="ok-gs-tool"><span class="ok-setup-copy"><strong>${ESCAPED}</strong><small class="warn">${ESCAPED}</small></span><span class="ok-setup-key">⌥&lt;Space&gt;</span><input class="toggle" type="checkbox" data-gs-tool="x&quot;y" aria-label="${ESCAPED}" checked disabled></label><a href="#">Configure</a></div>`);
  // No key, not checked: neither appears. An empty note class is kept (the row toggles it to warn).
  assert.equal(row.switchRow({ label: 'Open at login', note: 'Ready', noteClass: '', input: { 'data-gs-tool': 'login' } }),
    '<div class="ok-gs-row"><label class="ok-gs-tool"><span class="ok-setup-copy"><strong>Open at login</strong><small class="">Ready</small></span><input class="toggle" type="checkbox" data-gs-tool="login" aria-label="Open at login"></label></div>');
});

test('select row: the copy is the select\'s label (for/id) and its note describes it (aria-describedby)', () => {
  const { row } = load();
  const markup = row.selectRow({ id: 'keep-for', label: 'Keep <for>', note: 'Older ones & more', noteId: 'keep-for-note', options: [[7, '7 days'], [30, '30 <days>']], value: 30 });
  assert.equal(markup, '<div class="ok-gs-row"><label for="keep-for" class="ok-setup-copy"><strong>Keep &lt;for&gt;</strong><small id="keep-for-note">Older ones &amp; more</small></label><select class="select select-sm ok-gs-select" id="keep-for" aria-describedby="keep-for-note"><option value="7">7 days</option><option value="30" selected>30 &lt;days&gt;</option></select></div>');
  // Without a note there is no small and no aria-describedby.
  const plain = row.selectRow({ id: 'scope', label: 'Scope', options: [['home', 'Home']], value: 'other' });
  assert.doesNotMatch(plain, /<small|aria-describedby|selected/);
});

test('action row: a row action button (btn-sm ok-row-action, type=button) after the copy, never a counted button', () => {
  const { row } = load();
  const markup = row.actionRow({ label: 'Custom key combination', note: 'Use a modifier', button: { text: 'Record <shortcut>', attrs: { id: 'record', 'data-gs-allow': 'mic' } }, before: '<span class="ok-setup-chip">On</span>', rowAttrs: { 'data-gs-permission': 'microphone' } });
  assert.equal(markup, '<div class="ok-gs-row" data-gs-permission="microphone"><span class="ok-setup-copy"><strong>Custom key combination</strong><small>Use a modifier</small></span><span class="ok-setup-chip">On</span><button type="button" class="btn btn-sm ok-row-action" id="record" data-gs-allow="mic">Record &lt;shortcut&gt;</button></div>');
  assert.equal(row.actionRow({ label: 'No action' }), '<div class="ok-gs-row"><span class="ok-setup-copy"><strong>No action</strong></span></div>');
});

test('segmented control is a group named by the row label (aria-labelledby) and its buttons are segments', () => {
  const { row } = load();
  const group = row.segmented({ labelledBy: 'theme-label', buttons: [{ text: 'Light', attrs: { 'data-gs-theme': 'light', 'aria-pressed': 'false' } }, { text: 'D<ark>', attrs: { 'aria-pressed': 'true' } }] });
  assert.equal(group, '<div class="ok-segmented" role="group" aria-labelledby="theme-label"><button type="button" class="ok-segment" data-gs-theme="light" aria-pressed="false">Light</button><button type="button" class="ok-segment" aria-pressed="true">D&lt;ark&gt;</button></div>');
  const markup = row.row({ copy: row.copy({ label: 'Theme', labelId: 'theme-label', note: 'Also in the ? menu' }), controls: group, rowAttrs: { 'data-gs-row': 'theme' } });
  assert.match(markup, /^<div class="ok-gs-row" data-gs-row="theme"><span class="ok-setup-copy"><strong id="theme-label">Theme<\/strong><small>Also in the \? menu<\/small><\/span><div class="ok-segmented"/);
});

test('sub-heading escapes its text and allows only div or h3', () => {
  const { row } = load();
  assert.equal(row.subHeading('Startup & <login>'), '<div class="ok-gs-sub">Startup &amp; &lt;login&gt;</div>');
  assert.equal(row.subHeading('Scope', { tag: 'h3' }), '<h3 class="ok-gs-sub">Scope</h3>');
  assert.throws(() => row.subHeading('x', { tag: 'script' }), { name: 'TypeError' });
  assert.throws(() => row.copy({ label: 'x', tag: 'img' }), { name: 'TypeError' });
});

test('rowElement builds the same row as DOM nodes: label for the control, text only through textContent', () => {
  const { row, document } = load();
  const control = document.createElement('select');
  const element = row.rowElement({ id: 'storage-scope-row', labelFor: 'storage-scope', label: HOSTILE, note: 'Note', control });
  assert.equal(element.localName, 'div');
  assert.equal(element.className, 'ok-gs-row');
  assert.equal(element.id, 'storage-scope-row');
  const [copy, select] = element.children;
  assert.equal(copy.localName, 'label');
  assert.equal(copy.className, 'ok-setup-copy');
  assert.equal(copy.htmlFor, 'storage-scope');
  assert.equal(copy.children[0].localName, 'strong');
  assert.equal(copy.children[0].textContent, HOSTILE, 'text is set as text, never parsed');
  assert.equal(copy.children[1].textContent, 'Note');
  assert.equal(select, control);
  // A row without a note has no small; a div copy has no htmlFor.
  const bare = row.rowElement({ copyTag: 'div', label: 'Folders to skip', control: [document.createElement('button')] });
  assert.equal(bare.children[0].localName, 'div');
  assert.equal(bare.children[0].htmlFor, undefined);
  assert.equal(bare.children[0].children.length, 1);
  assert.equal(row.subHeadingElement('Automatic checks').localName, 'h3');
  assert.equal(row.subHeadingElement('Automatic checks').className, 'ok-gs-sub');
});

test('the builder writes no innerHTML and has no other side effects than window.OfficeKitSettingsRow', () => {
  assert.doesNotMatch(source, /innerHTML|insertAdjacentHTML|document\.write/);
  assert.match(source, /global\.OfficeKitSettingsRow = Object\.freeze\(/);
});
