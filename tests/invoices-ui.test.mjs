import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const file = new URL('../assets/officekit-slice-invoices.js', import.meta.url);
const source = fs.readFileSync(file, 'utf8');

// ---- A small DOM: enough for the slice, which only builds nodes and listens to events. ----
class Element {
  constructor(tag, doc) { this.tagName = tag.toUpperCase(); this.doc = doc; this.children = []; this.listeners = {}; this.attributes = {}; this.dataset = {}; this.style = {}; this.value = ''; this.className = ''; this.disabled = false; this.hidden = false; this.open = false; this._text = ''; }
  set id(value) { this._id = value; this.doc.ids.set(value, this); }
  get id() { return this._id; }
  set textContent(value) { this._text = String(value); this.children = []; }
  get textContent() { return this._text + this.children.map(child => child.textContent).join(''); }
  append(...children) { for (const child of children) { child.parent = this; this.children.push(child); } }
  replaceChildren(...children) { this.children = []; this._text = ''; this.append(...children); }
  setAttribute(key, value) { this.attributes[key] = String(value); }
  removeAttribute(key) { delete this.attributes[key]; }
  addEventListener(type, listener) { (this.listeners[type] ||= []).push(listener); }
  async fire(type, extra = {}) { const event = { target: this, key: '', preventDefault() { event.prevented = true; }, ...extra }; const results = []; for (const listener of this.listeners[type] || []) results.push(listener(event)); await Promise.all(results); await settle(); return event; }
  focus() { this.doc.activeElement = this; }
  showModal() { this.open = true; }
  contains(node) { return descendants(this).includes(node); }
  remove() { if (this.parent) this.parent.children = this.parent.children.filter(child => child !== this); }
}
const descendants = node => [node, ...node.children.flatMap(descendants)];
const plain = value => JSON.parse(JSON.stringify(value));
const settle = async () => { for (let index = 0; index < 20; index += 1) await new Promise(resolve => setImmediate(resolve)); };

// ---- An in-memory invoice API with the same shapes as officekit/invoices/routes.py. ----
function fakeApi() {
  const library = { id: 'lib', library_id: 'lib', label: 'Invoices', status: 'ready', revision: 0 };
  const db = { bindings: [], businesses: [], clients: [], items: [], documents: [], schedules: [], payments: {}, history: [{ revision: 1, changed_at: '2026-12-01T09:30:00Z', summary: 'Invoice issued', action: 'invoice_issued' }, { revision: 2, changed_at: '2026-12-02T10:00:00Z', summary: '', action: 'client_saved' }, { revision: 3, changed_at: '2026-12-03T11:00:00Z', summary: '', action: '' }] };
  const requests = []; const failures = []; let sequence = 0;
  const money = cents => (cents / 100).toFixed(2);
  const cents = value => Math.round(Number(value) * 100);
  const blob = type => ({ type, size: 10 });
  const respond = (body, status = 200) => ({ ok: status < 400, status, json: async () => { if (body === 'not json') throw new SyntaxError('Unexpected token'); return body; }, blob: async () => body });
  const bump = () => { library.revision += 1; return library.revision; };
  function documentRecord(body, previous = {}) {
    const business = db.businesses.find(item => item.id === body.business_id);
    const currency = business.currencies.find(item => item.id === body.currency_id) || business.currencies[0];
    const lines = body.lines.map(line => cents(line.quantity) * Number(line.rate));
    const subtotal = lines.reduce((sum, value) => sum + value, 0);
    const tax = business.tax_profiles.find(item => item.id === (body.tax_profile_id || business.default_tax_profile_id));
    const taxes = tax.rows.map(row => ({ label: row.label, rate: row.rate, amount: money(Math.round(subtotal * Number(row.rate) / 100)) }));
    const discount = body.discount.kind === 'fixed' ? cents(body.discount.value) : body.discount.kind === 'percent' ? Math.round(subtotal * Number(body.discount.value) / 100) : 0;
    const total = subtotal - discount + taxes.reduce((sum, row) => sum + cents(row.amount), 0);
    const totals = { subtotal: money(subtotal), discount: money(discount), taxes, total: money(total), lines: lines.map(value => ({ total: money(value) })) };
    if (body.kind === 'expense_report') totals.categories = body.lines.map((line, index) => ({ category: line.category || 'Uncategorised', total: totals.lines[index].total }));
    return { state: 'draft', status: 'Draft', number: 'DRAFT', paid: '0.00', credited: '0.00', archive_status: 'ready', source_number: '', source_payment_id: null, ...previous, business_id: body.business_id, kind: body.kind, draft: body, business, client: db.clients.find(item => item.id === body.client_id), currency, tax_profile: tax, template: business.templates[0], totals, balance: money(total - cents(previous.paid || '0')), updated_at: '2026-12-04T09:00:00Z' };
  }
  async function fetch(path, options) {
    const body = options.body ? JSON.parse(options.body) : null;
    requests.push({ path, method: options.method, body });
    const failure = failures.findIndex(item => item.method === options.method && item.match.test(path));
    if (failure >= 0) { const [item] = failures.splice(failure, 1); if (item.gate) { requests.pop(); return item.gate.then(() => fetch(path, options)); } return item.response; }
    const url = new URL(path, 'http://local'); const parts = url.pathname.split('/').filter(Boolean).slice(2);
    if (options.method !== 'GET' && body && 'expected_revision' in body && body.expected_revision !== library.revision) return respond({ error: { message: 'The folder changed.', details: [] } }, 409);
    const clean = body ? Object.fromEntries(Object.entries(body).filter(([key]) => key !== 'expected_revision')) : null;
    if (url.pathname === '/api/invoice-libraries') { if (options.method === 'POST') { db.bindings = [{ id: library.id, label: library.label }]; return respond({ ...library }); } return respond({ items: db.bindings }); }
    if (url.pathname === '/api/invoice-restorations') return respond({ ...library });
    const [, resource, id, action] = parts;
    if (!resource) return respond({ ...library });
    if (resource === 'reloads') return respond({ ...library });
    if (resource === 'history') return respond({ items: db.history, next_cursor: null });
    if (resource === 'reports') return respond({ invoiced: '442.50', received: '100.00', outstanding: '342.50', overdue: '0.00', currency: db.businesses[0].currencies[0], clients: [{ client_id: db.clients[0]?.id, name: 'Fabrikam', invoiced: '442.50', received: '100.00', outstanding: '342.50' }] });
    if (resource === 'reports.csv') return respond(blob('text/csv'));
    if (resource === 'backups') return respond(blob('application/zip'));
    if (resource === 'document-previews') return respond(blob('application/pdf'));
    if (resource === 'recurring-draft-batches') return respond({ created_document_ids: [], approval_required: [], library_revision: bump() });
    if (resource === 'assets') return options.method === 'GET' ? respond(blob('image/png')) : respond({ id: `asset-${++sequence}`, library_revision: bump() });
    if (resource === 'document-conversions') {
      const source = db.documents.find(item => item.id === clean.source_document_id);
      if (clean.kind === 'receipt') {
        const payment = db.payments[source.id].find(item => item.id === clean.payment_id);
        const receipt = { ...documentRecord({ ...source.draft, kind: 'receipt', due_date: null, paid_on: payment.date, lines: [{ ...source.draft.lines[0], quantity: '1', rate: payment.amount }] }), id: `doc-${++sequence}`, state: 'issued', status: 'Paid', number: 'REC-001', source_payment_id: payment.id, source_number: source.number };
        db.documents.unshift(receipt); return respond({ documents: [receipt], library_revision: bump() });
      }
      const kind = { proforma: 'proforma', packing_slip: 'packing_slip' }[clean.kind] || 'invoice';
      const created = { ...documentRecord({ ...source.draft, kind, due_date: kind === 'invoice' ? '2026-12-18' : null, valid_until: kind === 'proforma' ? '2026-12-30' : null }), id: `doc-${++sequence}`, source_number: source.number };
      db.documents.unshift(created); return respond({ documents: [created], library_revision: bump() });
    }
    if (resource === 'documents' && action) {
      const record = db.documents.find(item => item.id === id);
      if (action === 'pdf') return respond(blob('application/pdf'));
      if (action === 'archives') { record.archive_status = 'ready'; return respond({ ...record, library_revision: bump() }); }
      if (action === 'payments' && options.method === 'GET') return respond({ items: db.payments[id] || [], next_cursor: null });
      if (action === 'transitions') {
        const states = { issue: ['issued', record.kind === 'invoice' ? 'Issued' : 'Issued'], void: ['void', 'Void'], accept: ['accepted', 'Accepted'], decline: ['declined', 'Declined'] };
        [record.state, record.status] = states[clean.action];
        if (clean.action === 'issue') record.number = `${{ invoice: 'INV', quote: 'QUO', proforma: 'PRO', receipt: 'REC', credit_note: 'CN', purchase_order: 'PO', packing_slip: 'PS', expense_report: 'EXP' }[record.kind]}-001`;
        // A credit note reduces its invoice's balance once issued and gives it back when voided.
        const source = record.kind === 'credit_note' && db.documents.find(item => item.id === record.draft.source_document_id);
        if (source && clean.action !== 'accept') {
          const sign = clean.action === 'issue' ? 1 : -1;
          source.credited = money(cents(source.credited) + sign * cents(record.totals.total)); source.balance = money(cents(source.balance) - sign * cents(record.totals.total));
          record.source_number = source.number;
        }
        return respond({ ...record, library_revision: bump() });
      }
      if (action === 'payments') {
        const list = db.payments[id] ||= [];
        list.push({ id: `pay-${++sequence}`, amount: clean.amount, date: clean.date, method: clean.method, reference: clean.reference });
        record.paid = money(cents(record.paid) + cents(clean.amount)); record.balance = money(cents(record.totals.total) - cents(record.paid));
        record.status = cents(record.balance) === 0 ? 'Paid' : 'Partially paid';
        return respond({ document: { ...record }, payments: list, library_revision: bump() });
      }
      if (action === 'payment-corrections') {
        const list = db.payments[id]; const original = list.find(item => item.id === clean.payment_id);
        list.push({ id: `pay-${++sequence}`, amount: `-${original.amount}`, date: '2026-12-04', reversal_of: original.id, reason: clean.reason });
        record.paid = money(cents(record.paid) - cents(original.amount)); record.balance = money(cents(record.totals.total) - cents(record.paid)); record.status = 'Issued';
        return respond({ document: { ...record }, payments: list, library_revision: bump() });
      }
    }
    const table = db[resource];
    if (options.method === 'GET') {
      if (id) return respond({ ...table.find(item => item.id === id) });
      const business = url.searchParams.get('business_id');
      return respond({ items: business ? table.filter(item => item.business_id === business) : table, next_cursor: null });
    }
    const revision = bump();
    const saved = resource === 'documents'
      ? { ...documentRecord(clean, table.find(item => item.id === id)), id: id || `doc-${++sequence}`, library_revision: revision }
      : { ...clean, id: id || `${resource.slice(0, -1)}-${++sequence}`, library_revision: revision };
    db[resource] = [saved, ...table.filter(item => item.id !== saved.id)];
    return respond(saved, id ? 200 : 201);
  }
  return {
    library, db, requests, fetch, respond,
    fail: (method, match, status, body = {}) => failures.push({ method, match, response: respond(body, status) }),
    // Holds the next matching request until release() is called.
    hold: (method, match) => { let release; const gate = new Promise(resolve => { release = resolve; }); failures.push({ method, match, gate }); return release; },
  };
}

function harness({ today = '2026-12-04', storage: customStorage } = {}) {
  const doc = { ids: new Map(), activeElement: null, listeners: {}, createElement(tag) { return new Element(tag, this); }, getElementById(id) { return this.ids.get(id); },
    addEventListener(type, listener) { (this.listeners[type] ||= []).push(listener); },
    async fire(type, extra = {}) { const event = { key: '', preventDefault() { event.prevented = true; }, stopPropagation() {}, ...extra }; for (const listener of this.listeners[type] || []) listener(event); await settle(); return event; } };
  const main = doc.createElement('main'); main.id = 'app-main';
  const saved = new Map();
  const storage = customStorage || { setItem: (key, value) => saved.set(key, String(value)), getItem: key => (saved.has(key) ? saved.get(key) : null), removeItem: key => saved.delete(key) };
  const api = fakeApi();
  let sequence = 0; const uuid = () => `id-${++sequence}`;
  const timers = new Map(); let timerId = 0;
  const downloads = []; const emails = []; const revoked = []; const invoked = []; let urls = 0; let toolsOpened = 0;
  let selection = { id: 'folder-selection', displayNames: ['Invoices'] }; let reconnectError = null; let now = Date.UTC(2026, 11, 4, 9);
  const invoke = async (command, args) => {
    invoked.push({ command, args });
    if (command === 'file_selection_open') return selection;
    if (reconnectError) throw reconnectError;
    return { ...api.library };
  };
  const context = { window: { OfficeKitExtensions: { register: value => { context.registration = value; } } } };
  vm.runInNewContext(source, context, { filename: file.pathname });
  const module = context.window.OfficeKitInvoices;
  const wb = module.create({ document: doc, fetch: api.fetch, invoke, uuid, storage, now: () => today, clock: () => now, download: async (blob, name) => { downloads.push({ blob, name }); }, objectUrl: () => `blob:${++urls}`, revokeUrl: url => revoked.push(url), openEmail: url => emails.push(url), apiUrl: path => path, setTimer: callback => { timerId += 1; timers.set(timerId, callback); return timerId; }, clearTimer: id => timers.delete(id), goToTools: () => { toolsOpened += 1; } });
  const all = () => descendants(wb.screen);
  const named = node => node.attributes['aria-label'] || node.textContent;
  const control = (label, tag = 'BUTTON') => { const found = all().find(node => node.tagName === tag && named(node) === label); assert.ok(found, `${tag} ${label}`); return found; };
  const has = (label, tag = 'BUTTON') => all().some(node => node.tagName === tag && named(node) === label);
  const fieldOf = label => { const found = [...wb.fields.values()].find(item => item.label === label); assert.ok(found, `field ${label}`); return found.input; };
  const h = {
    module, wb, api, doc, saved, storage, downloads, emails, revoked, invoked, timers, registration: context.registration,
    get toolsOpened() { return toolsOpened; },
    text: () => wb.screen.textContent,
    all, control, has,
    // Counted buttons: .btn ones (the page and its docked bar); links, tabs and chips are not counted.
    buttons: () => all().filter(node => node.tagName === 'BUTTON' && /\bbtn\b/.test(node.className)).map(node => node.textContent),
    click: label => control(label).fire('click'),
    row: name => { const found = all().find(node => node.dataset.focusKey?.startsWith('row:') && node.children[0].textContent === name); assert.ok(found, `row ${name}`); return found.fire('click'); },
    async type(label, value, tag = 'INPUT') { const input = all().find(node => ['INPUT', 'TEXTAREA', 'SELECT'].includes(node.tagName) && node.attributes['aria-label'] === label) || fieldOf(label); input.value = value; input.focus(); await input.fire(input.tagName === 'SELECT' || ['date', 'checkbox', 'color'].includes(input.type) ? 'change' : 'input'); return input; },
    async check(label, checked) { const input = fieldOf(label); input.checked = checked; await input.fire('change'); },
    field: fieldOf,
    async tick() { const pending = [...timers.entries()]; timers.clear(); for (const [, callback] of pending) callback(); await settle(); },
    select: value => { selection = value; },
    failReconnect: error => { reconnectError = error; },
    advance: ms => { now += ms; },
    async setUp({ tax = true, client = true, item = true } = {}) {
      await wb.open();
      await h.click('Choose a folder…');
      await h.type('Business name', 'Acme Studio');
      await h.type('Business address', '12 Park Rd');
      await h.click('Continue');
      if (tax) { await h.type('Tax name (optional)', 'GST'); await h.type('Tax rate %', '18'); }
      await h.click('Finish');
      if (client) { api.db.clients.push({ id: 'client-1', business_id: wb.state.businessId, name: 'Fabrikam', email: 'ap@fabrikam.test', address: '', contact: '', customer_reference: '', terms_days: 14, tax_profile_id: null, archived: false }); }
      if (item) { api.db.items.push({ id: 'item-1', business_id: wb.state.businessId, private_name: 'Consulting hour', description: 'Consulting hour', unit: 'hr', quantity: '1', rate: '125', tax_exempt: false, archived: false }); }
      if (client || item) await wb.refresh();
      wb.render();
    },
  };
  return h;
}

async function newDoc(h, label = 'Invoice') {
  await h.click('New document ▾');
  await h.click(label);
}

async function draftInvoice(h) {
  await newDoc(h);
  const billTo = await h.type('Bill to', 'Fab');
  await billTo.fire('keydown', { key: 'Enter' });
  const name = await h.type('Item 1', 'con');
  await name.fire('keydown', { key: 'Enter' });
  await h.type('Quantity 1', '3');
  await h.tick();
}

test('pure helpers format money and dates without doing money arithmetic', () => {
  const h = harness(); const { formatMoney, currencyPreset, helpers } = h.module;
  assert.equal(formatMoney('123456.70', currencyPreset('INR', () => 'x')), '₹1,23,456.70');
  assert.equal(formatMoney('-1234', { code: 'JPY', symbol: '¥', precision: 0, grouping: 'western', placement: 'after', decimal_separator: '.', grouping_separator: ',' }), '−1,234 ¥');
  assert.equal(formatMoney('12.3', { code: 'X', symbol: '', precision: 3, grouping: 'none', placement: 'code', decimal_separator: ',', grouping_separator: '' }), 'X 12,300');
  assert.equal(formatMoney('950', currencyPreset('INR', () => 'x')), '₹950.00');
  assert.throws(() => currencyPreset('XYZ', () => 'x'), /supported preset/);
  assert.equal(h.module.presets.length, 12);
  assert.equal(helpers.addDays('2026-12-30', 3), '2027-01-02');
  assert.equal(helpers.addMonths('2026-01-31', 1), '2026-02-28');
  assert.equal(helpers.addMonths('2026-12-15', -12), '2025-12-15');
  assert.equal(helpers.daysBetween('2026-12-01', '2026-12-04'), 3);
  assert.equal(helpers.shortDate('', '2026-12-04'), '—');
  assert.equal(helpers.shortDate('2026-03-05', '2026-12-04'), '5 Mar');
  assert.equal(helpers.shortDate('2025-03-05', '2026-12-04'), '5 Mar 2025');
  const minute = 60000;
  assert.deepEqual([0, 5, 120, 60 * 24, 60 * 24 * 3, 60 * 24 * 20, 60 * 24 * 90].map(value => helpers.ago(0, value * minute)), ['just now', '5 min ago', '2 h ago', 'yesterday', '3 days ago', '2 weeks ago', '3 months ago']);
  assert.deepEqual(plain(helpers.period('month', '2026-02-10')), { start: '2026-02-01', end: '2026-02-28' });
  assert.deepEqual(plain(helpers.period('quarter', '2026-11-10')), { start: '2026-10-01', end: '2026-12-31' });
  assert.deepEqual(plain(helpers.period('year', '2026-11-10')), { start: '2026-01-01', end: '2026-12-31' });
  assert.deepEqual(plain(helpers.period('last-year', '2026-11-10')), { start: '2025-01-01', end: '2025-12-31' });
  assert.deepEqual(plain(helpers.period('custom', '2026-11-10', { start: 'a', end: 'b' })), { start: 'a', end: 'b' });
  assert.equal(helpers.rangeLabel({ start: '2026-01-01', end: '2026-12-31' }), '1 Jan – 31 Dec 2026');
  assert.equal(helpers.rangeLabel({ start: '2025-12-01', end: '2026-01-31' }), '1 Dec 2025 – 31 Jan 2026');
  assert.equal(helpers.nextRun({ anchor_date: '2026-11-01', frequency: 'weekly' }, '2026-11-10'), '2026-11-15');
  assert.equal(helpers.nextRun({ anchor_date: '2026-01-15', frequency: 'quarterly' }, '2026-05-01'), '2026-07-15');
  assert.equal(helpers.nextRun({ anchor_date: '2026-01-15', frequency: 'yearly', end_count: 1 }, '2026-05-01'), '');
  assert.equal(helpers.nextRun({ anchor_date: '2026-01-15', frequency: 'monthly', end_date: '2026-03-01' }, '2026-05-01'), '');
  const doc = (state, kind, status) => ({ state, kind, status, draft: { due_date: '2026-12-01' } });
  assert.deepEqual([doc('draft', 'invoice', 'Draft'), doc('issued', 'quote', 'Issued'), doc('issued', 'invoice', 'Paid'), doc('issued', 'invoice', 'Overdue'), doc('void', 'invoice', 'Void'), doc('issued', 'invoice', 'Issued')].map(helpers.docGroup), ['draft', 'quote', 'paid', 'overdue', 'void', 'unpaid']);
  assert.equal(helpers.statusLabel(doc('issued', 'invoice', 'Overdue'), '2026-12-04'), 'Overdue 3 days');
  assert.equal(helpers.statusLabel(doc('issued', 'invoice', 'Overdue'), '2026-12-02'), 'Overdue 1 day');
  assert.equal(helpers.statusLabel(doc('issued', 'invoice', 'Partially paid'), '2026-12-02'), 'Part paid');
  assert.equal(helpers.statusLabel(doc('issued', 'quote', 'Issued'), '2026-12-02'), 'Quote');
  assert.equal(helpers.statusLabel(doc('issued', 'invoice', 'Paid'), '2026-12-02'), 'Paid');
  assert.equal(helpers.statusTone(doc('issued', 'quote', 'Issued')), 'quote');
  assert.equal(helpers.statusTone(doc('issued', 'invoice', 'Unknown')), 'draft');
  assert.equal(helpers.nextStep(doc('draft', 'invoice', 'Draft')), 'Issue');
  assert.equal(helpers.nextStep(doc('issued', 'invoice', 'Paid')), 'Open');
  assert.equal(helpers.taxSentence({ name: 'No tax', rows: [] }), 'No tax: no tax');
  assert.equal(helpers.taxSentence({ name: 'GST', inclusive: true, rows: [{ label: 'GST', rate: '18' }] }), 'GST 18%, included in prices');
  assert.equal(helpers.taxSentence({ name: 'Two', inclusive: false, rows: [{ label: 'A', rate: '5' }, { label: 'B', rate: '2' }] }), 'A 5% + B 2%, added on top');
});

test('registers the Invoices destination and production open wires native access lazily', async () => {
  const h = harness();
  assert.equal(h.registration.slice, 'invoices');
  const kinds = ['proforma', 'receipt', 'credit_note', 'purchase_order', 'packing_slip', 'expense_report'];
  assert.deepEqual(JSON.parse(JSON.stringify(h.registration.destinations)), {
    invoice_manager: { tab: 'invoices', sliceView: 'documents' },
    ...Object.fromEntries(kinds.map(kind => [`invoice_${kind}`, { tab: 'invoices', sliceView: 'documents', preset: { newKind: kind } }])),
    invoice_amount_in_words: { tab: 'invoices', sliceView: 'documents', preset: { setting: 'amount_in_words' } },
  });
  // Preset keys must not collide with the shell's own destination keys.
  const shellKeys = ['tab', 'calculator', 'converterMode', 'pdfTool', 'fileTool', 'settingsRow', 'focusId'];
  Object.values(h.registration.destinations).forEach(item => Object.keys(item.preset || {}).forEach(key => assert.ok(!shellKeys.includes(key), key)));
  const opened = []; const main = { append: node => opened.push(node) };
  const element = () => ({ dataset: {}, style: {}, children: [], append() {}, replaceChildren() {}, setAttribute() {}, addEventListener() {}, set textContent(value) {} });
  const listeners = {};
  const context = {
    document: { createElement: element, getElementById: () => main, activeElement: null },
    crypto: { randomUUID: () => 'uuid' }, URL: { createObjectURL: () => 'blob:', revokeObjectURL() {} }, officekitApiUrl: path => `http://api${path}`, setTimeout, clearTimeout,
    window: { addEventListener: (type, listener) => { listeners[type] = listener; }, OfficeKitExtensions: { register: value => { context.registered = value; } }, localStorage: { getItem: () => null, setItem() {}, removeItem() {} }, location: {}, fetch: async () => ({ ok: true, json: async () => ({ items: [] }) }) },
  };
  vm.runInNewContext(source, context, { filename: file.pathname });
  const preset = listeners['officekit:tool-preset'];
  preset({ detail: { toolId: 'invoice_receipt', slice: 'invoices', preset: { newKind: 'receipt' } } });
  const opening = context.registered.openView('documents');
  preset({ detail: { toolId: 'pdf_split', slice: 'pdf_tools', preset: { newKind: 'receipt' } } });
  preset({ detail: { toolId: 'invoice_receipt', slice: 'invoices', preset: { newKind: 'receipt' } } });
  await opening;
  await context.window.OfficeKitInvoices.open('documents');
  assert.equal(opened.length, 1, 'one screen for the whole session');
});

test('first run shows three steps and one counted button; cancelling the picker changes nothing', async () => {
  const h = harness();
  await h.wb.open();
  assert.match(h.text(), /Start invoicing/);
  assert.match(h.text(), /Pick a folder.*Add your business name, currency and tax.*Create your first invoice/);
  assert.deepEqual(h.buttons(), ['Choose a folder…']);
  h.select(null);
  await h.click('Choose a folder…');
  assert.equal(h.wb.state.library, null);
  assert.equal(h.api.requests.filter(item => item.method === 'POST').length, 0);
});

test('the profile wizard needs a name, validates tax, and lands on an empty home', async () => {
  const h = harness();
  await h.wb.open();
  await h.click('Choose a folder…');
  assert.match(h.text(), /Your business/);
  assert.deepEqual(h.buttons(), ['Cancel', 'Continue']);
  await h.click('Continue');
  assert.match(h.text(), /Business name is required/);
  await h.click('Cancel');
  assert.equal(h.wb.state.wizard, null);
  assert.match(h.text(), /Add your business details to start invoicing/);
  await h.click('Add business details');
  await h.type('Business name', 'Acme Studio');
  await h.click('Continue');
  await h.type('Currency', 'INR');
  await h.type('Invoice design', 'Bold');
  await h.type('Tax name (optional)', 'GST');
  await h.type('Tax rate %', 'abc');
  await h.click('Finish');
  assert.match(h.text(), /Give the tax a name and a rate/);
  await h.click('Back');
  assert.match(h.text(), /Your business/);
  await h.click('Continue');
  await h.type('Tax rate %', '18');
  await h.click('Finish');
  const business = h.api.db.businesses[0];
  assert.equal(business.currencies[0].code, 'INR');
  assert.equal(business.templates[0].layout, 'Bold');
  assert.equal(business.tax_profiles[0].name, 'GST 18%');
  assert.equal(business.default_tax_profile_id, business.tax_profiles[0].id);
  assert.equal(business.profile_name, 'Acme Studio');
  assert.match(h.text(), /Business profile saved/);
  assert.match(h.text(), /No documents yet/);
  assert.deepEqual(h.buttons(), ['New document ▾']);
  assert.deepEqual(['Documents', 'Contacts', 'Items', 'Recurring', 'Reports'].map(name => h.control(name).attributes.role), ['tab', 'tab', 'tab', 'tab', 'tab']);
  await h.click('All tools ›');
  assert.equal(h.toolsOpened, 1);
});

test('the editor autosaves after a pause and shows server totals and the live preview', async () => {
  const h = harness();
  await h.setUp();
  await newDoc(h);
  assert.match(h.wb.state.saveState.text, /Choose who to bill/);
  assert.deepEqual(h.buttons(), ['Download PDF', 'Issue invoice']);
  const billTo = await h.type('Bill to', 'Fab');
  assert.match(h.control('Bill to', 'INPUT').parent.textContent, /Fabrikam.*\+ New client "Fab"/);
  await billTo.fire('keydown', { key: 'ArrowDown' });
  await billTo.fire('keydown', { key: 'ArrowUp' });
  await billTo.fire('keydown', { key: 'Enter' });
  assert.equal(h.wb.state.editor.client_id, 'client-1');
  assert.equal(h.wb.state.editor.due_date, '2026-12-18');
  const name = await h.type('Item 1', 'con');
  const options = h.all().filter(node => node.attributes.role === 'option');
  assert.deepEqual(options.map(node => node.textContent), ['Consulting hourhr · $125.00', '+ Use "con" as a one-off line']);
  await options[0].fire('mousedown');
  assert.equal(h.wb.state.editor.lines[0].rate, '125');
  await h.type('Quantity 1', '3');
  assert.equal(h.api.requests.filter(item => item.path.endsWith('/documents')).length, 0, 'nothing saved while typing');
  assert.equal(h.timers.size, 1, 'one pending save');
  await h.tick();
  const saves = h.api.requests.filter(item => item.method === 'POST' && item.path.endsWith('/documents'));
  assert.equal(saves.length, 1);
  assert.deepEqual(saves[0].body.lines.map(line => [line.description, line.quantity, line.rate]), [['Consulting hour', '3', '125']]);
  assert.match(h.text(), /Subtotal\$375\.00GST 18%\$67\.50Total USD\$442\.50/);
  assert.equal(h.all().find(node => node.className.includes('ok-inv-amount')).textContent, '$375.00');
  assert.equal(h.wb.state.saveState.text, 'Draft saved · just now');
  assert.ok(h.all().some(node => node.tagName === 'IFRAME' && node.src.startsWith('blob:')));
  assert.match(h.text(), /● Live/);
  assert.ok(h.api.requests.some(item => item.path.endsWith('/document-previews') && item.body.document_id));
  // The next edit is a PUT of the same draft and repaints from the response.
  await h.type('Rate 1', '125.5');
  await h.type('Rate 1', '130');
  await h.tick();
  const puts = h.api.requests.filter(item => item.method === 'PUT' && /\/documents\/doc-/.test(item.path));
  assert.equal(puts.length, 1, 'typing twice before the pause saves once');
  assert.match(h.text(), /Total USD\$460\.20/);
  assert.equal(name.attributes['aria-label'], 'Item 1');
});

test('editor details: lines, discount, due dates, options, kinds and invalid input', async () => {
  const h = harness();
  await h.setUp({ tax: false });
  await draftInvoice(h);
  // A second line with details, then remove it.
  const second = await h.type('Item 2', 'Workshop');
  await second.fire('keydown', { key: 'Escape' });
  h.wb.render();
  await h.type('Item 2 details', 'Half day');
  await h.type('Rate 2', '200');
  await h.tick();
  assert.equal(h.wb.state.editor.lines[1].description, 'Workshop\nHalf day');
  await h.type('Quantity 2', 'x');
  assert.equal(h.control('Quantity 2', 'INPUT').attributes['aria-invalid'], 'true');
  await h.tick();
  assert.equal(h.wb.state.saveState.text, 'Check the highlighted quantity or rate.');
  await h.type('Quantity 2', '1');
  assert.equal(h.control('Quantity 2', 'INPUT').attributes['aria-invalid'], undefined);
  await h.control('Rate 2', 'INPUT').fire('keydown', { key: 'Enter' });
  await h.control('Rate 2', 'INPUT').fire('keydown', { key: 'Tab' });
  await h.click('Remove line 2');
  assert.equal(h.wb.state.editor.lines.filter(line => line.description).length, 1);
  // Right-click extras on a line.
  const row = h.control('Item 1', 'INPUT').parent.parent.parent;
  await row.fire('contextmenu');
  await h.type('Section', 'Phase 1');
  await h.check('No tax on this line', true);
  await h.type('Line date', '');
  assert.equal(h.wb.state.editor.lines[0].date, null);
  await row.fire('contextmenu');
  // Discount panel.
  await h.click('+ Discount');
  await h.type('Discount type', 'percent');
  await h.type('Discount', '10');
  await h.tick();
  assert.match(h.text(), /Discount 10%−\$37\.50/);
  await h.type('Discount', 'ten');
  await h.tick();
  assert.equal(h.wb.state.saveState.text, 'Check the discount amount.');
  await h.type('Discount type', 'none');
  // Due date presets and a custom date.
  await h.type('Due', '30');
  assert.equal(h.wb.state.editor.due_date, '2027-01-03');
  await h.type('Due', 'date');
  await h.type('Due date', '2026-12-25');
  assert.equal(h.wb.state.editor.due_date, '2026-12-25');
  await h.type('Due date', '');
  assert.equal(h.wb.state.editor.due_date, '2026-12-04');
  // Options panel from the meta line.
  await h.click('Notes, terms & payment details');
  await h.type('Issue date', '2026-12-10');
  assert.equal(h.wb.state.editor.due_date, '2026-12-10');
  await h.type('Tax', '');
  await h.type('Design', '');
  await h.type('Notes', 'Thanks');
  await h.type('Payment terms', 'Net 14');
  await h.type('Currency', h.wb.state.editor.currency_id);
  await h.click('Issued 10 Dec');
  assert.equal(h.wb.state.panel, '');
  // Switching to a quote moves the due date to Valid until, and back.
  await h.type('Document type', 'quote');
  assert.equal(h.wb.state.editor.valid_until, '2026-12-10');
  assert.deepEqual(h.buttons(), ['Download PDF', 'Issue quote']);
  await h.type('Document type', 'quote');
  await h.type('Valid until', '7');
  await h.type('Document type', 'invoice');
  assert.equal(h.wb.state.editor.due_date, '2026-12-17');
  await h.tick();
  assert.equal(h.api.requests.at(-2).body.notes, 'Thanks');
});

test('a new client can be created from Bill to; issue needs a client', async () => {
  const h = harness();
  await h.setUp({ client: false });
  await newDoc(h);
  await h.click('Issue invoice');
  assert.match(h.text(), /Choose who to bill first/);
  assert.equal(h.doc.activeElement.attributes['aria-label'], 'Bill to');
  const billTo = await h.type('Bill to', 'Northwind');
  await billTo.fire('focus');
  await billTo.fire('blur');
  await billTo.fire('keydown', { key: 'x' });
  await billTo.fire('focus');
  await billTo.fire('keydown', { key: 'Enter' });
  assert.equal(h.api.db.clients[0].name, 'Northwind');
  assert.equal(h.wb.state.editor.client_id, h.api.db.clients[0].id);
  await h.click('Issue invoice');
  assert.match(h.text(), /Add a line to save this draft/);
});

test('issuing, paying part, correcting and voiding an invoice', async () => {
  const h = harness();
  await h.setUp();
  await draftInvoice(h);
  await h.click('Download PDF');
  assert.equal(h.downloads.at(-1).name, 'invoice-draft.pdf');
  await h.click('Issue invoice');
  assert.match(h.text(), /INV-001 · Fabrikam/);
  assert.match(h.text(), /INV-001 issued\./);
  assert.match(h.text(), /Issued 4 Dec.*Due 18 Dec.*Paid/);
  assert.deepEqual(h.buttons(), ['Download PDF', 'Email…', 'Record $442.50']);
  assert.match(h.text(), /Issued copy · locked/);
  await h.type('Amount', '');
  assert.equal(h.control('Record payment').textContent, 'Record payment');
  await h.click('Record payment');
  assert.match(h.text(), /Enter the amount received/);
  await h.type('Amount', '100');
  await h.type('Reference (optional)', 'UTR 1');
  await h.click('Record $100.00');
  assert.match(h.text(), /Payment of \$100\.00 recorded/);
  assert.match(h.text(), /Part paid/);
  assert.equal(h.wb.payment.amount, '342.50');
  await h.click('Correct payment of $100.00');
  await h.click('Reverse this payment');
  assert.match(h.text(), /Say why so the history explains the change/);
  await h.type('Why is it wrong?', 'Wrong invoice');
  await h.click('Reverse this payment');
  assert.match(h.text(), /Payment reversed/);
  assert.match(h.text(), /Correction · Wrong invoice/);
  assert.match(h.text(), /Reversed/);
  await h.click('Download PDF');
  assert.equal(h.downloads.at(-1).name, 'INV-001.pdf');
  await h.click('Email…');
  assert.match(h.emails[0], /^mailto:ap%40fabrikam\.test\?subject=INV-001%20from%20Acme%20Studio/);
  assert.match(h.text(), /INV-001\.pdf is saved/);
  await h.click('Void…');
  await h.click('Cancel');
  await h.click('Void…');
  await h.type('Reason (optional)', 'Sent twice');
  await h.click('Void invoice');
  assert.match(h.text(), /INV-001 voided/);
  assert.ok(!h.has('Void…'));
  assert.deepEqual(h.buttons(), ['Download PDF', 'Email…']);
  await h.click('Duplicate');
  assert.match(h.text(), /Copy of INV-001/);
  assert.equal(h.wb.state.editor.lines[0].description, 'Consulting hour');
  await h.tick();
  assert.equal(h.api.db.documents.length, 2);
});

test('pending archives are written before the issued PDF downloads', async () => {
  const h = harness();
  await h.setUp();
  await draftInvoice(h);
  await h.click('Issue invoice');
  h.wb.state.editor.archive_status = 'pending';
  h.api.db.documents[0].archive_status = 'pending';
  await h.click('Download PDF');
  assert.ok(h.api.requests.some(item => item.path.endsWith('/archives')));
  assert.equal(h.downloads.at(-1).name, 'INV-001.pdf');
});

test('repeat monthly creates a schedule, and Recurring pauses and resumes it', async () => {
  const h = harness();
  await h.setUp();
  await draftInvoice(h);
  await h.click('Issue invoice');
  await h.click('Repeat monthly…');
  assert.equal(h.field('First repeat').value, '2027-01-04');
  await h.type('Frequency', 'quarterly');
  await h.type('First repeat', '');
  await h.click('Create schedule');
  assert.match(h.text(), /Every quarter from 4 Jan 2027/);
  await h.click('Invoices ›');
  await h.click('Recurring');
  assert.match(h.text(), /FabrikamConsulting hourEvery quarter4 Jan 2027Pause/);
  await h.click('Pause Consulting hour');
  assert.match(h.text(), /Paused/);
  await h.click('Resume Consulting hour');
  assert.equal(h.api.db.schedules[0].paused, false);
  assert.deepEqual(h.buttons(), []);
  // Catch-up runs on open and offers missed drafts that need approval.
  h.api.fail('POST', /recurring-draft-batches/, 200, { created_document_ids: ['doc-x'], approval_required: ['schedule-9'], library_revision: h.api.library.revision + 1 });
  h.api.library.revision += 1;
  await h.wb.open('recurring');
  assert.match(h.text(), /1 recurring drafts are ready for review/);
  await h.click('Create missed drafts (1 waiting)');
  assert.match(h.text(), /0 recurring drafts created/);
});

test('home tiles, chips and search filter the document list', async () => {
  const h = harness();
  await h.setUp();
  await draftInvoice(h);
  await h.click('Invoices ›');
  assert.match(h.text(), /Outstanding\$342\.50/);
  assert.match(h.text(), /Drafts to review1Not issued yet/);
  assert.match(h.text(), /DraftInvoiceFabrikam—18 Dec\$442\.50—DraftIssue/);
  await h.click('Drafts 1');
  assert.match(h.text(), /Fabrikam/);
  await h.click('Paid');
  assert.match(h.text(), /No matching documents/);
  const tile = h.all().find(node => node.dataset.focusKey === 'tile:draft');
  await tile.fire('click');
  assert.equal(h.wb.state.chip, 'draft');
  await tile.fire('click');
  assert.equal(h.wb.state.chip, 'all');
  await h.type('Find documents', 'zzz');
  assert.match(h.text(), /No matching documents/);
  await h.type('Find documents', '442');
  const row = h.all().find(node => node.tagName === 'TR' && node.className === 'ok-inv-row');
  await row.fire('keydown', { key: 'Enter' });
  assert.equal(h.wb.state.view, 'editor');
  assert.match(h.wb.state.saveState.text, /Draft saved · /);
  await h.click('Invoices ›');
  await h.all().find(node => node.tagName === 'TR' && node.className === 'ok-inv-row').fire('click');
  assert.equal(h.wb.state.view, 'editor');
  // Overdue and quote rows.
  h.api.db.documents.push({ ...h.api.db.documents[0], id: 'old', state: 'issued', status: 'Overdue', number: 'INV-000', balance: '10.00', draft: { ...h.api.db.documents[0].draft, issue_date: '2025-10-01', due_date: '2026-11-01' } });
  h.api.db.documents.push({ ...h.api.db.documents[0], id: 'quote', kind: 'quote', state: 'issued', status: 'Issued', number: 'QUO-001', draft: { ...h.api.db.documents[0].draft, kind: 'quote', valid_until: '2026-12-30' }, recurrence_key: null });
  h.api.db.documents.push({ ...h.api.db.documents[0], id: 'auto', recurrence_key: 'r1' });
  await h.click('Invoices ›');
  await h.wb.refresh(); h.wb.render();
  assert.match(h.text(), /1 · oldest 33 days/);
  assert.match(h.text(), /1 from recurring/);
  assert.match(h.text(), /Overdue 33 days/);
  assert.match(h.text(), /valid to 30 Dec/);
  assert.match(h.text(), /1 Oct 2025/);
});

test('quotes can be accepted, declined and converted to full or deposit invoices', async () => {
  const h = harness();
  await h.setUp();
  await draftInvoice(h);
  await h.type('Document type', 'quote');
  await h.tick();
  await h.click('Issue quote');
  assert.match(h.text(), /QUO-001 · Fabrikam/);
  assert.match(h.text(), /Valid to 18 Dec.*Accepted/);
  assert.deepEqual(h.buttons(), ['Download PDF', 'Email…', 'Convert to invoice']);
  await h.click('Deposit invoice…');
  await h.click('Create deposit invoice');
  assert.match(h.text(), /Enter the deposit amount/);
  await h.type('Deposit amount', '100');
  await h.click('Create deposit invoice');
  assert.match(h.text(), /Deposit invoice drafted from the quote/);
  const conversion = h.api.requests.find(item => item.path.endsWith('/document-conversions'));
  assert.deepEqual([conversion.body.kind, conversion.body.amount], ['deposit', '100']);
  assert.ok(h.api.requests.some(item => item.body?.action === 'accept'));
  // A second quote: decline it.
  await h.click('Invoices ›');
  await newDoc(h);
  await draftQuoteAgain(h);
  await h.click('Decline');
  assert.match(h.text(), /Declined/);
  assert.deepEqual(h.buttons(), ['Download PDF', 'Email…']);
  // A third: accept, then convert in full.
  await h.click('Invoices ›');
  await newDoc(h);
  await draftQuoteAgain(h);
  await h.click('Accept');
  await h.click('Convert to invoice');
  assert.match(h.text(), /Invoice drafted from the quote/);
});

async function draftQuoteAgain(h) {
  const billTo = await h.type('Bill to', 'Fab');
  await billTo.fire('keydown', { key: 'Enter' });
  await h.type('Item 1', 'Design');
  await h.type('Rate 1', '50');
  await h.type('Document type', 'quote');
  await h.tick();
  await h.click('Issue quote');
}

test('clients and items save as you type and offer one New invoice button', async () => {
  const h = harness();
  await h.setUp({ client: false, item: false });
  await h.click('Contacts');
  assert.match(h.text(), /Choose a contact, or add one/);
  assert.deepEqual(h.buttons(), []);
  await h.click('+ New contact');
  await h.tick();
  assert.equal(h.wb.state.saveState.text, 'Add a name to save.');
  await h.type('Name', 'Fabrikam');
  await h.type('Email for invoices', 'ap@fabrikam.test');
  assert.deepEqual(h.buttons(), []);
  await h.tick();
  assert.equal(h.api.db.clients[0].name, 'Fabrikam');
  assert.deepEqual(h.buttons(), ['New invoice for Fabrikam']);
  assert.match(h.text(), /Fabrikam/);
  await h.type('Name', 'Fabrikam Ltd');
  await h.tick();
  assert.deepEqual(h.buttons(), ['New invoice for Fabrikam Ltd']);
  assert.equal(h.api.requests.filter(item => item.method === 'PUT' && item.path.includes('/clients/')).length, 1);
  await h.click('More details');
  await h.type('Payment terms (days)', '30');
  await h.type('Tax', '');
  await h.type('Contact person', 'Ann');
  await h.type('Customer reference', 'PO-1');
  await h.tick();
  assert.equal(h.api.db.clients[0].terms_days, 30);
  await h.click('Fewer details');
  await h.type('Find a contact', 'zzz');
  assert.ok(!h.has('Fabrikam Ltd'));
  await h.type('Find a contact', 'fab');
  await h.click('Fabrikam Ltd');
  assert.match(h.text(), /Nothing yet/);
  await h.click('New invoice for Fabrikam Ltd');
  assert.equal(h.wb.state.editor.client_id, h.api.db.clients[0].id);
  assert.equal(h.wb.state.editor.due_date, '2027-01-03');
  // Items
  await h.click('Invoices ›');
  await h.click('Items');
  await h.click('+ New item');
  await h.type('Name (only you see this)', 'Consulting');
  await h.type('Rate', 'abc');
  await h.tick();
  assert.equal(h.wb.state.saveState.text, 'Check the rate and quantity, like 120.00.');
  await h.type('Rate', '125');
  await h.type('Unit', 'hr');
  await h.type('Printed on invoices', '');
  await h.type('Default quantity', '2');
  await h.type('Tax', 'true');
  await h.tick();
  assert.equal(h.api.db.items[0].tax_exempt, true);
  assert.match(h.text(), /hr · \$125\.00/);
  await h.click('New invoice with this item');
  assert.deepEqual([h.wb.state.editor.lines[0].description, h.wb.state.editor.lines[0].quantity], ['Consulting', '2']);
  assert.equal(h.timers.size, 1, 'a prefilled draft saves once a client is chosen');
  await h.tick();
  assert.equal(h.wb.state.saveState.text, 'Choose who to bill to save this draft.');
});

test('a client with invoices shows its outstanding balance and related documents', async () => {
  const h = harness();
  await h.setUp();
  await draftInvoice(h);
  await h.click('Issue invoice');
  await h.click('Invoices ›');
  await h.click('Contacts');
  assert.match(h.text(), /\$342\.50 due/);
  await h.row('Fabrikam');
  assert.match(h.text(), /Documents · \$342\.50 outstanding/);
  assert.match(h.text(), /INV-0014 Dec\$442\.50/);
  await h.all().find(node => node.tagName === 'TR' && node.className === 'ok-inv-row').fire('click');
  assert.equal(h.wb.state.view, 'issued');
  await h.click('Invoices ›');
  await h.click('Items');
  await h.row('Consulting hour');
  assert.match(h.text(), /Used on 1 documentINV-001/);
});

test('reports load on open, switch period and currency, and download the same CSV', async () => {
  const h = harness();
  await h.setUp();
  await h.click('Reports');
  assert.match(h.text(), /Invoiced\$442\.50Received\$100\.00Outstanding\$342\.50Overdue\$0\.00/);
  assert.match(h.text(), /Fabrikam\$442\.50\$100\.00\$342\.50/);
  assert.match(h.text(), /Acme Studio · USD · 1 Dec – 31 Dec 2026/);
  assert.deepEqual(h.buttons(), ['Download CSV']);
  await h.click('This year');
  assert.ok(h.api.requests.at(-1).path.includes('start=2026-01-01&end=2026-12-31'));
  await h.click('Download CSV');
  assert.equal(h.downloads.at(-1).name, 'invoice-report.csv');
  assert.ok(h.api.requests.at(-1).path.includes('reports.csv?business_id='));
  await h.click('Custom…');
  await h.type('From', '2026-06-01');
  assert.ok(h.api.requests.at(-1).path.includes('start=2026-06-01&end=2026-12-31'));
  await h.click('Last year');
  await h.click('This quarter');
  h.api.fail('GET', /\/reports\?/, 200, { invoiced: '0', received: '0', outstanding: '0', overdue: '5', currency: h.api.db.businesses[0].currencies[0], clients: [] });
  await h.click('This month');
  assert.match(h.text(), /No issued invoices in this period/);
  h.api.fail('GET', /\/reports\?/, 500, { detail: 'Report failed' });
  await h.click('This year');
  assert.match(h.text(), /The report could not be loaded/);
  assert.match(h.text(), /Report failed/);
  // Two currencies show currency chips.
  h.api.db.businesses[0].currencies.push(h.module.currencyPreset('EUR', () => 'eur'));
  await h.wb.refresh();
  await h.click('Documents');
  await h.click('Reports');
  await h.click('EUR');
  assert.ok(h.api.requests.at(-1).path.endsWith('currency_id=eur'));
});

test('settings autosave each section and the design preview follows', async () => {
  const h = harness();
  await h.setUp();
  await h.click('Invoice settings');
  assert.match(h.text(), /Changes save as you go/);
  assert.deepEqual(h.buttons(), []);
  await h.type('Business name', '');
  await h.tick();
  assert.equal(h.wb.state.saveState.text, 'Add the business name to save.');
  await h.type('Business name', 'Acme Studio LLP');
  await h.type('Profile name', 'Main');
  await h.type('Contact details', 'hi@acme.test');
  await h.tick();
  assert.equal(h.api.db.businesses[0].name, 'Acme Studio LLP');
  assert.equal(h.wb.state.saveState.text, 'Saved');
  await h.click('Invoice design');
  assert.match(h.text(), /● Live/);
  const preview = h.api.requests.filter(item => item.path.endsWith('/document-previews')).at(-1);
  assert.equal(preview.body.draft.lines[0].description, 'Sample item');
  await h.click('Bold');
  await h.click('#2f6fe0');
  await h.type('Custom…', '#123456');
  await h.type('Paper', 'Letter');
  await h.click('Unit');
  await h.click('Unit');
  await h.type('Footer', 'Thanks');
  await h.tick();
  const template = h.api.db.businesses[0].templates[0];
  assert.deepEqual([template.layout, template.accent, template.paper, template.footer], ['Bold', '#123456', 'Letter', 'Thanks']);
  assert.deepEqual(plain(template.columns), ['description', 'quantity', 'rate', 'amount']);
  for (const column of ['Item', 'Qty', 'Rate']) await h.click(column);
  await h.click('Amount');
  assert.deepEqual(plain(h.wb.state.settings.templates[0].columns), ['amount'], 'the last column cannot be removed');
  h.select({ id: 'logo-file', displayNames: ['logo.png'] });
  await h.click('Add a logo…');
  assert.ok(h.all().some(node => node.tagName === 'IMG' && node.alt === 'Invoice logo'));
  await h.click('L');
  await h.click('Centre');
  await h.click('Save as a new design');
  assert.match(h.text(), /Saved designs: Classic, Bold 2 \(default\)/);
  await h.click('Classic');
  await h.click('Remove');
  await h.tick();
  assert.equal(h.api.db.businesses[0].templates.length, 2);
  h.select(null);
  await h.click('Add a logo…');
  // Taxes
  await h.click('Taxes');
  assert.match(h.text(), /GST 18%, added on top/);
  await h.click('Edit GST 18%');
  await h.type('Prices', 'true');
  await h.type('Tax 1 rate (%)', '12');
  await h.type('Tax 1 label', 'GST');
  await h.type('Tax 1 applies to', 'compound');
  await h.type('Tax 1 registration number', '29AAA');
  await h.click('+ Add a tax line');
  await h.click('Done editing GST 18%');
  await h.click('+ Add a tax profile');
  await h.type('Name', 'Exempt');
  await h.type('Default for new invoices', h.wb.state.settings.tax_profiles[0].id);
  await h.tick();
  assert.equal(h.api.db.businesses[0].tax_profiles.length, 3);
  // Currencies
  await h.click('Currencies');
  await h.type('Add a currency', '');
  await h.type('Add a currency', 'EUR');
  await h.click('Edit EUR');
  for (const [label, value] of [['Code', 'EUR'], ['Name', 'Euro'], ['Symbol', '€'], ['Decimal places', '2'], ['Symbol placement', 'after'], ['Grouping', 'none'], ['Decimal separator', ','], ['Grouping separator', '']]) await h.type(label, value);
  await h.click('Done editing EUR');
  await h.type('Default currency', h.wb.state.settings.currencies[0].id);
  await h.tick();
  assert.equal(h.api.db.businesses[0].currencies[1].placement, 'after');
  // Numbering
  await h.click('Numbering');
  await h.type('Invoice prefix', 'AC-');
  await h.type('Next number', '7');
  await h.type('Digits', '4');
  await h.type('Quote prefix', 'Q-');
  await h.type('Start again', 'yearly');
  assert.match(h.text(), /Next invoice: AC-0007/);
  // Payment details
  await h.click('Payment details');
  await h.click('+ Add bank details');
  await h.type('IBAN', 'DE00');
  await h.type('Kind', 'bank');
  await h.type('Label', 'Bank');
  await h.type('Payment link', 'https://pay.test');
  await h.type('Instructions', 'Use the invoice number');
  await h.check('Print on invoices', false);
  await h.click('Done editing Bank transfer');
  assert.match(h.text(), /Bank \(off\)/);
  await h.tick();
  assert.equal(h.api.db.businesses[0].payment_methods[0].fields[3].value, 'DE00');
  assert.equal(h.api.db.businesses[0].numbering.invoice_prefix, 'AC-');
});

test('workspace section backs up, restores, switches, reloads and shows history', async () => {
  const h = harness();
  await h.setUp();
  await h.click('Invoice settings');
  await h.click('Workspace & backup');
  assert.match(h.text(), /Last backupNever/);
  await h.click('Back up now');
  assert.equal(h.downloads.at(-1).name, 'officekit-invoices-backup.zip');
  assert.match(h.text(), /Backup saved/);
  assert.match(h.text(), /Last backupjust now/);
  await h.click('History');
  assert.match(h.text(), /2026-12-03 11:00Workspace updated.*2026-12-02 10:00client saved.*2026-12-01 09:30Invoice issued/);
  await h.click('Hide history');
  await h.click('Reload from folder');
  assert.match(h.text(), /Reloaded from the folder/);
  await h.click('Restore…');
  assert.match(h.text(), /Restore from a backup/);
  await h.click('Cancel');
  await h.click('Switch workspace…');
  assert.match(h.text(), /Open an invoice workspace/);
  assert.match(h.text(), /Acme Studio.*Invoices folder · 1 profile · opened just now/);
  assert.deepEqual(h.buttons(), ['Choose a folder…']);
  await h.click('Open Acme Studio');
  assert.equal(h.wb.state.view, 'documents');
  assert.match(h.text(), /Saved in the Invoices folder/);
});

test('a folder the helper forgot is connected again without losing the open draft', async () => {
  const h = harness();
  await h.setUp();
  await draftInvoice(h);
  const forgotten = { error: { code: 'LIBRARY_NOT_FOUND', message: 'Choose or reconnect the invoice folder first.', details: [] } };
  const reconnections = () => h.invoked.filter(item => item.command === 'invoice_library_reconnect').length;
  // Both are asked for at the same time and share one reconnection.
  h.api.fail('GET', /\/clients/, 404, forgotten);
  h.api.fail('GET', /\/items/, 404, forgotten);
  const editor = h.wb.state.editor;
  await h.wb.refresh();
  assert.equal(reconnections(), 1);
  assert.equal(h.wb.state.clients.length, 1);
  assert.equal(h.wb.state.items.length, 1);
  assert.equal(h.wb.state.editor, editor);

  // Its folder is gone: the tool shows the list of folders instead of the same error each time.
  h.api.fail('GET', /invoice-libraries\/lib$/, 404, forgotten);
  h.failReconnect(new Error('The invoice folder is unavailable.'));
  await h.wb.open();
  assert.equal(h.wb.state.library, null);
  assert.match(h.text(), /Open an invoice workspace/);
  assert.match(h.text(), /Locate…/);
});

test('the last workspace reopens on its own; a missing one offers Locate…', async () => {
  const h = harness();
  await h.setUp();
  const again = harness({ storage: h.storage });
  again.api.db.bindings = [{ id: 'lib', label: 'Invoices' }];
  again.api.db.businesses = h.api.db.businesses;
  await again.wb.open();
  assert.equal(again.wb.state.view, 'documents');
  assert.ok(again.invoked.some(item => item.command === 'invoice_library_reconnect'));
  const missing = harness({ storage: h.storage });
  missing.api.db.bindings = [{ id: 'lib', label: 'Invoices' }];
  missing.failReconnect(new Error('The invoice folder is unavailable.'));
  await missing.wb.open();
  assert.match(missing.text(), /folder moved or missing/);
  assert.doesNotMatch(missing.text(), /unavailable/, 'a missing last folder is not an error');
  assert.ok(missing.has('Locate…'));
  missing.failReconnect(null);
  missing.api.db.businesses = h.api.db.businesses;
  await missing.click('Locate…');
  assert.equal(missing.wb.state.view, 'documents');
  // An explicit Open that fails shows the error.
  const broken = harness({ storage: h.storage });
  broken.api.db.bindings = [{ id: 'lib', label: 'Invoices' }, { id: 'other', label: 'Other' }];
  broken.failReconnect(new Error('Access was revoked.'));
  await broken.wb.open();
  await broken.click('Open Other');
  assert.match(broken.text(), /Access was revoked/);
});

test('restore from a backup on the first screen needs both choices', async () => {
  const h = harness();
  h.api.db.businesses.push({ ...h.module.newBusiness(() => 'b'), id: 'biz', name: 'Restored', profile_name: '' });
  await h.wb.open();
  await h.click('Restore from a backup…');
  assert.equal(h.control('Restore & open').disabled, true);
  assert.deepEqual(h.buttons(), ['Restore & open']);
  h.select(null);
  await h.click('Choose backup file');
  h.select({ id: 'zip', displayNames: ['backup.zip'] });
  await h.click('Choose backup file');
  h.select({ id: 'dest', displayNames: ['Restored'] });
  await h.click('Choose destination folder');
  assert.match(h.text(), /Backup file: backup\.zip.*Put the new workspace in: Restored/);
  assert.equal(h.control('Restore & open').disabled, false);
  await h.click('Restore & open');
  assert.match(h.text(), /Backup restored into a new workspace/);
  assert.equal(h.api.requests.find(item => item.path === '/api/invoice-restorations').body.backup_selection_id, 'zip');
});

test('a conflicting save keeps the local draft and Reload brings back the saved version', async () => {
  const h = harness();
  await h.setUp();
  await draftInvoice(h);
  h.api.library.revision += 1;
  await h.type('Rate 1', '90');
  await h.tick();
  assert.match(h.wb.state.saveState.text, /Changed in another window/);
  assert.equal(h.wb.state.saveState.tone, 'error');
  assert.equal(JSON.parse(h.saved.get('officekit.invoice-draft.v1')).editor.lines[0].rate, '90');
  await h.type('Rate 1', '95');
  await h.tick();
  assert.equal(h.api.requests.filter(item => item.method === 'PUT').length, 1, 'no more saves until reloaded');
  await h.click('Reload');
  assert.match(h.wb.state.saveState.text, /Reloaded the saved version/);
  assert.equal(h.wb.state.editor.lines[0].rate, '125');
  await h.click('Invoices ›');
  await h.click('Review a draft kept on this Mac');
  assert.equal(h.wb.state.editor.lines[0].rate, '95');
});

test('conflicts and failures in clients, settings and requests are reported in place', async () => {
  const h = harness();
  await h.setUp();
  await h.click('Contacts');
  await h.row('Fabrikam');
  h.api.library.revision += 1;
  await h.type('Name', 'Fabrikam 2');
  await h.tick();
  assert.match(h.wb.state.saveState.text, /Changed in another window/);
  await h.click('Reload');
  assert.equal(h.wb.state.saveState.text, 'Reloaded from the folder.');
  assert.equal(h.wb.state.record.name, 'Fabrikam');
  h.api.fail('PUT', /\/clients\//, 500, { error: { message: 'Disk full', details: [] } });
  await h.type('Name', 'Fabrikam 3');
  await h.tick();
  assert.equal(h.wb.state.saveState.text, 'Not saved: Disk full');
  // Settings
  await h.click('Invoice settings');
  h.api.library.revision += 1;
  await h.type('Business name', 'Other');
  await h.tick();
  assert.match(h.wb.state.saveState.text, /Changed in another window/);
  await h.click('Reload');
  assert.equal(h.wb.state.settings.name, 'Acme Studio');
  h.api.fail('PUT', /\/businesses\//, 400, {});
  await h.type('Business name', 'Other');
  await h.tick();
  assert.equal(h.wb.state.saveState.text, 'Not saved: Invoice request failed (400).');
  // Drafts
  await h.click('Invoices ›');
  await draftInvoice(h);
  h.api.fail('PUT', /\/documents\//, 422, { error: { message: 'Invalid', details: [] } });
  await h.type('Rate 1', '1');
  await h.tick();
  assert.equal(h.wb.state.saveState.text, 'Not saved: Invalid');
  await h.click('Issue invoice');
  assert.match(h.text(), /Editing…|Not saved: Invalid/);
  h.api.fail('POST', /document-previews/, 500, { detail: 'Renderer down' });
  await h.type('Rate 1', '2');
  await h.tick();
  assert.match(h.text(), /Preview unavailable: Renderer down/);
  // Issue failures carry the server's validation detail and 409s keep the draft.
  h.api.fail('POST', /transitions/, 422, { error: { message: 'Cannot issue.', details: [{ message: 'Client email missing.' }] } });
  await h.click('Issue invoice');
  assert.match(h.text(), /Cannot issue\. Client email missing\./);
  h.api.fail('POST', /transitions/, 422, { error: { message: 'Cannot issue.', details: [{}] } });
  await h.click('Issue invoice');
  assert.match(h.text(), /Review the invoice details and try again/);
  h.api.fail('POST', /transitions/, 409, { error: { message: 'Changed.', details: [] } });
  await h.click('Issue invoice');
  assert.match(h.text(), /Your draft is kept on this Mac/);
});

test('invalid server responses and cursor cycles fail loudly', async () => {
  const h = harness();
  h.api.fail('GET', /^\/api\/invoice-libraries$/, 200, { items: 'nope' });
  await h.wb.open();
  assert.match(h.text(), /invalid folder list/);
  await h.setUp();
  const original = h.api.fetch;
  h.api.fail('GET', /\/businesses/, 200, { items: [], next_cursor: 'a' });
  h.api.fail('GET', /\/businesses/, 200, { items: [], next_cursor: 'a' });
  await assert.rejects(h.wb.refresh(), /invalid invoice list/);
  h.api.fail('GET', /\/businesses/, 200, { items: h.api.db.businesses, next_cursor: 'b' });
  h.api.fail('GET', /cursor=b/, 200, { items: [], next_cursor: null });
  await h.wb.refresh();
  h.api.fail('GET', /\/lib$/, 200, null);
  await assert.rejects(h.wb.refresh(), /invalid invoice response/);
  h.api.fail('POST', /\/clients$/, 200, { id: 'x' });
  await h.click('Contacts');
  await h.click('+ New contact');
  await h.type('Name', 'Bad');
  await h.tick();
  assert.match(h.wb.state.saveState.text, /invalid library revision/);
  h.api.fail('GET', /\/lib$/, 502, 'not json');
  await assert.rejects(h.wb.refresh(), /Invoice request failed \(502\)/);
  h.api.fail('GET', /\/lib$/, 500, null);
  await assert.rejects(h.wb.refresh(), /Invoice request failed \(500\)/);
  assert.equal(original, h.api.fetch);
});

test('home tiles fall back to dashes when the summary fails; a busy screen ignores clicks', async () => {
  const h = harness();
  await h.setUp();
  h.api.fail('GET', /\/reports\?/, 500, {});
  await h.wb.open('documents');
  assert.match(h.text(), /Outstanding—0 invoices/);
  h.wb.state.busy = true;
  await h.wb.run(async () => { throw new Error('should not run'); });
  assert.equal(h.wb.state.error, '');
  h.wb.state.busy = false;
});

test('draft recovery survives reloads and storage failures stay local', async () => {
  const h = harness();
  await h.setUp();
  await newDoc(h);
  await h.type('Item 1', 'Unsaved work');
  const kept = JSON.parse(h.saved.get('officekit.invoice-draft.v1'));
  assert.equal(kept.editor.lines[0].description, 'Unsaved work');
  const again = harness({ storage: h.storage });
  again.api.db.bindings = [{ id: 'lib', label: 'Invoices' }];
  again.api.db.businesses = h.api.db.businesses; again.api.db.clients = h.api.db.clients;
  await again.wb.open();
  await again.click('Review a draft kept on this Mac');
  assert.equal(again.wb.state.editor.lines[0].description, 'Unsaved work');
  // Unreadable recovery and storage that throws.
  h.saved.set('officekit.invoice-draft.v1', '{bad');
  h.wb.restoreDraft();
  assert.equal(h.wb.state.message, 'A previous draft recovery copy could not be read.');
  const broken = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); }, removeItem() { throw new Error('denied'); } };
  const locked = harness({ storage: broken });
  await locked.setUp();
  await newDoc(locked);
  assert.match(locked.text(), /Draft recovery storage is unavailable/);
  await draftInvoiceNamed(locked);
  assert.equal(locked.wb.state.saveState.text, 'Draft saved · just now');
});

async function draftInvoiceNamed(h) {
  const billTo = await h.type('Bill to', 'Fab');
  await billTo.fire('keydown', { key: 'Enter' });
  await h.type('Item 1', 'Work');
  await h.type('Rate 1', '10');
  await h.tick();
}

test('backup reminder appears after 30 days with documents; profiles switch from the header', async () => {
  const h = harness();
  await h.setUp();
  await draftInvoice(h);
  await h.click('Invoices ›');
  assert.doesNotMatch(h.text(), /backed up/);
  h.advance(31 * 86400000);
  h.wb.render();
  assert.match(h.text(), /This workspace has not been backed up yet\./);
  await h.click('Back up now');
  h.advance(40 * 86400000);
  h.wb.render();
  assert.match(h.text(), /Last backup was 40 days ago\./);
  // A second profile from Settings, then switch between them.
  await h.click('Invoice settings');
  await h.click('Taxes');
  await h.click('+ Add business profile');
  await h.type('Business name', 'Side Gig');
  await h.click('Continue');
  await h.click('Finish');
  assert.equal(h.api.db.businesses.length, 2);
  const select = h.control('Business profile', 'SELECT');
  assert.deepEqual(select.children.map(option => option.textContent), ['Side Gig · USD', 'Acme Studio · USD'].sort((a, b) => (h.api.db.businesses.findIndex(item => a.startsWith(item.name)) - h.api.db.businesses.findIndex(item => b.startsWith(item.name)))));
  await h.type('Business profile', h.api.db.businesses.find(item => item.name === 'Acme Studio').id);
  assert.equal(h.wb.state.businessId, h.api.db.businesses.find(item => item.name === 'Acme Studio').id);
  await h.click('Invoice settings');
  await h.type('Business profile', h.api.db.businesses.find(item => item.name === 'Side Gig').id);
  assert.equal(h.wb.state.settings.name, 'Side Gig');
  await h.click('Invoices ›');
  await h.click('Reports');
  await h.type('Business profile', h.api.db.businesses.find(item => item.name === 'Acme Studio').id);
  assert.match(h.text(), /Acme Studio · USD/);
});

test('the design preview asks for a client when there is nothing to sample; logos load once', async () => {
  const h = harness();
  await h.setUp({ client: false, item: false });
  await h.click('Invoice settings');
  await h.click('Invoice design');
  assert.match(h.text(), /Add a client to see your design on a sample invoice/);
  h.api.db.businesses[0].templates[0].logo_id = 'asset-logo';
  await h.wb.refresh();
  await h.click('Taxes');
  h.wb.state.settings = JSON.parse(JSON.stringify(h.api.db.businesses[0]));
  await h.click('Invoice design');
  await settle();
  assert.ok(h.all().some(node => node.tagName === 'IMG'));
  h.api.fail('GET', /\/assets\//, 500, { detail: 'Logo unreadable' });
  h.wb.state.logoPreviewId = '';
  h.wb.render();
  await settle();
  assert.match(h.text(), /Logo unreadable/);
  h.api.fail('POST', /document-previews/, 500, { detail: 'No renderer' });
  await h.click('Taxes');
  h.api.db.clients.push({ id: 'c', business_id: h.wb.state.businessId, name: 'C', email: '', terms_days: 14, archived: false });
  await h.wb.refresh();
  await h.click('Invoice design');
  assert.match(h.text(), /Preview unavailable: No renderer/);
});

test('stale previews and logos are ignored after the screen moves on', async () => {
  const h = harness();
  await h.setUp();
  await draftInvoice(h);
  // A preview that returns after leaving the draft is dropped.
  const before = h.wb.state.previewUrl;
  const release = h.api.hold('POST', /document-previews/);
  await h.type('Rate 1', '140');
  await h.tick();
  h.wb.state.editor = { ...h.wb.state.editor };
  release(); await settle();
  assert.equal(h.wb.state.previewUrl, before);
  await h.click('Invoices ›');
  // A logo that loads after the wizard reset its preview is dropped.
  h.api.db.businesses[0].templates[0].logo_id = 'logo-a';
  await h.wb.refresh();
  const releaseLogo = h.api.hold('GET', /\/assets\/logo-a/);
  await h.click('Invoice settings');
  await h.click('Invoice design');
  h.wb.state.logoPreviewId = 'another-profile-logo';
  releaseLogo(); await settle();
  // The late logo is dropped; the repaint asks for the logo the screen now shows.
  assert.equal(h.api.requests.filter(item => item.path.includes('/assets/logo-a')).length, 2);
  // Replacing a loaded logo revokes the old preview URL; closing the wizard revokes the current one.
  h.wb.render(); await settle();
  assert.ok(h.wb.state.logoPreviewUrl);
  const old = h.wb.state.logoPreviewUrl;
  h.select({ id: 'logo-2', displayNames: ['logo2.png'] });
  await h.click('Replace…');
  assert.ok(h.revoked.includes(old));
  const current = h.wb.state.logoPreviewUrl;
  await h.click('+ Add business profile');
  await h.click('Cancel');
  assert.ok(h.revoked.includes(current));
});

test('autosave keeps one request in flight and saves again after it', async () => {
  const h = harness();
  await h.setUp();
  await draftInvoice(h);
  const release = h.api.hold('PUT', /\/documents\//);
  await h.type('Rate 1', '150');
  const [[, first]] = [...h.timers.entries()]; h.timers.clear(); first();
  await h.type('Rate 1', '160');
  const [[, second]] = [...h.timers.entries()]; h.timers.clear(); second();
  const flushing = h.wb.flushAll();
  release(); await flushing; await settle();
  const puts = h.api.requests.filter(item => item.method === 'PUT' && item.path.includes('/documents/'));
  assert.deepEqual(puts.map(item => item.body.lines[0].rate), ['150', '160']);
  assert.match(h.text(), /Total USD\$566\.40/);
});

test('remaining editor and issued branches: one-off lines, quotes, overdue and empty states', async () => {
  const h = harness();
  await h.setUp();
  h.api.db.items.push({ id: 'item-2', business_id: h.wb.state.businessId, private_name: 'Consulting extra', description: '', unit: '', quantity: '1', rate: '10', tax_exempt: false, archived: false });
  await h.wb.refresh();
  h.wb.persistDraft();
  assert.equal(h.saved.has('officekit.invoice-draft.v1'), false, 'nothing to keep without a draft');
  await newDoc(h);
  await h.click('Download PDF');
  assert.match(h.text(), /Choose who to bill first/);
  await h.type('Document type', 'quote');
  await h.type('Document type', 'invoice');
  const billTo = await h.type('Bill to', 'Fab');
  await billTo.fire('keydown', { key: 'Escape' });
  await billTo.fire('keydown', { key: 'Escape' });
  await h.type('Bill to', 'Fab');
  await h.control('Bill to', 'INPUT').fire('keydown', { key: 'Enter' });
  const item = await h.type('Item 1', '');
  assert.equal(h.all().filter(node => node.attributes.role === 'option').length, 0);
  await h.type('Item 1', 'Consulting');
  const options = h.all().filter(node => node.attributes.role === 'option');
  assert.match(options[1].textContent, /^Consulting extra\$10\.00$/);
  await options.at(-1).fire('mousedown');
  assert.equal(h.wb.state.editor.lines[0].description, 'Consulting');
  await item.fire('keydown', { key: 'Enter' });
  await h.type('Item 1', 'Consulting extra');
  await h.all().filter(node => node.attributes.role === 'option')[0].fire('mousedown');
  assert.equal(h.wb.state.editor.lines[0].description, 'Consulting extra');
  await h.type('Quantity 1', 'bad');
  h.wb.render();
  assert.equal(h.control('Quantity 1', 'INPUT').attributes['aria-invalid'], 'true');
  await h.type('Quantity 1', '1');
  h.wb.state.editor.lines = [];
  h.wb.render();
  assert.equal(h.wb.state.editor.lines.length, 1);
  await h.type('Item 1', 'Design');
  await h.type('Rate 1', '100');
  await h.control('Rate 1', 'INPUT').fire('keydown', { key: 'Enter' });
  assert.equal(h.wb.state.editor.lines.length, 2, 'Return on a filled last line adds a row');
  await h.type('Document type', 'quote');
  await h.type('Valid until', 'date');
  assert.ok(h.has('Valid until date', 'INPUT'));
  await h.tick();
  await h.click('Issue quote');
  await h.click('Void…');
  await h.click('Void quote');
  assert.match(h.text(), /Void/);
  h.api.db.clients[0].email = '';
  await h.wb.refresh();
  await h.click('Duplicate');
  assert.equal(h.wb.state.editor.kind, 'quote');
  await h.tick();
  await h.click('Issue quote');
  h.wb.state.editor.client = { ...h.wb.state.editor.client, email: '' };
  await h.click('Email…');
  assert.match(h.emails.at(-1), /^mailto:\?subject=QUO-001/);
  // An overdue invoice in the issued view; payments recorded without a date use today.
  await h.click('Invoices ›');
  await draftInvoice(h);
  await h.click('Issue invoice');
  const record = h.api.db.documents.find(item => item.id === h.wb.state.editor.id);
  record.status = 'Overdue'; record.draft = { ...record.draft, due_date: '2026-11-30' };
  await h.click('Invoices ›');
  await h.click('Unpaid 1');
  assert.match(h.text(), /Overdue 4 days/);
  await h.all().find(node => node.tagName === 'TR' && node.className === 'ok-inv-row').fire('click');
  assert.ok(h.all().some(node => node.className === 'late'));
  assert.ok(h.all().some(node => node.className === 'ok-inv-tile static bad'));
  await h.click('Repeat monthly…');
  await h.click('Repeat monthly…');
  assert.equal(h.wb.state.panel, '');
  await h.type('Date', '');
  await h.click('Record $442.50');
  assert.equal(h.api.requests.find(item => item.path.endsWith('/payments') && item.method === 'POST').body.date, '2026-12-04');
  assert.match(h.text(), /Payments4 Dec\$442\.50/);
});

test('remaining catalogue, recurring, reports and settings branches', async () => {
  const h = harness();
  await h.setUp();
  await h.click('Recurring');
  assert.match(h.text(), /No recurring invoices yet/);
  await draftInvoiceFromHome(h);
  const draft = h.api.db.documents[0].draft;
  h.api.db.schedules.push(
    { id: 's1', business_id: h.wb.state.businessId, draft: { ...draft, client_id: 'gone', lines: [...draft.lines, { ...draft.lines[0], description: 'Extra' }] }, frequency: 'monthly', anchor_date: '2026-01-01', end_date: '2026-02-01', end_count: null, paused: true, catch_up: 'each' },
    { id: 's2', business_id: h.wb.state.businessId, draft, frequency: 'weekly', anchor_date: '2026-12-10', end_date: null, end_count: null, paused: true, catch_up: 'each' },
  );
  await h.wb.refresh();
  await h.click('Recurring');
  assert.match(h.text(), /Client removedConsulting hour \+ 1 moreEvery monthPaused/);
  await h.click('Resume Consulting hour');
  assert.match(h.text(), /Ended/);
  // Clients: a cleared name is not saved; a client tax profile is named; drafts list as Draft.
  await h.click('Contacts');
  await h.row('Fabrikam');
  assert.match(h.text(), /DraftNothing|Draft4 Dec/);
  await h.click('More details');
  await h.type('Tax', h.api.db.businesses[0].tax_profiles[0].id);
  h.wb.render();
  assert.match(h.text(), /GST 18%/);
  await h.type('Name', ' ');
  await h.tick();
  assert.equal(h.wb.state.saveState.text, 'Add a name to save.');
  // Reports fall back to the business name when the profile name is blank.
  h.api.db.businesses[0].profile_name = '';
  await h.wb.refresh();
  await h.click('Reports');
  assert.match(h.text(), /Acme Studio · USD · 1 Dec/);
  // Settings: design opens straight to the preview of the latest document; two profiles save independently.
  await h.click('Invoice settings');
  await h.click('Invoice design');
  await h.click('Invoices ›');
  await h.click('Invoice settings');
  assert.equal(h.api.requests.filter(item => item.path.endsWith('/document-previews')).at(-1).body.draft.lines[0].description, 'Consulting hour');
  await h.click('Payment details');
  await h.click('+ Add bank details');
  await h.click('Done editing Bank transfer');
  await h.click('Edit Bank transfer');
  await h.click('Taxes');
  await h.click('+ Add business profile');
  await h.type('Business name', 'Side Gig');
  await h.click('Continue');
  await h.click('Finish');
  await h.click('Invoice settings');
  await h.click('Business details');
  await h.type('Contact details', 'side@gig.test');
  await h.tick();
  assert.equal(h.api.db.businesses.find(item => item.name === 'Side Gig').contact, 'side@gig.test');
  await h.click('Workspace & backup');
  await h.click('Switch workspace…');
  assert.match(h.text(), /2 profiles/);
});

async function draftInvoiceFromHome(h) {
  await h.click('Documents');
  await draftInvoice(h);
  await h.click('Invoices ›');
}

test('history pages follow cursors without a query string', async () => {
  const h = harness();
  await h.setUp();
  await h.click('Invoice settings');
  await h.click('Workspace & backup');
  h.api.fail('GET', /\/documents\?business_id=/, 200, { items: [], next_cursor: 'more' });
  await h.wb.refresh();
  assert.ok(h.api.requests.some(item => /\/documents\?business_id=[^&]+&cursor=more$/.test(item.path)));
  await h.click('Invoices ›');
  h.api.db.items.push({ id: 'plain', business_id: h.wb.state.businessId, private_name: 'Plain', description: '', unit: '', quantity: '1', rate: '5', tax_exempt: false, archived: false });
  await h.wb.refresh();
  await h.click('Items');
  assert.match(h.text(), /Plain\$5\.00/);
  await h.click('Invoice settings');
  await h.click('Workspace & backup');
  h.api.fail('GET', /\/history$/, 200, { items: [{ revision: 9, changed_at: '2026-12-04T08:00:00Z', summary: 'First page', action: '' }], next_cursor: 'next' });
  await h.click('History');
  assert.ok(h.api.requests.some(item => item.path.endsWith('/history?cursor=next')));
  assert.match(h.text(), /First page/);
});

test('production open uses the desktop bridge, timers, downloads and the shared tool switch', async () => {
  const doc = { ids: new Map(), activeElement: null, createElement(tag) { return new Element(tag, this); }, getElementById(id) { return this.ids.get(id); } };
  const main = doc.createElement('main'); main.id = 'app-main';
  const api = fakeApi(); const downloads = []; const switched = []; const revoked = [];
  const saved = new Map();
  const window = {
    OfficeKitExtensions: { register() {} }, fetch: api.fetch, location: { href: '' },
    localStorage: { getItem: key => saved.get(key) ?? null, setItem: (key, value) => saved.set(key, value), removeItem: key => saved.delete(key) },
    officekitDownloadResultBlob: async (blob, name) => downloads.push(name),
  };
  let sequence = 0;
  const context = { window, document: doc, crypto: { randomUUID: () => `uuid-${++sequence}` }, URL: { createObjectURL: () => 'blob:real', revokeObjectURL: url => revoked.push(url) }, officekitApiUrl: path => path, setTimeout, clearTimeout };
  vm.runInNewContext(source, context, { filename: file.pathname });
  const invoices = window.OfficeKitInvoices;
  const screen = () => doc.ids.get('tab-invoices');
  const find = label => descendants(screen()).find(node => node.attributes['aria-label'] === label) || descendants(screen()).find(node => node.tagName === 'BUTTON' && node.textContent === label);
  await invoices.open();
  await find('Choose a folder…').fire('click');
  assert.match(screen().textContent, /Folder access requires the OfficeKit desktop app/);
  window.__TAURI__ = { core: { invoke: async command => (command === 'file_selection_open' ? { id: 'sel', displayNames: ['Invoices'] } : { ...api.library }) } };
  const fresh = { ...context, window: { ...window } };
  fresh.window.OfficeKitExtensions = { register() {} };
  vm.runInNewContext(source, fresh, { filename: file.pathname });
  doc.ids.delete('tab-invoices');
  const app = fresh.window.OfficeKitInvoices;
  await app.open();
  await find('Choose a folder…').fire('click');
  const name = descendants(screen()).find(node => node.tagName === 'INPUT' && node.parent.children[0].textContent === 'Business name'); name.value = 'Acme'; await name.fire('input');
  await find('Continue').fire('click');
  assert.ok(find('Finish'), screen().textContent);
  await find('Finish').fire('click');
  api.db.clients.push({ id: 'c1', business_id: api.db.businesses[0].id, name: 'Fabrikam', email: 'ap@fabrikam.test', terms_days: 14, archived: false });
  await find('Contacts').fire('click');
  await find('Documents').fire('click');
  await find('All tools ›').fire('click');
  fresh.window.switchTab = view => switched.push(view);
  await find('All tools ›').fire('click');
  assert.deepEqual(switched, ['tools']);
  await find('New document ▾').fire('click');
  await find('Invoice').fire('click');
  const billTo = find('Bill to'); billTo.value = 'Fab'; await billTo.fire('input'); await billTo.fire('keydown', { key: 'Enter' });
  const line = find('Item 1'); line.value = 'Work'; await line.fire('input');
  const rate = find('Rate 1'); rate.value = '10'; await rate.fire('input');
  rate.value = '20'; await rate.fire('input');
  await new Promise(resolve => setTimeout(resolve, 450)); await settle();
  assert.equal(api.requests.filter(item => item.method === 'POST' && item.path.endsWith('/documents')).length, 1);
  await find('Issue invoice').fire('click');
  await find('Email…').fire('click');
  assert.deepEqual(downloads, ['INV-001.pdf']);
  assert.match(fresh.window.location.href, /^mailto:/);
  await find('Invoices ›').fire('click');
  assert.ok(revoked.includes('blob:real'));
});

// ---- Tools batch 1 (TB-03/TB-04): document types, contact roles, amount in words, launcher presets ----
const pick = async h => { await h.all().filter(node => node.attributes.role === 'option')[0].fire('mousedown'); };
const issuedCopy = (h, base, extra) => ({ ...base, state: 'issued', status: 'Issued', ...extra, draft: { ...base.draft, ...extra.draft } });

test('Escape in the New document menu is handled in the capture phase, before the shell leaves the screen', () => {
  const source = fs.readFileSync(new URL('../assets/officekit-slice-invoices.js', import.meta.url), 'utf8');
  assert.match(source, /state\.panel !== 'new-menu'[\s\S]{0,900}?\n    \}, true\);/);
});

test('New document menu groups every type, ⌘N starts an invoice, and the list shows type, credits and purchasing', async () => {
  const empty = harness();
  await empty.wb.open();
  await empty.wb.screen.fire('keydown', { key: 'n', metaKey: true });
  assert.equal(empty.wb.state.editor, null, '⌘N needs a business');
  const h = harness();
  await h.setUp();
  assert.deepEqual(h.buttons(), ['New document ▾']);
  await h.click('New document ▾');
  const menu = h.all().find(node => node.attributes.role === 'menu');
  assert.equal(menu.textContent, 'SellInvoice⌘NQuoteProforma invoiceReceipt — cash saleCredit noteBuy & shipPurchase orderPacking slipSpendExpense report');
  assert.equal(h.control('New document ▾').attributes['aria-expanded'], 'true');
  assert.deepEqual(h.buttons(), ['New document ▾'], 'menu items are links, not counted buttons');
  await h.click('New document ▾');
  assert.ok(!h.all().some(node => node.attributes.role === 'menu'));
  await h.wb.screen.fire('keydown', { key: 'k', metaKey: true });
  await h.wb.screen.fire('keydown', { key: 'n' });
  assert.equal(h.wb.state.view, 'documents');
  await h.wb.screen.fire('keydown', { key: 'n', ctrlKey: true });
  assert.equal(h.wb.state.editor.kind, 'invoice');
  await h.wb.screen.fire('keydown', { key: 'n', metaKey: true });
  assert.equal(h.wb.state.view, 'editor', 'only the documents list takes ⌘N');
  await h.click('Invoices ›');
  await draftInvoice(h);
  await h.click('Invoices ›');
  const base = h.api.db.documents[0];
  h.api.db.documents.push(
    issuedCopy(h, base, { id: 'cn', kind: 'credit_note', number: 'CN-001', draft: { kind: 'credit_note', due_date: null } }),
    issuedCopy(h, base, { id: 'po', kind: 'purchase_order', number: 'PO-001', draft: { kind: 'purchase_order', due_date: null, deliver_by: '2026-12-20' } }),
    issuedCopy(h, base, { id: 'ps', kind: 'packing_slip', number: 'PS-001', draft: { kind: 'packing_slip', due_date: null, ship_date: '2026-12-05' } }),
    issuedCopy(h, base, { id: 'rec', kind: 'receipt', status: 'Paid', number: 'REC-001', draft: { kind: 'receipt', due_date: null, paid_on: '2026-12-04' } }),
    issuedCopy(h, base, { id: 'pro', kind: 'proforma', number: 'PRO-001', draft: { kind: 'proforma', due_date: null, valid_until: '2026-12-30' } }),
    issuedCopy(h, base, { id: 'paid', kind: 'invoice', status: 'Credited', number: 'INV-009', balance: '0.00', draft: {} }),
  );
  await h.wb.refresh(); h.wb.render();
  assert.match(h.text(), /NumberTypeClientIssuedDueAmountBalanceStatus/);
  assert.match(h.text(), /PS-001Packing slipFabrikam4 Dec———IssuedOpen/);
  assert.match(h.text(), /PRO-001Proforma invoiceFabrikam4 Decvalid to 30 Dec\$442\.50—IssuedConvert/);
  assert.match(h.text(), /INV-009InvoiceFabrikam4 Dec18 Dec\$442\.50\$0\.00Credited/);
  await h.click('Credits 1');
  assert.match(h.text(), /CN-001Credit note/);
  assert.doesNotMatch(h.text(), /PO-001/);
  await h.click('Purchasing 2');
  assert.match(h.text(), /PO-001Purchase order.*PS-001Packing slip/);
  await h.click('Paid');
  assert.match(h.text(), /REC-001Receipt.*INV-009/);
  await h.click('All');
  await h.type('Find documents', 'packing');
  assert.match(h.text(), /PS-001/);
  assert.doesNotMatch(h.text(), /PO-001/);
});

test('the Type menu swaps fields per type: suppliers on orders, quantities on slips, a period and categories on expenses', async () => {
  const h = harness();
  await h.setUp();
  await newDoc(h, 'Purchase order');
  assert.equal(h.wb.state.editor.kind, 'purchase_order');
  assert.match(h.wb.state.saveState.text, /Choose a supplier/);
  assert.deepEqual(h.buttons(), ['Download PDF', 'Issue purchase order']);
  // Fabrikam is a client, so a purchase order offers to add a supplier instead.
  await h.type('Supplier', 'Fab');
  assert.deepEqual(h.all().filter(node => node.attributes.role === 'option').map(node => node.textContent), ['+ New supplier "Fab"']);
  await pick(h);
  assert.deepEqual(h.api.db.clients[0].roles, ['supplier']);
  await h.type('Deliver by', '2026-12-24');
  await h.type('Deliver by', '');
  assert.equal(h.wb.state.editor.deliver_by, '2026-12-04', 'a cleared date falls back to the issue date');
  await h.type('Item 1', 'Paper');
  await h.type('Rate 1', '5');
  await h.tick();
  const saved = h.api.requests.filter(item => item.path.endsWith('/documents')).at(-1).body;
  assert.deepEqual([saved.kind, saved.deliver_by, saved.due_date, saved.lines[0].ordered_quantity, saved.lines[0].category], ['purchase_order', '2026-12-04', null, null, '']);
  // Packing slip: quantities only, no totals.
  await h.type('Document type', 'packing_slip');
  assert.equal(h.wb.state.editor.ship_date, '2026-12-04', 'the second date carries across');
  assert.equal(h.wb.state.editor.lines[0].ordered_quantity, '1');
  assert.match(h.text(), /ItemOrderedIn this box/);
  assert.doesNotMatch(h.text(), /Subtotal|Total/);
  assert.ok(h.has('Customer', 'INPUT'));
  await h.type('Ship to', '1 Dock Rd');
  await h.type('Ordered 1', '');
  await h.tick();
  assert.equal(h.api.requests.filter(item => item.path.includes('/documents')).at(-1).body.lines[0].ordered_quantity, null, 'an empty Ordered cell saves');
  assert.equal(h.wb.state.editor.lines[0].ordered_quantity, null);
  await h.type('Ordered 1', 'x');
  assert.equal(h.control('Ordered 1', 'INPUT').attributes['aria-invalid'], 'true');
  await h.type('Ordered 1', '4');
  assert.equal(h.control('Ordered 1', 'INPUT').attributes['aria-invalid'], undefined);
  await h.type('In this box 1', '');
  assert.equal(h.wb.state.editor.lines[0].quantity, '');
  await h.type('In this box 1', '2');
  h.wb.render();
  await h.click('Copy lines from an invoice or purchase order…');
  assert.match(h.text(), /No issued invoices or purchase orders yet/);
  await h.click('Copy lines from an invoice or purchase order…');
  // Expense report: period, dated and categorised lines, subtotals by category.
  await h.type('Document type', 'expense_report');
  assert.deepEqual([h.wb.state.editor.period_start, h.wb.state.editor.period_end, h.wb.state.editor.ship_date, h.wb.state.editor.lines[0].ordered_quantity], ['2026-12-01', '2026-12-31', null, null]);
  assert.match(h.text(), /DescriptionDateCategoryAmount/);
  assert.ok(h.has('Submitted to', 'INPUT'));
  await h.type('Category 1', 'Fuel');
  await h.type('Category 1', '');
  assert.equal(h.wb.state.editor.lines[0].category, '');
  await h.type('Category 1', 'Travel');
  await h.type('Date 1', '2026-12-02');
  await h.type('Date 1', '');
  assert.equal(h.wb.state.editor.lines[0].date, null);
  await h.type('Period to', '');
  assert.equal(h.wb.state.editor.period_end, '2026-12-04');
  await h.type('Period from', '2026-12-02');
  await h.check('Reimbursed', true);
  await h.type('Amount 1', '12');
  await h.tick();
  assert.match(h.text(), /Travel\$12\.00.*Subtotal/);
  const expense = h.api.requests.filter(item => item.path.includes('/documents')).at(-1).body;
  assert.deepEqual([expense.reimbursed, expense.period_start, expense.lines[0].category, expense.lines[0].rate], [true, '2026-12-02', 'Travel', '12']);
  // Receipt: Paid on and a payment method; then back to an invoice clears every kind field.
  await h.type('Document type', 'receipt');
  assert.equal(h.wb.state.editor.lines[0].category, '');
  assert.ok(h.has('Received from', 'INPUT'));
  await h.type('Payment method', 'Cash');
  assert.deepEqual(h.buttons(), ['Download PDF', 'Issue receipt']);
  await h.type('Document type', 'proforma');
  assert.ok(h.has('Valid until', 'SELECT'));
  await h.type('Document type', 'invoice');
  assert.deepEqual([h.wb.state.editor.payment_method_label, h.wb.state.editor.reimbursed, h.wb.state.editor.valid_until], ['', false, null]);
});

test('an issued invoice offers a credit note, a receipt per payment, and shows Credited', async () => {
  const h = harness();
  await h.setUp();
  await draftInvoice(h);
  await h.click('Issue invoice');
  const invoice = h.wb.state.editor;
  assert.ok(h.has('Credit note…'));
  await h.click('Record $442.50');
  assert.ok(!h.has('Credit note…'), 'nothing left to credit once paid');
  assert.match(h.text(), /Bank transferReceiptCorrect…/);
  await h.click('Receipt for payment of $442.50');
  assert.match(h.text(), /REC-001 · Fabrikam/);
  assert.match(h.wb.state.message, /Receipt REC-001 for the payment/);
  assert.match(h.text(), /From INV-001/);
  assert.match(h.text(), /Paid on 4 Dec/);
  assert.ok(!h.has('Repeat monthly…') && !h.has('Credit note…'));
  assert.deepEqual(h.buttons(), ['Download PDF', 'Email…']);
  await h.wb.openDocument(invoice); h.wb.render();
  assert.match(h.text(), /Receipt REC-001Correct…/);
  await h.click('Receipt for payment of $442.50');
  assert.equal(h.wb.state.editor.number, 'REC-001');
  // A second invoice, part paid, credited.
  await h.click('Invoices ›');
  await draftInvoice(h);
  await h.click('Issue invoice');
  await h.type('Amount', '100');
  await h.click('Record $100.00');
  const second = h.wb.state.editor;
  await h.click('Credit note…');
  assert.equal(h.wb.state.editor.kind, 'credit_note');
  assert.match(h.wb.state.message, /Credit note for INV-001\. Up to \$342\.50 can be credited/);
  assert.match(h.text(), /Up to \$342\.50, the balance of INV-001/);
  await h.type('Reason (printed)', 'Returned goods');
  await h.type('Quantity 1', '1');
  await h.tick();
  assert.deepEqual(h.buttons(), ['Download PDF', 'Issue credit note']);
  await h.click('Issue credit note');
  assert.match(h.text(), /CN-001 · Fabrikam/);
  assert.match(h.text(), /Credit for INV-001 · Returned goods/);
  await h.click('Duplicate');
  assert.equal(h.wb.state.editor.reason, 'Returned goods');
  await h.wb.openDocument(second); h.wb.render();
  assert.match(h.text(), /Total\$442\.50Credited\$147\.50Paid\$100\.00Balance\$195\.00/);
  const credit = h.api.db.documents.find(item => item.kind === 'credit_note' && item.state === 'issued');
  await h.wb.openDocument(credit); h.wb.render();
  await h.click('Void…');
  await h.click('Void credit note');
  assert.match(h.text(), /Void/);
  assert.equal(h.api.db.documents.find(item => item.id === second.id).credited, '0.00');
});

test('a credit note started from the menu picks an issued invoice; quotes, proformas and orders convert onward', async () => {
  const h = harness();
  await h.setUp();
  await draftInvoice(h);
  await h.click('Issue invoice');
  await h.click('Invoices ›');
  await newDoc(h, 'Credit note');
  assert.match(h.wb.state.saveState.text, /Choose the invoice this credit note is for/);
  await h.click('Download PDF');
  assert.match(h.text(), /Choose who to bill first/);
  await h.type('For invoice', h.api.db.documents[0].id);
  assert.equal(h.wb.state.editor.client_id, 'client-1');
  await h.type('For invoice', '');
  assert.deepEqual([h.wb.state.editor.source_document_id, h.wb.state.editor.client_id], [null, '']);
  // Quote → proforma → invoice.
  await h.click('Invoices ›');
  await newDoc(h, 'Quote');
  await h.type('Bill to', 'Fab');
  await pick(h);
  await h.type('Item 1', 'Design');
  await h.type('Rate 1', '50');
  await h.tick();
  await h.click('Issue quote');
  await h.click('Proforma invoice');
  assert.equal(h.wb.state.editor.kind, 'proforma');
  assert.match(h.wb.state.message, /Proforma invoice drafted from the quote/);
  await h.tick();
  await h.click('Issue proforma invoice');
  assert.match(h.text(), /Valid until 30 Dec/);
  assert.deepEqual(h.buttons(), ['Download PDF', 'Email…', 'Convert to invoice']);
  await h.click('Convert to invoice');
  assert.match(h.wb.state.message, /Invoice drafted from the proforma invoice/);
  // Purchase order → packing slip, then copy lines into a slip by hand.
  await h.click('Invoices ›');
  await newDoc(h, 'Purchase order');
  await h.type('Supplier', 'Fab');
  await pick(h);
  await h.type('Item 1', 'Paper');
  await h.type('Rate 1', '5');
  await h.tick();
  await h.click('Issue purchase order');
  assert.match(h.text(), /Deliver by 18 Dec/);
  assert.deepEqual(h.buttons(), ['Download PDF', 'Email…', 'Create packing slip']);
  const order = h.wb.state.editor;
  await h.click('Create packing slip');
  assert.match(h.wb.state.message, /Packing slip drafted from the purchase order/);
  await h.tick();
  await h.click('Issue packing slip');
  assert.match(h.text(), /PS-001 · Fab/);
  assert.match(h.text(), /From PO-001/);
  assert.doesNotMatch(h.text(), /Total/, 'a packing slip has no money tiles');
  await h.click('Invoices ›');
  await newDoc(h, 'Packing slip');
  await h.click('Copy lines from an invoice or purchase order…');
  await h.click(`PO-001 · ${order.client.name}`);
  assert.deepEqual([h.wb.state.editor.source_document_id, h.wb.state.editor.lines[0].ordered_quantity, h.wb.state.editor.lines[0].rate], [order.id, '1', '0']);
  await h.wb.openDocument(order); h.wb.render();
  await h.click('Void…');
  await h.click('Void purchase order');
  assert.match(h.text(), /Deliver by 18 DecVoid/);
});

test('contacts are clients, suppliers or both; a supplier starts a purchase order', async () => {
  const h = harness();
  await h.setUp();
  h.api.db.clients.push({ id: 'client-2', business_id: h.wb.state.businessId, name: 'Northwind', email: '', address: '', contact: '', customer_reference: '', terms_days: 14, tax_profile_id: null, archived: false, roles: ['supplier'] });
  await h.wb.refresh();
  await h.click('Contacts');
  assert.match(h.text(), /Choose a contact, or add one/);
  assert.match(h.text(), /NorthwindSupplier/);
  await h.row('Fabrikam');
  assert.equal(h.field('Role').value, 'client');
  assert.deepEqual(h.buttons(), ['New invoice for Fabrikam']);
  await h.type('Role', 'supplier');
  await h.tick();
  assert.deepEqual(h.api.db.clients[0].roles, ['supplier']);
  h.wb.render();
  assert.deepEqual(h.buttons(), ['New purchase order for Fabrikam']);
  await h.type('Role', 'both');
  await h.tick();
  assert.deepEqual(h.api.db.clients[0].roles, ['client', 'supplier']);
  h.wb.render();
  assert.equal(h.field('Role').value, 'both');
  await h.type('Role', 'supplier');
  await h.tick();
  await h.click('New purchase order for Fabrikam');
  assert.equal(h.wb.state.editor.kind, 'purchase_order');
  await h.click('Invoices ›');
  await newDoc(h, 'Packing slip');
  await h.type('Customer', 'Fab');
  assert.deepEqual(h.all().filter(node => node.attributes.role === 'option').map(node => node.textContent), ['Fabrikamap@fabrikam.test', '+ New contact "Fab"'], 'any contact can receive a slip');
  await h.click('Invoices ›');
  await h.click('Contacts');
  await h.click('+ New contact');
  assert.equal(h.field('Role').value, 'client');
});

test('settings add amount in words and the other prefixes; launcher presets open a type or the setting', async () => {
  const h = harness();
  assert.equal(await h.wb.applyPreset({ newKind: 'receipt' }), undefined, 'no business yet: dropped');
  await h.setUp();
  await h.click('Invoice settings');
  await h.click('Invoice design');
  assert.equal(h.field('Amount in words').value, 'off');
  await h.type('Amount in words', 'indian');
  h.wb.render();
  assert.equal(h.field('Amount in words').value, 'indian');
  await h.tick();
  assert.deepEqual(h.api.db.businesses[0].templates[0].amount_in_words, { enabled: true, wording: 'indian' });
  await h.type('Amount in words', 'off');
  await h.tick();
  assert.deepEqual(h.api.db.businesses[0].templates[0].amount_in_words, { enabled: false, wording: 'indian' });
  h.api.db.businesses[0].templates[0].amount_in_words = undefined;
  h.api.db.businesses[0].numbering = { invoice_prefix: 'INV-', quote_prefix: 'QUO-', estimate_prefix: 'EST-', next_counter: 1, padding: 3, reset: 'never' };
  await h.wb.refresh();
  await h.wb.navigate('settings'); h.wb.render();
  assert.equal(h.field('Amount in words').value, 'off', 'a 1.2.1 design reads as off');
  await h.click('Numbering');
  await h.click('Prefixes for other document types');
  assert.equal(h.field('Credit note prefix').value, 'CN-', 'a 1.2.1 profile shows the default prefixes');
  await h.type('Purchase order prefix', 'ORD-');
  await h.tick();
  assert.equal(h.api.db.businesses[0].numbering.purchase_order_prefix, 'ORD-');
  await h.click('Fewer prefixes');
  assert.ok(!h.has('Credit note prefix', 'INPUT'));
  // Presets from the launcher.
  await h.wb.applyPreset({ newKind: 'expense_report' });
  assert.equal(h.wb.state.editor.kind, 'expense_report');
  await h.wb.applyPreset({ setting: 'amount_in_words' });
  assert.deepEqual([h.wb.state.view, h.wb.state.section], ['settings', 'design']);
  assert.equal(h.doc.activeElement, h.field('Amount in words'));
  await h.wb.applyPreset({ newKind: 'toString' });
  await h.wb.applyPreset({ other: true });
  assert.equal(h.wb.state.view, 'settings');
  // A preset that arrives while the view is opening waits for the load.
  const opening = h.wb.open('documents');
  await h.wb.applyPreset({ newKind: 'credit_note' });
  await opening;
  assert.equal(h.wb.state.editor.kind, 'credit_note');
});

// UX-6: the New document menu is transient: Escape and an outside click close it, focus returns, Up/Down move.
test('New document menu closes on Escape and outside click, returns focus, and Up/Down move between items', async () => {
  const h = harness();
  await h.setUp();
  const menu = () => h.all().find(node => node.attributes.role === 'menu');
  const items = () => h.all().filter(node => node.attributes.role === 'menuitem');
  const opener = () => h.control('New document ▾');
  const key = name => h.doc.fire('keydown', { key: name, target: h.doc.activeElement });

  await h.click('New document ▾');
  assert.equal(h.doc.activeElement, items()[0], 'the first item has the focus');
  assert.equal((await key('ArrowDown')).prevented, true);
  assert.equal(h.doc.activeElement, items()[1]);
  await key('ArrowUp');
  await key('ArrowUp');
  assert.equal(h.doc.activeElement, items().at(-1), 'Up from the first wraps to the last');
  await key('ArrowDown');
  assert.equal(h.doc.activeElement, items()[0], 'Down from the last wraps to the first');
  assert.equal((await key('a')).prevented, undefined);

  assert.equal((await key('Escape')).prevented, true);
  assert.equal(menu(), undefined);
  assert.equal(opener().attributes['aria-expanded'], 'false');
  assert.equal(h.doc.activeElement, opener(), 'focus returns to New document ▾');
  assert.equal((await key('Escape')).prevented, undefined, 'a closed menu leaves Escape alone');
  assert.equal((await key('ArrowDown')).prevented, undefined);

  await h.click('New document ▾');
  await h.doc.fire('pointerdown', { target: items()[2] });
  assert.ok(menu(), 'a press inside the menu keeps it open');
  await h.doc.fire('pointerdown', { target: opener() });
  assert.ok(menu(), 'the button toggles on its own click');
  const chip = h.all().find(node => node.dataset.focusKey === 'chip:All');
  chip.focus();
  await h.doc.fire('pointerdown', { target: chip });
  assert.equal(menu(), undefined, 'a press outside closes it');
  assert.equal(h.wb.state.panel, '');
  assert.equal(opener().attributes['aria-expanded'], 'false');
  assert.equal(h.all().includes(chip), true, 'the screen is not rebuilt under the pointer, so the click still lands');
  assert.deepEqual(h.buttons(), ['New document ▾']);
  await h.click('New document ▾');
  assert.ok(menu(), 'it opens again with one click');
});
