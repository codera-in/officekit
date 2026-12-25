// The saved-meeting card (approved mock meeting-saved-popup, 2026-12-16): what the main window sends, what the
// card shows for each step, and the wiring that makes a natively started recording a meeting.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const read = path => fs.readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const load = (file, extra = {}) => {
  const context = { ...extra };
  context.window = context;
  vm.createContext(context);
  vm.runInContext(read(file), context);
  return context;
};
const { OfficeKitMeetingCard: Card } = load('assets/officekit-meeting-card.js');

const NOTES = [
  '# Meeting Notes',
  '',
  'Picked out by keyword rules on this Mac. Check it against the transcript.',
  '',
  '## Summary',
  '- We agreed to ship the storage cleanup on Friday',
  '- Priya owns the release notes\\.',
  '- Pricing review moves to next week.',
  '',
  '## Action Items',
  '- [ ] Priya will write the release notes',
  '- [ ] Sam will book the review',
  '- [ ] I will send the screenshots',
  '',
  '## Decisions',
  '- No formal decisions were recorded.',
].join('\n');

test('the summary is the first two discussion points as plain text, and action items are counted', () => {
  assert.equal(Card.summaryFrom(NOTES), 'We agreed to ship the storage cleanup on Friday. Priya owns the release notes.');
  assert.equal(Card.actionItemsFrom(NOTES), 3);
  const empty = NOTES.replace(/## Summary[\s\S]*?\n\n/, '## Summary\n- No discussion points were extracted.\n\n').replace(/- \[ \] .*\n?/g, '');
  assert.equal(Card.summaryFrom(empty), '');
  assert.equal(Card.actionItemsFrom(empty), 0);
  assert.equal(Card.actionItemsFrom('plain text'), null, 'no action list: no count shown');
  assert.equal(Card.summaryFrom('## Summary\n- ' + 'x'.repeat(900)).length, 380);
});

test('the title is the calendar event, one line and bounded, or the time the recording stopped', () => {
  assert.equal(Card.titleFor('  Weekly\nsync  ', 0), 'Weekly sync');
  assert.equal(Card.titleFor('t'.repeat(300), 0).length, 120);
  assert.match(Card.titleFor('', Date.UTC(2026, 11, 16, 10, 30)), /^Meeting at \d{1,2}:\d{2}/);
  assert.equal(Card.minutesOf(0), 1);
  assert.equal(Card.minutesOf(42 * 60 + 20), 42);
  assert.equal(Card.minutesOf(1e9), 24 * 60);
});

function harness({ onScreen = false } = {}) {
  const calls = [];
  const done = [];
  const card = Card.create({
    invoke: async (command, args) => { calls.push([command, args]); },
    onScreen: () => onScreen,
    now: () => 1734300000000,
    handlers: {
      'open-notes': () => done.push('open-notes'), 'open-transcript': () => done.push('open-transcript'),
      'open-recorder': () => done.push('open-recorder'), copy: () => done.push('copy'), retry: () => done.push('retry'),
      'stop-recording': () => done.push('stop-recording'),
    },
  });
  const shown = () => calls.filter(([command]) => command === 'meeting_result_show').map(([, args]) => args.card);
  return { card, calls, done, shown };
}

test('a meeting moves the card from finishing to notes to saved, sending counts and the summary only', async () => {
  const { card, shown } = harness();
  card.progress(42 * 60);
  await card.stopping('Weekly sync');
  await card.transcriptSaved({ text: 'one two three four', seconds: 42 * 60 + 10 });
  await card.notesSaved(NOTES);
  assert.deepEqual(shown().map(item => item.step), ['finishing', 'notes', 'saved']);
  const saved = shown().at(-1);
  assert.equal(saved.id, 'meeting-1734300000000');
  assert.equal(saved.title, 'Weekly sync');
  assert.equal(saved.minutes, 42);
  assert.equal(saved.words, 4);
  assert.equal(saved.actionItems, 3);
  assert.doesNotMatch(JSON.stringify(shown()), /one two three|Full Transcript|Priya will write/, 'no transcript or notes text beyond the summary');
});

test('no speech shows the empty card; a stop without "stopping" (model failure) still gets a card', async () => {
  const { card, shown } = harness();
  await card.transcriptSaved({ text: '   ', seconds: 180 });
  assert.deepEqual(shown().map(item => [item.step, item.minutes]), [['finishing', 1], ['empty', 3]]);
  await card.notesSaved(NOTES);
  assert.equal(shown().length, 2, 'notes for a meeting with no speech never show');
});

test('own notes are made into notes even when nothing was heard', async () => {
  const { card, shown } = harness();
  await card.transcriptSaved({ text: '', seconds: 60, ownNotes: true });
  assert.deepEqual(shown().map(item => item.step), ['finishing', 'notes']);
});

test('failed notes show the reason, Try again goes back to writing, and a later success saves', async () => {
  const { card, shown, done } = harness();
  await card.stopping('');
  await card.transcriptSaved({ text: 'words here', seconds: 600 });
  await card.notesFailed('x'.repeat(200));
  assert.equal(shown().at(-1).step, 'failed');
  assert.equal(shown().at(-1).note.length, 80);
  await card.act({ id: 'meeting-1734300000000', action: 'retry' });
  assert.deepEqual(done, ['retry']);
  assert.equal(shown().at(-1).step, 'notes');
  await card.notesSaved(NOTES);
  assert.equal(shown().at(-1).step, 'saved');
});

test('Open… runs once and ends the card; Close ends it without reopening; another id is ignored', async () => {
  const { card, shown, done } = harness();
  await card.stopping('Sync');
  await card.transcriptSaved({ text: 'a b', seconds: 60 });
  await card.act({ id: 'meeting-other', action: 'open-transcript' });
  assert.deepEqual(done, []);
  await card.act({ id: 'meeting-1734300000000', action: 'open-transcript' });
  assert.deepEqual(done, ['open-transcript']);
  await card.notesSaved(NOTES);
  assert.equal(shown().at(-1).step, 'notes', 'the card does not come back after it was opened');

  const second = harness();
  await second.card.stopping('Sync');
  await second.card.act({ id: 'meeting-1734300000000', action: 'close' });
  await second.card.transcriptSaved({ text: 'a b', seconds: 60 });
  // transcriptSaved with no session starts a fresh card for that stop; a closed one stays closed for its notes.
  await second.card.notesSaved(NOTES);
  assert.equal(second.shown().filter(item => item.step === 'saved').length, 1);
});

test('nothing is shown while the Meeting recorder is in front, and a new recording closes the last card', async () => {
  const quiet = harness({ onScreen: true });
  await quiet.card.stopping('Sync');
  await quiet.card.transcriptSaved({ text: 'a b', seconds: 60 });
  await quiet.card.notesSaved(NOTES);
  assert.equal(quiet.calls.length, 0);

  const { card, calls } = harness();
  await card.stopping('Sync');
  card.reset();
  assert.deepEqual(calls.at(-1), ['meeting_result_close', undefined]);
});

test('a call that ends asks once, and only the person stops the recording', async () => {
  const { card, calls, done, shown } = harness();
  card.progress(31 * 60 + 20);
  await card.callEnded('Zoom');
  const asked = shown()[0];
  assert.equal(asked.step, 'call-ended');
  assert.equal(asked.title, 'Has your call ended?');
  assert.equal(asked.summary, 'Zoom stopped using the microphone. OfficeKit is still recording, 31:20.');
  assert.deepEqual(done, []);
  await card.act({ id: asked.id, action: 'stop-recording' });
  assert.deepEqual(done, ['stop-recording']);
  await card.stopping('Sync');
  await card.transcriptSaved({ text: '[00:05] Others: a b', seconds: 60 });
  assert.deepEqual(shown().map(item => item.step), ['call-ended', 'finishing', 'notes']);
  assert.equal(shown().at(-1).words, 2, 'times and names are not words');
  assert.equal(calls.filter(([command]) => command === 'meeting_result_close').length, 0, 'one card moves through every step');
});

test('Keep recording, a call that returns and a stop in the app all end the question', async () => {
  const keep = harness();
  await keep.card.callEnded(null);
  assert.match(keep.shown()[0].summary, /^Your browser stopped/);
  await keep.card.act({ id: keep.shown()[0].id, action: 'keep-recording' });
  assert.deepEqual(keep.done, []);
  assert.equal(keep.card.current(), null);

  const back = harness();
  await back.card.callEnded('Teams');
  back.card.callBack();
  assert.deepEqual(back.calls.at(-1), ['meeting_result_close', undefined]);
  back.card.callBack();
  assert.equal(back.calls.length, 2);

  const inFront = harness({ onScreen: true });
  await inFront.card.callEnded('Teams');
  assert.equal(inFront.shown().length, 1, 'asked even while the recorder is in front');
  await inFront.card.stopping('Sync');
  assert.deepEqual(inFront.calls.at(-1), ['meeting_result_close', undefined]);
  await inFront.card.transcriptSaved({ text: 'a', seconds: 60 });
  assert.equal(inFront.shown().length, 1);

  const failed = harness();
  await failed.card.callEnded('Teams');
  await failed.card.transcriptSaved({ text: 'a', seconds: 60 });
  assert.deepEqual(failed.shown().map(item => item.step), ['call-ended', 'finishing', 'notes'], 'a recording that ended without a stop');
});

// The card page itself.
const { OfficeKitMeetingResult: Page } = load('assets/meeting-result.js', { matchMedia: () => ({ matches: false, addEventListener() {} }), addEventListener() {}, document: { getElementById: () => null, documentElement: { dataset: {} } } });
const buttons = shape => shape.actions.map(action => action.label);
// Plain copies: arrays made inside the sandbox do not deep-equal arrays made here.
const view = card => JSON.parse(JSON.stringify(Page.view(card)));

test('each step shows the mock\'s text and at most two buttons', () => {
  const base = { id: 'm', title: 'Weekly sync', minutes: 42, words: 5812 };
  const ended = view({ ...base, title: 'Has your call ended?', step: 'call-ended', summary: 'Zoom stopped using the microphone.' });
  assert.equal(ended.title, 'Has your call ended?');
  assert.equal(ended.note, 'Zoom stopped using the microphone.');
  assert.deepEqual(buttons(ended), ['Stop and make notes', 'Keep recording']);
  const finishing = view({ ...base, step: 'finishing' });
  assert.equal(finishing.meta, 'Recording stopped · 42 min');
  assert.deepEqual(finishing.steps.map(step => [step.label, step.state]), [['Recording saved', 'done'], ['Finishing the transcript', 'now'], ['Writing the notes', 'todo']]);
  assert.deepEqual(buttons(finishing), []);

  const notes = view({ ...base, step: 'notes' });
  assert.equal(notes.meta, '42 min · 5,812 words');
  assert.deepEqual(notes.steps.map(step => step.state), ['done', 'done', 'now']);
  assert.deepEqual(buttons(notes), ['Open transcript']);

  const saved = view({ ...base, step: 'saved', actionItems: 3, summary: 'Agreed.' });
  assert.equal(saved.title, 'Weekly sync notes saved');
  assert.equal(saved.meta, '42 min · 3 action items · Saved meetings');
  assert.deepEqual(buttons(saved), ['Open notes', 'Copy notes']);

  const empty = view({ ...base, step: 'empty', minutes: 3 });
  assert.equal(empty.title, 'No speech was heard');
  assert.deepEqual(buttons(empty), ['Open Meeting recorder']);

  const failed = view({ ...base, step: 'failed', note: 'model not ready' });
  assert.equal(failed.title, "The notes weren't made");
  assert.deepEqual(failed.steps.at(-1), { label: 'Writing the notes', state: 'failed', note: 'model not ready' });
  assert.deepEqual(buttons(failed), ['Open transcript', 'Try again']);

  for (const shape of [finishing, notes, saved, empty, failed]) assert.ok(shape.actions.length <= 2);
  assert.equal(Page.view({ ...base, step: 'other' }), null);
});

// A coached meeting (approved mock meeting-coaching, 2026-12-16): the saved card links to its Coaching tab.
test('a coached meeting adds "N coaching tips" to the saved card, now or once the notes are saved', async () => {
  const early = harness();
  await early.card.stopping('Sync');
  await early.card.coachingTips(4);
  await early.card.transcriptSaved({ text: 'a b', seconds: 60 });
  assert.equal(early.shown().at(-1).coachingTips, undefined, 'only the saved card carries it');
  await early.card.notesSaved(NOTES);
  assert.equal(early.shown().at(-1).coachingTips, 4);

  const late = harness();
  await late.card.stopping('Sync');
  await late.card.transcriptSaved({ text: 'a b', seconds: 60 });
  await late.card.notesSaved(NOTES);
  const before = late.shown().length;
  await late.card.coachingTips(2);
  assert.equal(late.shown().length, before + 1, 'the saved card is sent again');
  assert.equal(late.shown().at(-1).coachingTips, 2);
  assert.equal(late.shown().at(-1).summary, late.shown().at(-2).summary, 'with the same summary');

  const none = harness();
  await none.card.coachingTips(3);
  assert.equal(none.calls.length, 0, 'no meeting, no card');

  const saved = view({ id: 'm', title: 'Weekly sync', minutes: 34, step: 'saved', actionItems: 3, summary: 'Agreed.', coachingTips: 4 });
  assert.equal(saved.coaching, '4 coaching tips');
  assert.deepEqual(buttons(saved), ['Open notes', 'Copy notes'], 'a link, not a third button');
  assert.equal(view({ id: 'm', title: 'T', minutes: 1, step: 'saved', coachingTips: 1 }).coaching, '1 coaching tip');
  assert.equal(view({ id: 'm', title: 'T', minutes: 1, step: 'saved' }).coaching, '');
  assert.match(read('assets/meeting-result.js'), /act\('open-coaching'\)/);
  // The new window (ui/wire/audio.js) opens the Coaching tab from the card and tells the card its tips.
  const wire = read('ui/wire/audio.js');
  assert.match(wire, /'open-coaching':\(\)=>openResult\('coaching'\)/);
  assert.match(wire, /await on\('speech-coach-meeting-saved',[\s\S]{0,700}?AU\.coachingSummary\(s\)\.tips:0; if\(tips>0\) await card\.coachingTips\(tips\);/);
});

test('the card page puts text in with textContent only, and the build ships its files', () => {
  const page = read('assets/meeting-result.js');
  assert.doesNotMatch(page, /innerHTML|insertAdjacentHTML|outerHTML/);
  assert.doesNotMatch(read('assets/officekit-meeting-card.js'), /innerHTML/);
  const build = read('scripts/build-ui-assets.mjs');
  for (const name of ['meeting-result.html', 'meeting-result.js', 'officekit-meeting-card.js']) assert.ok(build.includes(`'${name}'`), name);
  // The main window no longer loads the driver as a script: the bundle runs it whole (audioCodeSource).
  assert.match(read('scripts/build-app-ui.mjs'), /audioCodeSource\(legacyHtml, await asset\('officekit-audio-tools\.js'\), await asset\('officekit-meeting-card\.js'\)\)/);
  assert.match(read('ui/wire/audio.js'), /const card=AC\.card\.create\(\{invoke:/);
});

test('the native side: content protected, shown without focus, every native start is a meeting, and stops are announced', () => {
  const card = read('src-tauri/src/meeting_result.rs');
  assert.match(card, /WebviewUrl::App\("assets\/meeting-result\.html"[^;]*?\.content_protected\(true\)/);
  assert.match(card, /show_card\(app, &window\)/);
  assert.match(card, /deny_unknown_fields/);
  const lib = read('src-tauri/src/lib.rs');
  assert.match(lib, /"dictation-meeting-stopping"/);
  assert.match(lib, /"dictation-meeting-started"/);
  // The reminder's Record, the launcher toggle and the Quick Controls switch all go through the one native start.
  assert.equal((lib.match(/start_meeting_recording_natively\(/g) || []).length, 4, 'one definition and three callers');
  // The new window listens for the same events (ui/wire/audio.js) and routes the card's presses (ui/data/native.js).
  const wire = read('ui/wire/audio.js');
  assert.match(wire, /await on\('dictation-meeting-started',p=>\{ card\.reset\(\); if\(A\.rec\) return; startRec\('meeting',/);
  assert.match(wire, /await on\('dictation-meeting-stopping',\(\)=>\{ if\(\(A\.rec\?A\.rec\.owner:'meeting'\)==='meeting'\) card\.stopping\(/);
  assert.match(read('ui/data/native.js'), /'meeting-result-action': \(h, x\) =>/);
  assert.match(read('ui/wire/native.js'), /meeting:x=>\{ if\(typeof window\.OfficeKitMeetingAct==='function'\) window\.OfficeKitMeetingAct\(x\);/);
  const access = read('src-tauri/src/ergonomics_access.rs');
  assert.match(access, /window == crate::meeting_result::LABEL/);
});
