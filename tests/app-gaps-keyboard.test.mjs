import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { buildBundle, startParityPage } from './helpers/parity-page.mjs';

// The keyboard, focus and settings behaviours of the released 1.0.190 page that the redesigned window had lost (the
// "Gaps" of docs/parity/test-migration/browser-shell-settings-system.md, "Keyboard and screen reader" and "Behaviour"),
// restored. The whole bundle is started on a stand-in page with a native shell and an API the test answers, as in
// app-gaps-licence. Nothing is laid out here: what a person sees, focuses and hears is ui-tests/gaps-keyboard.spec.mjs.
const root = new URL('..', import.meta.url).pathname;
const js = await buildBundle();
const source = file => fs.readFileSync(path.join(root, file), 'utf8');

const CATALOGUE = { tools: [
  { id: 'loan_emi', name: 'Loan EMI', category: 'Calculators', desc: 'Monthly payment' },
  { id: 'pdf_merge', name: 'Merge PDFs', category: 'PDF & Documents', desc: 'Combine' },
] };
const RECORDS = 'officekit.records.v1';

async function open({ native = {}, routes = {}, stored = {} } = {}) {
  const answers = { license_state: 'active', license_status: { device_slots_used: 1, device_slots_allowed: 3 }, ...native };
  const invoke = async (cmd, args) => {
    const a = typeof answers[cmd] === 'function' ? await answers[cmd](args) : answers[cmd];
    if (a && a.__throw !== undefined) throw a.__throw;
    return a === undefined ? null : a;
  };
  const app = startParityPage(js, { invoke, routes: { '/api/release': { profile: 'development', tool_ids: [] }, '/api/tools/search': CATALOGUE, ...routes }, stored });
  assert.deepEqual(app.thrown, []);
  app.answers = answers;
  app.settle = async () => { for (let i = 0; i < 3; i++) { app.runTimers(0); await app.tick(); } };
  app.sent = cmd => app.calls.filter(c => c.cmd === cmd);
  await app.settle();
  return app;
}
// An event on an element, as the browser hands it out: the window's capture listeners, the document's, then the
// document's own and the window's. stopPropagation ends it after the listeners of the place it is at; the immediate
// kind ends it there and then.
function send(app, type, target, init) {
  const event = { type, target, stopped: false, ended: false, defaultPrevented: false,
    preventDefault() { this.defaultPrevented = true; }, stopPropagation() { this.stopped = true; }, stopImmediatePropagation() { this.stopped = this.ended = true; }, ...init };
  const of = (where, capture) => (app.listeners[where][type] || []).filter(l => l.capture === capture);
  for (const place of [of('window', true), of('document', true), of('document', false), of('window', false)]) {
    if (event.stopped) break;
    for (const l of place) { if (event.ended) break; l.fn(event); }
  }
  return event;
}
// A key pressed on the element that has the focus.
function press(app, target, init) {
  if (!target.tagName) target.tagName = ((target.p && target.p.tag) || 'div').toUpperCase();
  app.page.document.activeElement = target;
  return send(app, 'keydown', target, { key: '', code: '', metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, repeat: false, isComposing: false, ...init });
}
const favorites = app => (JSON.parse(app.stored.get(RECORDS) || '{"favorites":[]}')).favorites;

/* ── Return and Space press a tool's star (legacy tools-page.spec "hover shows the star and clicking it toggles the
   favourite; the keyboard does the same") ── */

test('Return and Space on a tool’s star do what a click does, once; a held key, a chord and another key do nothing', async () => {
  const app = await open();
  const star = app.target('span.ok-star[data-ok-star="loan_emi"]', '#wall');
  let clicks = 0; star.click = () => { clicks++; send(app, 'click', star); };
  assert.deepEqual(favorites(app), []);
  const enter = press(app, star, { key: 'Enter' });
  assert.equal(clicks, 1);
  assert.deepEqual(favorites(app), ['loan_emi'], 'Return adds the favourite');
  assert.equal(enter.defaultPrevented, true);
  const space = press(app, star, { key: ' ' });
  assert.deepEqual(favorites(app), [], 'Space removes it');
  assert.equal(space.defaultPrevented, true, 'and the page does not scroll');
  for (const init of [{ key: 'Enter', repeat: true }, { key: 'Enter', metaKey: true }, { key: ' ', ctrlKey: true }, { key: ' ', altKey: true }, { key: 'a' }, { key: 'Tab' }]) press(app, star, init);
  assert.equal(clicks, 2, 'nothing else presses it');
  // A key on the tile beside the star is the tile's own.
  press(app, app.target('button.tl[data-tool="loan_emi"]', '#wall'), { key: 'Enter' });
  assert.equal(clicks, 2);
  assert.deepEqual(favorites(app), []);
});

/* ── the ? button says whether its menu is open (legacy app-chrome.spec, the ? menu test: aria-expanded) ── */

test('the ? button is marked as opening a menu, closed, in the window’s markup', () => {
  const button = (/<button[^>]*\sid="helpbtn"[^>]*>/.exec(source('index.html')) || [''])[0];
  assert.match(button, /\saria-haspopup="menu"/);
  assert.match(button, /\saria-expanded="false"/);
  assert.match(button, /\saria-controls="helpmenu"/);
  assert.match(source('index.html'), /<div class="helpmenu" id="helpmenu" role="menu">/);
});
