import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

// Meeting Notes behaviour that 1.0.190 kept in the page half of assets/officekit-audio-tools.js (not used by the new
// window) and that ui/wire/audio.js now does itself. The wire file is one closure, so the statements are cut out of it
// and run here; a statement that moves fails the cut by name.
const wire = fs.readFileSync(new URL('../ui/wire/audio.js', import.meta.url), 'utf8');
const cut = (pattern, what) => { const found = wire.match(pattern)?.[0]; assert.ok(found, `${what} is in ui/wire/audio.js`); return found; };

test('a coach note left by a recording without a transcript is not given to the next meeting', () => {
  // The three places that decide which note goes to which result: a recording starts, a note is saved, a result is shown.
  const onStart = cut(/card\.reset\(\); A\.pendingCoach=null;/, 'the reset at the start of a recording');
  const onSaved = cut(/if\(r&&r\.from==='record'&&!r\.coachSessionId\)\{ r\.coachSessionId=id; if\(r\.snapshotId\) notesReady\(\); paint\(\); \} else A\.pendingCoach=\{id,at:Date\.now\(\)\};/, 'the coach note listener');
  const onShown = cut(/let coach=null; if\(d\.from==='record'&&A\.pendingCoach&&Date\.now\(\)-A\.pendingCoach\.at<600000\) coach=A\.pendingCoach\.id; if\(d\.from==='record'\) A\.pendingCoach=null;/, 'the note a new result takes');
  let now = 1_000_000;
  const page = vm.runInNewContext(`(() => {
    const A = { pendingCoach: null, meeting: { result: null } }, card = { reset() {} }, notesReady = () => {}, paint = () => {};
    return {
      startRec() { ${onStart} },
      coachSaved(id) { const r = A.meeting.result; ${onSaved} },
      showResult(d) { ${onShown} A.meeting.result = { from: d.from, coachSessionId: coach, snapshotId: null }; return A.meeting.result; },
      forget() { A.meeting.result = null; },
    };
  })()`, { Date: { now: () => now } });
  const first = '7d9f2c1e-52ab-4c3d-9e8f-0123456789ab', second = '8d9f2c1e-52ab-4c3d-9e8f-0123456789ab';
  page.coachSaved(first); // a recording that ended with no transcript left its note waiting
  page.startRec();
  assert.equal(page.showResult({ from: 'record' }).coachSessionId, null);
  // The note of this recording, saved as it stops, still belongs to it.
  page.forget(); page.startRec(); page.coachSaved(second);
  assert.equal(page.showResult({ from: 'record' }).coachSessionId, second);
  // A note that arrives after the result is on screen joins that result.
  page.forget(); page.startRec();
  const shown = page.showResult({ from: 'record' });
  page.coachSaved(first);
  assert.equal(shown.coachSessionId, first);
  // A note older than ten minutes is not this meeting's, and a saved meeting opened from the list never takes one.
  page.forget(); page.coachSaved(second); now += 600_001;
  assert.equal(page.showResult({ from: 'record' }).coachSessionId, null);
  page.forget(); page.coachSaved(second);
  assert.equal(page.showResult({ from: 'saved' }).coachSessionId, null);
  assert.equal(page.showResult({ from: 'record' }).coachSessionId, second, 'it waits for the recording it belongs to');
});

test('Copy and Download take the tab on screen: coaching has its own text and is never part of the notes', () => {
  const source = cut(/function activeMeetingText\(r\)\{[\s\S]*?\n  \}/, 'activeMeetingText');
  const session = { id: 'c1' };
  const text = vm.runInNewContext(`(() => { ${source}; return activeMeetingText; })()`, {
    coachingOf: r => (r.coachSessionId ? session : null),
    AU: { coachingText: (s, title) => `Coaching · ${title} · ${s.id}` },
  });
  const r = { notes: '# Meeting notes', notesState: 'ready', transcript: 'we agreed', title: 'Team sync', coachSessionId: 'c1' };
  assert.equal(text({ ...r }), '# Meeting notes');
  assert.equal(text({ ...r, shown: 'notes' }), '# Meeting notes');
  assert.equal(text({ ...r, shown: 'transcript' }), 'we agreed');
  assert.equal(text({ ...r, shown: 'coaching' }), 'Coaching · Team sync · c1');
  assert.equal(text({ ...r, shown: 'coaching', coachSessionId: null }), '', 'no coach note: nothing to copy');
  assert.equal(text({ ...r, notesState: 'making' }), '', 'notes still being made are not copied');
  // What the Coaching tab and the coach history say is kept.
  assert.match(wire, /Private to you\. Not part of the notes, Copy notes or the notes’ download\./);
  assert.match(wire, /Kept on this Mac: the numbers and a coached meeting’s corrections, never the sound/);
  assert.doesNotMatch(wire, /Only the numbers are kept/);
});
