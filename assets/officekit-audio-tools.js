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
      description: 'Record or import a meeting and get the transcript, decisions and action items. Nothing leaves this Mac.',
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
  };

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
    return { kind: context === 'practice' ? 'PRACTICE' : context === 'dictation' ? 'DICTATION' : context.toUpperCase(), title: COACH_CONTEXTS[context], meta };
  }

  // ---------- DOM ----------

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
    const toggle = byId('meeting-record-toggle');
    const label = byId('meeting-record-btn-text');
    if (label) label.textContent = mine ? 'Stop' : 'Start recording';
    if (toggle) {
      toggle.classList.toggle('btn-error', mine);
      toggle.classList.toggle('btn-primary', !mine);
      toggle.disabled = toggle.dataset.busy === 'true' || (!mine && (recording || !state.native?.desktop || setupShown));
    }
    const title = byId('audio-mic-title');
    if (title) title.textContent = recording && !mine ? `Recording in ${VIEWS[state.owner]?.title || 'another tool'}` : view === 'meeting' ? 'Start the meeting recording' : 'Start recording';
    const hint = byId('audio-mic-hint');
    if (hint) hint.replaceChildren(...micHint(view, recording && !mine));
    const timer = byId('meeting-timer');
    if (timer && !mine) timer.textContent = '00:00';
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
    const tabs = view === 'meeting'
      ? [['notes', 'Notes'], ...(result.transcript === false ? [] : [['transcript', 'Transcript']])]
      : [['transcript', 'Transcript'], ...(translationReady ? [['translation', 'English translation']] : [])];
    if (!tabs.some(([id]) => id === state.resultTab)) state.resultTab = tabs[0][0];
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
    show(byId('dictation-word-count'), state.resultTab !== 'notes');
    const saved = byId('audio-result-saved');
    if (saved) saved.textContent = view === 'meeting' ? (result.snapshotId ? 'Saved to Saved meetings' : 'Not saved yet') : (result.historyId ? 'Saved to History' : 'Not in History');
    const again = byId('audio-result-new');
    if (again) again.textContent = view === 'meeting' ? 'Record another' : result.from === 'file' ? 'Transcribe another file' : 'Start a new recording';
    const edit = byId('audio-result-edit');
    if (edit) edit.textContent = state.resultTab === 'notes' ? 'Edit notes' : 'Edit';
    const download = byId('audio-result-download');
    if (download) download.textContent = state.resultTab === 'notes' ? 'Download .md' : 'Download .txt';
    const copy = byId('audio-result-copy');
    const value = activeText();
    if (copy) copy.disabled = !value.trim();
    if (download) download.disabled = !value.trim();
  }

  function activeText() {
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
      const [model, microphone, accessibility, screen, hotkey, coach, quick] = await Promise.all([
        safe('dictation_model_status'), safe('dictation_microphone_permission'), safe('dictation_accessibility_permission'),
        state.view === 'meeting' ? safe('dictation_screen_recording_permission') : Promise.resolve(null),
        safe('dictation_hotkey_status'), state.view === 'coach' ? safe('speech_coach_status') : Promise.resolve(null),
        state.view === 'coach' ? safe('quick_controls_status') : Promise.resolve(null),
      ]);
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
    state.result = { view, historyId: result.historyId || null, snapshotId: result.snapshotId || null, seconds: Number(result.seconds) || 0, from: result.from || 'record', transcript: result.transcript !== false };
    state.resultTab = view === 'meeting' ? 'notes' : 'transcript';
    global.officekitAudioToolView = view;
    render();
  }

  function clearResult() {
    state.result = null;
    render();
  }

  function recordingChanged(owner, recordSource) {
    if (owner) { state.owner = owner; state.recordSource = recordSource || 'microphone'; state.seconds = 0; state.result = state.result?.view === owner ? null : state.result; }
    render();
  }

  function progress(seconds) {
    state.seconds = Math.max(0, Number(seconds) || 0);
    const timer = byId('meeting-timer');
    if (timer) timer.textContent = clockText(state.seconds);
  }

  /** Called when a recording stops and its transcript is saved. Meeting recordings go on to make notes. */
  function recordingFinished({ owner, historyId, text }) {
    const view = viewFor(owner || state.owner || state.view);
    const seconds = state.seconds;
    state.owner = null;
    if (!text) { render(); return; }
    finishTranscript(view, { historyId, seconds, from: 'record' });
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
      const id = global.saveMeetingNotes({ replaceId: state.result.snapshotId, title: state.result.title || meetingTitle(), quiet: true });
      if (id) { state.result.snapshotId = id; state.result.title = state.result.title || meetingTitle(); }
    }
    render();
  }

  function openSavedMeeting(item) {
    const markdown = typeof item?.result?.markdown === 'string' ? item.result.markdown : '';
    const notes = byId('notes-markdown-output');
    if (notes) notes.value = markdown;
    byId('notes-result')?.classList.remove('hidden');
    if (typeof global.syncMeetingNotesActions === 'function') global.syncMeetingNotesActions();
    showResult({ view: 'meeting', snapshotId: item.id, from: 'saved', transcript: false });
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
    const name = `transcript-${new Date().toISOString().slice(0, 10)}.txt`;
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const status = byId('dictation-transcript-status');
    try {
      if (typeof global.officekitDownloadResultBlob === 'function') {
        const outcome = await global.officekitDownloadResultBlob(blob, name);
        if (outcome?.state !== 'cancelled') global.officekitOutcome?.show(status, { state: 'success', text: outcome?.state === 'saved' ? 'Transcript saved.' : 'Transcript downloaded as a text file.' });
        return;
      }
      const url = URL.createObjectURL(blob);
      const anchor = make('a');
      anchor.href = url; anchor.download = name;
      doc().body.append(anchor); anchor.click(); anchor.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      global.officekitOutcome?.show(status, { state: 'success', text: 'Transcript downloaded as a text file.' });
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
    byId('audio-ready-link')?.addEventListener('click', event => {
      event.preventDefault();
      openSettings(event.currentTarget.dataset.selector);
    });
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
    for (const id of ['dictate-transcript', 'dictation-translation-text', 'notes-markdown-output']) byId(id)?.addEventListener('input', () => renderResult(state.view));
    doc().addEventListener('officekit:tab-shown', () => { if (visible()) readNative(); });
    global.addEventListener('focus', () => { if (visible()) readNative(); });
    render();
  }

  global.OfficeKitAudio = Object.freeze({
    VIEWS, setView, setPanel, showResult, clearResult, recordingChanged, recordingFinished, progress, fileTranscribed,
    notesReady, renderCoach, render, refresh: readNative, view: () => state.view, panel: () => state.panels[state.view],
    resultTab: () => state.resultTab, result: () => (state.result ? { ...state.result } : null),
    // Pure helpers, exported for tests.
    setupSteps, readyLine, relatedLinks, historyKind, durationText, clockText, trendPoints, fillerChange, paceNote, sessionRow, viewFor, panelFor,
  });
  if (!global.document) return;
  if (global.document.readyState === 'loading') global.document.addEventListener('DOMContentLoaded', bind);
  else bind();
})(typeof window !== 'undefined' ? window : globalThis);
