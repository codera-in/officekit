// The saved-meeting card, main-window side (approved mock meeting-saved-popup, 2026-12-16).
// A meeting recording that stops shows a card in the reminder corner and moves it through each step:
// finishing → writing the notes → saved (or no speech, or notes that failed). The card window gets only the title,
// counts and the first lines of the summary; the transcript and notes stay in this window. Its buttons come back
// here as "meeting-result-action" events and are carried out by the page's handlers.
(function (global) {
  'use strict';
  const MAX_TITLE = 120;
  const MAX_SUMMARY = 380;
  const SUMMARY_POINTS = 2;

  const oneLine = text => String(text || '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
  const clip = (text, max) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);
  // Markdown the notes escape or mark up, shown as plain text on the card.
  const plain = text => oneLine(text).replace(/\\([\\`*_{}\[\]()#+\-.!|>~])/g, '$1').replace(/\*\*|__|`/g, '');

  /** The calendar event's title, or "Meeting at 10:30" from when the recording stopped. */
  function titleFor(calendarTitle, stoppedAt) {
    const fromCalendar = clip(oneLine(calendarTitle), MAX_TITLE);
    if (fromCalendar) return fromCalendar;
    const time = new Date(stoppedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    return `Meeting at ${time}`;
  }

  /** The first discussion points of the notes, as one short paragraph. */
  function summaryFrom(markdown) {
    const lines = String(markdown || '').split('\n');
    const start = lines.findIndex(line => /^##\s.*Key Discussion Points/.test(line));
    if (start < 0) return '';
    const points = [];
    for (const line of lines.slice(start + 1)) {
      if (/^##\s/.test(line)) break;
      const point = /^-\s+(.*)$/.exec(line)?.[1];
      if (!point || /^No discussion points were extracted\.?$/.test(point.trim())) continue;
      points.push(plain(point).replace(/([^.!?…])$/, '$1.'));
      if (points.length === SUMMARY_POINTS) break;
    }
    return clip(points.join(' '), MAX_SUMMARY);
  }

  /** Open action items ("- [ ] …") in the notes; null when the notes have no action-items list. */
  function actionItemsFrom(markdown) {
    const text = String(markdown || '');
    if (!/^##\s.*Action Items/m.test(text)) return null;
    return Math.min(999, (text.match(/^- \[ \] /gm) || []).length);
  }

  const wordsIn = text => (String(text || '').trim().match(/\S+/g) || []).length;
  const minutesOf = seconds => Math.min(24 * 60, Math.max(1, Math.round((Number(seconds) || 0) / 60)));

  /**
   * invoke: the Tauri invoke function; onScreen(): true when the Meeting recorder is in front, so the result is
   * already visible and no card is needed; handlers: { 'open-notes', 'open-transcript', 'open-recorder', copy, retry }.
   */
  function create({ invoke, onScreen = () => false, handlers = {}, now = () => Date.now() }) {
    let session = null;
    let seconds = 0;

    function send(step, extra = {}) {
      if (!session || session.quiet) return Promise.resolve();
      session.step = step;
      session.extra = extra;
      const card = {
        id: session.id, step, title: session.title, minutes: minutesOf(session.seconds), words: session.words,
        ...(step === 'saved' && session.coachingTips > 0 ? { coachingTips: session.coachingTips } : {}), ...extra,
      };
      return Promise.resolve(invoke('meeting_result_show', { card })).catch(() => {});
    }

    return {
      /** Recording time as it runs, so the card can say how long the meeting was. */
      progress(value) { if (Number.isFinite(value)) seconds = value; },
      /** A new recording starts: any card from the last one goes. */
      reset() {
        seconds = 0;
        if (session && !session.quiet) Promise.resolve(invoke('meeting_result_close')).catch(() => {});
        session = null;
      },
      /** Recording stopped; the last seconds are still being turned into text. */
      stopping(calendarTitle) {
        const stoppedAt = now();
        session = { id: `meeting-${stoppedAt}`, title: titleFor(calendarTitle, stoppedAt), seconds, words: 0, step: '', quiet: Boolean(onScreen()) };
        return send('finishing');
      },
      /** The transcript is saved (or nothing was heard). Starts a card if the stop came without "stopping". */
      transcriptSaved({ text, seconds: total, calendarTitle }) {
        if (!session) this.stopping(calendarTitle);
        if (Number.isFinite(total) && total > 0) session.seconds = total;
        session.words = wordsIn(text);
        return send(session.words ? 'notes' : 'empty');
      },
      notesSaved(markdown) {
        if (!session || !['notes', 'failed'].includes(session.step)) return Promise.resolve();
        const actionItems = actionItemsFrom(markdown);
        return send('saved', { summary: summaryFrom(markdown), ...(actionItems === null ? {} : { actionItems }) });
      },
      /** The meeting was coached: the saved card links to its Coaching tab, now or once the notes are saved. */
      coachingTips(count) {
        if (!session) return Promise.resolve();
        session.coachingTips = Math.min(999, Math.max(0, Math.floor(Number(count) || 0)));
        return session.step === 'saved' ? send('saved', session.extra || {}) : Promise.resolve();
      },
      notesFailed(reason) {
        if (!session || session.step !== 'notes') return Promise.resolve();
        return send('failed', { note: clip(oneLine(reason) || 'could not finish', 80) });
      },
      /** A press on the card, sent back by the desktop shell. */
      async act(payload) {
        if (!session || payload?.id !== session.id) return;
        const action = String(payload.action || '');
        // Closed on the card: later steps of this meeting stay quiet.
        if (action === 'close') { session = null; return; }
        if (action === 'retry') { await send('notes'); handlers.retry?.(); return; }
        if (action === 'copy') { await handlers.copy?.(); return; }
        if (!handlers[action]) return;
        session = null;
        handlers[action]();
      },
      current: () => (session ? { ...session } : null),
    };
  }

  global.OfficeKitMeetingCard = Object.freeze({ create, titleFor, summaryFrom, actionItemsFrom, wordsIn, minutesOf });
})(typeof window !== 'undefined' ? window : globalThis);
