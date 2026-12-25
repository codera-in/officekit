import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { tourCodeSource } from '../scripts/build-app-ui.mjs';

// Phase G (plan 2026-12-20-redesign-phase-g-setup-licence-help): what the licence, update, support and crash screens show,
// mapped from the native answers as 1.0.190 mapped them.
const code = fs.readFileSync(new URL('../ui/data/help.js', import.meta.url), 'utf8');
const ctx = { window: {}, Date, URL, Number, String, Math, Array, Object };
vm.runInNewContext(code, ctx);
const H = ctx.window.OfficeKitHelp;
const j = x => JSON.parse(JSON.stringify(x));
const T = Date.UTC(2026, 11, 1, 12) / 1000;

test('license details: counts, short id, overdue row only when overdue, full id in the copy text', () => {
  const r = H.licenceRows({ activation_id: 'dGWuTkBfdEVWjS4Qh39fJA', device_slots_used: 2, device_slots_allowed: 3, last_checked_epoch: T, offline_until_epoch: T + 86400 * 5, check_overdue: false });
  assert.equal(r.devices, '2 of 3 used');
  assert.equal(r.activation, 'dGWuTk…9fJA');
  assert.equal(r.overdue, false);
  assert.ok(!r.copy.includes('Works offline'));
  assert.ok(r.copy.includes('Activation ID: dGWuTkBfdEVWjS4Qh39fJA'));
  const o = H.licenceRows({ activation_id: 'short', device_slots_used: 1, device_slots_allowed: 1, last_checked_epoch: 0, offline_until_epoch: null, check_overdue: true });
  assert.equal(o.checked, 'Not yet');
  assert.equal(o.offline, 'Until the next check');
  assert.equal(o.activation, 'short');
  assert.ok(o.copy.includes('Works offline: Until the next check'));
});

test('the overdue strip shows only in the last week, and drops "since" when no check is recorded', () => {
  assert.equal(H.overdueNotice(null), null);
  assert.equal(H.overdueNotice({ check_overdue: false, offline_until_epoch: T }), null);
  assert.equal(H.overdueNotice({ check_overdue: true, offline_until_epoch: null }), null);
  const n = H.overdueNotice({ check_overdue: true, offline_until_epoch: T, last_checked_epoch: T - 86400 * 53 });
  assert.equal(n.title, 'Connect to the internet within 7 days.');
  assert.match(n.text, /since .*2026\. Pro tools pause on .*2026 until it can\.$/);
  assert.match(H.overdueNotice({ check_overdue: true, offline_until_epoch: T, last_checked_epoch: 0 }).text, /^Pro tools pause on/);
});

test('a support draft carries the kind, and the email and display name only when given', () => {
  assert.deepEqual(JSON.parse(JSON.stringify(H.ticketDraft({ type: 'Request a feature', title: 't', description: 'd', email: '', displayName: 'x', consent: true }))),
    { kind: 'feature', title: 't', description: 'd', publicationConsent: false });
  assert.deepEqual(JSON.parse(JSON.stringify(H.ticketDraft({ type: 'Leave a testimonial', title: 't', description: 'd', email: 'a@b.co', displayName: 'Ann', consent: true }))),
    { kind: 'testimonial', title: 't', description: 'd', email: 'a@b.co', displayName: 'Ann', publicationConsent: true });
  assert.equal(H.ticketDraft({ type: 'nonsense', title: 't', description: 'd' }).kind, 'bug');
  assert.equal(H.ticketError({ title: '', description: 'd' }), 'Add a short title and describe your feedback before sending.');
  assert.equal(H.ticketError({ title: 't', description: 'd', testimonial: true, consent: true, displayName: '' }), 'Add a display name before allowing publication.');
  assert.equal(H.ticketError({ title: 't', description: 'd' }), '');
});

test('my reports read as 1.0.190 listed them; the fixed toast counts the rest', () => {
  const fixed = H.reportRow({ ticketId: 'OK-1', title: 'PDF stalls', kind: 'bug', status: 'fixed', fixedIn: '1.0.191', sentAt: T, removeAfter: T + 864000 });
  assert.equal(fixed.pill, 'Fixed in 1.0.191');
  assert.match(fixed.meta, /^Bug · sent .* · OK-1 · leaves this list on /);
  const old = H.reportRow({ ticketId: 'OK-2', title: '', status: 'received' });
  assert.equal(old.title, 'Report OK-2');
  assert.equal(old.pill, 'Received');
  assert.equal(old.meta, 'Sent before this list existed · OK-2');
  assert.equal(H.fixedToast([]), '');
  assert.equal(H.fixedToast([{ ticketId: 'OK-1', fixedIn: '1.0.191' }, { ticketId: 'OK-3', fixedIn: '1.0.192' }]), 'Your report OK-1 is fixed in OfficeKit 1.0.191 (and 1 more).');
});

test('the crash notice sends only the version, macOS and time', () => {
  const v = H.crashView({ version: '1.0.190', macos: '26.2', closedAtMs: Date.UTC(2026, 11, 18, 16, 42), restartEnabled: true });
  assert.match(v.lead, /^It quit on .* and reopened by itself\. Your files were not changed\.$/);
  assert.deepEqual(j(v.facts.map(f => f[0])), ['OfficeKit', 'macOS', 'Closed']);
  assert.equal(v.draft.title, 'OfficeKit closed unexpectedly');
  assert.match(v.draft.description, /^OfficeKit 1\.0\.190 closed unexpectedly on .*\.\nmacOS 26\.2\.\nSent from the closed-unexpectedly notice\.$/);
  const bare = H.crashView({});
  assert.equal(bare.lead, 'It quit. Your files were not changed.');
  assert.deepEqual(j(bare.facts), []);
});

test('install steps: done, now and todo; a failure ends the list at its step', () => {
  assert.deepEqual(j(H.installSteps('copying', '', false).map(s => s.state)), ['done', 'done', 'now', 'todo']);
  const f = H.installSteps('checking', 'Not signed', true);
  assert.deepEqual(j(f.map(s => s.state)), ["done", "failed"]);
  assert.equal(f[1].note, 'Not signed');
  assert.equal(H.installSteps('bogus', '', false)[0].state, 'now');
  assert.equal(H.megabytes(212_400_000), '212 MB');
  assert.equal(H.megabytes(1), '1 MB');
});

test('the communications notice: active messages only, as short text', () => {
  assert.equal(H.commsNotice(null), null);
  assert.equal(H.commsNotice({ active: false, message: 'x' }), null);
  assert.equal(H.commsNotice({ active: true, message: '  ' }), null);
  const n = H.commsNotice({ active: true, banner_type: 'warning', message: ` ${'x'.repeat(400)}`, action_link: 'https://officekit.app/status', action_text: 'Status' });
  assert.equal(n.tone, 'warn');
  assert.equal(n.message.length, 300);
  assert.deepEqual(Object.keys(n), ['tone', 'message']);
  assert.equal(H.commsNotice({ active: true, banner_type: 'info', message: 'Hi' }).tone, '');
});

// The tour (G6): 1.0.190's auto-start rule runs whole in the bundle; a change to it stops the build by name.
test('the tour code is asked its auto-start rule, and a change stops the build by name', () => {
  const tour = fs.readFileSync(new URL('../assets/officekit-tour.js', import.meta.url), 'utf8');
  assert.equal(tourCodeSource(tour), tour);
  const named = /assets\/officekit-tour\.js/;
  const swap = (a, b) => { assert.ok(tour.includes(a), a); return tour.replace(a, b); };
  assert.throws(() => tourCodeSource(swap(".slice(0, 2).join('.')", ".join('.')")), named); // every patch release would re-show it
  assert.throws(() => tourCodeSource(swap("if (!seen) {\n        return true;", "if (!seen) {\n        return false;")), named);
  assert.throws(() => tourCodeSource('syntax error ('), named);
});
