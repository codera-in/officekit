// The saved-meeting card (approved mock meeting-saved-popup, 2026-12-16). It reads its step from the desktop shell
// and sends button presses back; the main window does the work (open, copy, try again).
(function (global) {
  'use strict';
  const el = id => document.getElementById(`meeting-result-${id}`);
  const root = document.getElementById('meeting-result');
  const invoke = (command, args = {}) => global.__TAURI__.core.invoke(command, args);
  const appearance = global.matchMedia('(prefers-color-scheme: dark)');
  function syncTheme() {
    let preference;
    try { preference = global.localStorage.getItem('officekit.theme'); } catch { /* System appearance remains available. */ }
    document.documentElement.dataset.theme = preference === 'dark' || (preference !== 'light' && appearance.matches) ? 'dark' : 'light';
  }
  syncTheme();
  appearance.addEventListener('change', syncTheme);
  global.addEventListener('storage', event => { if (event.key === 'officekit.theme') syncTheme(); });

  const POLL_MS = 700;
  let card = null, shownKey = '', busy = false;

  // The prototype's stroke icons (ui/proto/core.js), drawn with DOM calls only.
  const ICONS = {
    mic: ['rect:9,3,6,11,3', 'path:M6 11a6 6 0 0 0 12 0M12 17v4'],
    check: ['path:m5 12 5 5 9-10'],
    x: ['path:M6 6l12 12M18 6 6 18'],
    alert: ['path:M12 8v5M12 16.5h.01', 'path:M10.3 3.9 2.6 17.3A2 2 0 0 0 4.3 20.3h15.4a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z'],
  };
  function icon(name) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'i');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    for (const part of ICONS[name] || ICONS.mic) {
      const [kind, value] = part.split(':');
      const shape = document.createElementNS('http://www.w3.org/2000/svg', kind);
      if (kind === 'path') shape.setAttribute('d', value);
      else { const [x, y, width, height, rx] = value.split(','); Object.entries({ x, y, width, height, rx }).forEach(([k, v]) => shape.setAttribute(k, v)); }
      svg.append(shape);
    }
    return svg;
  }

  const number = value => Number(value || 0).toLocaleString();
  const minutes = value => `${Math.max(1, Number(value) || 0)} min`;

  /** What the card shows for one step: pure, so it is tested without a window. */
  function view(next) {
    const title = String(next.title || 'Meeting');
    const length = minutes(next.minutes);
    const stepsTo = (now, nowNote, failed) => [
      { label: 'Recording saved', state: 'done' },
      now === 'finishing' ? { label: 'Finishing the transcript', state: 'now' } : { label: 'Transcript saved', state: 'done', note: 'in History' },
      { label: 'Writing the notes', state: now === 'notes' ? (failed ? 'failed' : 'now') : 'todo', note: nowNote || '' },
    ];
    switch (next.step) {
      // Approved mock meeting-recording-upgrade, 2026-12-22.
      case 'call-ended':
        return {
          icon: 'mic', title, meta: '', note: next.summary || '',
          actions: [{ action: 'stop-recording', label: 'Stop and make notes', primary: true }, { action: 'keep-recording', label: 'Keep recording' }],
        };
      case 'finishing':
        return { icon: 'mic', title, meta: `Recording stopped · ${length}`, steps: stepsTo('finishing'), note: 'You can close this; OfficeKit keeps going and saves the notes.', actions: [] };
      case 'notes':
        return {
          icon: 'mic', title, meta: `${length} · ${number(next.words)} words`,
          steps: stepsTo('notes', next.notesEtaSeconds ? `about ${next.notesEtaSeconds} s` : ''),
          actions: [{ action: 'open-transcript', label: 'Open transcript' }], quiet: true,
        };
      case 'saved': {
        const meta = [length];
        if (Number.isInteger(next.actionItems)) meta.push(`${next.actionItems} action item${next.actionItems === 1 ? '' : 's'}`);
        meta.push('Saved meetings');
        // A coached meeting links to its Coaching tab (approved mock meeting-coaching, 2026-12-16).
        const tips = Number.isInteger(next.coachingTips) && next.coachingTips > 0 ? next.coachingTips : 0;
        return {
          icon: 'ok', title: `${title} notes saved`, meta: meta.join(' · '), summary: next.summary || '',
          coaching: tips ? `${tips} coaching tip${tips === 1 ? '' : 's'}` : '',
          actions: [{ action: 'open-notes', label: 'Open notes', primary: true }, { action: 'copy', label: 'Copy notes' }], close: true,
        };
      }
      case 'empty':
        return {
          icon: 'bad', title: 'No speech was heard', meta: `Recording stopped · ${length}`,
          note: 'Nothing was saved. Check that the right microphone is selected in Sound settings, then record again.',
          actions: [{ action: 'open-recorder', label: 'Open Meeting recorder', primary: true }], close: true,
        };
      case 'failed':
        return {
          icon: 'bad', title: "The notes weren't made", meta: `${title} · ${length}`,
          steps: stepsTo('notes', next.note || 'could not finish', true),
          actions: [{ action: 'open-transcript', label: 'Open transcript', primary: true }, { action: 'retry', label: 'Try again' }], close: true,
        };
      default:
        return null;
    }
  }

  function render(next) {
    const shape = view(next);
    if (!shape) return;
    const key = JSON.stringify(next);
    card = next;
    if (key === shownKey) return;
    shownKey = key;
    root.hidden = false;
    root.dataset.step = next.step;
    root.querySelector('.pomeetcard').dataset.step = next.step;
    el('icon').dataset.icon = shape.icon;
    el('icon').replaceChildren(icon(shape.icon === 'ok' ? 'check' : shape.icon === 'bad' ? 'alert' : 'mic'));
    el('title').textContent = shape.title;
    el('meta').textContent = shape.meta;
    if (shape.coaching) {
      const link = document.createElement('a');
      link.href = '#';
      link.id = 'meeting-result-coaching';
      link.className = 'link acc meeting-result__link';
      link.textContent = shape.coaching;
      link.addEventListener('click', event => { event.preventDefault(); void act('open-coaching'); });
      el('meta').append(' · ', link);
    }
    const list = el('steps');
    list.replaceChildren(...(shape.steps || []).map(step => {
      const item = document.createElement('li');
      item.dataset.state = step.state;
      // The prototype's step marks: a check when done, a spinner now, an empty ring to come, a cross when it failed.
      const mark = step.state === 'now' ? document.createElement('span') : step.state === 'todo' ? document.createElement('i') : icon(step.state === 'failed' ? 'x' : 'check');
      if (step.state === 'now') mark.className = 'pospin';
      if (step.state === 'todo') mark.className = 'pmtodo';
      mark.setAttribute('aria-hidden', 'true');
      const label = document.createElement('span');
      label.textContent = step.label;
      item.append(mark, label);
      if (step.state === 'now') item.setAttribute('aria-current', 'step');
      if (step.note) {
        const note = document.createElement('span');
        note.className = 'ok-update-steps__note';
        note.textContent = step.note;
        item.append(note);
      }
      return item;
    }));
    list.hidden = !shape.steps;
    el('summary').replaceChildren();
    if (shape.summary) {
      const label = document.createElement('b');
      label.textContent = 'Summary: ';
      el('summary').append(label, shape.summary);
    }
    el('summary').hidden = !shape.summary;
    el('note').textContent = shape.note || '';
    el('note').hidden = !shape.note;
    const [first, second] = shape.actions;
    const primary = el('primary'), secondary = el('secondary');
    // A lone quiet button (Open transcript while the notes are written) uses the plain style, as in the mock.
    const lone = first && !first.primary ? first : null;
    for (const [button, item, isPrimary] of [[primary, lone ? null : first, true], [secondary, lone || second, false]]) {
      button.hidden = !item;
      button.dataset.action = item?.action || '';
      button.textContent = item?.label || '';
      button.className = isPrimary ? 'btn primary' : 'btn';
    }
    el('dismiss').hidden = !shape.close;
    el('actions').hidden = !shape.actions.length && !shape.close;
    el('status').textContent = `${shape.title}. ${shape.meta || shape.note || ''}`;
  }

  async function act(action) {
    if (!card || busy) return;
    busy = true;
    try {
      await invoke('meeting_result_action', { id: card.id, action });
      if (action === 'copy') {
        el('secondary').textContent = 'Copied';
        el('status').textContent = 'Notes copied.';
        global.setTimeout(() => { if (el('secondary').dataset.action === 'copy') el('secondary').textContent = 'Copy notes'; }, 1600);
      }
    } catch (error) {
      el('status').textContent = typeof error === 'string' ? error : 'That did not work.';
    } finally {
      busy = false;
    }
  }

  async function refresh() {
    try {
      const next = await invoke('meeting_result_get');
      if (next) render(next);
    } catch { /* The window is closing. */ }
  }

  function bind() {
    for (const id of ['primary', 'secondary']) el(id).addEventListener('click', () => { const action = el(id).dataset.action; if (action) void act(action); });
    el('dismiss').addEventListener('click', () => void act('close'));
    el('close').addEventListener('click', () => void act('close'));
    document.addEventListener('keydown', event => { if (event.key === 'Escape') void act('close'); });
    void refresh();
    global.setInterval(() => void refresh(), POLL_MS);
  }

  global.OfficeKitMeetingResult = Object.freeze({ view });
  if (global.__TAURI__?.core?.invoke) bind();
})(typeof window !== 'undefined' ? window : globalThis);
