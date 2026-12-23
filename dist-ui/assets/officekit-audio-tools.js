(function (global) {
  'use strict';

  // Voice Transcription, Meeting Notes and Speech Coach as three tools on one page shell (approved mock
  // voice-transcription-revamp, 2026-12-04). Hold-a-key dictation setup lives in Settings › Dictation; each tool
  // shows one status line, its own tabs, the work area and a Related line to its two siblings. The recording,
  // transcription, notes and coach logic stay in index.html; this module owns the layout and what is shown.
  // Nothing here logs or sends transcript text anywhere.

  const VIEWS = Object.freeze({
    voice: Object.freeze({
      toolId: 'voice_transcription', title: 'Voice Transcription',
      description: 'Turn speech into text on this Mac. Audio is never uploaded.',
      panels: Object.freeze([['record', 'Record'], ['file', 'Transcribe a file'], ['history', 'History']]),
    }),
    meeting: Object.freeze({
      toolId: 'meeting_notes', title: 'Meeting Notes',
      description: 'Everything stays on this Mac. Audio is kept only while a meeting records and is deleted once its transcript is saved.',
      panels: Object.freeze([['record', 'Record'], ['import', 'Import a recording'], ['saved', 'Saved meetings']]),
    }),
    coach: Object.freeze({
      toolId: 'speech_coach', title: 'Speech Coach',
      description: 'Pace and filler-word cues while you speak, and how you’re improving. Measured on this Mac.',
      panels: Object.freeze([['overview', 'Overview'], ['sessions', 'Sessions']]),
    }),
  });
  const VIEW_BY_TOOL = Object.freeze({ voice_transcription: 'voice', meeting_notes: 'meeting', speech_coach: 'coach' });
  const TOOL_NAMES = Object.freeze({ voice_transcription: 'Voice Transcription', meeting_notes: 'Meeting Notes', speech_coach: 'Speech Coach' });
  // A few words on what each sibling is for, seen from the current tool. Names come from the tool catalogue.
  const RELATED = Object.freeze({
    voice: Object.freeze({ meeting_notes: 'record a call and get decisions and action items', speech_coach: 'see how you’re pacing' }),
    meeting: Object.freeze({ voice_transcription: 'dictate or transcribe a short note', speech_coach: 'your pace in meetings' }),
    coach: Object.freeze({ voice_transcription: 'read back what you said', meeting_notes: 'coach a whole meeting' }),
  });
  const RELATED_LIMIT = 3;
  const COPIED_MS = 1500;
  const EDIT_SAVE_MS = 700;
  const SETUP_POLL_MS = 2000;
  const TREND_SESSIONS = 10;
  const COACH_CONTEXTS = Object.freeze({ casual: 'Conversation', practice: 'Practice session', presentation: 'Presentation', interview: 'Interview', dictation: 'Dictation' });

  const state = {
    view: 'voice',
    panels: { voice: 'record', meeting: 'record', coach: 'overview' },
    result: null,
    resultTab: null,
    owner: null,
    seconds: 0,
    native: null,
    calendar: null,
    practice: false,
    poll: null,
    copiedTimer: null,
    reading: false,
    // The coach note of the meeting being shown, and one just saved by a meeting that stopped.
    coaching: null,
    coachingLoading: null,
    pendingCoach: null,
    // What the recorder last said about its sources, and recordings it could not finish.
    health: null,
    interrupted: [],
    finishing: false,
  };
  // A stop's coach note belongs to the result shown for that stop: older than this, it is someone else's.
  const PENDING_COACH_MS = 10 * 60 * 1000;

  const doc = () => global.document;
  const byId = id => doc().getElementById(id);
  const invoke = () => (typeof global.__TAURI__?.core?.invoke === 'function' ? global.__TAURI__.core.invoke : null);
  const recordingActive = () => typeof global.officekitMeetingRecordingActive === 'function' && global.officekitMeetingRecordingActive() === true;

  // ---------- Pure helpers (unit-tested in tests/audio-tools.test.mjs) ----------

  function viewFor(value) {
    if (Object.hasOwn(VIEWS, value)) return value;
    return VIEW_BY_TOOL[value] || 'voice';
  }

  function panelFor(view, panel) {
    const panels = VIEWS[viewFor(view)].panels.map(([id]) => id);
    return panels.includes(panel) ? panel : panels[0];
  }

  const modelReady = native => ['ready', 'installed'].includes(native?.model?.state);

  /** The setup steps a panel needs before it can run. Empty outside the desktop app (nothing can be set up there). */
  function setupSteps(view, panel, native) {
    if (!native?.desktop || view === 'coach' || !['record', 'file', 'import'].includes(panel)) return [];
    const steps = [{ id: 'model', done: modelReady(native), required: true }];
    if (panel !== 'record') return steps;
    steps.push({ id: 'microphone', done: native.microphone === 'granted', required: true });
    if (view === 'meeting' && native.source === 'dual') steps.push({ id: 'screen', done: native.screen === 'granted', required: true });
    if (view === 'voice') steps.push({ id: 'accessibility', done: native.accessibility === 'granted', required: false });
    return steps;
  }

  const missingSteps = steps => steps.filter(step => step.required && !step.done).length;

  /** The one-line status: { tone, parts, link } where link is { label, selector } for Settings › Dictation. */
  function readyLine(view, panel, native, context = {}) {
    const dictation = { label: 'Dictation settings', selector: null };
    if (context.recording) {
      return { tone: 'rec', parts: ['Recording', context.source === 'dual' ? 'Microphone + Mac audio' : 'Microphone'], link: null };
    }
    if (view === 'coach') {
      const coach = native?.coach;
      const text = !native?.desktop ? 'Live cues work in the OfficeKit desktop app'
        : !coach ? 'Checking Speech Coach…'
          : !coach.enabled ? 'Live cues are off'
            : coach.paused ? 'Live cues are paused' : 'Live cues are on in every app';
      return { tone: coach?.enabled && !coach.paused ? 'ok' : 'off', parts: [text], link: { label: 'Coach settings', selector: '#speech-coach-enabled' } };
    }
    if (!native?.desktop) return { tone: 'off', parts: ['Recording and transcription work in the OfficeKit desktop app'], link: dictation };
    if (!native.model) return { tone: 'off', parts: ['Checking speech setup…'], link: dictation };
    const parts = ['Ready', native.model.model || 'Speech model'];
    if (view === 'voice') parts.push(context.language || 'Auto-detect');
    if (view === 'meeting') parts.push(native.source === 'dual' ? 'Microphone + Mac audio' : 'Microphone only');
    else if (panel === 'record') parts.push('Microphone');
    return { tone: 'ok', parts, link: dictation };
  }

  /** At most three sibling links, named from the tool catalogue (the list search uses). */
  function relatedLinks(view, catalogue, allows = () => true) {
    const blurbs = RELATED[viewFor(view)] || {};
    const known = Array.isArray(catalogue) && catalogue.length ? new Map(catalogue.map(tool => [tool?.id, tool])) : null;
    return Object.entries(blurbs)
      .filter(([id]) => (!known || known.has(id)) && allows(id))
      .slice(0, RELATED_LIMIT)
      .map(([id, blurb]) => ({ id, name: (known?.get(id)?.name) || TOOL_NAMES[id], blurb }));
  }

  /** History badge: what made the transcript. */
  function historyKind(entry) {
    if (entry?.source === 'audio-file') return 'FILE';
    if (entry?.source === 'meeting') return entry.tool === 'voice' ? 'RECORDING' : 'MEETING';
    return 'DICTATION';
  }

  function durationText(seconds) {
    const value = Math.max(0, Math.floor(Number(seconds) || 0));
    if (value < 60) return `${value} s`;
    if (value < 3600) return `${Math.round(value / 60)} min`;
    return `${Math.floor(value / 3600)} h ${Math.round((value % 3600) / 60)} min`;
  }

  function clockText(seconds) {
    const value = Math.max(0, Math.floor(Number(seconds) || 0));
    const hours = Math.floor(value / 3600);
    const rest = `${String(Math.floor((value % 3600) / 60)).padStart(2, '0')}:${String(value % 60).padStart(2, '0')}`;
    return hours ? `${hours}:${rest}` : rest;
  }

  const fillerRate = session => {
    const words = Number(session?.recognizedWords) || 0;
    return words > 0 ? ((Number(session?.fillerWords) || 0) * 100) / words : null;
  };

  /** Filler words per 100 words over the last sessions, as SVG polyline points in a 300×60 box (higher = more fillers). */
  function trendPoints(sessions, width = 300, height = 60) {
    const rates = (Array.isArray(sessions) ? sessions : []).map(fillerRate).filter(rate => rate !== null).slice(-TREND_SESSIONS);
    if (rates.length < 2) return '';
    const max = Math.max(...rates, 1);
    const step = width / (rates.length - 1);
    return rates.map((rate, index) => `${Math.round(index * step)},${Math.round(height - 4 - (rate / max) * (height - 8))}`).join(' ');
  }

  /** The same last sessions as numbers, oldest first: [{ rate, when }]. */
  function trendRates(sessions) {
    return (Array.isArray(sessions) ? sessions : []).map(session => {
      const date = new Date(session?.startedAt || '');
      return { rate: fillerRate(session), when: Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) };
    }).filter(item => item.rate !== null).slice(-TREND_SESSIONS);
  }

  /** The change in fillers per 100 words between the last five sessions and the five before; null without both. */
  function fillerChange(sessions) {
    const list = Array.isArray(sessions) ? sessions : [];
    const average = group => {
      const words = group.reduce((sum, item) => sum + (Number(item.recognizedWords) || 0), 0);
      return words ? group.reduce((sum, item) => sum + (Number(item.fillerWords) || 0), 0) * 100 / words : null;
    };
    if (list.length < 2) return null;
    const half = Math.min(5, Math.floor(list.length / 2));
    const recent = average(list.slice(-half));
    const before = average(list.slice(-half * 2, -half));
    return recent === null || before === null ? null : recent - before;
  }

  function paceNote(pace, settings) {
    const min = Number(settings?.targetPaceMin) || 110;
    const max = Number(settings?.targetPaceMax) || 160;
    if (!Number.isFinite(Number(pace)) || pace === '—' || pace === null) return { text: `Your range: ${min}–${max}`, tone: '' };
    const value = Number(pace);
    return value >= min && value <= max ? { text: `In range (${min}–${max})`, tone: 'ok' } : { text: `Outside your range (${min}–${max})`, tone: 'warn' };
  }

  function sessionRow(session) {
    const context = Object.hasOwn(COACH_CONTEXTS, session?.context) ? session.context : 'casual';
    const date = new Date(session?.startedAt || '');
    const when = Number.isNaN(date.getTime()) ? '' : date.toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    const rate = fillerRate(session);
    const meta = [when, durationText(session?.durationSeconds || session?.speechSeconds || 0),
      Number.isFinite(session?.paceWpm) ? `${session.paceWpm} wpm` : '',
      rate === null ? '' : `${rate.toFixed(1)} fillers per 100 words`].filter(Boolean).join(' · ');
    if (session?.meeting) return { kind: 'MEETING', title: 'Meeting', meta };
    return { kind: context === 'practice' ? 'PRACTICE' : context === 'dictation' ? 'DICTATION' : context.toUpperCase(), title: COACH_CONTEXTS[context], meta };
  }

  // A coached meeting's corrections (approved mock meeting-coaching, 2026-12-16): "you said → better" in the order
  // said, then filler words as one row. Private to this Mac; never part of the notes or their Copy and Download.
  function coachingRows(session) {
    const corrections = Array.isArray(session?.corrections) ? session.corrections : [];
    const rows = corrections
      .filter(item => typeof item?.said === 'string' && typeof item?.better === 'string')
      .map(item => ({ said: item.said, better: item.better, why: String(item.why || ''), times: Number(item.times) > 1 ? Number(item.times) : 0, filler: false }));
    const fillers = Number(session?.fillerWords) || 0;
    if (fillers > 0) rows.push({ said: 'um, uh, erm', better: 'pause instead', why: 'Filler words', times: fillers, filler: true });
    return rows;
  }

  function coachingSummary(session) {
    const rows = coachingRows(session);
    const corrections = rows.filter(row => !row.filler);
    const words = Number(session?.recognizedWords) || 0;
    const fillers = Number(session?.fillerWords) || 0;
    return {
      pace: Number.isFinite(session?.paceWpm) ? session.paceWpm : null,
      fillers,
      fillerRate: words > 0 ? Math.round(fillers * 100 / words) : null,
      corrections: corrections.length,
      repeats: corrections.reduce((sum, row) => sum + Math.max(0, row.times - 1), 0),
      tips: rows.length,
    };
  }

  /** The Coaching tab as plain text, for its Copy and Download. */
  function coachingText(session, title) {
    const rows = coachingRows(session);
    const summary = coachingSummary(session);
    const lines = [`Coaching · ${title || 'Meeting'}`, ''];
    if (summary.pace !== null) lines.push(`Pace: ${summary.pace} words/min`);
    lines.push(`Filler words: ${summary.fillers}${summary.fillerRate === null ? '' : ` (${summary.fillerRate} per 100 words)`}`);
    lines.push(`Corrections: ${summary.corrections}`, '');
    for (const row of rows) lines.push(`${row.said}${row.times ? ` ×${row.times}` : ''} → ${row.better}${row.why ? ` (${row.why})` : ''}`);
    return lines.join('\n').trimEnd();
  }

  // ---------- DOM ----------

  /** The one thing worth saying about the sources of a running recording, or null when all is well. */
  function sourceWarning(health, view) {
    if (!health) return null;
    const both = health.system !== 'off';
    if (health.microphone === 'missing') {
      return { source: 'microphone', title: 'Your microphone stopped coming through', detail: both && health.system === 'ok' ? 'This Mac’s audio is still recording.' : 'Nothing is being recorded until it comes back.' };
    }
    if (health.system === 'missing') return { source: 'system', title: 'This Mac’s audio stopped coming through', detail: 'Your microphone is still recording.' };
    if (health.recoverable === false) {
      return { source: null, title: `This ${view === 'meeting' ? 'meeting' : 'recording'} could not be saved as it goes`, detail: 'This Mac may be low on space. Recording goes on, but is lost if OfficeKit closes.' };
    }
    return null;
  }

  /** "A meeting was interrupted today at 10:42" and how much of it is safe. */
  function interruptedText(item, now = new Date()) {
    const started = new Date(item.startedAt * 1000);
    const day = date => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
    const days = Math.round((day(now) - day(started)) / 86_400_000);
    const when = days === 0 ? 'today' : days === 1 ? 'yesterday' : `on ${started.toLocaleDateString(undefined, { day: 'numeric', month: 'long' })}`;
    const time = started.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
    const [amount, unit] = item.seconds < 60 ? [item.seconds, 'second'] : [Math.round(item.seconds / 60), 'minute'];
    return {
      title: `A ${item.owner === 'voice' ? 'recording' : 'meeting'} was interrupted ${when} at ${time}`,
      detail: `${amount} ${unit}${amount === 1 ? ' is' : 's are'} safe on this Mac.`,
    };
  }

  function make(tag, className, text) {
    const node = doc().createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function textLink(label, onClick, className = '') {
    const link = make('a', `ok-text-link ${className}`.trim(), label);
    link.href = '#';
    link.addEventListener('click', event => { event.preventDefault(); onClick(); });
    return link;
  }

  function show(node, visible) {
    if (node) node.hidden = !visible;
  }

  function language() {
    const select = byId('dictation-spoken-language');
    const option = select?.selectedOptions?.[0];
    return option && option.value !== 'auto' ? option.textContent : 'Auto-detect';
  }

  function source() {
    return doc().querySelector('input[name="meeting-audio-source"]:checked')?.value === 'microphone' ? 'microphone' : 'dual';
  }

  function openSettings(selector) {
    if (typeof global.officekitOpenSettings === 'function') global.officekitOpenSettings('dictation', selector || undefined);
  }

  function renderTabs(view, panel) {
    const tabs = byId('audio-panel-tabs');
    if (!tabs) return;
    tabs.setAttribute('aria-label', VIEWS[view].title);
    const wanted = VIEWS[view].panels.map(([id]) => id).join(',');
    if (tabs.dataset.panels !== wanted) {
      tabs.dataset.panels = wanted;
      tabs.replaceChildren(...VIEWS[view].panels.map(([id, label]) => {
        const button = make('button', 'ok-segment', label);
        button.type = 'button';
        button.setAttribute('role', 'tab');
        button.dataset.audioPanel = id;
        button.addEventListener('click', () => setPanel(id));
        return button;
      }));
    }
    for (const button of tabs.querySelectorAll('[data-audio-panel]')) {
      const active = button.dataset.audioPanel === panel;
      button.setAttribute('aria-selected', String(active));
      button.tabIndex = active ? 0 : -1;
    }
  }

  function renderReady(view, panel, setupShown) {
    const line = byId('audio-ready');
    if (!line) return;
    const owner = state.owner;
    const recording = recordingActive() && owner === view;
    const info = readyLine(view, panel, state.native, { recording, language: language(), source: owner === 'meeting' ? state.recordSource : 'microphone' });
    line.hidden = setupShown && !recording;
    line.dataset.tone = info.tone;
    const text = byId('audio-ready-text');
    text.replaceChildren();
    info.parts.forEach((part, index) => {
      if (index) text.append(make('span', 'ok-audio-sep', ' · '));
      text.append(doc().createTextNode(part));
    });
    const link = byId('audio-ready-link');
    show(link, !!info.link);
    if (info.link) {
      link.textContent = info.link.label;
      link.dataset.selector = info.link.selector || '';
    }
  }

  function renderSetup(view, panel) {
    const steps = setupSteps(view, panel, state.native);
    const missing = missingSteps(steps);
    const box = byId('audio-setup');
    const shown = missing > 0 && !recordingActive();
    show(box, shown);
    if (!box) return shown;
    const title = byId('audio-setup-title');
    if (title) title.textContent = `${missing} ${missing === 1 ? 'step' : 'steps'} before you can ${panel === 'record' ? 'record' : 'transcribe'}`;
    let number = 0;
    for (const row of box.querySelectorAll('[data-audio-step]')) {
      const step = steps.find(item => item.id === row.dataset.audioStep);
      show(row, !!step);
      if (!step) continue;
      if (step.done) row.dataset.done = 'true'; else delete row.dataset.done;
      const mark = row.querySelector('.ok-audio-n');
      if (mark) mark.textContent = step.done ? '✓' : String(++number);
    }
    return shown;
  }

  function renderRelated(view) {
    const line = byId('audio-related');
    if (!line) return;
    const catalogue = typeof global.allToolsCache !== 'undefined' ? global.allToolsCache : (typeof allToolsCache !== 'undefined' ? allToolsCache : null); // eslint-disable-line no-undef
    const allows = id => typeof global.officekitReleaseAllowsTool !== 'function' || global.officekitReleaseAllowsTool(id) !== false;
    const links = relatedLinks(view, catalogue, allows);
    line.replaceChildren();
    if (!links.length || recordingActive()) { line.hidden = true; return; }
    line.hidden = false;
    line.append('Related: ');
    links.forEach((item, index) => {
      if (index) line.append(' · ');
      const link = textLink(item.name, () => openTool(item.id));
      link.dataset.relatedTool = item.id;
      line.append(link, ` — ${item.blurb}`);
    });
  }

  function openTool(toolId) {
    if (typeof global.selectSearchTool === 'function') global.selectSearchTool(toolId);
    else setView(VIEW_BY_TOOL[toolId]);
  }

  function renderRecorder(view, panel, setupShown) {
    const recording = recordingActive();
    const mine = recording && state.owner === view;
    const showRecord = panel === 'record' && !state.result && (!setupShown || mine);
    show(byId('audio-record'), showRecord);
    show(byId('meeting-source'), view === 'meeting' && !mine);
    show(byId('audio-mic'), !mine);
    show(byId('audio-live'), mine);
    show(byId('meeting-own-notes-box'), mine && view === 'meeting');
    renderHealth(view, mine);
    const interrupted = recording ? null : interruptedFor(view);
    renderInterrupted(interrupted);
    const toggle = byId('meeting-record-toggle');
    const label = byId('meeting-record-btn-text');
    if (label) label.textContent = mine ? 'Stop recording' : 'Start recording';
    if (toggle) {
      toggle.classList.toggle('btn-error', mine);
      toggle.classList.toggle('btn-primary', !mine && !interrupted);
      toggle.classList.toggle('btn-outline', !mine && !!interrupted);
      toggle.disabled = toggle.dataset.busy === 'true' || state.finishing || (!mine && (recording || !state.native?.desktop || setupShown));
    }
    const title = byId('audio-mic-title');
    if (title) title.textContent = recording && !mine ? `Recording in ${VIEWS[state.owner]?.title || 'another tool'}` : view === 'meeting' ? 'Start the meeting recording' : 'Start recording';
    const hint = byId('audio-mic-hint');
    if (hint) hint.replaceChildren(...micHint(view, recording && !mine));
    const timer = byId('meeting-timer');
    if (timer && !mine) timer.textContent = '00:00';
  }

  function renderHealth(view, mine) {
    const sides = byId('audio-sides');
    show(sides, mine && view === 'meeting');
    show(byId('audio-wave'), view !== 'meeting');
    const health = mine ? state.health : null;
    const both = state.recordSource === 'dual';
    for (const item of sides?.querySelectorAll('[data-audio-side]') || []) {
      const side = item.dataset.audioSide;
      const name = side === 'system' ? 'Others' : both ? 'You' : 'Microphone';
      const missing = health?.[side] === 'missing';
      item.hidden = side === 'system' && !both;
      item.dataset.state = missing ? 'missing' : 'ok';
      item.firstElementChild.textContent = missing ? `${name}: no sound` : name;
      const bar = item.querySelector('.ok-audio-level i');
      if (bar) bar.style.width = `${Math.round(Math.min(1, Math.max(0, Number(health?.[`${side}_level`]) || 0)) * 100)}%`;
    }
    const warning = sourceWarning(health, view);
    const box = byId('audio-source-warning');
    if (!box) return;
    // Written only when it changes, so it is announced once and not twice a second.
    if (warning && (byId('audio-source-warning-title').textContent !== warning.title || byId('audio-source-warning-detail').textContent !== warning.detail)) {
      byId('audio-source-warning-title').textContent = warning.title;
      byId('audio-source-warning-detail').textContent = warning.detail;
    } else if (!warning) {
      byId('audio-source-warning-title').textContent = '';
      byId('audio-source-warning-detail').textContent = '';
    }
    box.dataset.source = warning?.source || '';
    show(byId('audio-source-retry'), !!warning?.source);
    show(box, !!warning);
  }

  const interruptedFor = view => state.interrupted.find(item => item.owner === view) || null;

  function renderInterrupted(item) {
    show(byId('audio-interrupted'), !!item);
    if (!item) return;
    const text = interruptedText(item);
    const action = item.owner === 'voice' ? 'Make the transcript' : 'Make the notes';
    byId('audio-interrupted-title').textContent = text.title;
    byId('audio-interrupted-detail').textContent = state.finishing ? 'Transcribing it on this Mac. A long meeting takes a few minutes.' : text.detail;
    const finish = byId('audio-interrupted-finish');
    finish.textContent = state.finishing ? 'Working…' : action;
    finish.disabled = state.finishing;
    show(byId('audio-interrupted-delete'), !state.finishing);
  }

  function recordError(error, fallback) {
    const box = byId('meeting-record-error');
    if (!box) return;
    box.textContent = !error ? '' : typeof error === 'string' ? error : (error.message || fallback);
    box.classList.toggle('hidden', !error);
  }

  async function retrySource() {
    const call = invoke();
    const source = byId('audio-source-warning')?.dataset.source;
    if (!call || !source) return;
    recordError(null);
    try { await call('dictation_meeting_restart_source', { source }); }
    catch (error) { recordError(error, 'The audio source could not be started.'); }
  }

  async function finishInterrupted() {
    const call = invoke();
    const item = interruptedFor(state.view);
    if (!call || !item || state.finishing) return;
    state.finishing = true;
    recordError(null);
    render();
    try {
      const payload = await call('dictation_meeting_finish_interrupted', { id: item.id });
      state.finishing = false;
      state.interrupted = state.interrupted.filter(other => other.id !== item.id);
      const title = item.owner === 'meeting' ? `Meeting notes · ${new Date(item.startedAt * 1000).toLocaleDateString()}` : '';
      global.officekitFinishMeetingRecording?.(payload, { id: item.id, title, startedAt: item.startedAt });
      if (!payload?.text?.trim() && !(payload?.failed_seconds > 0)) recordError('No speech was found in that recording, so it was deleted.');
    } catch (error) {
      state.finishing = false;
      recordError(error, 'The recording could not be transcribed. It is still saved.');
      render();
    }
  }

  async function deleteInterrupted() {
    const call = invoke();
    const item = interruptedFor(state.view);
    if (!call || !item || state.finishing) return;
    if (!global.confirm(`Delete this interrupted ${item.owner === 'voice' ? 'recording' : 'meeting'} from this Mac?`)) return;
    recordError(null);
    try {
      await call('dictation_meeting_delete_recording', { id: item.id });
      state.interrupted = state.interrupted.filter(other => other.id !== item.id);
    } catch (error) { recordError(error, 'The recording could not be deleted.'); }
    render();
  }

  function micHint(view, elsewhere) {
    if (elsewhere) return [doc().createTextNode('Stop that recording first.')];
    if (view === 'meeting') {
      const event = state.calendar;
      if (event?.title) {
        const at = Number.isFinite(event.start) ? new Date(event.start * 1000).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }) : '';
        const name = make('b', '', event.title);
        return [doc().createTextNode('Your calendar meeting: '), name, doc().createTextNode(`${at ? ` at ${at}` : ''}. Its title is used as the note’s name.`)];
      }
      return [doc().createTextNode('Notes are made when you stop. Decisions and action items are picked out of the transcript.')];
    }
    const hotkey = state.native?.hotkey;
    if (hotkey?.on) return [doc().createTextNode(`Or hold ${hotkey.label} in any app to dictate where you type`)];
    return [doc().createTextNode('To dictate into any app, turn on '), textLink('Hold a key to dictate', () => openSettings('input[data-gs-tool="dictation"]')), doc().createTextNode(' in Settings.')];
  }

  function renderResult(view) {
    const result = state.result && state.result.view === view ? state.result : null;
    show(byId('audio-result'), !!result);
    if (!result) return;
    const translationReady = !byId('dictation-translation-result')?.classList.contains('hidden');
    const coaching = coachingSession();
    const tabs = view === 'meeting'
      ? [['notes', 'Notes'], ...(result.transcript === false ? [] : [['transcript', 'Transcript']]), ...(coaching ? [['coaching', 'Coaching']] : [])]
      : [['transcript', 'Transcript'], ...(translationReady ? [['translation', 'English translation']] : [])];
    renderCoaching(coaching);
    // The card's "coaching tips" asks for the Coaching tab before the coach note has loaded: keep the ask until it has.
    const coachingLoading = state.resultTab === 'coaching' && result.coachSessionId && state.coaching?.id !== result.coachSessionId;
    if (!tabs.some(([id]) => id === state.resultTab) && !coachingLoading) state.resultTab = tabs[0][0];
    const strip = byId('audio-result-tabs');
    for (const button of strip.querySelectorAll('[data-audio-result-tab]')) {
      const tab = tabs.find(([id]) => id === button.dataset.audioResultTab);
      button.hidden = !tab || tabs.length < 2;
      button.setAttribute('aria-selected', String(button.dataset.audioResultTab === state.resultTab));
    }
    strip.hidden = tabs.length < 2;
    for (const pane of byId('audio-result').querySelectorAll('[data-audio-result-pane]')) pane.hidden = pane.dataset.audioResultPane !== state.resultTab;
    const notesPending = byId('notes-result')?.classList.contains('hidden');
    const stale = byId('meeting-notes-empty-state');
    if (stale) stale.hidden = !(state.resultTab === 'notes' && notesPending);
    show(byId('audio-result-length'), result.seconds > 0);
    if (result.seconds > 0) byId('audio-result-length').textContent = durationText(result.seconds);
    show(byId('dictation-word-count'), !['notes', 'coaching'].includes(state.resultTab));
    const saved = byId('audio-result-saved');
    if (saved) {
      const where = view === 'meeting' ? (result.snapshotId ? 'Saved to Saved meetings' : 'Not saved yet') : (result.historyId ? 'Saved to History' : 'Not in History');
      // Part of the sound had no transcript: say so for as long as the result is shown.
      saved.textContent = result.failedSeconds > 0 ? `${where} · ${durationText(result.failedSeconds)} not transcribed${result.canRetry ? ', try again in Record' : ''}` : where;
    }
    const again = byId('audio-result-new');
    if (again) again.textContent = view === 'meeting' ? 'Record another' : result.from === 'file' ? 'Transcribe another file' : 'Start a new recording';
    const edit = byId('audio-result-edit');
    if (edit) { edit.textContent = state.resultTab === 'notes' ? 'Edit notes' : 'Edit'; edit.hidden = state.resultTab === 'coaching'; }
    const download = byId('audio-result-download');
    if (download) download.textContent = state.resultTab === 'notes' ? 'Download .md' : 'Download .txt';
    const copy = byId('audio-result-copy');
    const value = activeText();
    if (copy) copy.disabled = !value.trim();
    if (download) download.disabled = !value.trim();
  }

  /** The coached session of the meeting shown, once loaded. */
  function coachingSession() {
    const id = state.result?.view === 'meeting' ? state.result.coachSessionId : null;
    if (!id) return null;
    if (state.coaching?.id === id) return state.coaching.session;
    void loadCoaching(id);
    return null;
  }

  async function loadCoaching(id) {
    const call = invoke();
    if (!call || state.coachingLoading === id) return;
    state.coachingLoading = id;
    try {
      const sessions = await call('speech_coach_notes');
      const session = Array.isArray(sessions) ? sessions.find(item => item?.id === id) : null;
      // A note that was cleared or aged out of the coach history leaves no Coaching tab.
      state.coaching = { id, session: session || null };
    } catch (_) {
      state.coaching = { id, session: null };
    } finally {
      state.coachingLoading = null;
    }
    if (state.result?.coachSessionId === id) render();
  }

  function renderCoaching(session) {
    const pane = byId('meeting-coaching');
    if (!pane || !session) return;
    const summary = coachingSummary(session);
    const set = (id, text) => { const node = byId(id); if (node) node.textContent = text; };
    set('meeting-coaching-pace', summary.pace === null ? '—' : String(summary.pace));
    set('meeting-coaching-fillers', String(summary.fillers));
    set('meeting-coaching-filler-rate', summary.fillerRate === null ? 'filler words' : `${summary.fillerRate} per 100 words`);
    set('meeting-coaching-count', String(summary.corrections));
    set('meeting-coaching-repeats', summary.repeats ? `${summary.repeats} said again` : 'this meeting');
    const rows = coachingRows(session);
    const body = byId('meeting-coaching-rows');
    if (body) {
      body.replaceChildren(...rows.map(row => {
        const tr = make('tr');
        tr.append(make('td', 'ok-coach-said', `${row.said}${row.times ? ` ×${row.times}` : ''}`), make('td', 'ok-coach-better', row.better), make('td', 'ok-coach-why', row.why));
        return tr;
      }));
    }
    show(byId('meeting-coaching-table'), rows.length > 0);
    show(byId('meeting-coaching-empty'), rows.length === 0);
  }

  function activeText() {
    if (state.resultTab === 'coaching') {
      const session = coachingSession();
      return session ? coachingText(session, state.result?.title) : '';
    }
    const id = { transcript: 'dictate-transcript', translation: 'dictation-translation-text', notes: 'notes-markdown-output' }[state.resultTab];
    if (state.resultTab === 'notes' && byId('notes-result')?.classList.contains('hidden')) return '';
    return byId(id)?.value || '';
  }

  function renderSaved() {
    const list = byId('audio-saved-list');
    if (!list) return;
    let saved = [];
    try {
      const loaded = typeof global.officekitRecordStore !== 'undefined' ? global.officekitRecordStore?.read() : (typeof officekitRecordStore !== 'undefined' ? officekitRecordStore?.read() : null); // eslint-disable-line no-undef
      saved = loaded?.ok ? loaded.state.savedResults.filter(item => item.kind === 'meeting-notes') : [];
    } catch (_) { saved = []; }
    list.replaceChildren(...saved.map(item => {
      const row = make('li', 'ok-audio-item');
      row.dataset.savedMeeting = item.id;
      const badge = make('span', 'ok-audio-kind', 'MEETING');
      badge.dataset.kind = 'MEETING';
      const text = make('div', 'ok-audio-t');
      const date = new Date(item.createdAt || item.savedAt || '');
      text.append(make('b', '', item.title), make('span', '', Number.isNaN(date.getTime()) ? '' : date.toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })));
      const open = textLink('Open', () => openSavedMeeting(item));
      open.setAttribute('aria-label', `Open ${item.title}`);
      row.append(badge, text, open);
      return row;
    }));
    show(byId('audio-saved-empty'), saved.length === 0);
  }

  function renderCoachParts() {
    const practice = byId('speech-coach-practice');
    if (practice) {
      practice.textContent = state.practice ? 'Stop practice session' : 'Start a practice session';
      practice.disabled = !state.native?.desktop || practice.dataset.busy === 'true';
    }
  }

  function render() {
    const section = byId('tab-dictate');
    if (!section) return;
    const view = state.view;
    const panel = state.panels[view];
    section.dataset.audioToolView = view;
    section.dataset.audioPanel = panel;
    const meta = VIEWS[view];
    byId('audio-tool-title').textContent = meta.title;
    byId('audio-tool-description').textContent = meta.description;
    renderTabs(view, panel);
    const hasResult = !!(state.result && state.result.view === view);
    const setupShown = !hasResult && renderSetup(view, panel);
    renderReady(view, panel, setupShown);
    renderRecorder(view, panel, setupShown);
    show(byId('audio-file'), ['file', 'import'].includes(panel) && !hasResult && !setupShown);
    show(byId('audio-file-meeting-hint'), view === 'voice');
    const fileButton = byId('dictation-audio-file-button');
    if (fileButton) fileButton.disabled = recordingActive() || fileButton.dataset.busy === 'true';
    show(byId('audio-history'), view === 'voice' && panel === 'history' && !hasResult);
    show(byId('audio-saved'), view === 'meeting' && panel === 'saved' && !hasResult);
    if (view === 'meeting' && panel === 'saved' && !hasResult) renderSaved();
    renderResult(view);
    show(byId('audio-coach-overview'), view === 'coach' && panel === 'overview');
    show(byId('audio-coach-sessions'), view === 'coach' && panel === 'sessions');
    renderCoachParts();
    renderRelated(view);
    global.OfficeKitToolActions?.schedule?.();
  }

  // ---------- Native reads ----------

  async function readNative() {
    const call = invoke();
    if (!call) { state.native = { desktop: false }; render(); return; }
    if (state.reading) return;
    state.reading = true;
    const safe = async (command, args) => { try { return await call(command, args); } catch (_) { return null; } };
    try {
      const [model, microphone, accessibility, screen, hotkey, coach, quick, interrupted] = await Promise.all([
        safe('dictation_model_status'), safe('dictation_microphone_permission'), safe('dictation_accessibility_permission'),
        state.view === 'meeting' ? safe('dictation_screen_recording_permission') : Promise.resolve(null),
        safe('dictation_hotkey_status'), state.view === 'coach' ? safe('speech_coach_status') : Promise.resolve(null),
        state.view === 'coach' ? safe('quick_controls_status') : Promise.resolve(null),
        state.view === 'coach' ? Promise.resolve(null) : safe('dictation_meeting_interrupted'),
      ]);
      // While one is being finished the recorder lists none; keep showing it.
      if (Array.isArray(interrupted) && !state.finishing) state.interrupted = interrupted.filter(item => typeof item?.id === 'string' && Number.isFinite(item.startedAt) && Number.isFinite(item.seconds));
      const label = typeof global.dictationHotkeyLabel === 'function' ? global.dictationHotkeyLabel(hotkey?.key, hotkey?.custom_binding) : 'your key';
      state.native = {
        desktop: true,
        model: model && typeof model === 'object' ? { state: model.state, model: model.model } : null,
        microphone: microphone?.permission || 'unknown',
        accessibility: accessibility?.permission || 'unknown',
        screen: screen?.permission || state.native?.screen || 'unknown',
        source: source(),
        hotkey: { on: !!hotkey && hotkey.state && hotkey.state !== 'disabled', label },
        coach: coach?.settings ? { enabled: !!coach.settings.enabled, paused: !!coach.settings.paused } : state.native?.coach || null,
      };
      if (quick && typeof quick.listenIn === 'boolean') state.practice = quick.listenIn;
      if (state.view === 'meeting') await readCalendar(safe);
    } finally {
      state.reading = false;
    }
    render();
    schedulePoll();
  }

  async function readCalendar(safe) {
    const snapshot = await safe('ergonomics_get_state');
    const event = snapshot?.calendar?.selectedEvent;
    state.calendar = event && typeof event.title === 'string' && event.title.trim() ? { title: event.title.trim().slice(0, 100), start: Number(event.start) } : null;
  }

  // While a setup step is open, re-read so a download or an Allow in System Settings shows up without a click.
  function schedulePoll() {
    clearTimeout(state.poll);
    const steps = setupSteps(state.view, state.panels[state.view], state.native);
    if (!missingSteps(steps) || !visible()) return;
    state.poll = setTimeout(() => { if (visible() && !doc().hidden) readNative(); }, SETUP_POLL_MS);
  }

  function visible() {
    const section = byId('tab-dictate');
    return !!section && !section.classList.contains('hidden');
  }

  // ---------- Actions ----------

  function setView(view) {
    state.view = viewFor(view);
    global.officekitAudioToolView = state.view;
    global.officekitActiveToolId = VIEWS[state.view].toolId;
    global.officekitActiveToolTitle = VIEWS[state.view].title;
    render();
    readNative();
    if (state.view === 'coach' && typeof global.refreshSpeechCoachNotes === 'function') global.refreshSpeechCoachNotes();
    return state.view;
  }

  // The status line under a result ("Meeting notes are ready…") belongs to that result, so it goes when the result does.
  function clearResultStatus() {
    global.officekitOutcome?.clear?.(byId('dictation-transcript-status'));
  }

  function setPanel(panel) {
    const next = panelFor(state.view, panel);
    if (state.result?.view === state.view) { state.result = null; clearResultStatus(); }
    state.panels[state.view] = next;
    if (next === 'history' && typeof global.closeDictationHistoryDetail === 'function') global.closeDictationHistoryDetail();
    render();
    readNative();
    byId('audio-panel-tabs')?.querySelector(`[data-audio-panel="${next}"]`)?.focus({ preventScroll: true });
  }

  /** Shows a finished transcript or notes. `from` is record, file, history or saved. */
  function showResult(result) {
    const view = viewFor(result?.view);
    state.view = view;
    const from = result.from || 'record';
    let coachSessionId = typeof result.coachSessionId === 'string' ? result.coachSessionId : null;
    if (!coachSessionId && view === 'meeting' && from === 'record' && state.pendingCoach && Date.now() - state.pendingCoach.at < PENDING_COACH_MS) {
      coachSessionId = state.pendingCoach.id;
    }
    if (view === 'meeting' && from === 'record') state.pendingCoach = null;
    state.result = { view, historyId: result.historyId || null, snapshotId: result.snapshotId || null, seconds: Number(result.seconds) || 0, from, transcript: result.transcript !== false, coachSessionId, title: result.title || '', failedSeconds: Number(result.failedSeconds) || 0, canRetry: result.canRetry !== false, ownNotes: String(result.ownNotes || ''), draftAt: result.draftAt || null };
    state.resultTab = view === 'meeting' ? 'notes' : 'transcript';
    global.officekitAudioToolView = view;
    render();
  }

  function clearResult() {
    state.result = null;
    render();
  }

  function recordingChanged(owner, recordSource) {
    // A coach note still waiting here was of an earlier recording that had no transcript.
    state.health = null;
    if (owner) startOwnNotes(owner);
    if (owner) { state.pendingCoach = null; state.owner = owner; state.recordSource = recordSource || 'microphone'; state.seconds = 0; state.result = state.result?.view === owner ? null : state.result; }
    render();
  }

  // What the person writes while a meeting records. Each recording has its own draft on this Mac, so a crash does not
  // lose it; it goes once the notes that hold it are saved, or after the week an interrupted recording is kept.
  const DRAFTS_KEY = 'officekit.meeting.own-notes.v1';
  const DRAFTS_KEPT = 5;
  const DRAFT_DAYS = 7;

  function readDrafts(now = Date.now()) {
    try {
      const drafts = JSON.parse(global.localStorage.getItem(DRAFTS_KEY) || '[]');
      const kept = (Array.isArray(drafts) ? drafts : [])
        .filter(draft => Number.isFinite(draft?.at) && typeof draft.text === 'string' && draft.text.length <= 20_000 && now - draft.at < DRAFT_DAYS * 86_400_000)
        .slice(0, DRAFTS_KEPT);
      // Expired ones are deleted, not only hidden.
      if (kept.length !== drafts.length) saveDrafts(kept);
      return kept;
    } catch { return []; }
  }

  function saveDrafts(drafts) {
    try { global.localStorage.setItem(DRAFTS_KEY, JSON.stringify(drafts)); return true; } catch { return false; /* The box still holds the text. */ }
  }

  /**
   * Saves the draft that started at `at`; an empty one is removed. `link` ties it to its `recording`, and to the
   * `history` entry with its transcript once there is one. False when it could not be saved.
   */
  function writeDraft(at, text, link = {}) {
    const drafts = readDrafts();
    const others = drafts.filter(draft => draft.at !== at);
    const draft = { ...drafts.find(other => other.at === at), at, text, ...link };
    return saveDrafts((text.trim() ? [draft, ...others] : others).slice(0, DRAFTS_KEPT));
  }

  /** The draft of an interrupted recording. Never guessed by time: it could belong to the meeting before. */
  const draftOf = ({ id }) => readDrafts().find(draft => id && draft.recording === id) || null;

  /** Goes on with a meeting whose notes were not saved when OfficeKit closed. False when `historyId` is not one. */
  function resumeNotes(historyId) {
    const draft = readDrafts().find(other => other.history && other.history === historyId);
    if (!draft) return false;
    finishTranscript('meeting', { historyId, ownNotes: draft.text, draftAt: draft.at, title: `Meeting notes · ${new Date(draft.at).toLocaleDateString()}`, from: 'recovered' });
    return true;
  }

  function startOwnNotes(owner) {
    state.draftRecording = null;
    state.draftAt = owner === 'meeting' ? Date.now() : null;
    const box = byId('meeting-own-notes');
    if (box) box.value = '';
  }

  /** The person's own notes of the meeting being shown, or of the one that has just stopped. */
  function ownNotes() {
    if (state.result?.view === 'meeting') return state.result.ownNotes.trim();
    return state.draftAt ? String(byId('meeting-own-notes')?.value || '').trim() : '';
  }

  function progress(seconds, health) {
    state.seconds = Math.max(0, Number(seconds) || 0);
    const timer = byId('meeting-timer');
    if (timer) timer.textContent = clockText(state.seconds);
    if (typeof health?.recording_id === 'string' && state.draftAt && state.draftRecording !== health.recording_id) {
      state.draftRecording = health.recording_id;
      writeDraft(state.draftAt, String(byId('meeting-own-notes')?.value || ''), { recording: health.recording_id });
    }
    if (!health?.microphone) return;
    state.health = health;
    renderHealth(state.view, recordingActive() && state.owner === state.view);
  }

  /**
   * Called when a recording stops and its transcript is saved. Meeting recordings go on to make notes. `release` deletes
   * the recording's audio: at once, or only with the saved notes when what the person wrote could not be tied to History.
   */
  function recordingFinished({ owner, historyId, text, failedSeconds = 0, canRetry = true, recovered = null, release = null }) {
    const view = viewFor(owner || state.owner || state.view);
    const seconds = state.seconds;
    const draft = view !== 'meeting' ? null
      : recovered ? draftOf(recovered)
        : state.draftAt ? { at: state.draftAt, text: String(byId('meeting-own-notes')?.value || '') } : null;
    const own = draft?.text.trim() || '';
    // The recording goes once its transcript is in History, so from here the entry leads back to what was written.
    const safe = !own || (typeof historyId === 'string' && writeDraft(draft.at, draft.text, { history: historyId }));
    state.held = safe ? null : { at: draft.at, release };
    if (safe) release?.();
    state.draftAt = null;
    state.owner = null;
    state.health = null;
    // A recording that could not be finished, or whose transcript could not be saved, shows up once the recorder has
    // let go of it.
    if (failedSeconds > 0 || !text || !historyId) setTimeout(() => { if (visible()) readNative(); }, 1000);
    if (!text && !own) { render(); return; }
    finishTranscript(view, { historyId, seconds, failedSeconds, canRetry, ownNotes: own, draftAt: own ? draft.at : null, title: recovered?.title, from: recovered ? 'recovered' : 'record' });
  }

  function fileTranscribed({ view, historyId }) {
    finishTranscript(viewFor(view), { historyId, seconds: 0, from: 'file' });
  }

  function finishTranscript(view, details) {
    showResult({ view, ...details });
    if (view === 'meeting' && typeof global.processMeetingNotes === 'function') global.processMeetingNotes();
  }

  function meetingTitle() {
    if (state.calendar?.title) return state.calendar.title;
    return `Meeting notes · ${new Date().toLocaleDateString()}`;
  }

  /** The notes were made (or edited): save them, replacing the copy saved for this result. */
  function notesReady() {
    if (!state.result || state.result.view !== 'meeting') { render(); return; }
    if (typeof global.saveMeetingNotes === 'function') {
      const id = global.saveMeetingNotes({ replaceId: state.result.snapshotId, newRecording: !['history', 'saved'].includes(state.result.from), title: state.result.title || meetingTitle(), quiet: true, coachSessionId: state.result.coachSessionId });
      if (id) {
        state.result.snapshotId = id;
        state.result.title = state.result.title || meetingTitle();
        if (state.result.draftAt) {
          if (state.held?.at === state.result.draftAt) { state.held.release?.(); state.held = null; }
          writeDraft(state.result.draftAt, '');
          state.result.draftAt = null;
        }
      }
    }
    render();
  }

  /** A coached meeting's note was saved as it stopped: it belongs to the result that stop shows. */
  function coachSaved(sessionId) {
    const id = typeof sessionId === 'string' && sessionId.length <= 64 ? sessionId : null;
    if (!id) return;
    const result = state.result;
    if (result?.view === 'meeting' && result.from === 'record' && !result.coachSessionId) {
      // The note came after the result was shown: link it now, and to the saved meeting.
      result.coachSessionId = id;
      if (result.snapshotId) notesReady();
      else render();
      return;
    }
    state.pendingCoach = { id, at: Date.now() };
  }

  function openSavedMeeting(item) {
    const markdown = typeof item?.result?.markdown === 'string' ? item.result.markdown : '';
    const notes = byId('notes-markdown-output');
    if (notes) notes.value = markdown;
    byId('notes-result')?.classList.remove('hidden');
    if (typeof global.syncMeetingNotesActions === 'function') global.syncMeetingNotesActions();
    const coachSessionId = typeof item?.inputs?.coachSessionId === 'string' ? item.inputs.coachSessionId : null;
    showResult({ view: 'meeting', snapshotId: item.id, from: 'saved', transcript: false, coachSessionId });
    state.result.title = item.title;
    render();
  }

  async function copyActive() {
    const text = activeText();
    const button = byId('audio-result-copy');
    const status = byId('dictation-transcript-status');
    if (!text.trim()) return;
    try {
      if (typeof global.officekitCopyResultText === 'function') await global.officekitCopyResultText(text);
      else await global.navigator.clipboard.writeText(text);
      if (button) {
        clearTimeout(state.copiedTimer);
        button.textContent = 'Copied ✓';
        button.dataset.copied = 'true';
        state.copiedTimer = setTimeout(() => { button.textContent = 'Copy'; delete button.dataset.copied; }, COPIED_MS);
      }
      global.officekitOutcome?.show(status, { state: 'success', text: 'Copied to the clipboard.' });
    } catch (_) {
      global.officekitOutcome?.show(status, { state: 'error', text: 'Copy failed. Select the text and copy it with ⌘C.' });
    }
  }

  async function downloadActive() {
    if (state.resultTab === 'notes') { global.downloadMeetingMarkdown?.(); return; }
    if (state.resultTab === 'translation') { global.downloadDictationTranslation?.(); return; }
    const text = activeText();
    if (!text.trim()) return;
    const what = state.resultTab === 'coaching' ? 'coaching' : 'transcript';
    const name = `${what}-${new Date().toISOString().slice(0, 10)}.txt`;
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const status = byId('dictation-transcript-status');
    const label = what === 'coaching' ? 'Coaching' : 'Transcript';
    try {
      if (typeof global.officekitDownloadResultBlob === 'function') {
        const outcome = await global.officekitDownloadResultBlob(blob, name);
        if (outcome?.state !== 'cancelled') global.officekitOutcome?.show(status, { state: 'success', text: outcome?.state === 'saved' ? `${label} saved.` : `${label} downloaded as a text file.` });
        return;
      }
      const url = URL.createObjectURL(blob);
      const anchor = make('a');
      anchor.href = url; anchor.download = name;
      doc().body.append(anchor); anchor.click(); anchor.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      global.officekitOutcome?.show(status, { state: 'success', text: `${label} downloaded as a text file.` });
    } catch (error) {
      global.officekitOutcome?.show(status, { state: 'error', text: error?.message || 'The transcript could not be downloaded.' });
    }
  }

  function editActive() {
    const id = { transcript: 'dictate-transcript', translation: 'dictation-translation-text', notes: 'notes-markdown-output' }[state.resultTab];
    byId(id)?.focus();
  }

  function startAgain() {
    const view = state.view;
    const from = state.result?.from;
    state.result = null;
    clearResultStatus();
    state.panels[view] = view === 'meeting' ? 'record' : from === 'file' ? 'file' : 'record';
    render();
  }

  function deleteResult() {
    const result = state.result;
    if (!result) return;
    const what = result.view === 'meeting' ? 'these meeting notes' : 'this transcript';
    if (!global.confirm(`Delete ${what} from this Mac?`)) return;
    try {
      if (result.historyId && typeof global.removeDictationHistoryEntry === 'function') global.removeDictationHistoryEntry(result.historyId);
      const store = typeof officekitRecordStore !== 'undefined' ? officekitRecordStore : null; // eslint-disable-line no-undef
      if (result.snapshotId && store) store.deleteSavedResult(result.snapshotId);
      if (typeof global.renderSavedResults === 'function') global.renderSavedResults();
    } finally {
      if (typeof global.clearDictationTranscript === 'function') global.clearDictationTranscript({ quiet: true });
      const from = result.from;
      state.result = null;
      state.panels[result.view] = from === 'history' ? 'history' : from === 'saved' ? 'saved' : state.panels[result.view];
      global.officekitOutcome?.show(byId('dictation-transcript-status'), { state: 'success', text: result.view === 'meeting' ? 'Meeting notes deleted from this Mac.' : 'Transcript deleted from this Mac.' });
      render();
    }
  }

  async function togglePractice() {
    const call = invoke();
    const button = byId('speech-coach-practice');
    const status = byId('speech-coach-status');
    if (!call || !button) return;
    button.dataset.busy = 'true';
    renderCoachParts();
    try {
      const snapshot = await call('quick_controls_set_tool', { tool: 'listenIn', enabled: !state.practice });
      state.practice = typeof snapshot?.listenIn === 'boolean' ? snapshot.listenIn : !state.practice;
      if (status) status.textContent = state.practice ? 'Practice session started. The coach window shows your cues; it is not saved as a transcript.' : 'Practice session ended. Its numbers are in Sessions.';
      if (typeof global.refreshSpeechCoachNotes === 'function') global.refreshSpeechCoachNotes();
    } catch (error) {
      if (status) status.textContent = typeof error === 'string' ? error : (error?.message || 'The practice session could not start.');
    } finally {
      delete button.dataset.busy;
      renderCoachParts();
    }
  }

  /** Speech Coach Overview tiles and trend, and the Sessions list, from the saved session numbers. */
  function renderCoach(sessions, settings) {
    const list = Array.isArray(sessions) ? sessions : [];
    const paceValue = byId('speech-coach-pace-trend')?.textContent;
    const pace = paceNote(paceValue === '—' ? null : paceValue, settings);
    const paceNode = byId('speech-coach-pace-note');
    if (paceNode) { paceNode.textContent = pace.text; paceNode.dataset.tone = pace.tone; }
    const change = fillerChange(list);
    const fillerNode = byId('speech-coach-filler-note');
    if (fillerNode) {
      fillerNode.textContent = change === null ? 'Lower is better' : Math.abs(change) < 0.1 ? 'About the same as before' : `${change < 0 ? '↓' : '↑'} ${Math.abs(change).toFixed(1)} since the sessions before`;
      fillerNode.dataset.tone = change === null || Math.abs(change) < 0.1 ? '' : change < 0 ? 'ok' : 'warn';
    }
    const points = trendPoints(list);
    const line = byId('speech-coach-trend-line');
    if (line) line.setAttribute('points', points);
    show(byId('speech-coach-trend-block'), !!points);
    const rows = byId('speech-coach-sessions');
    if (rows) {
      rows.replaceChildren(...list.slice().reverse().map(session => {
        const row = sessionRow(session);
        const item = make('li', 'ok-audio-item');
        const badge = make('span', 'ok-audio-kind', row.kind);
        badge.dataset.kind = row.kind;
        const text = make('div', 'ok-audio-t');
        text.append(make('b', '', row.title), make('span', '', row.meta));
        // A coached meeting keeps its corrections: the same list as its Coaching tab, folded away.
        const corrections = coachingRows(session).filter(entry => !entry.filler);
        if (corrections.length) {
          const details = make('details', 'ok-coach-details');
          details.append(make('summary', '', `${corrections.length} ${corrections.length === 1 ? 'correction' : 'corrections'}`));
          const lines = make('ul');
          for (const entry of corrections) {
            const line = make('li');
            line.append(make('span', 'ok-coach-said', `${entry.said}${entry.times ? ` ×${entry.times}` : ''}`), doc().createTextNode(' → '), make('span', 'ok-coach-better', entry.better));
            lines.append(line);
          }
          details.append(lines);
          text.append(details);
        }
        item.append(badge, text);
        return item;
      }));
    }
    show(byId('speech-coach-sessions-empty'), list.length === 0);
    if (settings && typeof settings.enabled === 'boolean' && state.native) {
      state.native.coach = { enabled: settings.enabled, paused: !!settings.paused };
      if (state.view === 'coach') renderReady('coach', state.panels.coach, false);
    }
  }

  function bind() {
    byId('meeting-coaching-all')?.addEventListener('click', event => {
      event.preventDefault();
      // Speech Coach's sessions keep the same list per meeting; the page's own switch keeps the sidebar in step.
      if (typeof global.setAudioToolView === 'function') global.setAudioToolView('coach');
      else setView('coach');
      setPanel('sessions');
    });
    byId('audio-ready-link')?.addEventListener('click', event => {
      event.preventDefault();
      openSettings(event.currentTarget.dataset.selector);
    });
    byId('audio-source-retry')?.addEventListener('click', event => { event.preventDefault(); retrySource(); });
    byId('audio-interrupted-finish')?.addEventListener('click', finishInterrupted);
    byId('audio-interrupted-delete')?.addEventListener('click', event => { event.preventDefault(); deleteInterrupted(); });
    for (const radio of doc().querySelectorAll('input[name="meeting-audio-source"]')) {
      radio.addEventListener('change', () => {
        if (state.native) state.native.source = source();
        if (typeof global.handleMeetingAudioSourceChange === 'function') global.handleMeetingAudioSourceChange(source());
        readNative();
      });
    }
    for (const button of doc().querySelectorAll('#audio-result-tabs [data-audio-result-tab]')) {
      button.addEventListener('click', () => { state.resultTab = button.dataset.audioResultTab; render(); });
    }
    byId('audio-result-copy')?.addEventListener('click', copyActive);
    byId('audio-result-download')?.addEventListener('click', downloadActive);
    byId('audio-result-edit')?.addEventListener('click', event => { event.preventDefault(); editActive(); });
    byId('audio-result-new')?.addEventListener('click', event => { event.preventDefault(); startAgain(); });
    byId('audio-result-delete')?.addEventListener('click', event => { event.preventDefault(); deleteResult(); });
    byId('meeting-notes-remake')?.addEventListener('click', event => { event.preventDefault(); global.processMeetingNotes?.(); });
    byId('speech-coach-practice')?.addEventListener('click', togglePractice);
    for (const link of doc().querySelectorAll('[data-audio-go]')) {
      link.addEventListener('click', event => {
        event.preventDefault();
        const [view, panel] = link.dataset.audioGo.split(':');
        openTool(VIEWS[view]?.toolId || 'voice_transcription');
        setPanel(panel);
      });
    }
    for (const link of doc().querySelectorAll('[data-audio-settings]')) {
      link.addEventListener('click', event => { event.preventDefault(); openSettings(link.dataset.audioSettings); });
    }
    const notes = byId('notes-markdown-output');
    // Edits are saved shortly after typing stops, not on blur: saving on blur re-renders the page between the
    // mousedown and mouseup of a click on Copy or Download, and WebKit then drops the click.
    notes?.addEventListener('input', () => {
      clearTimeout(state.saveTimer);
      state.saveTimer = setTimeout(() => { if (notes.value.trim() && state.result?.view === 'meeting') notesReady(); }, EDIT_SAVE_MS);
    });
    byId('meeting-own-notes')?.addEventListener('input', event => { if (state.draftAt) writeDraft(state.draftAt, event.target.value, state.draftRecording ? { recording: state.draftRecording } : {}); });
    readDrafts();
    for (const id of ['dictate-transcript', 'dictation-translation-text', 'notes-markdown-output']) byId(id)?.addEventListener('input', () => renderResult(state.view));
    doc().addEventListener('officekit:tab-shown', () => { if (visible()) readNative(); });
    global.addEventListener('focus', () => { if (visible()) readNative(); });
    render();
  }

  global.OfficeKitAudio = Object.freeze({
    VIEWS, setView, setPanel, showResult, clearResult, recordingChanged, recordingFinished, progress, fileTranscribed,
    // The saved-meeting card's Open notes / Open transcript pick the tab; its title is the calendar event's.
    setResultTab: tab => { state.resultTab = String(tab || ''); render(); },
    calendarTitle: () => state.calendar?.title || '',
    coachSaved, ownNotes, resumeNotes,
    notesReady, renderCoach, render, refresh: readNative, view: () => state.view, panel: () => state.panels[state.view],
    resultTab: () => state.resultTab, result: () => (state.result ? { ...state.result } : null),
    // Pure helpers, exported for tests.
    sourceWarning, interruptedText, setupSteps, readyLine, relatedLinks, historyKind, durationText, clockText, trendPoints, trendRates, fillerChange, paceNote, sessionRow, viewFor, panelFor,
    coachingRows, coachingSummary, coachingText,
    // The own-notes drafts, shared with the redesigned page (ui/wire/audio.js).
    readDrafts, writeDraft, draftOf,
  });
  if (!global.document) return;
  if (global.document.readyState === 'loading') global.document.addEventListener('DOMContentLoaded', bind);
  else bind();
})(typeof window !== 'undefined' ? window : globalThis);
