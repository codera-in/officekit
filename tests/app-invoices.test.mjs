import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { invoiceCodeSource, invoiceCssSource } from '../scripts/build-app-ui.mjs';

// Invoices (plan 2026-12-20-redesign-phase-d6b-invoices, D6b-1): 1.0.190's invoice workbench runs whole in the bundle;
// the build stops by name when it moves or answers differently. ui/data/invoices.js (D6b-2): the entry presets and the
// deps the workbench is created with.
const source = fs.readFileSync(new URL('../assets/officekit-slice-invoices.js', import.meta.url), 'utf8');
const named = /build-app-ui: the 1\.0\.190 invoice workbench in assets\/officekit-slice-invoices\.js could not be used/;
const change = (a, b) => { assert.ok(source.includes(a), a); return source.replace(a, b); };

test('the 1.0.190 invoice workbench is used whole', () => {
  assert.equal(invoiceCodeSource(source), source);
});

test('the build stops by name when the workbench moves or answers differently', () => {
  assert.throws(() => invoiceCodeSource(change("invoice_proforma: { tab: 'invoices', sliceView: 'documents', preset: { newKind: 'proforma' } }", "invoice_proforma: { tab: 'invoices', sliceView: 'documents' }")), named);
  assert.throws(() => invoiceCodeSource(change("if (currency.grouping === 'indian' && whole.length > 3)", "if (false)")), named);
  assert.throws(() => invoiceCodeSource(change("if (record.status === 'Partially paid') return 'Part paid';", '')), named);
  assert.throws(() => invoiceCodeSource(change("'Partially paid': 'part'", "'Partially paid': 'sent'")), named);
  assert.throws(() => invoiceCodeSource(change('window.OfficeKitInvoices = Object.freeze({ create,', 'window.OfficeKitInvoiceBench = Object.freeze({ create,')), named);
  assert.throws(() => invoiceCodeSource('function ('), named);
});

// ui/data/invoices.js runs in a page scope: load it with a window and read what it exports.
function dataModule() {
  const window = {};
  vm.runInNewContext(fs.readFileSync(new URL('../ui/data/invoices.js', import.meta.url), 'utf8'), { window });
  const data = window.OfficeKitInvoiceData;
  // Answers cross from the vm's realm: compare them as plain JSON.
  return { ...data, presetFor: (...a) => { const r = data.presetFor(...a); return r && JSON.parse(JSON.stringify(r)); } };
}
dataModule.raw = (...a) => { const window = {}; vm.runInNewContext(fs.readFileSync(new URL('../ui/data/invoices.js', import.meta.url), 'utf8'), { window }); return window.OfficeKitInvoiceData.presetFor(...a); };
const DESTINATIONS = (() => {
  const window = { addEventListener() {}, OfficeKitExtensions: { register(d) { window.destinations = d.destinations; } } };
  vm.runInNewContext(source, { window });
  return window.destinations;
})();

test('each Invoices entry opens with 1.0.190’s launcher preset', () => {
  const data = dataModule();
  assert.equal(data.presetFor('invoice_manager', DESTINATIONS), null);
  assert.deepEqual(data.presetFor('invoice_proforma', DESTINATIONS), { newKind: 'proforma' });
  assert.deepEqual(data.presetFor('invoice_receipt', DESTINATIONS), { newKind: 'receipt' });
  assert.deepEqual(data.presetFor('invoice_credit_note', DESTINATIONS), { newKind: 'credit_note' });
  assert.deepEqual(data.presetFor('invoice_purchase_order', DESTINATIONS), { newKind: 'purchase_order' });
  assert.deepEqual(data.presetFor('invoice_packing_slip', DESTINATIONS), { newKind: 'packing_slip' });
  assert.deepEqual(data.presetFor('invoice_expense_report', DESTINATIONS), { newKind: 'expense_report' });
  assert.deepEqual(data.presetFor('invoice_amount_in_words', DESTINATIONS), { setting: 'amount_in_words' });
  assert.equal(data.presetFor('pdf_merge', DESTINATIONS), null);
  assert.equal(data.presetFor('invoice_proforma', null), null);
  // A preset is a copy: the workbench may not change 1.0.190's table.
  dataModule.raw('invoice_proforma', DESTINATIONS).newKind = 'x';
  assert.equal(DESTINATIONS.invoice_proforma.preset.newKind, 'proforma');
});

test('the workbench deps reach the local API, the shell and the save hook', async () => {
  const data = dataModule();
  const fetched = [], saved = [], invoked = [];
  const deps = data.deps({
    document: { tag: 'doc' }, fetch: async (url, options) => { fetched.push([url, options.method]); return 'ok'; }, apiUrl: p => `http://127.0.0.1:1${p}`,
    invoke: async (command, args) => { invoked.push([command, args]); return { id: 'sel' }; }, save: async (blob, name) => { saved.push(name); return { state: 'saved' }; },
    storage: { getItem() { return null; } }, today: () => '2026-12-20', uuid: () => 'u1', goToTools: () => 'tools', openEmail: () => {},
  });
  assert.equal(deps.document.tag, 'doc');
  assert.equal(await deps.fetch(deps.apiUrl('/api/invoice-libraries'), { method: 'GET' }), 'ok');
  assert.deepEqual(fetched, [['http://127.0.0.1:1/api/invoice-libraries', 'GET']]);
  assert.deepEqual(await deps.invoke('file_selection_open', { mode: 'folder' }), { id: 'sel' });
  await deps.download({ size: 1 }, 'INV-001.pdf');
  assert.deepEqual(saved, ['INV-001.pdf']);
  assert.equal(deps.now(), '2026-12-20');
  assert.equal(deps.uuid(), 'u1');
  assert.equal(typeof deps.clock(), 'number');
  for (const key of ['objectUrl', 'revokeUrl', 'setTimer', 'clearTimer', 'goToTools', 'openEmail']) assert.equal(typeof deps[key], 'function', key);
  // Outside the desktop app, folder access is refused with 1.0.190's message.
  const plain = data.deps({ invoke: null });
  await assert.rejects(plain.invoke('file_selection_open', {}), /Folder access requires the OfficeKit desktop app\./);
  // A save the user cancels is not an error.
  const cancelled = data.deps({ save: async () => ({ state: 'cancelled' }) });
  assert.deepEqual(await cancelled.download({}, 'x.pdf'), { state: 'cancelled' });
});

// The 1.0.190 stylesheet had two page-wide rules (.mono and [aria-invalid]); in the one-page app they would reach every
// tool (the PDF password field, the activation email, every .mono cell), so the build scopes every rule to .ok-invoices.
test('the invoice stylesheet reaches only the Invoices page', () => {
  const css = fs.readFileSync(new URL('../assets/officekit-slice-invoices.css', import.meta.url), 'utf8');
  const out = invoiceCssSource(css).replace(/\/\*[\s\S]*?\*\//g, '');
  const topLevel = list => { const parts = ['']; let d = 0; for (const c of list) { d += c === '(' ? 1 : c === ')' ? -1 : 0; if (c === ',' && !d) parts.push(''); else parts[parts.length - 1] += c; } return parts.map(x => x.trim()); };
  const selectors = [];
  let buf = '';
  for (const ch of out) { if (ch === '{') { if (!/^\s*@/.test(buf)) selectors.push(...topLevel(buf)); buf = ''; } else if (ch === '}') buf = ''; else buf += ch; }
  const loose = selectors.filter(s => s && !/\.ok-invoices?\b|\.ok-inv-|\.ok-invoice-/.test(s));
  assert.deepEqual(loose, []);
  assert.match(out, /\.ok-invoices \.mono\{font-variant-numeric:tabular-nums\}/);
  assert.match(out, /\.ok-invoices \[aria-invalid="true"\]\{border-color:var\(--ok-error\)!important\}/);
  assert.throws(() => invoiceCssSource(css.replace('.mono{', '.mono2{')), /build-app-ui: the 1\.0\.190 invoice stylesheet/);
});
