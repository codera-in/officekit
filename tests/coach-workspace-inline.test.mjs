// Speech Coach Live Workspace, variant B (owner approved 2026-12-10, design/mocks/coach-workspace-variants.html,
// review/coach-workspace-inline/requirements.md): one panel, each fix drawn inline on the words it fixes, and a
// rule key under the pad. Runs assets/coach-workspace.js against a small fake DOM and a fake native invoke
// (UI specs run in CI only), so the layout, the key, following, dismissal and the button count are checked here.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const script = fs.readFileSync('assets/coach-workspace.js', 'utf8');
const html = fs.readFileSync('assets/coach-workspace.html', 'utf8');

const subjectVerb = { id: 'grammar.subject_verb', title: 'Subject–verb agreement', rule: 'A plural subject takes a plural verb (are, were, have). Only a singular subject takes is, was or has.', wrong: 'The prices is low.', right: 'The prices are low.' };
const irregular = { id: 'grammar.irregular_forms', title: 'Irregular forms', rule: 'Some common verbs change form in the past instead of adding -ed.', wrong: 'We buyed fruit.', right: 'We bought fruit.' };
const fix = (id, quote, suggestion, rule, extra = {}) => ({ id, quote, suggestion, hint: extra.hint || 'A hint', category: extra.category || 'Grammar', patternId: rule ? rule.id : 'grammar.harper', rule: rule || null });
const plain = text => ({ text, fixId: null, suggestion: null });
const marked = (text, f) => ({ text, fixId: f.id, suggestion: f.suggestion });

const buyed = fix(1, 'buyed', 'bought', irregular);
const pricesIs = fix(2, 'prices is', 'prices are', subjectVerb);
const teh = fix(3, 'teh', 'the', null, { hint: 'A wording slip' });
const withFixes = {
  open: true, state: 'listening', checksAvailable: true, wordCount: 9, paceWpm: null, appleStatus: 'available',
  parts: [plain('We '), marked('buyed', buyed), plain(' fruit and the '), marked('prices is', pricesIs), plain(' low. See '), marked('teh', teh), plain(' list.')],
  fixes: [buyed, pricesIs, teh]
};
const empty = { ...withFixes, wordCount: 0, parts: [], fixes: [] };

class FakeText {
  constructor(text) { this.nodeType = 3; this.data = String(text); this.parentNode = null; }
  get textContent() { return this.data; }
}

class FakeElement {
  constructor(doc, tag, id = '') {
    Object.assign(this, { doc, tagName: tag.toUpperCase(), id, nodeType: 1, childNodes: [], parentNode: null, attributes: new Map(), dataset: {}, style: {}, listeners: {}, hidden: false, disabled: false, className: '', value: '', title: '', href: '', tabIndex: -1, scrollTop: 0, scrollHeight: 0, clientHeight: 0, clientWidth: 400, offsetWidth: 200, offsetHeight: 40 });
  }
  get children() { return this.childNodes.filter(child => child.nodeType === 1); }
  get firstElementChild() { return this.children[0] || null; }
  get classList() {
    const names = () => this.className.split(/\s+/).filter(Boolean);
    return {
      contains: name => names().includes(name),
      add: (...add) => { this.className = [...new Set([...names(), ...add])].join(' '); },
      remove: (...remove) => { this.className = names().filter(name => !remove.includes(name)).join(' '); },
      toggle: (name, force) => { const on = force ?? !names().includes(name); if (on) this.classList.add(name); else this.classList.remove(name); return on; }
    };
  }
  get textContent() { return this.childNodes.map(child => child.textContent).join(''); }
  set textContent(value) { this.replaceChildren(); if (value !== '') this.append(new FakeText(value)); }
  set innerHTML(value) { this.doc.markupWrites.push(value); }
  get innerHTML() { return ''; }
  set outerHTML(value) { this.doc.markupWrites.push(value); }
  insertAdjacentHTML(_where, value) { this.doc.markupWrites.push(value); }
  append(...nodes) {
    for (const child of nodes) {
      const node = typeof child === 'string' ? new FakeText(child) : child;
      if (node.parentNode) node.parentNode.removeChild(node);
      node.parentNode = this;
      this.childNodes.push(node);
    }
  }
  appendChild(node) { this.append(node); return node; }
  removeChild(node) { this.childNodes = this.childNodes.filter(child => child !== node); node.parentNode = null; return node; }
  replaceChildren(...nodes) { for (const child of this.childNodes) child.parentNode = null; this.childNodes = []; this.append(...nodes); }
  remove() { this.parentNode?.removeChild(this); }
  contains(node) { for (let at = node; at; at = at.parentNode) if (at === this) return true; return false; }
  setAttribute(name, value) { this.attributes.set(name, String(value)); if (name === 'id') this.id = String(value); }
  getAttribute(name) { return this.attributes.has(name) ? this.attributes.get(name) : null; }
  removeAttribute(name) { this.attributes.delete(name); }
  hasAttribute(name) { return this.attributes.has(name); }
  matches(selector) {
    return selector.split(',').map(part => part.trim()).some(part => (part.startsWith('#') ? this.id === part.slice(1) : part.startsWith('.') ? this.classList.contains(part.slice(1)) : this.tagName === part.toUpperCase()));
  }
  closest(selector) { for (let at = this; at && at.nodeType === 1; at = at.parentNode) if (at.matches(selector)) return at; return null; }
  addEventListener(type, listener) { (this.listeners[type] ||= []).push(listener); }
  removeEventListener(type, listener) { this.listeners[type] = (this.listeners[type] || []).filter(entry => entry !== listener); }
  dispatch(type, init = {}) {
    const event = { type, target: this, currentTarget: this, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, stopPropagation() { this.stopped = true; }, ...init };
    for (let at = this; at && !event.stopped; at = at.parentNode) {
      event.currentTarget = at;
      for (const listener of at.listeners?.[type] || []) listener(event);
    }
    if (!event.stopped) for (const listener of this.doc.listeners[type] || []) listener(event);
    return event;
  }
  focus() { this.doc.activeElement = this; }
  blur() { if (this.doc.activeElement === this) this.doc.activeElement = this.doc.body; }
  getBoundingClientRect() { return { top: 0, bottom: 20, left: 0, right: 40, width: 40, height: 20 }; }
  scrollIntoView() {}
  // Every element the script builds, for searching.
  *walk() { yield this; for (const child of this.children) yield* child.walk(); }
}

function fakeDocument() {
  const doc = { listeners: {}, markupWrites: [], byId: new Map() };
  doc.body = new FakeElement(doc, 'body');
  doc.activeElement = doc.body;
  doc.createElement = tag => new FakeElement(doc, tag);
  doc.createTextNode = text => new FakeText(text);
  doc.addEventListener = (type, listener) => { (doc.listeners[type] ||= []).push(listener); };
  doc.getElementById = id => doc.byId.get(id) || null;
  doc.dispatch = (type, init = {}) => doc.body.dispatch(type, init);
  // Every id in the page, with its tag, hidden state and the value of a selected option.
  for (const [, tag, attributes] of html.matchAll(/<([a-z]+)\b([^>]*\bid="[^"]+"[^>]*)>/g)) {
    const id = /\bid="([^"]+)"/.exec(attributes)[1];
    const element = new FakeElement(doc, tag, id);
    element.hidden = /\shidden(?=[\s>]|$)/.test(attributes);
    element.className = /\bclass="([^"]*)"/.exec(attributes)?.[1] || '';
    doc.byId.set(id, element);
    doc.body.append(element);
  }
  return doc;
}

const flush = async () => { for (let i = 0; i < 6; i += 1) await new Promise(resolve => setImmediate(resolve)); };

async function load(snapshot) {
  const doc = fakeDocument();
  const calls = [];
  const intervals = [];
  const state = { snapshot };
  const window = {
    document: doc,
    __TAURI__: { core: { invoke: async (command, args = {}) => {
      calls.push(JSON.parse(JSON.stringify({ command, args })));
      if (command === 'coach_workspace_snapshot') return state.snapshot;
      if (command === 'coach_workspace_dismiss') {
        state.snapshot = { ...state.snapshot, corrections: (state.snapshot.corrections || []).filter(entry => entry.id !== args.fixId), fixes: state.snapshot.fixes.filter(entry => entry.id !== args.fixId), parts: state.snapshot.parts.map(part => (part.fixId === args.fixId ? plain(part.text) : part)) };
        return state.snapshot;
      }
      if (command === 'coach_workspace_corrected_text') return 'corrected';
      return null;
    } } },
    localStorage: { getItem: () => null, setItem() {} },
    matchMedia: () => ({ matches: false })
  };
  const context = {
    window, document: doc, navigator: { clipboard: { writeText: async () => {} } },
    setTimeout: () => 0, clearTimeout() {}, setInterval: callback => { intervals.push(callback); return intervals.length; },
    queueMicrotask, console, Date, Map, Set, JSON, Math, Number, String, Promise
  };
  window.window = window;
  vm.runInNewContext(script, context);
  await flush();
  const box = doc.getElementById('ws-box');
  const tick = async next => { if (next) state.snapshot = next; await intervals[0](); await flush(); };
  const inline = () => [...box.walk()].filter(element => element.classList.contains('fx'));
  return { doc, calls, window, box, tick, inline, state, api: window.OfficeKitCoachWorkspace };
}

// The helpers run in the script's own realm; copy their results into this one so deepEqual compares values.
const pureApi = async () => {
  const { api } = await load(empty);
  return Object.fromEntries(Object.entries(api).map(([name, helper]) => [name, (...args) => JSON.parse(JSON.stringify(helper(...args)))]));
};

test('layoutInlineFixes keeps the snapshot marks: each fix sits on its own words, in order, with plain text between', async () => {
  const { layoutInlineFixes } = await pureApi();
  const segments = layoutInlineFixes(withFixes.parts, withFixes.fixes);
  assert.deepEqual(segments.map(segment => [segment.text, segment.fix?.id ?? null]), [
    ['We ', null], ['buyed', 1], [' fruit and the ', null], ['prices is', 2], [' low. See ', null], ['teh', 3], [' list.', null]
  ]);
  assert.equal(segments.map(segment => segment.text).join(''), 'We buyed fruit and the prices is low. See teh list.');
});

test('layoutInlineFixes draws only what the snapshot marked: an unmarked fix is not drawn inline, but still counts in the key', async () => {
  const { layoutInlineFixes, ruleKey } = await pureApi();
  const first = fix(7, 'is is', 'is', null);
  const second = fix(8, 'is is', 'is', null);
  // The snapshot places repeated quotes (each fix claims its own first free occurrence, as Copy corrected does).
  const segments = layoutInlineFixes([plain('It '), marked('is is', first), plain(' fine and it '), marked('is is', second), plain(' late.')], [first, second]);
  assert.deepEqual(segments.map(segment => [segment.text, segment.fix?.id ?? null]), [
    ['It ', null], ['is is', 7], [' fine and it ', null], ['is is', 8], [' late.', null]
  ]);
  // A fix the snapshot did not mark is not searched for in the plain text.
  const unmarked = layoutInlineFixes([plain('It is is fine.')], [first]);
  assert.deepEqual(unmarked.map(segment => [segment.text, segment.fix?.id ?? null]), [['It is is fine.', null]]);
  assert.deepEqual(ruleKey([first]).map(entry => entry.fixIds), [[7]]);
});

test('an unmarked fix still shows in the key and the summary, with nothing drawn on the pad', async () => {
  const { inline, doc, box } = await load({ ...withFixes, parts: [plain('We buyed fruit.')], fixes: [buyed] });
  assert.equal(inline().length, 0);
  assert.equal(box.textContent, 'We buyed fruit.');
  assert.equal(doc.getElementById('ws-key').children.length, 1);
  assert.equal(doc.getElementById('ws-summary').textContent, '1 improvement');
});

test('the rule key is rebuilt only when its entries change', async () => {
  const { doc, tick } = await load(withFixes);
  const key = doc.getElementById('ws-key');
  const firstRow = key.children[0];
  await tick({ ...withFixes, parts: [...withFixes.parts, plain(' More words.')] });
  assert.equal(key.children[0], firstRow, 'new words alone keep the key');
  await tick({ ...withFixes, fixes: [buyed], parts: [plain('We '), marked('buyed', buyed), plain(' fruit.')] });
  assert.equal(key.children.length, 1);
  assert.notEqual(key.children[0], firstRow);
});

test('a same-length change to the words still redraws the pad', async () => {
  const { box, tick } = await load({ ...empty, wordCount: 3, parts: [plain('We went home.')] });
  await tick({ ...empty, wordCount: 3, parts: [plain('We sent home.')] });
  assert.equal(box.textContent, 'We sent home.');
});

test('layoutInlineFixes leaves out a fix whose words are gone, and ignores a mark whose text no longer matches the quote', async () => {
  const { layoutInlineFixes } = await pureApi();
  const gone = fix(9, 'went goed', 'went', null);
  const stale = { text: 'buy', fixId: 1, suggestion: 'bought' };
  const segments = layoutInlineFixes([plain('We '), stale, plain(' fruit.')], [buyed, gone]);
  assert.deepEqual(segments.map(segment => [segment.text, segment.fix?.id ?? null]), [['We buy fruit.', null]]);
  assert.deepEqual(layoutInlineFixes([], [buyed]), []);
});

test('ruleKey numbers rules by where their words first appear in the transcript, not by the order of the fixes list', async () => {
  const { ruleKey } = await pureApi();
  // "buyed" comes first in the words but last in the fixes list: it is rule 1.
  const listedLate = [pricesIs, teh, buyed];
  const key = ruleKey(listedLate, withFixes.parts);
  assert.deepEqual(key.map(entry => [entry.number, entry.name, entry.fixIds]), [
    [1, 'Irregular forms', [1]],
    [2, 'Subject–verb agreement', [2]],
    [3, 'Grammar', [3]]
  ]);
  // A fix the pad does not draw (its words were not marked) comes after the drawn ones, in list order.
  const unmarked = fix(7, 'adn', 'and', null, { hint: 'Unmarked', category: 'Wording' });
  const parts = [plain('See '), marked('teh', teh), plain(' and the '), marked('prices is', pricesIs), plain('.')];
  assert.deepEqual(ruleKey([unmarked, buyed, pricesIs, teh], parts).map(entry => [entry.number, entry.fixIds]), [
    [1, [3]], [2, [2]], [3, [7]], [4, [1]]
  ]);
});

test('the pad and the key agree on the numbers when the fixes list is not in transcript order', async () => {
  const { inline, doc } = await load({ ...withFixes, fixes: [pricesIs, teh, buyed] });
  assert.deepEqual(inline().map(mark => mark.children.find(child => child.tagName === 'SUP').textContent), ['1', '2', '3']);
  assert.ok(inline()[0].classList.contains('k1'), '"buyed", first in the words, wears rule 1\'s colour');
  const bold = row => [...row.walk()].find(element => element.tagName === 'B').textContent;
  assert.deepEqual(doc.getElementById('ws-key').children.map(bold), ['1 Irregular forms', '2 Subject–verb agreement', '3 Grammar']);
});

test('ruleKey with no marks lists each rule once in list order, grouping by rule and falling back to category and hint', async () => {
  const { ruleKey } = await pureApi();
  const second = fix(4, 'apples is', 'apples are', subjectVerb);
  const slip = fix(5, 'adn', 'and', null, { hint: 'A wording slip' });
  const vague = fix(6, 'stuff', 'details', null, { hint: 'Vague', category: 'Word choice' });
  const key = ruleKey([pricesIs, teh, buyed, second, slip, vague]);
  assert.deepEqual(key.map(entry => [entry.number, entry.name, entry.text, entry.fixIds]), [
    [1, 'Subject–verb agreement', subjectVerb.rule, [2, 4]],
    [2, 'Grammar', 'A wording slip', [3, 5]],
    [3, 'Irregular forms', irregular.rule, [1]],
    [4, 'Word choice', 'Vague', [6]]
  ]);
  assert.deepEqual(ruleKey([]), []);
});

test('the pad draws each fix inline: struck words, the suggestion, and a numbered badge per rule; no separate Improvements list', async () => {
  const { inline, box, doc } = await load(withFixes);
  assert.equal(doc.getElementById('ws-list'), null);
  assert.equal(doc.getElementById('ws-count'), null);
  assert.doesNotMatch(html, />Improvements</);
  const fixes = inline();
  assert.equal(fixes.length, 3);
  const [first, second, third] = fixes;
  assert.equal(first.children.find(child => child.tagName === 'S').textContent, 'buyed');
  assert.equal(first.children.find(child => child.tagName === 'EM').textContent, 'bought');
  assert.equal(first.children.find(child => child.tagName === 'SUP').textContent, '1');
  assert.equal(second.children.find(child => child.tagName === 'SUP').textContent, '2');
  assert.equal(third.children.find(child => child.tagName === 'SUP').textContent, '3');
  assert.ok(first.classList.contains('k1') && second.classList.contains('k2') && third.classList.contains('k3'));
  assert.equal(first.getAttribute('role'), 'button');
  assert.equal(first.tabIndex, 0);
  assert.equal(first.getAttribute('aria-label'), 'Fix: buyed → bought (Irregular forms)');
  assert.equal(third.getAttribute('aria-label'), 'Fix: teh → the (Grammar)');
  // The struck words and the plain text read in order; the transcript text is all still there.
  assert.equal(box.textContent, 'We buyed bought1 fruit and the prices is prices are2 low. See teh the3 list.');
});

test('the rule key shows one line per rule with a dot, the number and name in bold, and the plain rule; never the fixed example', async () => {
  const { doc, box } = await load(withFixes);
  const key = doc.getElementById('ws-key');
  assert.equal(key.hidden, false);
  const rows = key.children;
  assert.equal(rows.length, 3);
  const bold = row => [...row.walk()].find(element => element.tagName === 'B').textContent;
  assert.deepEqual(rows.map(bold), ['1 Irregular forms', '2 Subject–verb agreement', '3 Grammar']);
  assert.equal(rows[1].textContent, `2 Subject–verb agreement · ${subjectVerb.rule}`);
  assert.ok([...rows[0].walk()].some(element => element.classList.contains('dot') && element.classList.contains('k1')));
  for (const text of [key.textContent, box.textContent]) {
    assert.ok(!text.includes(subjectVerb.wrong) && !text.includes(subjectVerb.right) && !text.includes(irregular.wrong));
  }
  assert.doesNotMatch(script, /rule\.(wrong|right)/);
  // Every rule fits at its natural height here, so there is nothing to fade.
  assert.equal(key.classList.contains('more-above'), false);
  assert.equal(key.classList.contains('more-below'), false);
});

test('only when the key has to scroll: it shows the newest rule, and a fade marks the side with more rules', async () => {
  const { doc, tick } = await load(withFixes);
  const key = doc.getElementById('ws-key');
  // The pad is at its minimum and the rules are taller than the room left: the key scrolls inside itself.
  key.scrollHeight = 300; key.clientHeight = 120;
  await tick({ ...withFixes, fixes: [buyed, pricesIs], parts: [plain('We '), marked('buyed', buyed), plain(' and the '), marked('prices is', pricesIs)] });
  assert.equal(key.scrollTop, 300, 'the newest rule is in view');
  assert.equal(key.classList.contains('more-above'), true);
  assert.equal(key.classList.contains('more-below'), false);
  // Scrolling back to the top fades the bottom edge instead.
  key.scrollTop = 0; key.dispatch('scroll');
  assert.equal(key.classList.contains('more-above'), false);
  assert.equal(key.classList.contains('more-below'), true);
  // Halfway: both edges.
  key.scrollTop = 90; key.dispatch('scroll');
  assert.ok(key.classList.contains('more-above') && key.classList.contains('more-below'));
});

test('empty states: the hint before any words, and words without fixes show no key', async () => {
  const opened = await load(empty);
  assert.equal(opened.box.textContent, 'Your words appear here as you speak. Fixes show up right on your words.');
  assert.equal(opened.doc.getElementById('ws-key').hidden, true);
  const words = await load({ ...empty, wordCount: 4, parts: [plain('We went home early.')] });
  assert.equal(words.box.textContent, 'We went home early.');
  assert.equal(words.inline().length, 0);
  assert.equal(words.doc.getElementById('ws-key').hidden, true);
  assert.equal(words.doc.getElementById('ws-summary').textContent, '');
});

test('the summary counts improvements', async () => {
  const { doc, tick } = await load(withFixes);
  assert.equal(doc.getElementById('ws-summary').textContent, '3 improvements');
  await tick({ ...withFixes, fixes: [buyed], parts: [plain('We '), marked('buyed', buyed), plain(' fruit.')] });
  assert.equal(doc.getElementById('ws-summary').textContent, '1 improvement');
  await tick({ ...withFixes, checksAvailable: false, fixes: [] });
  assert.equal(doc.getElementById('ws-summary').textContent, '');
});

test('the pad follows the newest words; after scrolling up it stays put, and scrolling back to the bottom follows again', async () => {
  const { box, doc, tick } = await load(withFixes);
  // No jump pill: it was not in the approved variant B.
  assert.equal(doc.getElementById('ws-jump'), null);
  assert.doesNotMatch(html, /ws-jump|↓ New|&#8595;/);
  assert.doesNotMatch(script, /ws-jump|setJump|showJump/);
  box.scrollHeight = 900; box.clientHeight = 330;
  await tick({ ...withFixes, parts: [...withFixes.parts, plain(' More words.')] });
  assert.equal(box.scrollTop, 900);
  // The person scrolls up to read; new words do not pull the pad away.
  box.scrollTop = 100; box.dispatch('scroll');
  box.scrollHeight = 1000;
  await tick({ ...withFixes, parts: [...withFixes.parts, plain(' More words. And more.')] });
  assert.equal(box.scrollTop, 100);
  // Scrolling back to the bottom by hand resumes following.
  box.scrollTop = 670; box.dispatch('scroll');
  box.scrollHeight = 1100;
  await tick({ ...withFixes, parts: [...withFixes.parts, plain(' More words. And more. Still more.')] });
  assert.equal(box.scrollTop, 1100);
  // Scrolled up, then cleared: the next words start a short pad that is followed again.
  box.scrollTop = 0; box.dispatch('scroll');
  box.scrollHeight = 330;
  await tick(empty);
  await tick({ ...withFixes, parts: [plain('Fresh start.')], fixes: [] });
  assert.equal(box.scrollTop, 330);
});

test('an unchanged snapshot does not rebuild the pad, so focus and an open popover survive polling', async () => {
  const { inline, tick, doc } = await load(withFixes);
  const before = inline()[0];
  before.focus();
  await tick();
  assert.equal(inline()[0], before);
  assert.equal(doc.activeElement, before);
});

test('clicking an inline fix opens a popover with the rule and Not a mistake, which dismisses the fix through the backend', async () => {
  const { inline, doc, calls } = await load(withFixes);
  const pop = doc.getElementById('ws-pop');
  assert.equal(pop.hidden, true);
  const target = inline()[1];
  target.dispatch('click');
  assert.equal(pop.hidden, false);
  assert.equal(target.getAttribute('aria-expanded'), 'true');
  assert.match(doc.getElementById('ws-pop-rule').textContent, /Subject–verb agreement/);
  assert.match(doc.getElementById('ws-pop-rule').textContent, /A plural subject takes a plural verb/);
  assert.doesNotMatch(pop.textContent, /The prices is low\./);
  const dismiss = doc.getElementById('ws-pop-dismiss');
  assert.equal(dismiss.getAttribute('aria-label'), 'Not a mistake: prices is');
  assert.equal(doc.activeElement, dismiss, 'focus moves into the popover');
  dismiss.dispatch('click');
  await flush();
  assert.deepEqual(calls.filter(call => call.command === 'coach_workspace_dismiss'), [{ command: 'coach_workspace_dismiss', args: { fixId: 2 } }]);
  assert.equal(pop.hidden, true);
  assert.deepEqual(inline().map(element => element.dataset.fixId), ['1', '3']);
  assert.equal(doc.getElementById('ws-box').contains(doc.activeElement) || doc.activeElement === doc.getElementById('ws-box'), true);
});

test('the popover is keyboard accessible: Enter or Space opens it, Escape closes it and focus returns to the fix', async () => {
  const { inline, doc } = await load(withFixes);
  const pop = doc.getElementById('ws-pop');
  const target = inline()[0];
  target.focus();
  const enter = target.dispatch('keydown', { key: 'Enter' });
  assert.equal(enter.defaultPrevented, true);
  assert.equal(pop.hidden, false);
  doc.dispatch('keydown', { key: 'Escape' });
  assert.equal(pop.hidden, true);
  assert.equal(target.getAttribute('aria-expanded'), 'false');
  assert.equal(doc.activeElement, target);
  target.dispatch('keydown', { key: ' ' });
  assert.equal(pop.hidden, false);
  // A click outside closes it.
  doc.dispatch('click');
  assert.equal(pop.hidden, true);
});

test('transcript and model text only ever reach the page as text, never as markup', async () => {
  const hostile = fix(1, '<img src=x onerror=alert(1)>', '<b>bold</b>', { ...subjectVerb, title: '<i>t</i>', rule: '<script>x</script>' });
  const { doc, inline } = await load({ ...withFixes, parts: [plain('Say '), marked(hostile.quote, hostile), plain(' now.')], fixes: [hostile] });
  inline()[0].dispatch('click');
  assert.deepEqual(doc.markupWrites, []);
  assert.doesNotMatch(script, /innerHTML|outerHTML|insertAdjacentHTML|document\.write/);
  assert.match(doc.getElementById('ws-key').textContent, /<script>x<\/script>/);
});

test('the page keeps two counted buttons: the inline fixes, the popover action and the meeting tabs are not counted', () => {
  const counted = [...html.matchAll(/<button\b([^>]*)>/g)].map(([, attributes]) => attributes)
    .filter(attributes => !/\bclass="[^"]*\b(row-act|dismiss)\b/.test(attributes) && !/role="(menuitem|tab)"/.test(attributes));
  assert.equal(counted.length, 2);
  assert.match(html, /id="ws-done"/);
  assert.match(html, /id="ws-copy"[^>]*>Copy corrected</);
  assert.match(html, /<a href="#" class="dismiss" id="ws-pop-dismiss">Not a mistake<\/a>/);
  assert.doesNotMatch(script, /createElement\('button'\)|node\('button'/);
});

test('a fixed-height column: the pad takes the room the key leaves, the key keeps its natural height, Done and Copy stay put', () => {
  const css = fs.readFileSync('assets/coach-workspace.css', 'utf8');
  const rule = selector => {
    const match = new RegExp(`(?:^|\\n)${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\{([^}]*)\\}`).exec(css);
    assert.ok(match, `${selector} has a rule`);
    return match[1];
  };
  // The panel never changes height, so the bar at its foot never moves.
  assert.match(rule('.ws'), /height:600px/);
  assert.match(rule('.ws'), /display:flex; flex-direction:column/);
  assert.match(rule('.ws > *'), /flex:none/);
  // The pad grows into what is left, down to a floor; the transcript box fills the pad.
  assert.match(rule('.ws > .pad'), /flex:1 1 0/);
  assert.match(rule('.ws > .pad'), /min-height:200px/);
  assert.match(rule('.box'), /flex:1 1 0/);
  assert.doesNotMatch(rule('.box'), /(^|[^-])height:\d/);
  // The key takes its natural height: no cap that cuts rows. It may only shrink below that (and then scroll, snapping whole rows).
  assert.match(rule('.ws > .key'), /flex:0 1 auto/);
  assert.doesNotMatch(rule('.ws > .key'), /max-height/);
  assert.match(rule('.ws > .key'), /scroll-snap-type:y mandatory/);
  assert.match(rule('.key-row'), /scroll-snap-align:end/);
  assert.match(css, /\.key\.more-above \{[^}]*mask-image/);
  assert.match(css, /\.key\.more-below \{[^}]*mask-image/);
  assert.doesNotMatch(css, /\.jump|\.list \{|\.row \.rule/);
});

// A coached meeting (approved mock meeting-coaching, 2026-12-16): the panel opens on a Corrections list, newest first,
// with the transcript one tab away; it is never auto-cleared, and Not a mistake works on a row.
const correction = (id, said, better, extra = {}) => ({ id, said, better, why: extra.why || 'Word choice', category: extra.category || 'Word choice', times: extra.times || 1, ageSeconds: extra.ageSeconds ?? 120 });
const meetingSnapshot = {
  ...withFixes,
  meeting: true,
  corrections: [
    correction(11, 'discuss about', 'discuss', { why: 'Extra word', category: 'Grammar', ageSeconds: 2 }),
    correction(10, 'closer to my native', 'closer to my hometown', { times: 2, ageSeconds: 200 })
  ],
  fillers: { count: 9, words: ['um', 'uh'], perHundredWords: 6 }
};

test('correctionRows lists corrections newest first, marks only a just-said first row new, and ends with one filler row', async () => {
  const { correctionRows } = await pureApi();
  const rows = correctionRows(meetingSnapshot);
  assert.deepEqual(rows.map(row => [row.said, row.better, row.times, row.when, row.fresh, row.filler]), [
    ['discuss about', 'discuss', 0, 'just now', true, false],
    ['closer to my native', 'closer to my hometown', 2, '3 min ago', false, false],
    ['um, uh', 'pause instead', 9, 'this meeting', false, true]
  ]);
  assert.equal(rows[2].why, 'Filler words · 6 per 100 words');
  assert.equal(rows[2].id, null, 'the filler row has no Not a mistake');
  assert.deepEqual(correctionRows({ corrections: [], fillers: null }), []);
  assert.deepEqual(correctionRows({}), []);
});

test('ageText reads like the mock', async () => {
  const { ageText } = await pureApi();
  assert.deepEqual([0, 44, 45, 90, 3599, 3600, 7300, -5, undefined].map(ageText), ['just now', 'just now', '1 min ago', '2 min ago', '1 h ago', '1 h ago', '2 h ago', 'just now', 'just now']);
});

test('outside a meeting the panel is as before: no tabs, no list, the transcript pad shows', async () => {
  const { doc } = await load(withFixes);
  assert.equal(doc.getElementById('ws-tabs').hidden, true);
  assert.equal(doc.getElementById('ws-fixes').hidden, true);
  assert.equal(doc.getElementById('ws-pad').hidden, false);
  assert.equal(doc.getElementById('ws-key').hidden, false);
  assert.equal(doc.getElementById('ws-summary').textContent, '3 improvements');
});

test('a meeting opens on Corrections; the Transcript tab brings back the pad and its key', async () => {
  const { doc } = await load(meetingSnapshot);
  const list = doc.getElementById('ws-fixes');
  assert.equal(doc.getElementById('ws-tabs').hidden, false);
  assert.equal(list.hidden, false);
  assert.equal(doc.getElementById('ws-pad').hidden, true);
  assert.equal(doc.getElementById('ws-key').hidden, true);
  assert.equal(doc.getElementById('ws-tab-count').textContent, '2');
  assert.equal(doc.getElementById('ws-summary').textContent, '2 corrections');
  assert.equal(doc.getElementById('ws-state').textContent, 'Coaching this meeting');
  assert.match(doc.getElementById('ws-note').textContent, /Hidden from screen sharing/);
  assert.equal(list.children.length, 3);
  assert.equal(list.children[0].className, 'cr k2 new');
  assert.ok(list.children[0].textContent.startsWith('discuss about→discuss'));
  assert.match(list.children[1].textContent, /closer to my native×2→closer to my hometown/);
  assert.equal(list.children[2].className, 'cr k4 filler');
  assert.equal(doc.markupWrites.length, 0, 'spoken words never go through markup');
  doc.getElementById('ws-tab-transcript').dispatch('click');
  assert.equal(list.hidden, true);
  assert.equal(doc.getElementById('ws-pad').hidden, false);
  assert.equal(doc.getElementById('ws-key').hidden, false);
  assert.equal(doc.getElementById('ws-tab-transcript').getAttribute('aria-selected'), 'true');
  doc.getElementById('ws-tabs').dispatch('keydown', { key: 'ArrowLeft' });
  assert.equal(list.hidden, false);
  assert.equal(doc.getElementById('ws-tab-corrections').getAttribute('aria-selected'), 'true');
});

test('a meeting with nothing to correct yet says so', async () => {
  const { doc } = await load({ ...empty, meeting: true, corrections: [], fillers: null });
  const list = doc.getElementById('ws-fixes');
  assert.equal(list.children.length, 1);
  assert.match(list.textContent, /Corrections show up here as you speak/);
  assert.equal(doc.getElementById('ws-tab-count').hidden, true);
});

test('the list is rebuilt only when a row changes, and Not a mistake on a row dismisses that correction', async () => {
  const { doc, tick, calls } = await load(meetingSnapshot);
  const list = doc.getElementById('ws-fixes');
  const first = list.children[0];
  await tick({ ...meetingSnapshot });
  assert.equal(list.children[0], first, 'an unchanged poll keeps the rows');
  const link = [...list.children[1].walk()].find(element => element.classList.contains('dismiss'));
  assert.equal(link.getAttribute('aria-label'), 'Not a mistake: closer to my native');
  link.dispatch('click');
  await flush();
  assert.deepEqual(calls.at(-1), { command: 'coach_workspace_dismiss', args: { fixId: 10 } });
  assert.equal(list.children.length, 2);
  assert.equal([...list.children[1].walk()].some(element => element.classList.contains('dismiss')), false, 'the filler row cannot be dismissed');
});

test('the Corrections list keeps the footer at two buttons and is styled as one fixed-height column', () => {
  const css = fs.readFileSync('assets/coach-workspace.css', 'utf8');
  assert.match(css, /\.ws > \.fixes \{[^}]*flex:1 1 0[^}]*overflow-y:auto/);
  assert.equal((html.match(/class="btn[ "]/g) || []).length, 2);
  assert.equal((html.match(/role="tab"/g) || []).length, 2);
});
