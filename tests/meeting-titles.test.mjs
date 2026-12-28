// Runs the real ui/data/meeting-titles.js, the code the app uses for a meeting's notes title.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';

const here = dirname(fileURLToPath(import.meta.url));
const source = readFileSync(join(here, '..', 'ui', 'data', 'meeting-titles.js'), 'utf8');
const sandbox = {};
vm.runInNewContext(`${source}\nthis.OfficeKitMeetingTitles = OfficeKitMeetingTitles;`, sandbox);
const T = sandbox.OfficeKitMeetingTitles;

const when = '2026-12-20T10:00:00.000Z';
const day = T.dateLabel({ when });
const meeting = { when };

test('a new meeting with a calendar event takes the event name', () => {
  const got = T.initial({ ...meeting }, 'Design review');
  assert.equal(got.title, 'Design review');
  assert.equal(got.titleSource, 'calendar');
});

test('a new meeting without a calendar event is named by its own date', () => {
  const got = T.initial({ ...meeting }, '');
  assert.equal(got.title, `Meeting notes · ${day}`);
  assert.equal(got.titleSource, 'date');
});

test('a meeting with no usable date falls back to today rather than an Invalid Date', () => {
  const got = T.initial({ when: 'not a date' }, '');
  assert.ok(!got.title.includes('Invalid'), got.title);
  assert.equal(got.title, `Meeting notes · ${new Date().toLocaleDateString()}`);
});

test('regenerating on a later day keeps the meeting date, not today', () => {
  const got = T.regenerated({ ...meeting }, 'Roadmap sync', '');
  assert.equal(got.title, `Roadmap sync · ${day}`);
  assert.equal(got.titleSource, 'generated');
});

test('a calendar title saved with the notes survives regeneration when the event is no longer selected', () => {
  const saved = { when, title: 'Design review', titleSource: 'calendar' };
  const got = T.regenerated(saved, 'Some other summary', '');
  assert.equal(got.title, 'Design review');
  assert.equal(got.titleSource, 'calendar');
});

test('a title already on the notes stays when an event is selected; a fresh one takes the event name', () => {
  const got = T.regenerated({ when, title: 'Old generated · 1 Dec', titleSource: 'generated' }, 'New summary', 'Design review');
  assert.equal(got.title, 'Old generated · 1 Dec', 'the title already saved is kept, as before');
  const fresh = T.regenerated({ when }, 'New summary', 'Design review');
  assert.equal(fresh.title, 'Design review');
  assert.equal(fresh.titleSource, 'calendar');
});

test('an empty summary title clears the earlier generated title and uses the date alone', () => {
  const got = T.regenerated({ when, title: 'Old summary · 1 Dec', titleSource: 'generated' }, '', '');
  assert.equal(got.title, `Meeting notes · ${day}`);
  assert.equal(got.titleSource, 'date');
});

test('a summary with no title and no earlier title uses the date alone', () => {
  const got = T.regenerated({ when }, undefined, '');
  assert.equal(got.title, `Meeting notes · ${day}`);
  assert.equal(got.titleSource, 'date');
});
