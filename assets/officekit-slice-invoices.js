// Invoice workbench. Keep registry destinations explicit for catalogue/routing checks.
window.OfficeKitExtensions.register({
  slice: 'invoices',
  destinations: {
    invoice_manager: { tab: 'invoices', sliceView: 'documents' },
    invoice_proforma: { tab: 'invoices', sliceView: 'documents', preset: { newKind: 'proforma' } },
    invoice_receipt: { tab: 'invoices', sliceView: 'documents', preset: { newKind: 'receipt' } },
    invoice_credit_note: { tab: 'invoices', sliceView: 'documents', preset: { newKind: 'credit_note' } },
    invoice_purchase_order: { tab: 'invoices', sliceView: 'documents', preset: { newKind: 'purchase_order' } },
    invoice_packing_slip: { tab: 'invoices', sliceView: 'documents', preset: { newKind: 'packing_slip' } },
    invoice_expense_report: { tab: 'invoices', sliceView: 'documents', preset: { newKind: 'expense_report' } },
    invoice_amount_in_words: { tab: 'invoices', sliceView: 'documents', preset: { setting: 'amount_in_words' } },
  },
  tabs: ['invoices'],
  openView(view) { return window.OfficeKitInvoices.open(view); },
});

(function invoiceWorkbenchModule() {
  'use strict';
  const ROOT = '/api/invoice-libraries';
  const DRAFT_KEY = 'officekit.invoice-draft.v1';
  const WORKSPACES_KEY = 'officekit.invoice-workspaces.v1';
  const LAST_KEY = 'officekit.invoice-last-workspace.v1';
  // Named thresholds (approved design): live totals/preview/autosave wait for typing to pause.
  const SAVE_DELAY_MS = 400;
  const BACKUP_REMINDER_DAYS = 30;
  const DAY_MS = 86400000;
  const DECIMAL = /^\d{1,13}(?:\.\d{1,8})?$/;
  const ZERO = /^0*(?:\.0*)?$/;
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const TABS = [['documents', 'Documents'], ['clients', 'Contacts'], ['items', 'Items'], ['recurring', 'Recurring'], ['reports', 'Reports']];
  // Per-kind behaviour mirrors KIND_RULES in officekit/invoices/domain.py (approved table, tools batch 1 §2).
  const KIND_FIELD_DEFAULTS = Object.freeze({ due_date: null, valid_until: null, source_document_id: null, reason: '', ship_to: '', ship_date: null, deliver_by: null, paid_on: null, payment_method_label: '', period_start: null, period_end: null, reimbursed: false });
  const COPIED_KIND_FIELDS = ['source_document_id', 'reason', 'ship_to', 'payment_method_label', 'reimbursed'];
  const MAX_CREDIT_REASON = 280;
  const MAX_SHIP_TO = 500;
  const MAX_LINE_CATEGORY = 40;
  const cell = (key, short, label, head, type = '') => Object.freeze({ key, short, label, head, type });
  const PRICE_CELLS = [cell('quantity', 'qty', 'Quantity', 'Qty'), cell('rate', 'rate', 'Rate', 'Rate')];
  const BASE_KIND = { menu: true, date: null, days: 0, prices: true, amount: true, cells: PRICE_CELLS, first: 'Item', role: 'client', party: 'Bill to', quote: false, need: 'Choose who to bill to save this draft.', note: "Issued documents can't be edited; void and duplicate to change them." };
  const kindRule = (label, extra) => Object.freeze({ ...BASE_KIND, label, ...extra });
  const KINDS = Object.freeze({
    invoice: kindRule('Invoice', { date: 'due_date', days: null, note: "Issued invoices can't be edited; void and duplicate to change them." }),
    quote: kindRule('Quote', { date: 'valid_until', days: 30, quote: true, note: 'Issued quotes can be accepted, declined or converted.' }),
    estimate: kindRule('Estimate', { menu: false, date: 'valid_until', days: 30, quote: true, note: 'Issued quotes can be accepted, declined or converted.' }),
    proforma: kindRule('Proforma invoice', { date: 'valid_until', dateLabel: 'Valid until', days: 30 }),
    receipt: kindRule('Receipt', { date: 'paid_on', dateLabel: 'Paid on', party: 'Received from' }),
    credit_note: kindRule('Credit note', { party: 'For invoice', need: 'Choose the invoice this credit note is for.' }),
    purchase_order: kindRule('Purchase order', { date: 'deliver_by', dateLabel: 'Deliver by', days: 14, role: 'supplier', party: 'Supplier', need: 'Choose a supplier to save this draft.' }),
    packing_slip: kindRule('Packing slip', { date: 'ship_date', dateLabel: 'Ship date', prices: false, amount: false, cells: [cell('ordered_quantity', 'ordered', 'Ordered', 'Ordered'), cell('quantity', 'qty', 'In this box', 'In this box')], role: 'any', party: 'Customer', need: 'Choose the customer to save this draft.' }),
    expense_report: kindRule('Expense report', { date: 'period', amount: false, first: 'Description', cells: [cell('date', 'date', 'Date', 'Date', 'date'), cell('category', 'category', 'Category', 'Category', 'text'), cell('rate', 'rate', 'Amount', 'Amount')], role: 'any', party: 'Submitted to', need: 'Choose who the report is for to save this draft.' }),
  });
  // New document ▾ (approved grouping); ⌘N starts an invoice.
  const NEW_MENU = [['Sell', [['invoice', 'Invoice'], ['quote', 'Quote'], ['proforma', 'Proforma invoice'], ['receipt', 'Receipt — cash sale'], ['credit_note', 'Credit note']]], ['Buy & ship', [['purchase_order', 'Purchase order'], ['packing_slip', 'Packing slip']]], ['Spend', [['expense_report', 'Expense report']]]];
  const GROUP_OF_KIND = { credit_note: 'credits', purchase_order: 'purchasing', packing_slip: 'purchasing', expense_report: 'expense', receipt: 'paid' };
  const ROLE_CHOICES = [['client', 'Client'], ['supplier', 'Supplier'], ['both', 'Client and supplier']];
  const WORDINGS = [['off', 'Off'], ['currency', 'Follow the currency'], ['western', 'Million and billion'], ['indian', 'Lakh and crore']];
  const DEFAULT_PREFIXES = Object.freeze({ invoice_prefix: 'INV-', quote_prefix: 'QUO-', estimate_prefix: 'EST-', proforma_prefix: 'PRO-', receipt_prefix: 'REC-', credit_note_prefix: 'CN-', purchase_order_prefix: 'PO-', packing_slip_prefix: 'PS-', expense_report_prefix: 'EXP-' });
  const PREFIXES = [['invoice_prefix', 'Invoice prefix'], ['quote_prefix', 'Quote prefix'], ['proforma_prefix', 'Proforma prefix'], ['receipt_prefix', 'Receipt prefix'], ['credit_note_prefix', 'Credit note prefix'], ['purchase_order_prefix', 'Purchase order prefix'], ['packing_slip_prefix', 'Packing slip prefix'], ['expense_report_prefix', 'Expense report prefix']];
  const CONVERTED = { deposit: 'Deposit invoice drafted from the quote.', full: 'Invoice drafted from the quote.', proforma: 'Proforma invoice drafted from the quote.', invoice: 'Invoice drafted from the proforma invoice.', packing_slip: 'Packing slip drafted from the purchase order.' };
  const PERIODS = [['month', 'This month'], ['quarter', 'This quarter'], ['year', 'This year'], ['last-year', 'Last year'], ['custom', 'Custom…']];
  const SECTIONS = [['business', 'Business details'], ['design', 'Invoice design'], ['taxes', 'Taxes'], ['currencies', 'Currencies'], ['numbering', 'Numbering'], ['payments', 'Payment details'], ['workspace', 'Workspace & backup']];
  const FREQUENCIES = [['weekly', 'Every week'], ['monthly', 'Every month'], ['quarterly', 'Every quarter'], ['yearly', 'Every year']];
  const METHODS = ['Bank transfer', 'Card', 'Cash', 'Cheque', 'UPI', 'Other'];
  const ACCENTS = ['#16749a', '#2f6fe0', '#111827', '#0f766e', '#b91c1c'];
  const COLUMNS = [['description', 'Item'], ['quantity', 'Qty'], ['unit', 'Unit'], ['rate', 'Rate'], ['date', 'Date'], ['amount', 'Amount']];
  const TONES = { Draft: 'draft', Issued: 'sent', 'Partially paid': 'part', Paid: 'paid', Credited: 'paid', Overdue: 'over', Void: 'void', Accepted: 'paid', Declined: 'over', Expired: 'part' };
  const PRESETS = Object.freeze([
    ['USD', 'US dollar', '$', 2], ['EUR', 'Euro', '€', 2], ['GBP', 'British pound', '£', 2],
    ['JPY', 'Japanese yen', '¥', 0], ['INR', 'Indian rupee', '₹', 2], ['CAD', 'Canadian dollar', 'CA$', 2],
    ['AUD', 'Australian dollar', 'A$', 2], ['CHF', 'Swiss franc', 'CHF', 2], ['AED', 'UAE dirham', 'AED', 2],
    ['SGD', 'Singapore dollar', 'S$', 2], ['CNY', 'Chinese yuan', 'CN¥', 2], ['KWD', 'Kuwaiti dinar', 'KWD', 3],
  ]);
  const copy = value => JSON.parse(JSON.stringify(value));

  // Formatting only: all financial arithmetic stays in the authoritative backend.
  function formatMoney(raw, currency) {
    const negative = String(raw).startsWith('-');
    const [whole, fractional = ''] = String(raw).replace(/^-/, '').split('.');
    let integer = whole;
    if (currency.grouping === 'western') integer = whole.replace(/\B(?=(\d{3})+(?!\d))/g, currency.grouping_separator);
    if (currency.grouping === 'indian' && whole.length > 3) integer = `${whole.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, currency.grouping_separator)}${currency.grouping_separator}${whole.slice(-3)}`;
    const fraction = fractional.padEnd(currency.precision, '0').slice(0, currency.precision);
    const sign = negative ? '−' : '';
    const amount = `${sign}${integer}${currency.precision ? currency.decimal_separator + fraction : ''}`;
    return { before: `${currency.symbol}${amount}`, after: `${amount} ${currency.symbol}`, code: `${currency.code} ${amount}` }[currency.placement];
  }

  function currencyPreset(code, uuid) {
    const preset = PRESETS.find(item => item[0] === code);
    if (!preset) throw new Error('Choose a supported preset or enter a custom currency.');
    return { id: uuid(), code: preset[0], name: preset[1], symbol: preset[2], precision: preset[3], placement: 'before', grouping: code === 'INR' ? 'indian' : 'western', decimal_separator: '.', grouping_separator: ',' };
  }

  function newBusiness(uuid) {
    const currency = currencyPreset('USD', uuid);
    const template = { id: uuid(), name: 'Classic', layout: 'Classic', paper: 'A4', logo_id: null, logo_size: 'medium', logo_placement: 'left', accent: '#16749a', labels: {}, columns: ['description', 'quantity', 'rate', 'amount'], footer: '', amount_in_words: { enabled: false, wording: 'currency' } };
    const noTax = { id: uuid(), name: 'No tax', inclusive: false, rows: [] };
    return { profile_name: '', name: '', address: '', contact: '', registrations: [], currencies: [currency], default_currency_id: currency.id, tax_profiles: [noTax], default_tax_profile_id: noTax.id, templates: [template], default_template_id: template.id, payment_methods: [], numbering: { ...DEFAULT_PREFIXES, next_counter: 1, padding: 3, reset: 'never' } };
  }

  // Calendar helpers work on ISO dates (YYYY-MM-DD) in UTC so no time zone shifts a day.
  const dateParts = iso => iso.split('-').map(Number);
  const utc = iso => { const [year, month, day] = dateParts(iso); return Date.UTC(year, month - 1, day); };
  const isoOf = ms => new Date(ms).toISOString().slice(0, 10);
  const addDays = (iso, days) => isoOf(utc(iso) + days * DAY_MS);
  const daysBetween = (from, to) => Math.round((utc(to) - utc(from)) / DAY_MS);
  function addMonths(iso, count) {
    const [year, month, day] = dateParts(iso);
    const index = year * 12 + month - 1 + count;
    const last = new Date(Date.UTC(Math.floor(index / 12), index % 12 + 1, 0)).getUTCDate();
    return isoOf(Date.UTC(Math.floor(index / 12), index % 12, Math.min(day, last)));
  }
  function shortDate(iso, today) {
    if (!iso) return '—';
    const [year, month, day] = dateParts(iso);
    return `${day} ${MONTHS[month - 1]}${today.startsWith(String(year)) ? '' : ` ${year}`}`;
  }
  function ago(then, current) {
    const minutes = Math.floor((current - then) / 60000);
    if (minutes < 1) return 'just now';
    if (minutes < 60) return `${minutes} min ago`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `${hours} h ago`;
    const days = Math.floor(hours / 24);
    if (days === 1) return 'yesterday';
    if (days < 14) return `${days} days ago`;
    if (days < 60) return `${Math.floor(days / 7)} weeks ago`;
    return `${Math.floor(days / 30)} months ago`;
  }
  function period(key, today, custom) {
    const [year, month] = dateParts(today);
    const monthStart = `${today.slice(0, 7)}-01`;
    if (key === 'month') return { start: monthStart, end: addDays(addMonths(monthStart, 1), -1) };
    if (key === 'quarter') { const start = `${year}-${String(Math.floor((month - 1) / 3) * 3 + 1).padStart(2, '0')}-01`; return { start, end: addDays(addMonths(start, 3), -1) }; }
    if (key === 'year') return { start: `${year}-01-01`, end: `${year}-12-31` };
    if (key === 'last-year') return { start: `${year - 1}-01-01`, end: `${year - 1}-12-31` };
    return custom;
  }
  function rangeLabel(range) {
    const [startYear, startMonth, startDay] = dateParts(range.start); const [endYear, endMonth, endDay] = dateParts(range.end);
    return `${startDay} ${MONTHS[startMonth - 1]}${startYear === endYear ? '' : ` ${startYear}`} – ${endDay} ${MONTHS[endMonth - 1]} ${endYear}`;
  }
  function occurrence(anchor, frequency, index) {
    return frequency === 'weekly' ? addDays(anchor, index * 7) : addMonths(anchor, { monthly: 1, quarterly: 3, yearly: 12 }[frequency] * index);
  }
  function nextRun(schedule, today) {
    for (let index = 0; index < (schedule.end_count || 10000); index += 1) {
      const date = occurrence(schedule.anchor_date, schedule.frequency, index);
      if (schedule.end_date && date > schedule.end_date) break;
      if (date >= today) return date;
    }
    return '';
  }

  // Document grouping drives the chips, tiles and row hints; status text comes from the server.
  function docGroup(record) {
    if (record.state === 'draft') return 'draft';
    if (record.kind !== 'invoice') return GROUP_OF_KIND[record.kind] || 'quote';
    return { Paid: 'paid', Credited: 'paid', Overdue: 'overdue', Void: 'void' }[record.status] || 'unpaid';
  }
  const issuedQuote = record => KINDS[record.kind].quote && record.status === 'Issued';
  function statusLabel(record, today) {
    if (record.status === 'Overdue') { const days = daysBetween(record.draft.due_date, today); return `Overdue ${days} day${days === 1 ? '' : 's'}`; }
    if (record.status === 'Partially paid') return 'Part paid';
    if (issuedQuote(record)) return 'Quote';
    return record.status;
  }
  const statusTone = record => (issuedQuote(record) ? 'quote' : TONES[record.status] || 'draft');
  const nextStep = record => ({ draft: 'Issue', unpaid: 'Record payment', overdue: 'Record payment', quote: 'Convert' }[docGroup(record)] || 'Open');
  function dueText(record, today) {
    const key = KINDS[record.kind].date;
    if (key === 'due_date') return shortDate(record.draft.due_date, today);
    return key === 'valid_until' ? `valid to ${shortDate(record.draft.valid_until, today)}` : '—';
  }
  // Every kind-checked field reset, then the kind's own second date (carried across a type change when it has one).
  function kindFields(kind, issue, terms, carried) {
    const rule = KINDS[kind]; const fields = { ...KIND_FIELD_DEFAULTS };
    if (rule.date === 'period') { const range = period('month', issue); fields.period_start = range.start; fields.period_end = range.end; }
    else if (rule.date) fields[rule.date] = carried || addDays(issue, rule.days ?? terms);
    return fields;
  }
  const nameOf = line => line.description.split('\n')[0];
  const detailsOf = line => line.description.split('\n').slice(1).join('\n');
  const joinDescription = (name, details) => (details ? `${name}\n${details}` : name);
  const blankLine = () => ({ description: '', item_id: null, quantity: '1', rate: '0', unit: '', date: null, tax_exempt: false, section: '', category: '', ordered_quantity: null });
  // Contacts saved before roles existed are clients.
  const rolesOf = contact => contact.roles || ['client'];
  const fitsRole = (contact, role) => role === 'any' || rolesOf(contact).includes(role);
  function taxSentence(profile) {
    if (!profile.rows.length) return `${profile.name}: no tax`;
    return `${profile.rows.map(row => `${row.label} ${row.rate}%`).join(' + ')}, ${profile.inclusive ? 'included in prices' : 'added on top'}`;
  }

  function create(deps) {
    const { document: doc, fetch: fetchImpl, invoke, uuid, storage, now, clock, download, objectUrl, revokeUrl, openEmail, apiUrl, setTimer, clearTimer, goToTools } = deps;
    const state = { library: null, businesses: [], businessId: '', clients: [], items: [], documents: [], schedules: [], bindings: [], missing: {}, view: 'documents', editor: null, settings: null, wizard: null, logoPreviewUrl: '', logoPreviewId: '', search: '', chip: 'all', home: null, report: null, period: 'month', custom: { start: '', end: '' }, reportCurrencyId: '', selection: null, record: null, catalogueSearch: '', section: 'business', expanded: '', panel: '', lineExtras: -1, history: null, restore: null, payments: [], approvals: [], error: '', message: '', busy: false, previewUrl: '', previewNote: '', saveState: null, conflict: false, recovery: null, fieldErrors: {}, focusKey: '', autoOpened: false, profileWizardDismissed: false, pendingPreset: null, opening: false };
    const fields = new Map();
    const focusables = new Map();
    let live = {};
    const payment = { amount: '', date: '', method: 'Bank transfer', reference: '' };
    const panelInput = { frequency: 'monthly', anchor: '', reason: '', amount: '' };
    const screen = doc.createElement('section');
    screen.id = 'tab-invoices'; screen.className = 'hidden ok-invoices'; screen.setAttribute('aria-labelledby', 'invoice-heading');
    doc.getElementById('app-main').append(screen);
    screen.addEventListener('keydown', event => {
      if ((event.metaKey || event.ctrlKey) && event.key === 'n' && state.view === 'documents' && business()) { event.preventDefault(); void run(() => newDocument('invoice')); }
    });
    // The New document menu is transient: Escape and a press outside close it; Up and Down move between its items.
    // In the capture phase, so it runs before the shell's "Escape goes back to Tools" on the document.
    doc.addEventListener?.('keydown', event => {
      if (state.panel !== 'new-menu' || !live.menu || !(event.target === doc.body || screen.contains(event.target))) return;
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); state.panel = ''; render('New document ▾'); return; }
      const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
      if (!step) return;
      event.preventDefault();
      const items = live.menuItems;
      const at = items.indexOf(doc.activeElement);
      items[at < 0 ? (step > 0 ? 0 : items.length - 1) : (at + step + items.length) % items.length].focus();
    }, true);
    // Only the menu is removed: rebuilding the screen on pointerdown would swallow the click that follows.
    doc.addEventListener?.('pointerdown', event => {
      if (state.panel !== 'new-menu' || !live.menu || live.menu.contains(event.target) || live.menuButton.contains(event.target)) return;
      state.panel = ''; live.menu.remove(); live.menu = null; live.menuButton.setAttribute('aria-expanded', 'false');
    });
    const prefix = () => `${ROOT}/${encodeURIComponent(state.library.id)}`;
    const business = () => state.businesses.find(item => item.id === state.businessId);
    const today = () => now();

    function node(tag, className = '', text = '', parent = null) {
      const element = doc.createElement(tag);
      if (className) element.className = className;
      if (text) element.textContent = text;
      if (parent) parent.append(element);
      return element;
    }
    function keyed(element, key) { element.dataset.focusKey = key; focusables.set(key, element); return element; }
    function button(label, handler, parent, primary = false) {
      const element = keyed(node('button', `btn${primary ? ' btn-primary' : ''}`, label, parent), label);
      element.type = 'button'; element.disabled = state.busy;
      element.addEventListener('click', () => run(handler));
      return element;
    }
    function link(label, handler, parent, className = 'ok-text-link') {
      // .link keeps the shared icon decorator and the action bar from treating it as a button.
      const element = keyed(node('button', `${className} link`, label, parent), `link:${label}`);
      element.type = 'button'; element.dataset.inlineAction = 'true';
      element.addEventListener('click', () => run(handler));
      return element;
    }
    // A labelled control bound to record[key]; text fields update as you type.
    function field(parent, label, record, key, options = {}) {
      const wrapper = node('label', `ok-invoice-field${options.className ? ` ${options.className}` : ''}`, '', parent);
      node('span', 'ok-inv-label', label, wrapper);
      const tag = options.choices ? 'select' : options.multiline ? 'textarea' : 'input';
      const input = node(tag, { select: 'select', textarea: 'textarea', input: 'input' }[tag], '', wrapper);
      const id = `invoice-${fields.size}`; input.id = id; wrapper.htmlFor = id;
      if (options.choices) options.choices.forEach(([value, text]) => { const option = node('option', '', text, input); option.value = value; });
      else if (!options.multiline) input.type = options.type || 'text';
      if (options.type === 'checkbox') input.checked = record[key] === true;
      else input.value = String(record[key] ?? '');
      if (options.placeholder) input.placeholder = options.placeholder;
      if (options.maxLength) input.maxLength = options.maxLength;
      if (options.required) { input.required = true; input.setAttribute('aria-required', 'true'); }
      keyed(input, options.focusKey || `field:${label}`);
      const error = state.fieldErrors[options.errorKey || key];
      if (error) { input.setAttribute('aria-invalid', 'true'); node('span', 'ok-invoice-field-error', error, wrapper).setAttribute('role', 'alert'); }
      const typing = !options.choices && options.type !== 'date' && options.type !== 'checkbox' && options.type !== 'color';
      input.addEventListener(typing ? 'input' : 'change', () => {
        record[key] = options.type === 'checkbox' ? input.checked : options.number ? Number(input.value) : input.value;
        delete state.fieldErrors[options.errorKey || key];
        if (options.onChange) options.onChange(input.value);
      });
      fields.set(id, { input, record, key, label });
      return input;
    }
    // Requests that fail together share one reconnection.
    let reattaching = null;
    /** The helper forgets the open folder when it stops after a while without use. The page's own data stays as it is. */
    async function reattach() {
      reattaching ||= invoke('invoice_library_reconnect', { bindingId: state.library.id }).finally(() => { reattaching = null; });
      try { await reattaching; return true; } catch { return false; }
    }
    async function request(path, method = 'GET', body = null, binary = false, again = true) {
      const options = { method, headers: { 'Content-Type': 'application/json' } };
      if (body !== null) options.body = JSON.stringify(body);
      const response = await fetchImpl(apiUrl(path), options);
      if (!response.ok) {
        let payload;
        try { payload = (await response.json()) || {}; } catch { payload = {}; }
        // Refused before anything was done, so sending it again cannot do it twice.
        if (again && state.library && payload.error?.code === 'LIBRARY_NOT_FOUND' && await reattach()) return request(path, method, body, binary, false);
        const error = new Error(payload.error?.message || payload.detail || `Invoice request failed (${response.status}).`);
        error.status = response.status; error.code = payload.error?.code; error.details = payload.error?.details || []; throw error;
      }
      if (binary) return response.blob();
      const result = await response.json();
      if (!result || typeof result !== 'object') throw new Error('OfficeKit returned an invalid invoice response.');
      return result;
    }
    async function page(resource, query = '') {
      let cursor = ''; const items = []; const seen = new Set();
      do {
        const result = await request(`${prefix()}/${resource}${query}${cursor ? `${query ? '&' : '?'}cursor=${encodeURIComponent(cursor)}` : ''}`);
        if (!Array.isArray(result.items) || (result.next_cursor && seen.has(result.next_cursor))) throw new Error('OfficeKit returned an invalid invoice list.');
        items.push(...result.items); cursor = result.next_cursor; seen.add(cursor);
      } while (cursor);
      return items;
    }
    function adopted(result) {
      const next = result.library_revision;
      if (!Number.isInteger(next)) throw new Error('OfficeKit returned an invalid library revision.');
      state.library.revision = next;
      return result;
    }
    async function mutate(resource, body, method = 'POST') { return adopted(await request(`${prefix()}/${resource}`, method, { ...body, expected_revision: state.library.revision })); }

    // Local memory of workspaces (business name, profiles, when opened, last backup); never file contents.
    function readJson(key, fallback) {
      try { return JSON.parse(storage.getItem(key) || 'null') || fallback; } catch { return fallback; }
    }
    function writeJson(key, value) {
      try { storage.setItem(key, JSON.stringify(value)); return true; } catch { return false; }
    }
    function remembered(id) { return readJson(WORKSPACES_KEY, {})[id] || {}; }
    function remember(patch) {
      const all = readJson(WORKSPACES_KEY, {}); const id = state.library.id;
      all[id] = { firstAt: clock(), ...all[id], ...patch };
      writeJson(WORKSPACES_KEY, all); writeJson(LAST_KEY, id);
    }
    function persistDraft() {
      if (!state.editor || !state.library) return;
      if (!writeJson(DRAFT_KEY, { libraryId: state.library.id, businessId: state.editor.business_id, editor: state.editor })) state.message = 'Draft recovery storage is unavailable. Keep this window open until the draft saves.';
    }
    function restoreDraft() {
      try {
        const saved = JSON.parse(storage.getItem(DRAFT_KEY) || 'null');
        if (saved && saved.libraryId === state.library.id) state.recovery = saved;
      } catch { state.message = 'A previous draft recovery copy could not be read.'; }
    }
    function forgetDraft() { try { storage.removeItem(DRAFT_KEY); } catch { /* best effort */ } state.recovery = null; }

    // Debounced saving: one request in flight; edits during it trigger one follow-up save.
    function autosaver(save) {
      let timer = null; let running = null; let again = false;
      async function fire() {
        timer = null;
        if (running) { again = true; return running; }
        running = save().finally(() => { running = null; });
        await running;
        if (again) { again = false; await fire(); }
        return undefined;
      }
      return {
        schedule() { if (timer !== null) clearTimer(timer); timer = setTimer(() => { void fire(); }, SAVE_DELAY_MS); },
        async flush() {
          while (timer !== null || running) {
            if (timer !== null) { clearTimer(timer); await fire(); } else await running;
          }
        },
      };
    }
    const draftSaver = autosaver(saveDraftNow);
    const recordSaver = autosaver(saveRecordNow);
    const settingsSaver = autosaver(saveSettingsNow);
    async function flushAll() { await draftSaver.flush(); await recordSaver.flush(); await settingsSaver.flush(); }

    async function refresh() {
      state.library = await request(prefix());
      state.businesses = await page('businesses');
      if (!state.businesses.some(item => item.id === state.businessId)) state.businessId = state.businesses[0]?.id || '';
      if (state.businessId) {
        const query = `?business_id=${encodeURIComponent(state.businessId)}`;
        [state.clients, state.items, state.documents, state.schedules] = await Promise.all(['clients', 'items', 'documents', 'schedules'].map(resource => page(resource, query)));
      } else { state.clients = []; state.items = []; state.documents = []; state.schedules = []; }
      remember({ name: business()?.name || state.library.label, profiles: state.businesses.length, openedAt: clock() });
      await loadHome();
    }
    async function loadHome() {
      state.home = null;
      if (!business()) return;
      const range = period('month', today());
      try { state.home = await request(`${prefix()}/reports?business_id=${encodeURIComponent(state.businessId)}&start=${range.start}&end=${today()}&currency_id=${encodeURIComponent(business().default_currency_id)}`); }
      catch { state.home = null; } // Tiles show "—"; the list still works without the summary.
    }
    async function catchUp() {
      if (!state.schedules.some(schedule => !schedule.paused)) return;
      const batch = await mutate('recurring-draft-batches', { approved_schedule_ids: [] });
      state.approvals = batch.approval_required;
      if (batch.created_document_ids.length) { await refresh(); state.message = `${batch.created_document_ids.length} recurring drafts are ready for review.`; }
    }
    async function loadBindings() {
      const result = await request(ROOT);
      if (!Array.isArray(result.items)) throw new Error('OfficeKit returned an invalid folder list.');
      state.bindings = result.items;
    }
    async function entered() { state.view = 'documents'; state.editor = null; state.settings = null; state.restore = null; await refresh(); restoreDraft(); await catchUp(); if (!state.opening) await consumePreset(); }
    async function chooseFolder() {
      const selection = await invoke('file_selection_open', { mode: 'folder', access: 'read-write' });
      if (selection === null) return;
      state.library = await request(ROOT, 'POST', { selection_id: selection.id });
      await entered();
    }
    async function reconnect(id) {
      try { state.library = await invoke('invoice_library_reconnect', { bindingId: id }); }
      catch (error) { state.missing[id] = true; throw error; }
      delete state.missing[id];
      await entered();
    }
    async function open(view = 'documents') {
      screen.className = 'ok-invoices';
      await run(async () => {
        state.opening = true; state.pendingPreset = null;
        try {
          if (state.library) {
            try { await flushAll(); state.view = view; state.editor = null; state.settings = null; await refresh(); await catchUp(); return; }
            catch (error) {
              if (error.code !== 'LIBRARY_NOT_FOUND') throw error;
              // Its folder could not be opened again: the list offers Locate….
              state.missing[state.library.id] = true; state.library = null;
            }
          }
          await loadBindings();
          const last = readJson(LAST_KEY, '');
          const binding = state.bindings.find(item => item.id === last);
          // A missing last folder is shown on its row (Locate…), not as an error.
          if (binding && !state.autoOpened) { state.autoOpened = true; await reconnect(binding.id).catch(() => {}); }
        } finally { state.opening = false; await consumePreset(); }
      });
    }
    // Launcher presets (TB-11) arrive as the shell opens the tool: kept until the opening load finishes.
    function applyPreset(preset) {
      state.pendingPreset = preset;
      return state.opening ? undefined : run(consumePreset);
    }
    async function consumePreset() {
      const preset = state.pendingPreset;
      if (!preset || !business()) return; // no business yet: kept, so the new folder opens on the document asked for
      state.pendingPreset = null;
      if (Object.hasOwn(KINDS, preset.newKind)) { newDocument(preset.newKind); return; }
      if (preset.setting !== 'amount_in_words') return;
      state.section = 'design'; await navigate('settings'); state.focusKey = 'field:Amount in words';
    }
    function currentKey() { return doc.activeElement?.dataset?.focusKey || ''; }
    async function run(work) {
      if (state.busy) return;
      const key = currentKey();
      state.busy = true; state.error = ''; render(key);
      try { await work(); }
      catch (error) {
        state.error = error.message;
        if (error.status === 409) { persistDraft(); state.error += ' Your draft is kept on this Mac. Reload the folder before reviewing changes.'; }
        if (error.status === 422 && error.details.length) state.error += ` ${error.details[0].message || 'Review the invoice details and try again.'}`;
      } finally {
        state.busy = false;
        const focus = state.focusKey || key; state.focusKey = '';
        render(focus);
      }
    }
    async function navigate(view) {
      await flushAll();
      state.message = ''; state.error = ''; state.panel = ''; state.saveState = null; state.conflict = false; state.fieldErrors = {}; state.restore = null; state.lineExtras = -1;
      if (view === 'documents' || view === 'clients' || view === 'items') { state.editor = null; clearPreview(); }
      if (view === 'clients' || view === 'items') { state.selection = null; state.record = null; state.catalogueSearch = ''; }
      if (view === 'settings') { state.settings = copy(business()); state.expanded = ''; }
      state.view = view;
      if (view === 'reports') await loadReport();
      if (view === 'settings' && state.section === 'design') await loadDesignPreview();
    }

    function render(focusKey = currentKey()) {
      fields.clear(); focusables.clear(); live = {};
      screen.replaceChildren();
      if (!state.library) renderStart();
      else {
        if (!state.businesses.length && !state.wizard && !state.profileWizardDismissed) startProfileWizard('new');
        VIEWS[state.view]();
        if (state.wizard) renderProfileWizard();
      }
      focusables.get(focusKey)?.focus();
      if (live.alert) live.alert.focus();
    }
    function banner(parent) {
      if (state.error && !state.wizard) { const error = node('p', 'ok-invoice-error', state.error, parent); error.setAttribute('role', 'alert'); error.tabIndex = -1; live.alert = error; }
      if (state.message) node('p', 'ok-inv-banner', state.message, parent).setAttribute('role', 'status');
    }
    function footer(status, parent = screen) {
      const bar = node('footer', 'ok-invoice-actions', '', parent);
      const text = node('span', 'ok-action-dock__status ok-inv-status', '', bar); text.setAttribute('role', 'status');
      if (status) paintStatus(text, status);
      live.status = text;
      return bar;
    }
    function paintStatus(target, status) {
      target.replaceChildren();
      node('span', '', status.text, target);
      // data-tone, not data-state: the shared bar hides data-state="error" messages (they become popups).
      target.dataset.tone = status.tone || '';
      if (status.reload) link('Reload', reloadAfterConflict, target);
    }
    function setSave(status) { state.saveState = status; if (live.status) paintStatus(live.status, status); }

    function profileLabel(profile) { const currency = profile.currencies.find(item => item.id === profile.default_currency_id); return `${profile.profile_name || profile.name} · ${currency.code}`; }
    function profileSwitch(parent) {
      const select = keyed(node('select', 'ok-inv-profile', '', parent), 'profile');
      select.setAttribute('aria-label', 'Business profile');
      state.businesses.forEach(item => { const option = node('option', '', profileLabel(item), select); option.value = item.id; });
      select.value = state.businessId;
      select.addEventListener('change', () => run(async () => {
        await flushAll();
        state.businessId = select.value; state.editor = null; state.selection = null; state.record = null; state.reportCurrencyId = '';
        await refresh();
        if (state.view === 'settings') state.settings = copy(business());
        if (state.view === 'reports') await loadReport();
      }));
    }
    function head(title, crumb) {
      const bar = node('header', 'ok-inv-head', '', screen);
      link(crumb === 'tools' ? 'All tools ›' : 'Invoices ›', crumb === 'tools' ? () => goToTools() : () => navigate('documents'), bar, 'ok-inv-crumb');
      node('h1', 'ok-inv-title', title, bar).id = 'invoice-heading';
      return bar;
    }
    function homeHead() {
      const bar = head('Invoices', 'tools');
      if (!business()) return;
      profileSwitch(bar);
      node('span', 'ok-inv-spacer', '', bar);
      const tabs = node('nav', 'ok-inv-tabs', '', bar); tabs.setAttribute('role', 'tablist'); tabs.setAttribute('aria-label', 'Invoice sections');
      TABS.forEach(([key, label]) => {
        const tab = keyed(node('button', 'ok-inv-tab', label, tabs), `tab:${key}`); tab.type = 'button'; tab.setAttribute('role', 'tab'); tab.setAttribute('aria-selected', String(state.view === key));
        tab.addEventListener('click', () => run(() => navigate(key)));
      });
      const gear = keyed(node('button', 'ok-inv-gear link', '⚙', bar), 'gear'); gear.type = 'button'; gear.title = 'Invoice settings'; gear.setAttribute('aria-label', 'Invoice settings');
      gear.addEventListener('click', () => run(() => navigate('settings')));
    }
    function chip(parent, label, selected, handler) {
      const element = keyed(node('button', 'ok-inv-chip', label, parent), `chip:${label}`);
      element.type = 'button'; element.setAttribute('role', 'tab'); element.setAttribute('aria-selected', String(selected));
      element.addEventListener('click', () => run(handler));
      return element;
    }
    function statusChip(record, parent) { return node('span', `ok-inv-st ${statusTone(record)}`, statusLabel(record, today()), parent); }
    function moneyOf(record, key) { return formatMoney(record[key], record.currency); }

    // ---- Start: first run, earlier workspaces, restore ----
    function renderStart() {
      const wrap = node('div', 'ok-inv-start', '', screen);
      const card = node('div', 'ok-inv-card', '', wrap);
      banner(card);
      if (state.restore) { renderRestore(card); return; }
      const known = state.bindings, kind = state.pendingPreset?.newKind, asked = kind === 'proforma' ? 'proforma invoice' : String(kind || '').replaceAll('_', ' ');
      node('h1', 'ok-inv-card-title', known.length ? 'Open an invoice workspace' : asked ? `Create ${/^[aeiou]/.test(asked) ? 'an' : 'a'} ${asked}` : 'Start invoicing', card).id = 'invoice-heading';
      if (!known.length) {
        node('p', 'ok-inv-muted', 'Invoices, clients and PDFs are kept in one folder on this Mac. Put it in iCloud Drive or Dropbox if you want a copy elsewhere.', card);
        const steps = node('ol', 'ok-inv-steps', '', card);
        ['Pick a folder', 'Add your business name, currency and tax (1 minute)', `Create your first ${asked || 'invoice'}`].forEach((text, index) => { const item = node('li', '', '', steps); node('em', '', String(index + 1), item); node('span', '', text, item); });
      } else {
        const list = node('ul', 'ok-inv-workspaces', '', card);
        known.forEach(binding => {
          const memory = remembered(binding.id); const missing = state.missing[binding.id];
          const row = node('li', missing ? 'missing' : '', '', list);
          node('span', 'ok-inv-ws-icon', missing ? '⚠' : '📒', row);
          const text = node('span', 'ok-inv-ws-text', '', row);
          node('b', '', memory.name || binding.label, text);
          const facts = [`${binding.label} folder`];
          if (memory.profiles) facts.push(`${memory.profiles} profile${memory.profiles === 1 ? '' : 's'}`);
          if (missing) facts.push('folder moved or missing');
          else if (memory.openedAt) facts.push(`opened ${ago(memory.openedAt, clock())}`);
          node('small', '', facts.join(' · '), text);
          if (missing) link('Locate…', chooseFolder, row);
          else link('Open', () => reconnect(binding.id), row).setAttribute('aria-label', `Open ${memory.name || binding.label}`);
        });
      }
      const actions = node('div', 'ok-inv-card-actions', '', card);
      button('Choose a folder…', chooseFolder, actions, true);
      node('span', 'ok-inv-muted', 'or', actions);
      link('Restore from a backup…', () => { state.restore = { backup: null, parent: null }; }, actions);
    }
    function renderRestore(card) {
      const restore = state.restore;
      node('h1', 'ok-inv-card-title', 'Restore from a backup', card).id = 'invoice-heading';
      node('p', 'ok-inv-muted', 'The backup becomes a new workspace in a folder you choose. Existing workspaces are never changed.', card);
      const rows = node('ol', 'ok-inv-steps', '', card);
      [['backup', 'Backup file', 'Choose backup file', { mode: 'files', access: 'read' }], ['parent', 'Put the new workspace in', 'Choose destination folder', { mode: 'folder', access: 'read-write' }]].forEach(([key, label, action, picker], index) => {
        const item = node('li', '', '', rows); node('em', '', String(index + 1), item);
        node('span', '', `${label}: ${restore[key] ? restore[key].displayNames.join(', ') : 'not chosen'}`, item);
        link(restore[key] ? 'Change…' : 'Choose…', async () => { const selected = await invoke('file_selection_open', picker); if (selected !== null) restore[key] = selected; }, item).setAttribute('aria-label', action);
      });
      const bar = footer({ text: 'Includes profiles, clients, items, invoices, payments, logos and history.' }, card);
      const go = button('Restore & open', async () => {
        state.library = await request('/api/invoice-restorations', 'POST', { selection_id: restore.parent.id, backup_selection_id: restore.backup.id });
        await entered(); state.message = 'Backup restored into a new workspace.';
      }, bar, true);
      go.disabled = state.busy || !restore.backup || !restore.parent;
      link('Cancel', () => { state.restore = null; }, bar);
    }

    // ---- Home: tiles, chips, search, documents ----
    function renderDocuments() {
      homeHead();
      const body = node('div', 'ok-inv-body ok-inv-pad', '', screen);
      banner(body);
      if (!business()) {
        node('p', 'ok-inv-muted', 'Add your business details to start invoicing.', body);
        if (!state.wizard) button('Add business details', () => startProfileWizard('new'), footer(null, body), true);
        return;
      }
      backupReminder(body);
      tiles(body);
      const bar = node('div', 'ok-inv-filter', '', body);
      const chips = node('div', 'ok-inv-chips', '', bar); chips.setAttribute('role', 'tablist'); chips.setAttribute('aria-label', 'Document status');
      const counts = { all: 0, draft: 0, unpaid: 0, overdue: 0, paid: 0, quote: 0, void: 0, credits: 0, purchasing: 0, expense: 0 };
      state.documents.forEach(record => { counts[docGroup(record)] += 1; });
      counts.unpaid += counts.overdue;
      [['all', 'All'], ['draft', 'Drafts'], ['unpaid', 'Unpaid'], ['overdue', 'Overdue'], ['paid', 'Paid'], ['quote', 'Quotes'], ['credits', 'Credits'], ['purchasing', 'Purchasing']].forEach(([key, label]) => {
        chip(chips, counts[key] && !['all', 'paid'].includes(key) ? `${label} ${counts[key]}` : label, state.chip === key, () => { state.chip = key; });
      });
      const search = keyed(node('input', 'ok-inv-find', '', bar), 'search'); search.type = 'search'; search.value = state.search; search.placeholder = 'Number, client or amount'; search.setAttribute('aria-label', 'Find documents');
      const host = node('div', 'ok-inv-table-host', '', body);
      search.addEventListener('input', () => { state.search = search.value; documentTable(host); });
      documentTable(host);
      if (state.recovery) link('Review a draft kept on this Mac', async () => { state.businessId = state.recovery.businessId; state.editor = state.recovery.editor; state.view = 'editor'; }, body);
      const actions = footer({ text: `Saved in the ${state.library.label} folder` }, body);
      const menuOpen = state.panel === 'new-menu';
      // Reads the state at click time: an outside press may have closed the menu without rebuilding the screen.
      const add = button('New document ▾', () => { const open = state.panel === 'new-menu'; state.panel = open ? '' : 'new-menu'; state.focusKey = open ? 'New document ▾' : 'link:Invoice'; }, actions, true);
      live.menuButton = add;
      add.setAttribute('aria-haspopup', 'menu'); add.setAttribute('aria-expanded', String(menuOpen));
      if (menuOpen) newMenu(actions);
    }
    function newMenu(parent) {
      const menu = node('div', 'ok-inv-menu', '', parent); menu.setAttribute('role', 'menu'); menu.setAttribute('aria-label', 'New document');
      live.menu = menu; live.menuItems = [];
      NEW_MENU.forEach(([group, kinds]) => {
        const section = node('div', 'ok-inv-menu-group', '', menu); section.setAttribute('role', 'group'); section.setAttribute('aria-label', group);
        node('span', 'ok-inv-menu-head', group, section);
        kinds.forEach(([kind, label]) => {
          const item = link(label, () => newDocument(kind), section, 'ok-text-link ok-inv-menu-item'); item.setAttribute('role', 'menuitem');
          live.menuItems.push(item);
          if (kind === 'invoice') node('kbd', 'ok-inv-kbd', '⌘N', section);
        });
      });
    }
    function backupReminder(parent) {
      const memory = remembered(state.library.id);
      const since = memory.backupAt || memory.firstAt;
      const days = Math.floor((clock() - since) / DAY_MS);
      if (!state.documents.length || !(days > BACKUP_REMINDER_DAYS)) return;
      const line = node('p', 'ok-inv-reminder', memory.backupAt ? `Last backup was ${days} days ago. ` : 'This workspace has not been backed up yet. ', parent);
      link('Back up now', backupNow, line);
    }
    function tiles(parent) {
      const grid = node('div', 'ok-inv-tiles', '', parent);
      const home = state.home; const currency = business().currencies.find(item => item.id === business().default_currency_id);
      const value = key => (home ? formatMoney(home[key], currency) : '—');
      const unpaid = state.documents.filter(record => ['unpaid', 'overdue'].includes(docGroup(record)));
      const overdue = unpaid.filter(record => record.status === 'Overdue');
      const oldest = Math.max(0, ...overdue.map(record => daysBetween(record.draft.due_date, today())));
      const drafts = state.documents.filter(record => record.state === 'draft');
      const recurring = drafts.filter(record => record.recurrence_key).length;
      [['unpaid', 'Outstanding', value('outstanding'), `${unpaid.length} invoice${unpaid.length === 1 ? '' : 's'}`, ''],
        ['overdue', 'Overdue', value('overdue'), overdue.length ? `${overdue.length} · oldest ${oldest} days` : 'Nothing overdue', overdue.length ? 'bad' : ''],
        ['paid', `Paid in ${MONTH_NAMES[dateParts(today())[1] - 1]}`, value('received'), 'Payments received', ''],
        ['draft', 'Drafts to review', String(drafts.length), recurring ? `${recurring} from recurring` : 'Not issued yet', drafts.length ? 'warn' : ''],
      ].forEach(([key, label, amount, note, tone]) => {
        const tile = keyed(node('button', `ok-inv-tile link${tone ? ` ${tone}` : ''}`, '', grid), `tile:${key}`); tile.type = 'button'; tile.setAttribute('aria-pressed', String(state.chip === key));
        node('span', 'k', label, tile); node('span', 'v', amount, tile); node('span', 's', note, tile);
        tile.addEventListener('click', () => run(() => { state.chip = state.chip === key ? 'all' : key; }));
      });
    }
    function documentTable(host) {
      host.replaceChildren();
      const query = state.search.trim().toLowerCase();
      const matches = state.documents.filter(record => {
        const group = docGroup(record);
        const inChip = state.chip === 'all' || group === state.chip || (state.chip === 'unpaid' && group === 'overdue');
        const text = `${record.number} ${KINDS[record.kind].label} ${record.client.name} ${record.totals.total} ${formatMoney(record.totals.total, record.currency)}`.toLowerCase();
        return inChip && (!query || text.includes(query));
      });
      if (!matches.length) { node('p', 'ok-inv-empty', state.documents.length ? 'No matching documents.' : 'No documents yet. New document starts one.', host); return; }
      const table = node('table', 'ok-inv-table', '', host);
      const headRow = node('tr', '', '', node('thead', '', '', table));
      ['Number', 'Type', 'Client', 'Issued', 'Due', 'Amount', 'Balance', 'Status'].forEach((label, index) => node('th', index === 5 || index === 6 ? 'r' : '', label, headRow));
      const body = node('tbody', '', '', table);
      matches.forEach(record => {
        const draft = record.state === 'draft'; const rule = KINDS[record.kind];
        const row = node('tr', 'ok-inv-row', '', body); row.tabIndex = 0;
        const openIt = () => run(() => openDocument(record));
        row.addEventListener('click', openIt);
        row.addEventListener('keydown', event => { if (event.key === 'Enter') openIt(); });
        node('td', '', draft ? 'Draft' : record.number, row);
        node('td', 'ok-inv-type-cell', rule.label, row);
        node('td', '', record.client.name, row);
        node('td', '', draft ? '—' : shortDate(record.draft.issue_date, today()), row);
        node('td', '', dueText(record, today()), row);
        node('td', 'r', rule.prices ? formatMoney(record.totals.total, record.currency) : '—', row);
        node('td', 'r', draft || record.kind !== 'invoice' ? '—' : moneyOf(record, 'balance'), row);
        const cell = node('td', 'ok-inv-status-cell', '', row);
        statusChip(record, cell);
        node('span', 'ok-inv-next', nextStep(record), cell);
      });
    }
    async function openDocument(record) {
      clearPreview(); state.fieldErrors = {}; state.panel = ''; state.saveState = null; state.conflict = false; state.lineExtras = -1;
      state.editor = adoptDocument(await request(`${prefix()}/documents/${record.id}`));
      if (state.editor.state === 'draft') { state.view = 'editor'; setSave({ text: `Draft saved · ${ago(Date.parse(state.editor.updated_at), clock())}` }); await loadPreview(); return; }
      await enterIssued();
    }
    function adoptDocument(record) { return { ...record.draft, ...record }; }

    // ---- Editor (drafts) ----
    function newDocument(kind, preset = {}) {
      const profile = business(); const issue = today();
      const client = state.clients.find(item => item.id === preset.client_id);
      const terms = client ? client.terms_days : 14;
      const copied = Object.fromEntries(COPIED_KIND_FIELDS.filter(key => key in preset).map(key => [key, preset[key]]));
      clearPreview();
      state.editor = { business_id: profile.id, kind, client_id: client ? client.id : '', currency_id: preset.currency_id || profile.default_currency_id, tax_profile_id: preset.tax_profile_id || null, template_id: preset.template_id || null, issue_date: issue, ...kindFields(kind, issue, terms), ...copied, lines: preset.lines || [blankLine()], discount: preset.discount || { kind: 'none', value: '0' }, notes: preset.notes || '', terms: preset.terms || '', payment_method_ids: null, dirty: Boolean(preset.lines) };
      state.fieldErrors = {}; state.panel = ''; state.lineExtras = -1; state.conflict = false; state.view = 'editor';
      setSave({ text: client ? 'Add a line to save this draft.' : KINDS[kind].need });
      state.focusKey = client ? 'line-0-name' : 'bill-to';
      persistDraft();
      if (preset.lines) draftSaver.schedule();
    }
    function payloadLines(editor) { return editor.lines.filter(line => line.description.trim()); }
    function draftPayload(editor = state.editor) {
      const keys = ['business_id', 'kind', 'client_id', 'currency_id', 'tax_profile_id', 'template_id', 'issue_date', 'discount', 'notes', 'terms', 'payment_method_ids'];
      const payload = Object.fromEntries(keys.map(key => [key, editor[key] ?? null]));
      Object.entries(KIND_FIELD_DEFAULTS).forEach(([key, empty]) => { payload[key] = editor[key] ?? empty; });
      payload.lines = payloadLines(editor).map(line => ({ description: line.description, item_id: line.item_id || null, unit: line.unit || '', date: line.date || null, quantity: line.quantity, rate: line.rate, tax_exempt: line.tax_exempt === true, section: line.section || '', category: line.category || '', ordered_quantity: line.ordered_quantity || null }));
      return copy(payload);
    }
    const numberKeys = kind => KINDS[kind].cells.filter(item => !item.type).map(item => item.key);
    function draftProblem(editor) {
      if (!editor.client_id) return KINDS[editor.kind].need;
      const lines = payloadLines(editor);
      if (!lines.length) return 'Add a line to save this draft.';
      // An empty Ordered cell on a packing slip is allowed (the line is not checked against an order).
      if (lines.some(line => numberKeys(editor.kind).some(key => !DECIMAL.test(line[key] ?? '0')))) return 'Check the highlighted quantity or rate.';
      if (editor.discount.kind !== 'none' && !DECIMAL.test(editor.discount.value)) return 'Check the discount amount.';
      return '';
    }
    // After a conflict the status keeps its Reload link; edits stay local until reloaded.
    function changed() { state.editor.dirty = true; persistDraft(); if (!state.conflict) setSave({ text: 'Editing…' }); draftSaver.schedule(); }
    async function saveDraftNow() {
      const editor = state.editor;
      if (!editor?.dirty || state.conflict) return;
      const problem = draftProblem(editor);
      if (problem) { setSave({ text: problem }); return; }
      setSave({ text: 'Saving…' });
      editor.dirty = false;
      try {
        const saved = await mutate(editor.id ? `documents/${editor.id}` : 'documents', draftPayload(editor), editor.id ? 'PUT' : 'POST');
        ['id', 'number', 'state', 'status', 'totals', 'client', 'currency', 'tax_profile', 'template', 'paid', 'balance', 'updated_at'].forEach(key => { editor[key] = saved[key]; });
        state.documents = [saved, ...state.documents.filter(item => item.id !== saved.id)];
        if (!editor.dirty) forgetDraft();
        if (state.editor === editor) { setSave({ text: 'Draft saved · just now' }); paintLive(); await loadPreview(); }
      } catch (error) {
        editor.dirty = true; persistDraft();
        if (error.status === 409) { state.conflict = true; setSave({ text: 'Changed in another window ·', tone: 'error', reload: true }); }
        else setSave({ text: `Not saved: ${error.message}`, tone: 'error' });
      }
    }
    async function reloadAfterConflict() {
      const local = state.editor;
      state.library = await request(`${prefix()}/reloads`, 'POST', {});
      await refresh(); state.conflict = false;
      if (state.view === 'editor' && local?.id) {
        state.editor = adoptDocument(await request(`${prefix()}/documents/${local.id}`));
        state.recovery = { libraryId: state.library.id, businessId: local.business_id, editor: local };
        setSave({ text: 'Reloaded the saved version. Your edits are kept: Documents › Review a draft kept on this Mac.' });
        await loadPreview(); return;
      }
      if (state.view === 'settings') state.settings = copy(business());
      if (state.record?.id) state.record = copy([...state.clients, ...state.items].find(item => item.id === state.record.id));
      setSave({ text: 'Reloaded from the folder.' });
    }
    async function loadPreview() {
      const editor = state.editor;
      setPreviewNote('Updating…');
      try {
        const blob = editor.state === 'draft'
          ? await request(`${prefix()}/document-previews`, 'POST', { document_id: editor.id, expected_revision: state.library.revision }, true)
          : await request(`${prefix()}/documents/${editor.id}/pdf`, 'GET', null, true);
        if (state.editor !== editor) return;
        showPreview(blob); setPreviewNote(editor.state === 'draft' ? '● Live' : 'Issued copy · locked');
      } catch (error) { setPreviewNote(`Preview unavailable: ${error.message}`); }
    }
    function showPreview(blob) {
      if (state.previewUrl) revokeUrl(state.previewUrl);
      state.previewUrl = objectUrl(blob);
      if (live.preview) paintPreview(live.preview);
    }
    function clearPreview() { if (state.previewUrl) revokeUrl(state.previewUrl); state.previewUrl = ''; state.previewNote = ''; }
    function setPreviewNote(text) { state.previewNote = text; if (live.preview) paintPreview(live.preview); }
    function paintPreview(pane) {
      pane.replaceChildren();
      if (state.previewNote) node('span', 'ok-inv-live', state.previewNote, pane).setAttribute('role', 'status');
      if (state.previewUrl) { const frame = node('iframe', 'ok-inv-frame', '', pane); frame.title = 'Invoice PDF preview'; frame.src = state.previewUrl; }
      else node('p', 'ok-inv-muted ok-inv-preview-empty', pane.dataset.empty, pane);
    }
    function editorCurrency() {
      const editor = state.editor;
      return editor.currency || business().currencies.find(item => item.id === editor.currency_id);
    }
    function renderEditor() {
      const record = state.editor; const rule = KINDS[record.kind];
      const bar = head(`${record.id ? 'Draft' : 'New'} ${rule.label.toLowerCase()}`, 'documents');
      // A Type menu replaces the Invoice/Quote tabs (approved); an estimate from the API still shows its own type.
      const type = keyed(node('select', 'select ok-inv-type', '', bar), 'type'); type.setAttribute('aria-label', 'Document type');
      Object.entries(KINDS).filter(([kind, item]) => item.menu || kind === record.kind).forEach(([kind, item]) => { const option = node('option', '', item.label, type); option.value = kind; });
      type.value = record.kind;
      type.addEventListener('change', () => { setKind(type.value); render('type'); });
      node('span', 'ok-inv-spacer', '', bar);
      node('span', 'ok-inv-muted', record.id ? 'Draft · numbered when issued' : 'Draft', bar);
      const split = node('div', 'ok-inv-body ok-inv-split', '', screen);
      const form = node('div', 'ok-inv-form', '', split);
      banner(form);
      const row = node('div', 'ok-inv-row2', '', form);
      if (record.kind === 'credit_note') creditSource(row); else billTo(row);
      dateField(row);
      ({ credit_note: creditFields, receipt: receiptFields, packing_slip: slipFields, expense_report: expenseFields })[record.kind]?.(form);
      linesTable(form);
      // A packing slip carries quantities only: no totals block.
      live.totals = rule.prices ? node('div', 'ok-inv-totals', '', form) : null;
      paintTotals();
      metaLine(form);
      const pane = node('div', 'ok-inv-preview', '', split); pane.dataset.empty = 'The PDF preview appears here once the draft has a client and a line.';
      live.preview = pane; paintPreview(pane);
      const actions = footer(state.saveState, form);
      button('Download PDF', exportPdf, actions);
      button(`Issue ${rule.label.toLowerCase()}`, issueDocument, actions, true);
    }
    function setKind(kind) {
      const editor = state.editor;
      // Fields the new type does not use are cleared; the second date carries across when both types have one.
      const carried = editor[KINDS[editor.kind].date];
      Object.assign(editor, kindFields(kind, editor.issue_date, 14, carried), { kind });
      editor.lines.forEach(line => {
        line.ordered_quantity = kind === 'packing_slip' ? line.ordered_quantity || line.quantity : null;
        // Expense lines have no quantity column: each is one amount.
        if (kind === 'expense_report') line.quantity = '1'; else line.category = '';
      });
      changed();
    }
    function creditSource(parent) {
      const editor = state.editor;
      const invoices = state.documents.filter(item => item.kind === 'invoice' && item.state === 'issued');
      field(parent, 'For invoice', editor, 'source_document_id', {
        choices: [['', 'Choose an issued invoice…'], ...invoices.map(item => [item.id, `${item.number} · ${item.client.name} · ${moneyOf(item, 'balance')} due`])], errorKey: 'client', focusKey: 'bill-to',
        onChange: () => {
          const chosen = invoices.find(item => item.id === editor.source_document_id);
          editor.source_document_id = chosen ? chosen.id : null; editor.client_id = chosen ? chosen.draft.client_id : '';
          delete state.fieldErrors.client; changed(); render('bill-to');
        },
      });
    }
    function creditFields(form) {
      const editor = state.editor; const source = state.documents.find(item => item.id === editor.source_document_id);
      if (source) node('p', 'ok-inv-muted', `Up to ${moneyOf(source, 'balance')}, the balance of ${source.number}.`, form);
      field(form, 'Reason (printed)', editor, 'reason', { maxLength: MAX_CREDIT_REASON, placeholder: 'Returned goods, price correction…', onChange: changed });
    }
    function receiptFields(form) {
      field(form, 'Payment method', state.editor, 'payment_method_label', { choices: [['', 'Not stated'], ...METHODS.map(item => [item, item])], onChange: changed });
    }
    function slipFields(form) {
      const editor = state.editor;
      field(form, 'Ship to', editor, 'ship_to', { multiline: true, maxLength: MAX_SHIP_TO, onChange: changed });
      link('Copy lines from an invoice or purchase order…', () => { state.panel = state.panel === 'copy-lines' ? '' : 'copy-lines'; }, form);
      if (state.panel !== 'copy-lines') return;
      const box = node('div', 'ok-inv-panel', '', form);
      const sources = state.documents.filter(item => ['invoice', 'purchase_order'].includes(item.kind) && item.state === 'issued');
      if (!sources.length) node('p', 'ok-inv-muted', 'No issued invoices or purchase orders yet.', box);
      sources.forEach(source => link(`${source.number} · ${source.client.name}`, () => copyLines(source), box));
    }
    function copyLines(source) {
      const editor = state.editor;
      // Quantities only: what was ordered, and by default all of it in this box.
      editor.lines = source.draft.lines.map(line => ({ ...blankLine(), description: line.description, item_id: line.item_id, unit: line.unit, quantity: line.quantity, ordered_quantity: line.quantity }));
      editor.source_document_id = source.id; editor.client_id = editor.client_id || source.draft.client_id;
      state.panel = ''; state.focusKey = 'line-0-qty'; changed();
    }
    function expenseFields(form) {
      field(form, 'Reimbursed', state.editor, 'reimbursed', { type: 'checkbox', className: 'ok-inv-check', onChange: changed });
    }
    function dateField(parent) {
      const editor = state.editor; const rule = KINDS[editor.kind];
      if (rule.date === 'due_date' || rule.date === 'valid_until') { dueField(parent, rule.date === 'valid_until'); return; }
      // Clearing a date falls back to the issue date, as the due-date picker does.
      const keep = key => () => { editor[key] = editor[key] || editor.issue_date; changed(); };
      if (rule.date === 'period') {
        const cell = node('div', 'ok-inv-row2', '', parent);
        field(cell, 'Period from', editor, 'period_start', { type: 'date', onChange: keep('period_start') });
        field(cell, 'Period to', editor, 'period_end', { type: 'date', onChange: keep('period_end') });
      } else if (rule.date) field(parent, rule.dateLabel, editor, rule.date, { type: 'date', onChange: keep(rule.date) });
    }
    function combo(parent, config) {
      const wrap = node('div', 'ok-inv-combo', '', parent);
      const input = keyed(node('input', 'ok-inv-input', '', wrap), config.key);
      input.type = 'text'; input.value = config.value; input.placeholder = config.placeholder; input.autocomplete = 'off';
      input.setAttribute('aria-label', config.label); input.setAttribute('role', 'combobox'); input.setAttribute('aria-autocomplete', 'list'); input.setAttribute('aria-expanded', 'false');
      if (config.invalid) input.setAttribute('aria-invalid', 'true');
      const list = node('div', 'ok-inv-suggest', '', wrap); list.id = `${config.key}-list`; list.setAttribute('role', 'listbox'); list.hidden = true;
      input.setAttribute('aria-controls', list.id);
      let choices = []; let active = 0;
      const paint = () => {
        list.replaceChildren(); list.hidden = !choices.length; input.setAttribute('aria-expanded', String(!list.hidden));
        choices.forEach((choice, index) => {
          const option = node('div', `ok-inv-option${index === active ? ' active' : ''}`, '', list); option.id = `${list.id}-${index}`;
          option.setAttribute('role', 'option'); option.setAttribute('aria-selected', String(index === active));
          node('span', '', choice.label, option); if (choice.hint) node('small', '', choice.hint, option);
          option.addEventListener('mousedown', event => { event.preventDefault(); void pick(index); });
        });
        if (choices.length) input.setAttribute('aria-activedescendant', `${list.id}-${active}`); else input.removeAttribute('aria-activedescendant');
      };
      const show = () => { choices = config.options(input.value); active = 0; paint(); };
      const pick = index => { const choice = choices[index]; choices = []; paint(); return run(choice.pick); };
      input.addEventListener('input', () => { config.onInput(input.value); show(); });
      input.addEventListener('focus', show);
      input.addEventListener('blur', () => { choices = []; paint(); });
      input.addEventListener('keydown', event => {
        if (choices.length && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) { event.preventDefault(); active = (active + (event.key === 'ArrowDown' ? 1 : choices.length - 1)) % choices.length; paint(); return undefined; }
        if (choices.length && event.key === 'Enter') { event.preventDefault(); return pick(active); }
        if (choices.length && event.key === 'Escape') { choices = []; paint(); return undefined; }
        return config.onKey?.(event);
      });
      return input;
    }
    function billTo(parent) {
      const editor = state.editor; const client = state.clients.find(item => item.id === editor.client_id);
      const rule = KINDS[editor.kind]; const noun = { client: 'client', supplier: 'supplier', any: 'contact' }[rule.role];
      const cell = node('div', 'ok-inv-cellfield', '', parent);
      node('span', 'ok-inv-label', rule.party, cell);
      combo(cell, {
        key: 'bill-to', label: rule.party, value: client ? client.name : '', placeholder: `Type a ${noun} name`, invalid: Boolean(state.fieldErrors.client),
        onInput: () => {},
        options: query => {
          const text = query.trim().toLowerCase();
          // A purchase order lists suppliers and selling documents list clients (contact roles, TB-03).
          const matches = state.clients.filter(item => !item.archived && fitsRole(item, rule.role) && `${item.name} ${item.email}`.toLowerCase().includes(text)).slice(0, 8).map(item => ({ label: item.name, hint: item.email, pick: () => chooseClient(item) }));
          if (text && !state.clients.some(item => item.name.toLowerCase() === text)) matches.push({ label: `+ New ${noun} "${query.trim()}"`, pick: () => createClient(query.trim(), rule.role === 'supplier' ? ['supplier'] : ['client']) });
          return matches;
        },
      });
      if (client?.email) node('small', 'ok-inv-muted', client.email, cell);
      if (state.fieldErrors.client) node('span', 'ok-invoice-field-error', state.fieldErrors.client, cell).setAttribute('role', 'alert');
    }
    function chooseClient(client) {
      const editor = state.editor;
      editor.client_id = client.id; delete state.fieldErrors.client;
      if (editor.kind === 'invoice') editor.due_date = addDays(editor.issue_date, client.terms_days);
      state.focusKey = 'line-0-name'; changed();
    }
    async function createClient(name, roles) {
      const saved = await mutate('clients', { business_id: state.businessId, name, address: '', contact: '', email: '', customer_reference: '', tax_profile_id: null, terms_days: 14, archived: false, roles });
      state.clients = [...state.clients, saved];
      chooseClient(saved);
    }
    function dueField(parent, quote) {
      const editor = state.editor; const key = quote ? 'valid_until' : 'due_date';
      const cell = node('div', 'ok-inv-cellfield', '', parent);
      node('span', 'ok-inv-label', quote ? 'Valid until' : 'Due', cell);
      const value = editor[key];
      const offset = daysBetween(editor.issue_date, value);
      const custom = state.panel === 'due-date' || ![0, 7, 14, 30].includes(offset);
      const inner = node('div', 'ok-inv-due', '', cell);
      const select = keyed(node('select', 'select ok-inv-due-select', '', inner), 'due');
      select.setAttribute('aria-label', quote ? 'Valid until' : 'Due');
      [[0, quote ? 'Today' : 'On receipt'], [7, 'In 7 days'], [14, 'In 14 days'], [30, 'In 30 days']].forEach(([days, label]) => { const option = node('option', '', `${label} · ${shortDate(addDays(editor.issue_date, days), today())}`, select); option.value = String(days); });
      node('option', '', 'On a date…', select).value = 'date';
      select.value = custom ? 'date' : String(offset);
      select.addEventListener('change', () => {
        if (select.value === 'date') state.panel = 'due-date';
        else { state.panel = ''; editor[key] = addDays(editor.issue_date, Number(select.value)); }
        changed(); render('due');
      });
      if (custom) {
        const date = keyed(node('input', 'input ok-inv-date', '', inner), 'due-date'); date.type = 'date'; date.value = value; date.min = editor.issue_date; date.setAttribute('aria-label', quote ? 'Valid until date' : 'Due date');
        date.addEventListener('change', () => { editor[key] = date.value || editor.issue_date; changed(); });
      }
    }
    function linesTable(form) {
      const editor = state.editor;
      if (!editor.lines.length || nameOf(editor.lines.at(-1))) editor.lines.push(blankLine());
      const rule = KINDS[editor.kind];
      const table = node('div', 'ok-inv-lines', '', form); table.setAttribute('role', 'table'); table.setAttribute('aria-label', 'Line items');
      const headRow = node('div', 'ok-inv-line h', '', table); headRow.setAttribute('role', 'row');
      // Five columns for every type: item, the type's cells, the amount (or a spacer) when it has two cells, remove.
      const heads = rule.cells.map(cell => [cell.head, cell.type ? '' : 'r']);
      if (rule.cells.length < 3) heads.push([rule.amount ? 'Amount' : '', 'r']);
      [[rule.first, ''], ...heads, ['', '']].forEach(([label, align]) => node('span', align, label, headRow).setAttribute('role', 'columnheader'));
      live.amounts = [];
      editor.lines.forEach((line, index) => lineRow(table, line, index));
      node('p', 'ok-inv-hint', 'Type to search saved items. Tab moves across, Return adds a row, right-click a row for date, section and tax.', form);
    }
    function lineRow(table, line, index) {
      const editor = state.editor; const last = index === editor.lines.length - 1;
      const row = node('div', 'ok-inv-line', '', table); row.setAttribute('role', 'row');
      row.addEventListener('contextmenu', event => { event.preventDefault(); state.lineExtras = state.lineExtras === index ? -1 : index; render(`line-${index}-name`); });
      const onKey = event => {
        if (event.key !== 'Enter') return;
        event.preventDefault();
        if (nameOf(editor.lines.at(-1))) editor.lines.push(blankLine());
        render(`line-${index + 1}-name`);
      };
      const cell = node('div', 'ok-inv-item', '', row);
      combo(cell, {
        key: `line-${index}-name`, label: `Item ${index + 1}`, value: nameOf(line), placeholder: last ? 'Type to add an item' : 'Item', onKey,
        onInput: value => { line.description = joinDescription(value, detailsOf(line)); changed(); },
        options: query => {
          const text = query.trim().toLowerCase();
          if (!text) return [];
          const matches = state.items.filter(item => !item.archived && `${item.private_name} ${item.description}`.toLowerCase().includes(text)).slice(0, 6)
            .map(item => ({ label: item.private_name, hint: `${item.unit ? `${item.unit} · ` : ''}${formatMoney(item.rate, editorCurrency())}`, pick: () => applyItem(line, item, index) }));
          if (matches.length) matches.push({ label: `+ Use "${query.trim()}" as a one-off line`, pick: () => { state.focusKey = `line-${index}-qty`; } });
          return matches;
        },
      });
      if (nameOf(line)) {
        const details = keyed(node('input', 'ok-inv-details', '', cell), `line-${index}-details`); details.type = 'text'; details.value = detailsOf(line); details.placeholder = 'Details (optional)'; details.setAttribute('aria-label', `Item ${index + 1} details`);
        details.addEventListener('input', () => { line.description = joinDescription(nameOf(line), details.value); changed(); });
        details.addEventListener('keydown', onKey);
      }
      const rule = KINDS[editor.kind];
      rule.cells.forEach(({ key, short, label, type }) => {
        const input = keyed(node('input', type ? 'ok-inv-input' : 'ok-inv-num', '', row), `line-${index}-${short}`); input.setAttribute('aria-label', `${label} ${index + 1}`);
        input.value = line[key] ?? '';
        if (type) {
          input.type = type; if (type === 'text') input.maxLength = MAX_LINE_CATEGORY;
          input.addEventListener(type === 'date' ? 'change' : 'input', () => { line[key] = input.value || (type === 'date' ? null : ''); changed(); });
        } else {
          input.type = 'text'; input.inputMode = 'decimal';
          const valid = () => DECIMAL.test(line[key] ?? '0');
          if (nameOf(line) && !valid()) input.setAttribute('aria-invalid', 'true');
          input.addEventListener('input', () => { line[key] = input.value.trim() || (key === 'ordered_quantity' ? null : ''); if (valid()) input.removeAttribute('aria-invalid'); else input.setAttribute('aria-invalid', 'true'); changed(); });
        }
        input.addEventListener('keydown', onKey);
      });
      if (rule.cells.length < 3) {
        const amount = node('span', 'r ok-inv-amount', '', row);
        if (rule.amount) live.amounts.push({ amount, line });
      }
      if (last && !nameOf(line)) node('span', '', '', row);
      else {
        const remove = keyed(node('button', 'ok-inv-x link', '×', row), `line-${index}-remove`); remove.type = 'button'; remove.setAttribute('aria-label', `Remove line ${index + 1}`);
        remove.addEventListener('click', () => { editor.lines.splice(index, 1); state.lineExtras = -1; changed(); render(`line-${Math.min(index, editor.lines.length - 1)}-name`); });
      }
      if (state.lineExtras === index) {
        const extras = node('div', 'ok-inv-line-extras', '', table);
        field(extras, 'Line date', line, 'date', { type: 'date', focusKey: `line-${index}-date`, onChange: () => { line.date = line.date || null; changed(); } });
        field(extras, 'Section', line, 'section', { focusKey: `line-${index}-section`, maxLength: 160, onChange: changed });
        field(extras, 'No tax on this line', line, 'tax_exempt', { type: 'checkbox', className: 'ok-inv-check', focusKey: `line-${index}-tax`, onChange: changed });
      }
    }
    function applyItem(line, item, index) {
      Object.assign(line, { item_id: item.id, description: item.description || item.private_name, quantity: item.quantity, rate: item.rate, unit: item.unit, tax_exempt: item.tax_exempt });
      state.focusKey = `line-${index}-qty`; changed();
    }
    function paintLive() {
      paintTotals();
      const totals = state.editor.totals; const currency = editorCurrency();
      const saved = payloadLines(state.editor);
      live.amounts.forEach(({ amount, line }) => { const index = saved.indexOf(line); amount.textContent = totals && index >= 0 && totals.lines[index] ? formatMoney(totals.lines[index].total, currency) : '—'; });
    }
    function paintTotals() {
      const target = live.totals; const editor = state.editor;
      if (!target) return;
      target.replaceChildren();
      const totals = editor.totals; const currency = editorCurrency();
      const rows = node('dl', 'ok-inv-sums', '', target);
      const add = (label, value, className = '') => { node('dt', className, label, rows); node('dd', className, value, rows); };
      if (!totals) add('Total', '—', 'g');
      else {
        // Expense reports show a subtotal per category above the total (printed the same way).
        (totals.categories || []).forEach(row => add(row.category, formatMoney(row.total, currency)));
        add('Subtotal', formatMoney(totals.subtotal, currency));
        if (!ZERO.test(totals.discount)) add(editor.discount.kind === 'percent' ? `Discount ${editor.discount.value}%` : 'Discount', `−${formatMoney(totals.discount, currency)}`);
        totals.taxes.forEach(tax => add(`${tax.label} ${tax.rate}%`, formatMoney(tax.amount, currency)));
        add(`Total ${currency.code}`, formatMoney(totals.total, currency), 'g');
      }
      if (editor.discount.kind === 'none' && state.panel !== 'discount') { link('+ Discount', () => { state.panel = 'discount'; state.focusKey = 'field:Discount'; }, target); return; }
      const discount = node('div', 'ok-inv-discount', '', target);
      field(discount, 'Discount type', editor.discount, 'kind', { choices: [['none', 'No discount'], ['percent', 'Percent'], ['fixed', 'Fixed amount']], onChange: () => { changed(); render('field:Discount type'); } });
      field(discount, 'Discount', editor.discount, 'value', { onChange: changed, placeholder: '0' });
    }
    function metaLine(form) {
      const editor = state.editor; const profile = business();
      const tax = editor.tax_profile || profile.tax_profiles.find(item => item.id === (editor.tax_profile_id || profile.default_tax_profile_id));
      const template = profile.templates.find(item => item.id === (editor.template_id || profile.default_template_id));
      const line = node('div', 'ok-inv-meta', '', form);
      const toggle = () => { state.panel = state.panel === 'options' ? '' : 'options'; };
      [`Issued ${shortDate(editor.issue_date, today())}`, tax.name, editorCurrency().code, `${template.layout} layout`].forEach(text => { link(text, toggle, line, 'ok-inv-meta-link'); node('span', 'ok-inv-dot', '·', line); });
      link('Notes, terms & payment details', toggle, line);
      if (state.panel !== 'options') return;
      const panel = node('div', 'ok-inv-options', '', form);
      const grid = node('div', 'ok-inv-grid', '', panel);
      field(grid, 'Issue date', editor, 'issue_date', { type: 'date', onChange: () => { if (editor.due_date && editor.due_date < editor.issue_date) editor.due_date = editor.issue_date; changed(); render('field:Issue date'); } });
      field(grid, 'Tax', editor, 'tax_profile_id', { choices: [['', 'Client or profile default'], ...profile.tax_profiles.map(item => [item.id, item.name])], onChange: () => { editor.tax_profile_id = editor.tax_profile_id || null; editor.tax_profile = null; changed(); } });
      field(grid, 'Currency', editor, 'currency_id', { choices: profile.currencies.map(item => [item.id, `${item.code} — ${item.name}`]), onChange: () => { editor.currency = null; editor.totals = null; changed(); render('field:Currency'); } });
      field(grid, 'Design', editor, 'template_id', { choices: [['', 'Profile default'], ...profile.templates.map(item => [item.id, item.name])], onChange: () => { editor.template_id = editor.template_id || null; changed(); } });
      field(panel, 'Notes', editor, 'notes', { multiline: true, maxLength: 8000, onChange: changed });
      field(panel, 'Payment terms', editor, 'terms', { multiline: true, maxLength: 8000, onChange: changed });
      node('p', 'ok-inv-muted', 'Payment details come from Settings › Payment details.', panel);
    }
    async function settled() {
      await draftSaver.flush();
      const editor = state.editor;
      if (!editor.client_id) { state.fieldErrors.client = 'Choose who to bill first.'; state.focusKey = 'bill-to'; return false; }
      if (!editor.id || editor.dirty) throw new Error(state.saveState.text);
      return true;
    }
    async function issueDocument() {
      if (!(await settled())) return;
      state.editor = adoptDocument(await mutate(`documents/${state.editor.id}/transitions`, { action: 'issue' }));
      forgetDraft(); await refresh(); await enterIssued();
      state.message = `${state.editor.number} issued.`;
    }
    async function exportPdf() {
      const editor = state.editor;
      if (!editor.id || editor.state === 'draft') {
        if (!(await settled())) return;
        await download(await request(`${prefix()}/document-previews`, 'POST', { document_id: editor.id, expected_revision: state.library.revision }, true), `${editor.kind}-draft.pdf`);
        return;
      }
      if (editor.archive_status === 'pending') state.editor = adoptDocument(await mutate(`documents/${editor.id}/archives`, {}));
      await download(await request(`${prefix()}/documents/${editor.id}/pdf`, 'GET', null, true), `${editor.number}.pdf`);
    }

    // ---- Issued documents: timeline, payments, repeat, void, quotes ----
    async function enterIssued() {
      state.view = 'issued'; state.panel = ''; state.fieldErrors = {}; clearPreview();
      const result = await request(`${prefix()}/documents/${state.editor.id}/payments`);
      state.payments = result.items;
      Object.assign(payment, { amount: state.editor.balance, date: today(), method: 'Bank transfer', reference: '' });
      Object.assign(panelInput, { frequency: 'monthly', anchor: addMonths(state.editor.draft.issue_date, 1), reason: '', amount: '' });
      await loadPreview();
    }
    const canPay = record => record.kind === 'invoice' && record.state === 'issued' && !ZERO.test(record.balance);
    function renderIssued() {
      const record = state.editor; const invoice = record.kind === 'invoice'; const rule = KINDS[record.kind];
      const open = record.state !== 'void'; const convertible = ['issued', 'accepted'].includes(record.state);
      const bar = head(`${record.number} · ${record.client.name}`, 'documents');
      statusChip(record, bar);
      node('span', 'ok-inv-spacer', '', bar);
      const toggle = name => () => { state.panel = state.panel === name ? '' : name; state.focusKey = `panel:${name}`; };
      if (invoice && open) link('Repeat monthly…', toggle('repeat'), bar);
      if (invoice && record.state === 'issued' && !ZERO.test(record.balance)) link('Credit note…', creditNote, bar);
      if (rule.quote && record.state === 'issued') { link('Accept', () => quoteTransition('accept'), bar); link('Decline', () => quoteTransition('decline'), bar); }
      if (rule.quote && convertible) { link('Deposit invoice…', toggle('deposit'), bar); link('Proforma invoice', () => convert('proforma'), bar); }
      link('Duplicate', duplicate, bar);
      if (open) link('Void…', toggle('void'), bar);
      const split = node('div', 'ok-inv-body ok-inv-split', '', screen);
      const form = node('div', 'ok-inv-form', '', split);
      banner(form);
      timeline(form, record);
      if (record.source_number) node('p', 'ok-inv-muted', `${record.kind === 'credit_note' ? 'Credit for' : 'From'} ${record.source_number}${record.draft.reason ? ` · ${record.draft.reason}` : ''}`, form);
      issuedTiles(form, record);
      if (state.panel) issuedPanel(form, record);
      if (canPay(record)) paymentForm(form, record);
      if (invoice) paymentList(form, record);
      const pane = node('div', 'ok-inv-preview', '', split); pane.dataset.empty = 'Loading the issued PDF…'; live.preview = pane; paintPreview(pane);
      const actions = footer({ text: rule.note }, form);
      button('Download PDF', exportPdf, actions);
      button('Email…', emailDocument, actions);
      if (canPay(record)) live.record = button(recordLabel(record), recordPayment, actions, true);
      if (rule.quote && convertible) button('Convert to invoice', () => convert('full'), actions, true);
      if (record.kind === 'proforma' && record.state === 'issued') button('Convert to invoice', () => convert('invoice'), actions, true);
      if (record.kind === 'purchase_order' && record.state === 'issued') button('Create packing slip', () => convert('packing_slip'), actions, true);
    }
    function issuedTiles(parent, record) {
      const rule = KINDS[record.kind];
      if (!rule.prices) return;
      const tiles = [['Total', formatMoney(record.totals.total, record.currency), '']];
      // Invoices and quotes keep Paid and Balance; an invoice with a credit note adds Credited.
      if (record.kind === 'invoice' || rule.quote) {
        if (!ZERO.test(record.credited)) tiles.push(['Credited', moneyOf(record, 'credited'), '']);
        tiles.push(['Paid', moneyOf(record, 'paid'), ''], ['Balance', moneyOf(record, 'balance'), record.status === 'Overdue' ? 'bad' : '']);
      }
      const box = node('div', `ok-inv-tiles${tiles.length === 3 ? ' three' : ''}`, '', parent);
      tiles.forEach(([label, value, tone]) => { const tile = node('div', `ok-inv-tile static${tone ? ` ${tone}` : ''}`, '', box); node('span', 'k', label, tile); node('span', 'v', value, tile); });
    }
    function creditNote() {
      const record = state.editor; const draft = record.draft;
      newDocument('credit_note', { client_id: draft.client_id, source_document_id: record.id, lines: copy(draft.lines), currency_id: draft.currency_id, tax_profile_id: draft.tax_profile_id, template_id: draft.template_id });
      state.focusKey = 'field:Reason (printed)';
      state.message = `Credit note for ${record.number}. Up to ${moneyOf(record, 'balance')} can be credited.`;
    }
    function recordLabel(record) { return DECIMAL.test(payment.amount) ? `Record ${formatMoney(payment.amount, record.currency)}` : 'Record payment'; }
    function timeline(parent, record) {
      const line = node('ol', 'ok-inv-timeline', '', parent); line.setAttribute('aria-label', 'Progress');
      const rule = KINDS[record.kind];
      const steps = [[`Issued ${shortDate(record.draft.issue_date, today())}`, 'done']];
      if (record.kind === 'invoice') steps.push([`Due ${shortDate(record.draft.due_date, today())}`, record.status === 'Overdue' ? 'late' : 'todo'], [record.status === 'Void' ? 'Void' : 'Paid', ['Paid', 'Credited'].includes(record.status) ? 'done' : 'todo']);
      else if (rule.quote) steps.push([`Valid to ${shortDate(record.draft.valid_until, today())}`, 'todo'], [record.status === 'Issued' ? 'Accepted' : record.status, record.state === 'issued' ? 'todo' : 'done']);
      else if (rule.dateLabel) steps.push([`${rule.dateLabel} ${shortDate(record.draft[rule.date], today())}`, 'todo']);
      if (!rule.quote && record.kind !== 'invoice' && record.state === 'void') steps.push(['Void', 'done']);
      steps.forEach(([text, tone]) => node('li', tone, text, line));
    }
    function paymentForm(parent, record) {
      const box = node('div', 'ok-inv-payform', '', parent);
      node('h2', '', 'Record a payment', box);
      const grid = node('div', 'ok-inv-row3', '', box);
      field(grid, 'Amount', payment, 'amount', { focusKey: 'pay-amount', onChange: () => { if (live.record) live.record.textContent = recordLabel(record); } });
      field(grid, 'Date', payment, 'date', { type: 'date' });
      field(grid, 'Method', payment, 'method', { choices: METHODS.map(item => [item, item]) });
      field(box, 'Reference (optional)', payment, 'reference', { maxLength: 512 });
    }
    function paymentList(parent, record) {
      const box = node('div', 'ok-inv-payments', '', parent);
      node('h2', '', 'Payments', box);
      if (!state.payments.length) { node('p', 'ok-inv-muted', 'None yet. A part payment leaves the rest as balance; each payment row has Correct… to fix a mistake.', box); return; }
      const corrected = new Set(state.payments.map(item => item.reversal_of).filter(Boolean));
      const list = node('ul', 'ok-inv-paylist', '', box);
      state.payments.forEach(item => {
        const row = node('li', '', '', list);
        node('span', '', shortDate(item.date, today()), row);
        node('span', 'r', formatMoney(item.amount, record.currency), row);
        node('span', 'ok-inv-muted', item.reversal_of ? `Correction · ${item.reason}` : [item.method, item.reference].filter(Boolean).join(' · '), row);
        if (item.reversal_of || corrected.has(item.id)) { node('span', 'ok-inv-muted', item.reversal_of ? '' : 'Reversed', row); return; }
        // One receipt per payment: the row opens it once made.
        const receipt = state.documents.find(doc => doc.kind === 'receipt' && doc.source_payment_id === item.id && doc.state !== 'void');
        link(receipt ? `Receipt ${receipt.number}` : 'Receipt', () => (receipt ? openDocument(receipt) : convert('receipt', { payment_id: item.id })), row).setAttribute('aria-label', `Receipt for payment of ${formatMoney(item.amount, record.currency)}`);
        link('Correct…', () => { state.panel = `correct:${item.id}`; panelInput.reason = ''; state.focusKey = 'field:Why is it wrong?'; }, row).setAttribute('aria-label', `Correct payment of ${formatMoney(item.amount, record.currency)}`);
        if (state.panel === `correct:${item.id}`) {
          const fix = node('div', 'ok-inv-panel', '', list);
          field(fix, 'Why is it wrong?', panelInput, 'reason', { maxLength: 1000, errorKey: 'reason' });
          node('p', 'ok-inv-muted', 'The payment is reversed; then record the right amount above.', fix);
          link('Reverse this payment', () => correctPayment(item.id), fix); link('Cancel', () => { state.panel = ''; }, fix);
        }
      });
    }
    function issuedPanel(parent, record) {
      const name = state.panel;
      if (name.startsWith('correct:')) return;
      const box = keyed(node('div', 'ok-inv-panel', '', parent), `panel:${name}`); box.tabIndex = -1;
      if (name === 'repeat') {
        node('h2', '', 'Repeat this invoice', box);
        node('p', 'ok-inv-muted', 'Each one is saved as a draft on its date for you to review. Nothing is sent automatically.', box);
        const grid = node('div', 'ok-inv-row2', '', box);
        field(grid, 'Frequency', panelInput, 'frequency', { choices: FREQUENCIES });
        field(grid, 'First repeat', panelInput, 'anchor', { type: 'date' });
        link('Create schedule', repeatInvoice, box);
      } else if (name === 'void') {
        node('h2', '', `Void ${record.number}`, box);
        node('p', 'ok-inv-muted', 'The number stays used and the PDF is kept. Duplicate it to send a corrected copy.', box);
        field(box, 'Reason (optional)', panelInput, 'reason', { maxLength: 1000 });
        link(`Void ${KINDS[record.kind].quote ? 'quote' : KINDS[record.kind].label.toLowerCase()}`, voidDocument, box);
      } else {
        node('h2', '', 'Deposit invoice', box);
        field(box, 'Deposit amount', panelInput, 'amount', { errorKey: 'deposit' });
        link('Create deposit invoice', () => convert('deposit'), box);
      }
      link('Cancel', () => { state.panel = ''; }, box);
    }
    async function afterChange(result) { state.editor = adoptDocument(result); await refresh(); await enterIssued(); }
    async function recordPayment() {
      const record = state.editor;
      if (!DECIMAL.test(payment.amount) || ZERO.test(payment.amount)) { state.fieldErrors.amount = 'Enter the amount received, like 250.00.'; state.focusKey = 'pay-amount'; return; }
      const label = formatMoney(payment.amount, record.currency);
      const result = await mutate(`documents/${record.id}/payments`, { amount: payment.amount, date: payment.date || today(), method: payment.method, reference: payment.reference, idempotency_key: uuid() });
      await afterChange(result.document);
      state.message = `Payment of ${label} recorded.`;
    }
    async function correctPayment(id) {
      if (!panelInput.reason.trim()) { state.fieldErrors.reason = 'Say why so the history explains the change.'; state.focusKey = 'field:Why is it wrong?'; return; }
      const result = await mutate(`documents/${state.editor.id}/payment-corrections`, { payment_id: id, reason: panelInput.reason.trim() });
      await afterChange(result.document);
      state.message = 'Payment reversed. Record the right amount if one was received.';
    }
    async function repeatInvoice() {
      const record = state.editor; const draft = copy(record.draft);
      const saved = await mutate('schedules', { business_id: record.business_id, draft, frequency: panelInput.frequency, anchor_date: panelInput.anchor || addMonths(draft.issue_date, 1), end_date: null, end_count: null, paused: false, catch_up: 'each' });
      state.schedules = [...state.schedules, saved]; state.panel = '';
      state.message = `${FREQUENCIES.find(([key]) => key === saved.frequency)[1]} from ${shortDate(saved.anchor_date, today())}. Each one is saved as a draft for you to review.`;
    }
    async function voidDocument() { await afterChange(await mutate(`documents/${state.editor.id}/transitions`, { action: 'void', reason: panelInput.reason.trim() })); state.message = `${state.editor.number} voided.`; }
    async function quoteTransition(action) { await afterChange(await mutate(`documents/${state.editor.id}/transitions`, { action })); }
    // Quote → invoice, deposit or proforma; proforma → invoice; payment → receipt; purchase order → packing slip.
    async function convert(kind, extra = {}) {
      const record = state.editor;
      if (kind === 'deposit' && (!DECIMAL.test(panelInput.amount) || ZERO.test(panelInput.amount))) { state.fieldErrors.deposit = 'Enter the deposit amount, like 500.00.'; state.focusKey = 'field:Deposit amount'; return; }
      if (KINDS[record.kind].quote && record.state === 'issued') await mutate(`documents/${record.id}/transitions`, { action: 'accept' });
      const result = await mutate('document-conversions', { source_document_id: record.id, kind, amount: kind === 'deposit' ? panelInput.amount : null, payment_id: extra.payment_id || null, idempotency_key: uuid() });
      await refresh();
      await openDocument(result.documents[0]);
      state.message = kind === 'receipt' ? `Receipt ${result.documents[0].number} for the payment.` : CONVERTED[kind];
    }
    function duplicate() {
      const record = state.editor; const draft = record.draft;
      const kindCopy = Object.fromEntries(COPIED_KIND_FIELDS.map(key => [key, draft[key]]));
      newDocument(record.kind, { ...kindCopy, client_id: draft.client_id, lines: copy(draft.lines), discount: copy(draft.discount), notes: draft.notes, terms: draft.terms, currency_id: draft.currency_id, tax_profile_id: draft.tax_profile_id, template_id: draft.template_id });
      state.message = `Copy of ${record.number}. It saves as a new draft.`;
    }
    async function emailDocument() {
      const record = state.editor;
      await exportPdf();
      openEmail(`mailto:${encodeURIComponent(record.client.email || '')}?subject=${encodeURIComponent(`${record.number} from ${record.business.name}`)}&body=${encodeURIComponent(`Hello,\n\nPlease find ${record.number} attached.\n\nThank you,\n${record.business.name}`)}`);
      state.message = `${record.number}.pdf is saved. Attach it to the email that just opened.`;
    }

    // ---- Clients and items: list and details, autosaved ----
    function catalogueOf(type) { return type === 'clients' ? state.clients : state.items; }
    function outstandingFor(clientId) { return state.home?.clients.find(item => item.client_id === clientId)?.outstanding; }
    function renderCatalogue() {
      const type = state.view; const clients = type === 'clients';
      homeHead();
      const body = node('div', 'ok-inv-body ok-inv-master', '', screen);
      const side = node('div', 'ok-inv-list', '', body);
      const search = keyed(node('input', 'ok-inv-find', '', side), 'catalogue-search'); search.type = 'search'; search.value = state.catalogueSearch; search.placeholder = clients ? 'Find a contact' : 'Find an item'; search.setAttribute('aria-label', clients ? 'Find a contact' : 'Find an item');
      const list = node('div', 'ok-inv-list-rows', '', side);
      live.list = list;
      search.addEventListener('input', () => { state.catalogueSearch = search.value; catalogueList(list, type); });
      catalogueList(list, type);
      const detail = node('div', 'ok-inv-detail ok-inv-pad', '', body);
      banner(detail);
      const record = state.record;
      if (!record) { node('p', 'ok-inv-empty', clients ? 'Choose a contact, or add one.' : 'Choose an item, or add one. Saved items fill invoice lines as you type.', detail); return; }
      if (clients) clientDetail(detail, record); else itemDetail(detail, record);
      live.actions = footer(state.saveState || { text: 'Changes save as you type' }, detail);
      catalogueAction();
    }
    // The one button names the client; it appears once the record exists and follows its name.
    function catalogueAction() {
      const record = state.record; const clients = state.view === 'clients';
      if (!record.id) return;
      // A supplier-only contact starts a purchase order instead of an invoice.
      const kindFor = contact => (rolesOf(contact).includes('client') ? 'invoice' : 'purchase_order');
      const label = clients ? `New ${KINDS[kindFor(record)].label.toLowerCase()} for ${record.name}` : 'New invoice with this item';
      if (live.newInvoice) { live.newInvoice.textContent = label; return; }
      live.newInvoice = button(label, () => (clients ? newDocument(kindFor(state.record), { client_id: record.id }) : newDocument('invoice', { lines: [itemLine(record)] })), live.actions, true);
    }
    function itemLine(item) { return { ...blankLine(), item_id: item.id, description: item.description || item.private_name, quantity: item.quantity, rate: item.rate, unit: item.unit, tax_exempt: item.tax_exempt }; }
    function catalogueList(list, type) {
      list.replaceChildren();
      const clients = type === 'clients'; const query = state.catalogueSearch.trim().toLowerCase();
      const currency = business().currencies.find(item => item.id === business().default_currency_id);
      catalogueOf(type).filter(item => (clients ? `${item.name} ${item.email}` : `${item.private_name} ${item.description}`).toLowerCase().includes(query)).forEach(item => {
        const row = keyed(node('button', 'ok-inv-list-row link', '', list), `row:${item.id}`); row.type = 'button';
        if (state.selection === item.id) row.setAttribute('aria-current', 'true');
        node('span', '', clients ? item.name : item.private_name, row);
        const due = clients ? outstandingFor(item.id) : null;
        node('small', 'ok-inv-muted', clients ? (due && !ZERO.test(due) ? `${formatMoney(due, currency)} due` : rolesOf(item).includes('client') ? '' : 'Supplier') : `${item.unit ? `${item.unit} · ` : ''}${formatMoney(item.rate, currency)}`, row);
        row.addEventListener('click', () => run(async () => { await recordSaver.flush(); state.selection = item.id; state.record = copy(item); state.saveState = null; state.panel = ''; }));
      });
      link(clients ? '+ New contact' : '+ New item', async () => {
        await recordSaver.flush();
        state.selection = 'new'; state.panel = ''; state.saveState = { text: 'Add a name to save.' };
        state.record = clients ? { business_id: state.businessId, name: '', address: '', email: '', contact: '', customer_reference: '', terms_days: 14, tax_profile_id: null, archived: false, roles: ['client'] } : { business_id: state.businessId, private_name: '', description: '', unit: '', quantity: '1', rate: '0', tax_exempt: false, archived: false };
        state.focusKey = clients ? 'field:Name' : 'field:Name (only you see this)';
      }, list, 'ok-text-link ok-inv-add');
    }
    function recordChanged() { setSave({ text: 'Editing…' }); recordSaver.schedule(); }
    function clientDetail(parent, record) {
      const grid = node('div', 'ok-inv-row2', '', parent);
      field(grid, 'Name', record, 'name', { maxLength: 160, onChange: recordChanged });
      field(grid, 'Email for invoices', record, 'email', { type: 'email', maxLength: 512, onChange: recordChanged });
      field(parent, 'Address', record, 'address', { multiline: true, maxLength: 4000, onChange: recordChanged });
      // Each contact is a client, a supplier or both (purchase orders go to suppliers).
      const role = { value: rolesOf(record).length === 2 ? 'both' : rolesOf(record)[0] };
      field(parent, 'Role', role, 'value', { choices: ROLE_CHOICES, onChange: () => { record.roles = role.value === 'both' ? ['client', 'supplier'] : [role.value]; recordChanged(); } });
      const profile = business(); const tax = profile.tax_profiles.find(item => item.id === record.tax_profile_id);
      const line = node('p', 'ok-inv-muted', `Payment terms ${record.terms_days} days · ${tax ? tax.name : 'tax as profile'} · `, parent);
      link(state.panel === 'more' ? 'Fewer details' : 'More details', () => { state.panel = state.panel === 'more' ? '' : 'more'; }, line);
      if (state.panel === 'more') {
        const more = node('div', 'ok-inv-grid', '', parent);
        field(more, 'Contact person', record, 'contact', { maxLength: 512, onChange: recordChanged });
        field(more, 'Customer reference', record, 'customer_reference', { maxLength: 512, onChange: recordChanged });
        field(more, 'Payment terms (days)', record, 'terms_days', { type: 'number', number: true, onChange: recordChanged });
        field(more, 'Tax', record, 'tax_profile_id', { choices: [['', 'As profile'], ...profile.tax_profiles.map(item => [item.id, item.name])], onChange: () => { record.tax_profile_id = record.tax_profile_id || null; recordChanged(); } });
      }
      if (!record.id) return;
      const due = outstandingFor(record.id);
      const currency = profile.currencies.find(item => item.id === profile.default_currency_id);
      node('h2', 'ok-inv-subhead', `Documents${due && !ZERO.test(due) ? ` · ${formatMoney(due, currency)} outstanding` : ''}`, parent);
      relatedDocuments(parent, state.documents.filter(item => item.draft.client_id === record.id));
    }
    function itemDetail(parent, record) {
      field(parent, 'Name (only you see this)', record, 'private_name', { maxLength: 160, onChange: recordChanged });
      field(parent, 'Printed on invoices', record, 'description', { multiline: true, maxLength: 4000, onChange: recordChanged });
      const grid = node('div', 'ok-inv-row3', '', parent);
      field(grid, 'Unit', record, 'unit', { maxLength: 40, placeholder: 'hr, day, page', onChange: recordChanged });
      field(grid, 'Rate', record, 'rate', { onChange: recordChanged });
      field(grid, 'Default quantity', record, 'quantity', { onChange: recordChanged });
      field(parent, 'Tax', record, 'tax_exempt', { choices: [['false', 'Use the invoice tax'], ['true', 'No tax on this item']], onChange: () => { record.tax_exempt = record.tax_exempt === 'true'; recordChanged(); } });
      if (!record.id) return;
      const used = state.documents.filter(item => item.draft.lines.some(line => line.item_id === record.id));
      node('h2', 'ok-inv-subhead', `Used on ${used.length} document${used.length === 1 ? '' : 's'}`, parent);
      relatedDocuments(parent, used);
    }
    function relatedDocuments(parent, records) {
      if (!records.length) { node('p', 'ok-inv-muted', 'Nothing yet.', parent); return; }
      const table = node('table', 'ok-inv-table compact', '', parent); const body = node('tbody', '', '', table);
      records.forEach(record => {
        const row = node('tr', 'ok-inv-row', '', body); row.tabIndex = 0;
        row.addEventListener('click', () => run(() => openDocument(record)));
        node('td', '', record.state === 'draft' ? 'Draft' : record.number, row);
        node('td', '', shortDate(record.draft.issue_date, today()), row);
        node('td', 'r', formatMoney(record.totals.total, record.currency), row);
        statusChip(record, node('td', '', '', row));
      });
    }
    async function saveRecordNow() {
      const record = state.record; const type = state.view;
      const name = type === 'clients' ? record.name : record.private_name;
      if (!name.trim()) { setSave({ text: 'Add a name to save.' }); return; }
      if (type === 'items' && (!DECIMAL.test(record.rate) || !DECIMAL.test(record.quantity))) { setSave({ text: 'Check the rate and quantity, like 120.00.' }); return; }
      const body = copy(record); ['id', 'created_at', 'updated_at', 'library_revision'].forEach(key => delete body[key]);
      setSave({ text: 'Saving…' });
      try {
        const saved = await mutate(`${type}${record.id ? `/${record.id}` : ''}`, body, record.id ? 'PUT' : 'POST');
        state[type] = [...state[type].filter(item => item.id !== saved.id), saved];
        setSave({ text: 'Saved' });
        record.id = saved.id;
        if (state.record === record && live.list) { state.selection = saved.id; catalogueList(live.list, type); catalogueAction(); }
      } catch (error) {
        if (error.status === 409) setSave({ text: 'Changed in another window ·', tone: 'error', reload: true });
        else setSave({ text: `Not saved: ${error.message}`, tone: 'error' });
      }
    }

    // ---- Recurring ----
    function renderRecurring() {
      homeHead();
      const body = node('div', 'ok-inv-body ok-inv-pad', '', screen);
      banner(body);
      node('p', 'ok-inv-muted', 'Each schedule saves a draft on its date for you to review; nothing is sent automatically. New schedules come from an issued invoice: Repeat monthly….', body);
      if (state.approvals.length) link(`Create missed drafts (${state.approvals.length} waiting)`, async () => {
        const result = await mutate('recurring-draft-batches', { approved_schedule_ids: state.approvals });
        state.approvals = result.approval_required; await refresh(); state.message = `${result.created_document_ids.length} recurring drafts created.`;
      }, body);
      if (!state.schedules.length) { node('p', 'ok-inv-empty', 'No recurring invoices yet.', body); return; }
      const table = node('table', 'ok-inv-table', '', body);
      const headRow = node('tr', '', '', node('thead', '', '', table));
      ['Client', 'Invoice', 'Repeats', 'Next', ''].forEach(label => node('th', '', label, headRow));
      const rows = node('tbody', '', '', table);
      state.schedules.forEach(schedule => {
        const row = node('tr', schedule.paused ? 'paused' : '', '', rows);
        node('td', '', state.clients.find(item => item.id === schedule.draft.client_id)?.name || 'Client removed', row);
        const lines = schedule.draft.lines;
        node('td', '', `${nameOf(lines[0])}${lines.length > 1 ? ` + ${lines.length - 1} more` : ''}`, row);
        node('td', '', FREQUENCIES.find(([key]) => key === schedule.frequency)[1], row);
        const next = nextRun(schedule, today());
        node('td', '', schedule.paused ? 'Paused' : next ? shortDate(next, today()) : 'Ended', row);
        link(schedule.paused ? 'Resume' : 'Pause', async () => {
          const body2 = copy(schedule); ['id', 'created_at', 'updated_at', 'library_revision'].forEach(key => delete body2[key]);
          body2.paused = !schedule.paused;
          const saved = await mutate(`schedules/${schedule.id}`, body2, 'PUT');
          state.schedules = state.schedules.map(item => (item.id === saved.id ? saved : item));
        }, node('td', '', '', row)).setAttribute('aria-label', `${schedule.paused ? 'Resume' : 'Pause'} ${nameOf(lines[0])}`);
      });
    }

    // ---- Reports ----
    function reportRange() { return period(state.period, today(), state.custom); }
    async function loadReport() {
      state.report = null;
      const range = reportRange();
      const currency = state.reportCurrencyId || business().default_currency_id;
      state.report = await request(`${prefix()}/reports?business_id=${encodeURIComponent(state.businessId)}&start=${range.start}&end=${range.end}&currency_id=${encodeURIComponent(currency)}`);
    }
    function reportSearch() { const range = reportRange(); return `?business_id=${encodeURIComponent(state.businessId)}&start=${range.start}&end=${range.end}&currency_id=${encodeURIComponent(state.reportCurrencyId || business().default_currency_id)}`; }
    function renderReports() {
      homeHead();
      const body = node('div', 'ok-inv-body ok-inv-pad', '', screen);
      banner(body);
      const profile = business();
      const chips = node('div', 'ok-inv-chips', '', body); chips.setAttribute('role', 'tablist'); chips.setAttribute('aria-label', 'Report period');
      PERIODS.forEach(([key, label]) => chip(chips, label, state.period === key, async () => {
        if (key === 'custom' && !state.custom.start) state.custom = period(state.period, today(), state.custom);
        state.period = key; await loadReport();
      }));
      if (profile.currencies.length > 1) {
        const currencies = node('div', 'ok-inv-chips', '', body); currencies.setAttribute('role', 'tablist'); currencies.setAttribute('aria-label', 'Report currency');
        const selected = state.reportCurrencyId || profile.default_currency_id;
        profile.currencies.forEach(item => chip(currencies, item.code, selected === item.id, async () => { state.reportCurrencyId = item.id; await loadReport(); }));
      }
      if (state.period === 'custom') {
        const grid = node('div', 'ok-inv-row2 ok-inv-custom', '', body);
        ['start', 'end'].forEach(key => field(grid, key === 'start' ? 'From' : 'To', state.custom, key, { type: 'date', onChange: () => run(loadReport) }));
      }
      const report = state.report;
      const currency = report?.currency;
      if (!report) { node('p', 'ok-inv-empty', state.busy ? 'Loading the report…' : 'The report could not be loaded.', body); }
      else {
        const grid = node('div', 'ok-inv-tiles', '', body);
        [['Invoiced', 'invoiced', ''], ['Received', 'received', ''], ['Outstanding', 'outstanding', ''], ['Overdue', 'overdue', ZERO.test(report.overdue) ? '' : 'bad']].forEach(([label, key, tone]) => { const tile = node('div', `ok-inv-tile static${tone ? ` ${tone}` : ''}`, '', grid); node('span', 'k', label, tile); node('span', 'v', formatMoney(report[key], currency), tile); });
        if (!report.clients.length) node('p', 'ok-inv-empty', 'No issued invoices in this period.', body);
        else {
          const table = node('table', 'ok-inv-table', '', body);
          const headRow = node('tr', '', '', node('thead', '', '', table));
          ['Client', 'Invoiced', 'Received', 'Outstanding'].forEach((label, index) => node('th', index ? 'r' : '', label, headRow));
          const rows = node('tbody', '', '', table);
          report.clients.forEach(item => { const row = node('tr', '', '', rows); node('td', '', item.name, row); ['invoiced', 'received', 'outstanding'].forEach(key => node('td', 'r', formatMoney(item[key], currency), row)); });
        }
      }
      const { code } = profile.currencies.find(item => item.id === (state.reportCurrencyId || profile.default_currency_id));
      const actions = footer({ text: `${profile.profile_name || profile.name} · ${code} · ${rangeLabel(reportRange())}` }, body);
      button('Download CSV', async () => download(await request(`${prefix()}/reports.csv${reportSearch()}`, 'GET', null, true), 'invoice-report.csv'), actions);
    }

    // ---- Settings behind ⚙ ----
    function settingsChanged() { setSave({ text: 'Editing…' }); settingsSaver.schedule(); }
    async function saveSettingsNow() {
      const record = state.settings;
      if (!record.name.trim()) { setSave({ text: 'Add the business name to save.', tone: 'error' }); return; }
      const body = copy(record); const id = body.id;
      ['id', 'created_at', 'updated_at', 'library_revision'].forEach(key => delete body[key]);
      setSave({ text: 'Saving…' });
      try {
        const saved = await mutate(`businesses/${id}`, body, 'PUT');
        state.businesses = state.businesses.map(item => (item.id === saved.id ? saved : item));
        setSave({ text: 'Saved' });
        if (state.section === 'design') await loadDesignPreview();
      } catch (error) {
        if (error.status === 409) setSave({ text: 'Changed in another window ·', tone: 'error', reload: true });
        else setSave({ text: `Not saved: ${error.message}`, tone: 'error' });
      }
    }
    function sampleDraft() {
      const profile = business(); const latest = state.documents[0];
      if (latest) return { ...copy(latest.draft), template_id: profile.default_template_id, template_override: null };
      const client = state.clients[0];
      if (!client) return null;
      return { business_id: profile.id, kind: 'invoice', client_id: client.id, issue_date: today(), due_date: addDays(today(), 14), valid_until: null, currency_id: profile.default_currency_id, tax_profile_id: null, template_id: profile.default_template_id, lines: [{ description: 'Sample item', item_id: null, unit: '', date: null, quantity: '1', rate: '1000', tax_exempt: false, section: '' }], discount: { kind: 'none', value: '0' }, notes: '', terms: '', payment_method_ids: null };
    }
    async function loadDesignPreview() {
      const draft = sampleDraft();
      if (!draft) { clearPreview(); setPreviewNote('Add a client to see your design on a sample invoice.'); return; }
      setPreviewNote('Updating…');
      try { showPreview(await request(`${prefix()}/document-previews`, 'POST', { draft, expected_revision: state.library.revision }, true)); setPreviewNote('● Live'); }
      catch (error) { setPreviewNote(`Preview unavailable: ${error.message}`); }
    }
    function renderSettings() {
      const record = state.settings;
      const bar = head('Settings', 'documents');
      profileSwitch(bar);
      node('span', 'ok-inv-spacer', '', bar);
      live.status = node('span', 'ok-inv-muted ok-inv-status', '', bar); live.status.setAttribute('role', 'status');
      paintStatus(live.status, state.saveState || { text: 'Changes save as you go' });
      const body = node('div', `ok-inv-body ok-inv-settings${state.section === 'design' ? ' with-preview' : ''}`, '', screen);
      const side = node('nav', 'ok-inv-side', '', body); side.setAttribute('aria-label', 'Settings sections');
      SECTIONS.forEach(([key, label]) => {
        const item = keyed(node('button', `ok-inv-side-item link${key === 'workspace' ? ' sep' : ''}`, label, side), `section:${key}`); item.type = 'button';
        if (state.section === key) item.setAttribute('aria-current', 'page');
        item.addEventListener('click', () => run(async () => { await settingsSaver.flush(); state.section = key; state.expanded = ''; state.history = null; state.restore = null; clearPreview(); if (key === 'design') await loadDesignPreview(); }));
      });
      link('+ Add business profile', async () => { await settingsSaver.flush(); startProfileWizard('new'); }, side, 'ok-text-link ok-inv-add');
      const form = node('div', 'ok-inv-form ok-inv-pad', '', body);
      banner(form);
      ({ business: businessSection, design: designSection, taxes: taxesSection, currencies: currenciesSection, numbering: numberingSection, payments: paymentsSection, workspace: workspaceSection })[state.section](form, record);
      if (state.section === 'design') { const pane = node('div', 'ok-inv-preview', '', body); pane.dataset.empty = 'Loading the preview…'; live.preview = pane; paintPreview(pane); }
    }
    function businessSection(form, record) {
      node('h2', '', 'Business details', form);
      field(form, 'Business name', record, 'name', { required: true, maxLength: 160, onChange: settingsChanged });
      field(form, 'Profile name', record, 'profile_name', { maxLength: 160, placeholder: record.name, onChange: settingsChanged });
      field(form, 'Address', record, 'address', { multiline: true, maxLength: 4000, onChange: settingsChanged });
      field(form, 'Contact details', record, 'contact', { maxLength: 512, onChange: settingsChanged });
    }
    function segmented(parent, label, options, selected, handler) {
      const group = node('div', 'ok-inv-segment', '', parent); group.setAttribute('role', 'group'); group.setAttribute('aria-label', label);
      options.forEach(([value, text]) => {
        const option = keyed(node('button', 'ok-inv-chip link', text, group), `${label}:${value}`); option.type = 'button'; option.setAttribute('aria-pressed', String(selected === value));
        option.addEventListener('click', () => { handler(value); settingsChanged(); render(`${label}:${value}`); });
      });
    }
    function designSection(form, record) {
      const template = record.templates.find(item => item.id === record.default_template_id);
      node('h2', '', 'Invoice design', form);
      if (record.templates.length > 1) {
        node('span', 'ok-inv-label', 'Design to edit (the default is used for new invoices)', form);
        segmented(form, 'Saved designs', record.templates.map(item => [item.id, item.name]), template.id, value => { record.default_template_id = value; });
      }
      node('span', 'ok-inv-label', 'Layout', form);
      segmented(form, 'Layout', ['Classic', 'Compact', 'Bold'].map(item => [item, item]), template.layout, value => { template.layout = value; });
      node('span', 'ok-inv-label', 'Logo', form);
      const logo = node('div', 'ok-inv-logo-row', '', form);
      const thumb = node('span', 'ok-inv-logo', '', logo);
      if (template.logo_id && state.logoPreviewId === template.logo_id && state.logoPreviewUrl) { const image = node('img', '', '', thumb); image.src = state.logoPreviewUrl; image.alt = 'Invoice logo'; }
      else node('span', '', template.logo_id ? '…' : 'No logo', thumb);
      if (template.logo_id && state.logoPreviewId !== template.logo_id) loadLogoPreview(template.logo_id).then(() => render()).catch(error => { state.error = error.message; render(); });
      link(template.logo_id ? 'Replace…' : 'Add a logo…', async () => {
        const selection = await invoke('file_selection_open', { mode: 'files', access: 'read' });
        if (selection === null) return;
        const asset = await mutate('assets', { selection_id: selection.id });
        template.logo_id = asset.id; await loadLogoPreview(asset.id); settingsChanged();
      }, logo);
      if (template.logo_id) {
        segmented(logo, 'Logo size', [['small', 'S'], ['medium', 'M'], ['large', 'L']], template.logo_size, value => { template.logo_size = value; });
        segmented(logo, 'Logo placement', [['left', 'Left'], ['center', 'Centre'], ['right', 'Right']], template.logo_placement, value => { template.logo_placement = value; });
        link('Remove', () => { template.logo_id = null; settingsChanged(); }, logo);
      }
      node('span', 'ok-inv-label', 'Accent colour', form);
      const swatches = node('div', 'ok-inv-swatches', '', form); swatches.setAttribute('role', 'group'); swatches.setAttribute('aria-label', 'Accent colour');
      ACCENTS.forEach(colour => {
        const swatch = keyed(node('button', 'ok-inv-swatch link', '', swatches), `accent:${colour}`); swatch.type = 'button'; swatch.style.background = colour; swatch.setAttribute('aria-label', colour); swatch.setAttribute('aria-pressed', String(template.accent.toLowerCase() === colour));
        swatch.addEventListener('click', () => { template.accent = colour; settingsChanged(); render(`accent:${colour}`); });
      });
      field(swatches, 'Custom…', template, 'accent', { type: 'color', className: 'ok-inv-custom-colour', onChange: () => { settingsChanged(); render('field:Custom…'); } });
      const grid = node('div', 'ok-inv-row2', '', form);
      field(grid, 'Paper', template, 'paper', { choices: [['A4', 'A4'], ['Letter', 'US Letter']], onChange: settingsChanged });
      node('span', 'ok-inv-label', 'Columns', form);
      const columns = node('div', 'ok-inv-segment', '', form); columns.setAttribute('role', 'group'); columns.setAttribute('aria-label', 'Columns');
      COLUMNS.forEach(([value, text]) => {
        const option = keyed(node('button', 'ok-inv-chip link', text, columns), `column:${value}`); option.type = 'button'; option.setAttribute('aria-pressed', String(template.columns.includes(value)));
        option.addEventListener('click', () => {
          const next = template.columns.includes(value) ? template.columns.filter(item => item !== value) : COLUMNS.map(([key]) => key).filter(key => key === value || template.columns.includes(key));
          if (!next.length) return;
          template.columns = next; settingsChanged(); render(`column:${value}`);
        });
      });
      field(form, 'Footer', template, 'footer', { maxLength: 8000, placeholder: 'Thank you for your business.', onChange: settingsChanged });
      // Amount in words prints after the totals; off by default, English only.
      // A design saved before this setting existed reads as off.
      const words = template.amount_in_words ||= { enabled: false, wording: 'currency' };
      const choice = { value: words.enabled ? words.wording : 'off' };
      field(form, 'Amount in words', choice, 'value', { choices: WORDINGS, onChange: () => { words.enabled = choice.value !== 'off'; if (words.enabled) words.wording = choice.value; settingsChanged(); } });
      const saved = node('p', 'ok-inv-muted', `Saved designs: ${record.templates.map(item => `${item.name}${item.id === record.default_template_id ? ' (default)' : ''}`).join(', ')} · `, form);
      link('Save as a new design', () => {
        const next = { ...copy(template), id: uuid(), name: `${template.layout} ${record.templates.length + 1}` };
        record.templates.push(next); record.default_template_id = next.id; settingsChanged();
      }, saved);
    }
    function taxesSection(form, record) {
      node('h2', '', 'Taxes', form);
      field(form, 'Default for new invoices', record, 'default_tax_profile_id', { choices: record.tax_profiles.map(item => [item.id, item.name]), onChange: settingsChanged });
      const list = node('ul', 'ok-inv-lines-list', '', form);
      record.tax_profiles.forEach(profile => {
        const key = `tax:${profile.id}`; const row = node('li', '', '', list);
        node('span', '', taxSentence(profile), row);
        link(state.expanded === key ? 'Done' : 'Edit', () => { state.expanded = state.expanded === key ? '' : key; }, row).setAttribute('aria-label', `${state.expanded === key ? 'Done editing' : 'Edit'} ${profile.name}`);
        if (state.expanded !== key) return;
        const box = node('div', 'ok-inv-panel', '', list);
        field(box, 'Name', profile, 'name', { maxLength: 160, onChange: settingsChanged });
        field(box, 'Prices', profile, 'inclusive', { choices: [['false', 'Tax is added on top'], ['true', 'Prices include tax']], onChange: () => { profile.inclusive = profile.inclusive === 'true'; settingsChanged(); } });
        profile.rows.forEach((tax, index) => {
          const grid = node('div', 'ok-inv-row3', '', box);
          field(grid, `Tax ${index + 1} label`, tax, 'label', { maxLength: 80, onChange: settingsChanged });
          field(grid, `Tax ${index + 1} rate (%)`, tax, 'rate', { onChange: settingsChanged });
          field(grid, `Tax ${index + 1} applies to`, tax, 'mode', { choices: [['additive', 'The net amount'], ['compound', 'Net plus earlier taxes']], onChange: settingsChanged });
          field(grid, `Tax ${index + 1} registration number`, tax, 'registration_number', { maxLength: 160, onChange: settingsChanged });
        });
        link('+ Add a tax line', () => { profile.rows.push({ label: 'Tax', rate: '0', registration_label: '', registration_number: '', mode: 'additive' }); settingsChanged(); }, box);
      });
      link('+ Add a tax profile', () => { const profile = { id: uuid(), name: 'New tax', inclusive: false, rows: [] }; record.tax_profiles.push(profile); state.expanded = `tax:${profile.id}`; settingsChanged(); }, form);
    }
    function currenciesSection(form, record) {
      node('h2', '', 'Currencies', form);
      field(form, 'Default currency', record, 'default_currency_id', { choices: record.currencies.map(item => [item.id, item.code]), onChange: settingsChanged });
      const list = node('ul', 'ok-inv-lines-list', '', form);
      record.currencies.forEach(currency => {
        const key = `currency:${currency.id}`; const row = node('li', '', '', list);
        node('span', 'mono', `${formatMoney('1234567.89', currency)} · ${currency.code}`, row);
        link(state.expanded === key ? 'Done' : 'Edit', () => { state.expanded = state.expanded === key ? '' : key; }, row).setAttribute('aria-label', `${state.expanded === key ? 'Done editing' : 'Edit'} ${currency.code}`);
        if (state.expanded !== key) return;
        const grid = node('div', 'ok-inv-grid ok-inv-panel', '', list);
        field(grid, 'Code', currency, 'code', { maxLength: 12, onChange: settingsChanged });
        field(grid, 'Name', currency, 'name', { maxLength: 80, onChange: settingsChanged });
        field(grid, 'Symbol', currency, 'symbol', { maxLength: 12, onChange: settingsChanged });
        field(grid, 'Decimal places', currency, 'precision', { type: 'number', number: true, onChange: settingsChanged });
        field(grid, 'Symbol placement', currency, 'placement', { choices: [['before', 'Before amount'], ['after', 'After amount'], ['code', 'Show code']], onChange: settingsChanged });
        field(grid, 'Grouping', currency, 'grouping', { choices: [['western', '1,234,567'], ['indian', '12,34,567'], ['none', 'No grouping']], onChange: settingsChanged });
        field(grid, 'Decimal separator', currency, 'decimal_separator', { choices: [['.', '.'], [',', ',']], onChange: settingsChanged });
        field(grid, 'Grouping separator', currency, 'grouping_separator', { choices: [[',', ','], ['.', '.'], [' ', 'Space'], ['', 'None']], onChange: settingsChanged });
      });
      const add = { code: '' };
      field(form, 'Add a currency', add, 'code', { choices: [['', 'Choose…'], ...PRESETS.filter(([code]) => !record.currencies.some(item => item.code === code)).map(([code, name]) => [code, `${code} — ${name}`])], onChange: () => { if (!add.code) return; record.currencies.push(currencyPreset(add.code, uuid)); settingsChanged(); render('field:Add a currency'); } });
    }
    function numberingSection(form, record) {
      const numbering = record.numbering;
      node('h2', '', 'Numbering', form);
      const sample = node('p', 'ok-inv-muted', '', form);
      const paintSample = () => { sample.textContent = `Next invoice: ${numbering.invoice_prefix}${String(numbering.next_counter).padStart(numbering.padding, '0')}`; };
      paintSample();
      const changedNumbering = () => { paintSample(); settingsChanged(); };
      const grid = node('div', 'ok-inv-grid', '', form);
      field(grid, 'Invoice prefix', numbering, 'invoice_prefix', { maxLength: 40, onChange: changedNumbering });
      field(grid, 'Quote prefix', numbering, 'quote_prefix', { maxLength: 40, onChange: changedNumbering });
      field(grid, 'Next number', numbering, 'next_counter', { type: 'number', number: true, onChange: changedNumbering });
      field(grid, 'Digits', numbering, 'padding', { type: 'number', number: true, onChange: changedNumbering });
      field(grid, 'Start again', numbering, 'reset', { choices: [['never', 'Never'], ['yearly', 'Every year']], onChange: changedNumbering });
      // The other document types share the counter; their prefixes are optional and default as shown.
      const more = state.expanded === 'prefixes';
      link(more ? 'Fewer prefixes' : 'Prefixes for other document types', () => { state.expanded = more ? '' : 'prefixes'; }, form);
      if (!more) return;
      const others = node('div', 'ok-inv-grid', '', form);
      PREFIXES.slice(2).forEach(([key, label]) => {
        numbering[key] = numbering[key] || DEFAULT_PREFIXES[key];
        field(others, label, numbering, key, { maxLength: 40, onChange: changedNumbering });
      });
    }
    function paymentsSection(form, record) {
      node('h2', '', 'Payment details', form);
      node('p', 'ok-inv-muted', 'Enabled payment details print on every invoice.', form);
      const list = node('ul', 'ok-inv-lines-list', '', form);
      record.payment_methods.forEach(method => {
        const key = `method:${method.id}`; const row = node('li', '', '', list);
        node('span', '', `${method.label}${method.enabled ? '' : ' (off)'}`, row);
        link(state.expanded === key ? 'Done' : 'Edit', () => { state.expanded = state.expanded === key ? '' : key; }, row).setAttribute('aria-label', `${state.expanded === key ? 'Done editing' : 'Edit'} ${method.label}`);
        if (state.expanded !== key) return;
        const box = node('div', 'ok-inv-panel', '', list);
        const grid = node('div', 'ok-inv-grid', '', box);
        field(grid, 'Label', method, 'label', { maxLength: 80, onChange: settingsChanged });
        field(grid, 'Kind', method, 'type', { choices: [['bank', 'Bank transfer'], ['link', 'Payment link'], ['local', 'Local payment / QR'], ['cash-cheque', 'Cash / cheque'], ['custom', 'Custom']], onChange: settingsChanged });
        method.fields.forEach(item => field(grid, item.label, item, 'value', { maxLength: 512, onChange: settingsChanged }));
        field(grid, 'Payment link', method, 'link', { type: 'url', maxLength: 2048, onChange: settingsChanged });
        field(box, 'Instructions', method, 'instructions', { multiline: true, maxLength: 8000, onChange: settingsChanged });
        field(box, 'Print on invoices', method, 'enabled', { type: 'checkbox', className: 'ok-inv-check', onChange: settingsChanged });
      });
      link('+ Add bank details', () => {
        const method = { id: uuid(), type: 'bank', label: 'Bank transfer', enabled: true, fields: ['Account holder', 'Bank name', 'Account number', 'IBAN', 'SWIFT / BIC', 'Routing / sort / branch code'].map(label => ({ label, value: '', visible: true })), link: '', qr_payload: '', instructions: '' };
        record.payment_methods.push(method); state.expanded = `method:${method.id}`; settingsChanged();
      }, form);
    }
    async function backupNow() {
      await download(await request(`${prefix()}/backups`, 'POST', {}, true), 'officekit-invoices-backup.zip');
      remember({ backupAt: clock() });
      state.message = 'Backup saved. Keep it somewhere other than this Mac.';
    }
    function workspaceSection(form) {
      if (state.restore) { renderRestore(form); return; }
      const memory = remembered(state.library.id);
      node('h2', '', 'Workspace & backup', form);
      const facts = node('dl', 'ok-inv-facts', '', form);
      [['Folder', `${state.library.label} (chosen in Finder; the full path stays private)`], ['Last backup', memory.backupAt ? ago(memory.backupAt, clock()) : 'Never'], ['Profiles', String(state.businesses.length)]].forEach(([label, value]) => { node('dt', '', label, facts); node('dd', '', value, facts); });
      const actions = node('div', 'ok-inv-links', '', form);
      link('Back up now', backupNow, actions);
      link('Restore…', () => { state.restore = { backup: null, parent: null }; }, actions);
      link('Switch workspace…', async () => { await flushAll(); state.library = null; state.editor = null; state.settings = null; state.restore = null; clearPreview(); await loadBindings(); }, actions);
      link('Reload from folder', async () => { state.library = await request(`${prefix()}/reloads`, 'POST', {}); await refresh(); state.settings = copy(business()); state.message = 'Reloaded from the folder.'; }, actions);
      link(state.history ? 'Hide history' : 'History', async () => { state.history = state.history ? null : await page('history'); }, actions);
      if (!state.history) return;
      const list = node('ol', 'ok-inv-history', '', form);
      state.history.slice().reverse().forEach(entry => {
        const item = node('li', '', '', list);
        node('span', 'ok-inv-muted', entry.changed_at.slice(0, 16).replace('T', ' '), item);
        node('span', '', entry.summary || entry.action.replaceAll('_', ' ') || 'Workspace updated', item);
      });
    }

    // ---- Business profile wizard (first run step 2, and + Add business profile) ----
    function startProfileWizard(mode) {
      const record = newBusiness(uuid);
      state.wizard = { step: 1, mode, record, currencyCode: 'USD', layout: 'Classic', tax: { label: '', rate: '' } };
      state.profileWizardDismissed = false; state.error = '';
    }
    function closeProfileWizard() {
      state.wizard = null; state.error = '';
      if (!state.businesses.length) state.profileWizardDismissed = true;
      clearLogoPreview();
    }
    function clearLogoPreview() { if (state.logoPreviewUrl) revokeUrl(state.logoPreviewUrl); state.logoPreviewUrl = ''; state.logoPreviewId = ''; }
    async function loadLogoPreview(id) {
      if (state.logoPreviewUrl) revokeUrl(state.logoPreviewUrl);
      state.logoPreviewUrl = ''; state.logoPreviewId = id;
      const blob = await request(`${prefix()}/assets/${encodeURIComponent(id)}`, 'GET', null, true);
      if (state.logoPreviewId !== id) return;
      state.logoPreviewUrl = objectUrl(blob);
    }
    function renderProfileWizard() {
      const wizard = state.wizard; const record = wizard.record;
      const dialog = node('dialog', 'modal ok-invoice-profile-dialog', '', screen);
      dialog.setAttribute('aria-modal', 'true'); dialog.setAttribute('aria-labelledby', 'invoice-profile-wizard-title');
      dialog.addEventListener('cancel', event => event.preventDefault());
      const content = node('div', 'modal-box', '', dialog);
      const titleNode = node('h2', '', wizard.step === 1 ? 'Your business' : 'Invoice defaults', content); titleNode.id = 'invoice-profile-wizard-title';
      node('p', 'ok-invoice-muted', wizard.step === 1 ? 'This is printed on your invoices. You can change it any time in Settings.' : 'Currency, tax and design for new invoices. Every one can be changed later.', content);
      const steps = node('ol', 'ok-invoice-profile-steps', '', content);
      [['Business', 1], ['Invoice defaults', 2]].forEach(([label, number], index) => {
        const item = node('li', number === wizard.step ? 'active' : '', '', steps);
        if (number === wizard.step) item.setAttribute('aria-current', 'step');
        node('span', 'ok-invoice-profile-step-number', String(number), item).setAttribute('aria-hidden', 'true');
        node('span', '', label, item);
        if (index === 0) node('span', 'ok-invoice-profile-step-line', '', steps);
      });
      if (wizard.step === 1) {
        const name = field(content, 'Business name', record, 'name', { required: true, maxLength: 160, errorKey: 'wizard-name' });
        name.setAttribute('autofocus', '');
        field(content, 'Business address', record, 'address', { multiline: true, maxLength: 4000 });
        field(content, 'Contact details', record, 'contact', { maxLength: 512 });
      } else {
        const currency = field(content, 'Currency', wizard, 'currencyCode', { choices: PRESETS.map(([code, name]) => [code, `${code} · ${name}`]) });
        currency.addEventListener('change', () => { record.currencies = [currencyPreset(wizard.currencyCode, uuid)]; record.default_currency_id = record.currencies[0].id; });
        const grid = node('div', 'ok-inv-row2', '', content);
        field(grid, 'Tax name (optional)', wizard.tax, 'label', { maxLength: 80, placeholder: 'GST, VAT…' });
        field(grid, 'Tax rate %', wizard.tax, 'rate', { placeholder: '18', errorKey: 'wizard-tax' });
        field(content, 'Invoice design', wizard, 'layout', { choices: ['Classic', 'Compact', 'Bold'].map(item => [item, item]), onChange: () => { record.templates[0].layout = wizard.layout; record.templates[0].name = wizard.layout; } });
      }
      const actions = node('div', 'ok-invoice-profile-actions-row', '', content);
      button(wizard.step === 1 ? 'Cancel' : 'Back', () => { if (wizard.step === 2) wizard.step = 1; else closeProfileWizard(); }, actions);
      button(wizard.step === 1 ? 'Continue' : 'Finish', async () => {
        if (wizard.step === 1) {
          if (!record.name.trim()) { state.fieldErrors['wizard-name'] = 'Business name is required.'; state.focusKey = 'field:Business name'; return; }
          wizard.step = 2; return;
        }
        await saveWizard();
      }, actions, true);
      dialog.showModal();
    }
    async function saveWizard() {
      const wizard = state.wizard; const record = copy(wizard.record); const tax = wizard.tax;
      if (tax.label.trim() || tax.rate.trim()) {
        if (!tax.label.trim() || !DECIMAL.test(tax.rate.trim())) { state.fieldErrors['wizard-tax'] = 'Give the tax a name and a rate, like GST and 18.'; state.focusKey = 'field:Tax rate %'; return; }
        const profile = { id: uuid(), name: `${tax.label.trim()} ${tax.rate.trim()}%`, inclusive: false, rows: [{ label: tax.label.trim(), rate: tax.rate.trim(), registration_label: '', registration_number: '', mode: 'additive' }] };
        record.tax_profiles.unshift(profile); record.default_tax_profile_id = profile.id;
      }
      record.profile_name = record.profile_name.trim() || record.name.trim();
      const saved = await mutate('businesses', record);
      state.businessId = saved.id; state.wizard = null; state.view = 'documents'; state.settings = null;
      await refresh();
      state.message = state.pendingPreset ? 'Business profile saved.' : 'Business profile saved. Create your first invoice with New document.';
      await consumePreset();
    }

    const VIEWS = { documents: renderDocuments, clients: renderCatalogue, items: renderCatalogue, recurring: renderRecurring, reports: renderReports, settings: renderSettings, editor: renderEditor, issued: renderIssued };
    return Object.freeze({ state, fields, focusables, screen, open, render, run, request, refresh, chooseFolder, reconnect, navigate, newDocument, openDocument, draftPayload, persistDraft, restoreDraft, flushAll, payment, panelInput, loadReport, applyPreset });
  }

  let instance;
  // The shell sends a launcher preset right after opening the view; only presets of this slice are ours.
  window.addEventListener?.('officekit:tool-preset', event => {
    const { slice, preset } = event.detail || {};
    if (instance && slice === 'invoices') void instance.applyPreset(preset);
  });
  function open(view) {
    if (!instance) {
      const native = window.__TAURI__?.core?.invoke;
      instance = create({ document, fetch: (...args) => window.fetch(...args), invoke: async (command, args) => { if (typeof native !== 'function') throw new Error('Folder access requires the OfficeKit desktop app.'); return native(command, args); }, uuid: () => crypto.randomUUID(), storage: window.localStorage, now: () => new Date().toLocaleDateString('en-CA'), clock: () => Date.now(), download: (blob, name) => window.officekitDownloadResultBlob(blob, name), objectUrl: blob => URL.createObjectURL(blob), revokeUrl: url => URL.revokeObjectURL(url), openEmail: url => { window.location.href = url; }, apiUrl: path => officekitApiUrl(path), setTimer: (callback, delay) => setTimeout(callback, delay), clearTimer: id => clearTimeout(id), goToTools: () => window.switchTab?.('tools') });
    }
    return instance.open(view);
  }
  window.OfficeKitInvoices = Object.freeze({ create, open, formatMoney, currencyPreset, newBusiness, presets: PRESETS, helpers: Object.freeze({ addDays, addMonths, daysBetween, shortDate, ago, period, rangeLabel, nextRun, docGroup, statusLabel, statusTone, nextStep, taxSentence }) });
}());
