// Approved mock activity-strip-cancel (2026-12-12): the background-activity strip offers Cancel for
// tasks that can stop (storage check, batch jobs); Open Activity becomes an inline text link so the
// screen stays within three buttons.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { FakeDocument, countedButtons } from './helpers/fake-dom.mjs';

const source = fs.readFileSync(new URL('../assets/officekit-activity.js', import.meta.url), 'utf8');
const css = fs.readFileSync(new URL('../assets/officekit.input.css', import.meta.url), 'utf8');

function load() {
  const document = new FakeDocument();
  document.readyState = 'complete';
  const mini = document.createElement('div'); mini.id = 'officekit-activity-mini';
  const panel = document.createElement('div'); panel.id = 'officekit-activity-content';
  document.body.append(mini, panel);
  const listeners = {};
  const tabs = [];
  const window = {
    document,
    addEventListener: (type, handler) => { (listeners[type] ||= []).push(handler); },
    dispatchEvent: event => { for (const handler of listeners[event.type] || []) handler(event); return true; },
    switchTab: tab => { tabs.push(tab); },
  };
  const context = vm.createContext({ window, document, CustomEvent: class { constructor(type) { this.type = type; } }, Element: Object, Date, Map, Number, String, Array, Math, Boolean });
  vm.runInContext(source, context);
  return { activity: window.OfficeKitActivity, mini, panel, tabs };
}

const settle = () => new Promise(resolve => setImmediate(resolve));
const buttonsNamed = (root, label) => root.querySelectorAll('button').filter(button => button.textContent === label);

test('a task that can stop shows Cancel in the strip, and the strip stays within the button limit', () => {
  const { activity, mini, tabs } = load();
  activity.start({ title: 'Storage check', tool: 'Storage analyser', tab: 'workspace', phase: 'Checking', cancel: async () => {}, insights: [{ label: 'Can be freed safely', value: '1.4 GB' }] });
  assert.equal(mini.hidden, false);
  assert.deepEqual(countedButtons(mini).map(button => button.textContent), ['Cancel', 'Continue in background']);
  // The page's own bar adds at most one primary action: 2 + 1 stays within 3.
  assert.ok(countedButtons(mini).length <= 2);
  const [link] = buttonsNamed(mini, 'Open Activity');
  assert.match(link.className, /\bok-text-link\b/, 'Open Activity is a text link, not a counted button');
  assert.doesNotMatch(link.className, /\bbtn\b/);
  assert.match(link.parentNode.textContent, /Can be freed safely: 1\.4 GB · Open Activity/);
  link.click();
  assert.deepEqual(tabs, ['activity']);
});

test('pressing Cancel stops the task once, says Stopping… and removes Cancel', async () => {
  const { activity, mini, panel } = load();
  let stops = 0;
  activity.start({ id: 'scan', title: 'Storage check', tool: 'Storage analyser', tab: 'workspace', phase: 'Checking', cancel: async () => { stops += 1; } });
  const [cancel] = buttonsNamed(mini, 'Cancel');
  cancel.click();
  cancel.click(); // a second press while stopping does nothing
  await settle();
  assert.equal(stops, 1);
  assert.match(mini.textContent, /Stopping…/);
  assert.deepEqual(buttonsNamed(mini, 'Cancel'), []);
  assert.deepEqual(countedButtons(mini).map(button => button.textContent), ['Continue in background']);
  assert.deepEqual(buttonsNamed(panel, 'Cancel'), [], 'the Activity tab card hides Cancel too');
  // The storage check keeps polling until the stop lands; its "Checking" ticks must not replace "Stopping…".
  activity.update('scan', { phase: 'Checking', progress: 5000 });
  assert.match(mini.textContent, /Stopping…/);
  assert.doesNotMatch(mini.textContent, /Checking/);
  activity.finish('scan', { state: 'cancelled', summary: 'Check stopped. Nothing was changed.' });
  assert.equal(mini.hidden, true, 'the strip clears once the task reports Cancelled');
});

test('a task that cannot stop shows no Cancel', () => {
  const { activity, mini } = load();
  activity.start({ title: 'Merge', tool: 'PDF tools', tab: 'pdf', phase: 'Writing' });
  assert.deepEqual(buttonsNamed(mini, 'Cancel'), []);
  assert.deepEqual(countedButtons(mini).map(button => button.textContent), ['Continue in background']);
});

test('if stopping fails, the reason shows and Cancel comes back', async () => {
  const { activity, mini } = load();
  activity.start({ title: 'Storage check', tool: 'Storage analyser', tab: 'workspace', phase: 'Checking', cancel: async () => { throw new Error('The check could not be stopped.'); } });
  buttonsNamed(mini, 'Cancel')[0].click();
  await settle();
  assert.match(mini.textContent, /The check could not be stopped\./);
  assert.equal(buttonsNamed(mini, 'Cancel').length, 1);
});

test('a stop callback that returns false (it shows its own error) restores Cancel', async () => {
  const { activity, mini } = load();
  activity.start({ title: 'Storage check', tool: 'Storage analyser', tab: 'workspace', phase: 'Checking', cancel: async () => false });
  buttonsNamed(mini, 'Cancel')[0].click();
  await settle();
  assert.doesNotMatch(mini.textContent, /Stopping…/);
  assert.equal(buttonsNamed(mini, 'Cancel').length, 1);
});

test('a stop that fails after the task finished does not overwrite the result', async () => {
  const { activity, panel } = load();
  let reject;
  activity.start({ id: 'pdf', title: 'Export', tool: 'PDF editor', tab: 'pdf', phase: 'Writing', cancel: () => new Promise((_, no) => { reject = no; }) });
  activity.cancel('pdf');
  activity.finish('pdf', { state: 'complete' });
  reject(new Error('The job already finished.'));
  await settle();
  const [record] = activity.entries();
  assert.equal(record.phase, 'Complete');
  assert.doesNotMatch(panel.textContent, /already finished/);
});

test('a task already in the background shows Cancel without Continue in background', () => {
  const { activity, mini } = load();
  activity.start({ title: 'Storage check', tool: 'Storage analyser', tab: 'workspace', background: true, cancel: async () => {} });
  assert.deepEqual(countedButtons(mini).map(button => button.textContent), ['Cancel']);
});

test('the strip link is styled as a link', () => {
  assert.match(css, /\.ok-activity-mini-row \.ok-activity-mini-link \{[^}]*background: none;[^}]*color: var\(--ok-accent\);[^}]*text-decoration: underline;/);
});
