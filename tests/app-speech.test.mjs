import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

// ui/data/speech.js: a transcript as a conversation, meeting notes as lines a person edits, and what a Speech Coach
// session says. The notes are the shapes officekit/engines/engine_dictate.py writes.
const window = {};
vm.runInNewContext(fs.readFileSync(new URL('../ui/data/speech.js', import.meta.url), 'utf8'), { window });
const S = window.OfficeKitSpeech;
const plain = v => JSON.parse(JSON.stringify(v));

const TALK = '[00:12] You: Morning all.\n[00:15] You: Shall we start?\n[00:20] Others: We ship on Friday.\n[1:02:05] You: Good.';
const NOTES = ['# Meeting Notes', '', 'Summary by Apple Intelligence on this Mac. Check it against the transcript.', '1 of 5 parts of the meeting could not be summarised.', '',
  '## Summary', '- Launch is on Friday \\[draft\\] &amp; final', '', '## Decisions', '- Ship on Friday (00:20)', '', '## Action Items', '- [ ] Others: Update the notes \\(v2\\) (01:05)', '',
  '## Your Notes', '', '- ask Sam about *budget*', 'second line', '', '## Full Transcript', '', '```text', TALK, '```'].join('\n');

test('a transcript becomes a conversation: who, when, and one turn for lines by the same side', () => {
  assert.deepEqual(plain(S.turns(TALK)).map(t => [t.who, t.items.map(x => x.time)]), [['You', ['00:12', '00:15']], ['Others', ['00:20']], ['You', ['1:02:05']]]);
  assert.equal(S.isConversation(TALK), true);
  assert.equal(S.isConversation('just [some] words: here'), false);
  assert.deepEqual(plain(S.turns('[00:10] Only the microphone\nand more')), [{ who: '', items: [{ i: 0, time: '00:10', text: 'Only the microphone' }, { i: 1, time: '', text: 'and more' }] }]);
  assert.deepEqual(plain(S.turns('')), []);
});

test('changing a line keeps its time and name, and never adds a line', () => {
  assert.equal(S.setTurn(TALK, 2, ' We ship\non Monday. ').split('\n')[2], '[00:20] Others: We ship on Monday.');
  assert.equal(S.setTurn(TALK, 99, 'x'), TALK);
});

test('notes read as sections with plain words; the transcript comes out of its fence', () => {
  const n = plain(S.notes(NOTES));
  assert.equal(n.source.length, 2);
  assert.deepEqual(n.sections.map(s => s.title), ['Summary', 'Decisions', 'Action Items', 'Your Notes']);
  assert.equal(n.sections[0].lines[0].text, 'Launch is on Friday [draft] & final');
  assert.deepEqual([n.sections[1].lines[0].text, n.sections[1].lines[0].time], ['Ship on Friday', '00:20']);
  assert.deepEqual(n.sections[2].lines.map(l => [l.kind, l.who, l.text, l.time, l.done]), [['task', 'Others', 'Update the notes (v2)', '01:05', false]]);
  assert.deepEqual(n.sections[3].lines.map(l => l.text), ['- ask Sam about *budget*', 'second line']); // the person's own words are never read as Markdown
  assert.equal(S.split(NOTES).transcript, TALK);
  assert.equal(S.ownNotes(NOTES), '- ask Sam about *budget*\nsecond line');
  assert.equal(S.notes('# Meeting Notes\n\n## Decisions\n- No formal decisions were recorded.').sections[0].lines[0].empty, true);
  assert.equal(S.split('no transcript').transcript, '');
});

test('editing the notes writes safe Markdown and keeps the time, the name and the transcript', () => {
  const lines = NOTES.split('\n'), task = lines.findIndex(l => l.startsWith('- [ ]'));
  const edited = S.setLine(NOTES, task, 'Send <b>the</b> *notes*');
  assert.equal(edited.split('\n')[task], '- [ ] Others: Send &lt;b&gt;the&lt;/b&gt; \\*notes\\* (01:05)');
  assert.equal(S.notes(edited).sections[2].lines[0].text, 'Send <b>the</b> *notes*');
  assert.equal(S.split(edited).transcript, TALK);
  assert.equal(S.notes(S.tick(NOTES, task, true)).sections[2].lines[0].done, true);
  assert.equal(S.tick(S.tick(NOTES, task, true), task, false), NOTES);
  const added = S.addLine(NOTES, task, 'task');
  assert.equal(added.split('\n')[task + 1], '- [ ] ');
  assert.equal(S.dropLine(added, task + 1), NOTES);
  const own = lines.indexOf('second line');
  assert.equal(S.setLine(NOTES, own, 'a *star*', true).split('\n')[own], 'a *star*');
});

const session = over => ({ id: 's', context: 'casual', startedAt: '2026-12-19T10:00:00Z', recognizedWords: 500, fillerWords: 5, paceWpm: 140, ...over });
test('a coach session says one thing to improve, only from its own numbers', () => {
  const R = { targetPaceMin: 110, targetPaceMax: 160 };
  assert.deepEqual(plain(S.glance(session({ paceWpm: 182 }), R)), { key: 'pace', headline: 'Slow down a little', detail: 'You spoke at 182 words a minute. Your range is 110 to 160.' });
  assert.equal(S.glance(session({ paceWpm: 90 }), R).headline, 'Pick up the pace a little');
  assert.equal(S.glance(session({ fillerWords: 30 }), R).detail, 'You used 30 filler words, about 6 in every 100.');
  assert.equal(S.glance(session({ fillerWords: 30, paceWpm: 182 }), { ...R, focus: 'fillers' }).key, 'fillers'); // what the person chose to work on comes first
  assert.equal(S.glance(session({ fillerWords: 30, dismissedPatterns: ['filler_words'] }), R).key, 'good');
  const fix = S.glance(session({ corrections: [{ said: 'more better', better: 'better', why: 'Already compares' }, { said: 'prices is', better: 'prices are', why: '', times: 3 }] }), R);
  assert.deepEqual([fix.headline, fix.detail], ['Say “prices are”', 'You said “prices is” 3 times.']);
  assert.deepEqual(plain(S.glance(session(), R)), { key: 'good', headline: 'That went well', detail: 'Your pace was in range, at 140 words a minute, with only 5 filler words.' });
  assert.equal(S.glance(session({ recognizedWords: 8, paceWpm: null }), R).key, 'short');
  assert.equal(S.glance(session({ fillerWords: 0 }), R).detail.endsWith('with no filler words.'), true);
});

test('the trend compares like with like and leaves out what was not measured', () => {
  const list = [session({ id: 'a', fillerWords: 20 }), session({ id: 'b', context: 'interview' }), session({ id: 'c', recognizedWords: 5 }), session({ id: 'd', meeting: true }), session({ id: 'e', fillerWords: 10, paceWpm: null })];
  const points = S.trend(list, list[0], 'fillers');
  assert.deepEqual(plain(points).map(p => [p.id, p.value]), [['a', 4], ['e', 2]]);
  assert.deepEqual(plain(S.trend(list, list[0], 'pace')).map(p => p.id), ['a', 'c']);
  assert.deepEqual(plain(S.against(points, 'e')), { change: -2, count: 1 });
  assert.equal(S.against(points, 'a'), null);
});
