(() => {
  const POLL_MS = 500;
  const SPEAKING_MS = 2500;
  const AUTO_CLEAR_KEY = 'officekit.speechCoach.liveWorkspace.autoClearMinutes';
  const invoke = (command, args = {}) => window.__TAURI__.core.invoke(command, args);
  const el = id => document.getElementById(id);
  const stateText = { listening: 'Listening · speak naturally', checking: 'Checking the last sentence…', unavailable: 'Listening · pace and pitch only' };
  let lastGrowth = 0;
  let lastTranscript = null;
  let currentSnapshot = null;
  let copyTimer = 0;
  let autoClearTimer = 0;
  let autoClearDeadline = 0;
  let snapshotEpoch = 0;

  const node = (tag, className, text) => {
    const created = document.createElement(tag);
    if (className) created.className = className;
    if (text !== undefined) created.textContent = text;
    return created;
  };

  const appleNotes = {
    off: 'Apple Intelligence is turned off, so word-choice suggestions are off. Basic grammar checks are on.',
    preparing: 'Apple Intelligence is still getting ready. Basic grammar checks are on.',
    unsupported: "This Mac can't run Apple Intelligence (it needs an Apple Silicon Mac on macOS 26 or later), so word-choice suggestions are off. Basic grammar checks are on."
  };

  // Variant B (owner approved 2026-12-10, design/mocks/coach-workspace-variants.html): one panel. Each fix is drawn
  // on the words it fixes, and a key under the pad names each rule once in plain words, with no fixed example.
  // This supersedes the earlier choice to keep the pad a plain record; Copy corrected still gives clean text.
  const RULE_COLOURS = 6;
  const FOLLOW_SLACK_PX = 24;
  const POPOVER_GAP_PX = 4;

  const mergePlain = segments => segments.reduce((merged, segment) => {
    const last = merged[merged.length - 1];
    if (!segment.text) return merged;
    if (!segment.fix && last && !last.fix) last.text += segment.text;
    else merged.push({ text: segment.text, fix: segment.fix });
    return merged;
  }, []);

  // The transcript as plain and fixed segments. The snapshot marks each fix's words with the same spans Copy
  // corrected uses (each fix claims the first free occurrence of its quote), so the pad draws only those marks;
  // a mark whose text is no longer the fix's quote is ignored. A fix with no mark is not drawn but still counts
  // in the rule key.
  const layoutInlineFixes = (parts, fixes) => {
    const byId = new Map(fixes.map(fix => [fix.id, fix]));
    const placed = new Set();
    return mergePlain(parts.map(part => {
      const fix = part.fixId == null ? null : byId.get(part.fixId);
      if (!fix || placed.has(fix.id) || part.text !== fix.quote) return { text: part.text, fix: null };
      placed.add(fix.id);
      return { text: part.text, fix };
    }));
  };

  // One entry per rule, numbered in order of first appearance in the transcript: fixes drawn on the pad count in
  // the order their words appear, then fixes with no mark, in the order the snapshot lists them. A fix without a
  // written rule groups by its category and hint, and the hint stands in for the rule text.
  const ruleKey = (fixes, parts = []) => {
    const entries = [];
    const byKey = new Map();
    const placed = layoutInlineFixes(parts, fixes).filter(segment => segment.fix).map(segment => segment.fix);
    const placedIds = new Set(placed.map(fix => fix.id));
    for (const fix of [...placed, ...fixes.filter(fix => !placedIds.has(fix.id))]) {
      const key = fix.rule ? `rule:${fix.rule.id}` : `hint:${fix.category}|${fix.hint}`;
      let entry = byKey.get(key);
      if (!entry) {
        entry = {
          key,
          number: entries.length + 1,
          name: fix.rule ? fix.rule.title || fix.hint : fix.category,
          text: fix.rule ? fix.rule.rule : fix.hint,
          fixIds: []
        };
        entries.push(entry);
        byKey.set(key, entry);
      }
      entry.fixIds.push(fix.id);
    }
    return entries;
  };

  // Follow the newest words unless the person scrolled up to read; scrolling back to the bottom follows again.
  const colourClass = number => `k${((number - 1) % RULE_COLOURS) + 1}`;
  let following = true;
  let padSignature = null;
  let openFixId = null;
  const fixNodes = new Map();
  const entriesByFix = new Map();
  const fixesById = new Map();

  const toBottom = () => {
    const box = el('ws-box');
    box.scrollTop = box.scrollHeight;
  };

  const closePopover = returnFocus => {
    const anchor = openFixId == null ? null : fixNodes.get(openFixId);
    openFixId = null;
    el('ws-pop').hidden = true;
    if (anchor) {
      anchor.setAttribute('aria-expanded', 'false');
      if (returnFocus) anchor.focus();
    }
  };

  const placePopover = () => {
    const anchor = openFixId == null ? null : fixNodes.get(openFixId);
    if (!anchor) { closePopover(false); return; }
    const pop = el('ws-pop');
    const pad = el('ws-pad').getBoundingClientRect();
    const at = anchor.getBoundingClientRect();
    const below = at.bottom - pad.top + POPOVER_GAP_PX;
    const top = below + pop.offsetHeight > pad.height ? at.top - pad.top - pop.offsetHeight - POPOVER_GAP_PX : below;
    const left = Math.min(Math.max(POPOVER_GAP_PX, at.left - pad.left), Math.max(POPOVER_GAP_PX, pad.width - pop.offsetWidth - POPOVER_GAP_PX));
    pop.style.top = `${Math.max(0, top)}px`;
    pop.style.left = `${left}px`;
  };

  const openPopover = fixId => {
    const fix = fixesById.get(fixId);
    const entry = entriesByFix.get(fixId);
    if (!fix || !entry) return;
    if (openFixId != null && openFixId !== fixId) closePopover(false);
    openFixId = fixId;
    const rule = el('ws-pop-rule');
    rule.replaceChildren(node('b', '', entry.name), document.createTextNode(` · ${entry.text}`));
    el('ws-pop-dismiss').setAttribute('aria-label', `Not a mistake: ${fix.quote}`);
    el('ws-pop').hidden = false;
    fixNodes.get(fixId).setAttribute('aria-expanded', 'true');
    placePopover();
    el('ws-pop-dismiss').focus();
  };

  const togglePopover = fixId => {
    if (openFixId === fixId) closePopover(true);
    else openPopover(fixId);
  };

  const inlineFix = (fix, entry) => {
    const mark = node('span', `fx ${colourClass(entry.number)}`);
    mark.setAttribute('role', 'button');
    mark.tabIndex = 0;
    mark.setAttribute('aria-haspopup', 'dialog');
    mark.setAttribute('aria-controls', 'ws-pop');
    mark.setAttribute('aria-expanded', String(openFixId === fix.id));
    mark.setAttribute('aria-label', `Fix: ${fix.quote} → ${fix.suggestion} (${entry.name})`);
    mark.dataset.fixId = String(fix.id);
    mark.append(node('s', '', fix.quote), document.createTextNode(' '), node('em', '', fix.suggestion), node('sup', '', String(entry.number)));
    return mark;
  };

  // One pair of listeners on the pad serves every inline fix, however often the pad is rebuilt.
  const fixIdOf = event => {
    const mark = event.target.closest?.('.fx');
    return mark && el('ws-box').contains(mark) ? Number(mark.dataset.fixId) : null;
  };
  el('ws-box').addEventListener('click', event => {
    const fixId = fixIdOf(event);
    if (fixId != null) togglePopover(fixId);
  });
  el('ws-box').addEventListener('keydown', event => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    const fixId = fixIdOf(event);
    if (fixId == null) return;
    event.preventDefault();
    togglePopover(fixId);
  });

  let keyRules = 0;
  const renderKey = entries => {
    const key = el('ws-key');
    keyRules = entries.length;
    key.hidden = !entries.length;
    key.replaceChildren(...entries.map(entry => {
      const row = node('li', 'key-row');
      const words = node('span');
      words.append(node('b', '', `${entry.number} ${entry.name}`), document.createTextNode(` · ${entry.text}`));
      row.append(node('span', `dot ${colourClass(entry.number)}`), words);
      return row;
    }));
    // Every rule shows whole at the key's natural height. Only if the rules would squeeze the pad below its minimum
    // does the key scroll; then the newest stays in view and a fade marks the side with more rules.
    key.scrollTop = key.scrollHeight;
    syncKeyFade();
  };

  function syncKeyFade() {
    const key = el('ws-key');
    const hiddenBelow = key.scrollHeight - key.scrollTop - key.clientHeight;
    key.classList.toggle('more-above', key.scrollTop > 1);
    key.classList.toggle('more-below', hiddenBelow > 1);
  }

  // Everything the pad and the key are drawn from: the transcript, where the parts break and which fix each marks,
  // and each fix's own fields. Built as one string, so an unchanged poll is a single comparison.
  const SEP = '\u0000';
  const padSignatureOf = (transcript, snapshot) => [
    transcript,
    snapshot.parts.map(part => `${part.text.length}:${part.fixId ?? ''}`).join(','),
    ...snapshot.fixes.map(fix => [fix.id, fix.quote, fix.suggestion, fix.category, fix.hint, fix.rule ? `${fix.rule.id}${SEP}${fix.rule.title}${SEP}${fix.rule.rule}` : ''].join(SEP))
  ].join(`${SEP}${SEP}`);
  const keySignatureOf = entries => entries.map(entry => `${entry.number}${SEP}${entry.name}${SEP}${entry.text}`).join(`${SEP}${SEP}`);
  let keySignature = null;

  const renderTranscript = (snapshot, transcript) => {
    const box = el('ws-box');
    const signature = padSignatureOf(transcript, snapshot);
    // Polling repeats the same snapshot; rebuilding it would drop focus and the open popover.
    if (signature === padSignature) return;
    padSignature = signature;
    const segments = layoutInlineFixes(snapshot.parts, snapshot.fixes);
    const entries = ruleKey(snapshot.fixes, snapshot.parts);
    entriesByFix.clear();
    fixesById.clear();
    for (const entry of entries) for (const id of entry.fixIds) entriesByFix.set(id, entry);
    for (const fix of snapshot.fixes) fixesById.set(fix.id, fix);
    const focusedFix = box.contains(document.activeElement) ? document.activeElement.dataset?.fixId : undefined;
    fixNodes.clear();
    box.replaceChildren();
    const nextKeySignature = keySignatureOf(entries);
    if (nextKeySignature !== keySignature) {
      keySignature = nextKeySignature;
      renderKey(entries);
    }
    if (!segments.length) {
      box.append(node('span', 'empty', 'Your words appear here as you speak. Fixes show up right on your words.'));
      closePopover(false);
      following = true;
      return;
    }
    for (const segment of segments) {
      if (!segment.fix) { box.append(document.createTextNode(segment.text)); continue; }
      const mark = inlineFix(segment.fix, entriesByFix.get(segment.fix.id));
      fixNodes.set(segment.fix.id, mark);
      box.append(mark);
    }
    if (focusedFix !== undefined) fixNodes.get(Number(focusedFix))?.focus({ preventScroll: true });
    if (openFixId != null) placePopover();
    // Nothing to scroll (a short or just-cleared pad): there is nothing to fall behind, so follow again.
    if (box.scrollHeight - box.clientHeight < FOLLOW_SLACK_PX) following = true;
    if (following) toBottom();
  };

  // A coached meeting (approved mock meeting-coaching, 2026-12-16) opens on a Corrections list: each "you said →
  // better", newest first, a repeat counted on its row, and filler words as one row with a running count.
  const NEW_FOR_SECONDS = 8;
  const ageText = seconds => {
    const value = Math.max(0, Number(seconds) || 0);
    if (value < 45) return 'just now';
    const minutes = Math.round(value / 60);
    return minutes < 60 ? `${minutes} min ago` : `${Math.floor(minutes / 60)} h ago`;
  };
  const colourFor = category => (category === 'Word choice' ? 'k1' : 'k2');
  const correctionRows = snapshot => {
    const corrections = Array.isArray(snapshot?.corrections) ? snapshot.corrections : [];
    const rows = corrections.map((entry, index) => ({
      id: entry.id,
      said: entry.said,
      better: entry.better,
      times: entry.times > 1 ? entry.times : 0,
      why: entry.why,
      when: ageText(entry.ageSeconds),
      colour: colourFor(entry.category),
      fresh: index === 0 && Number(entry.ageSeconds) < NEW_FOR_SECONDS,
      filler: false
    }));
    const fillers = snapshot?.fillers;
    if (fillers && fillers.count > 0) {
      rows.push({
        id: null,
        said: (fillers.words || []).join(', ') || 'um',
        better: 'pause instead',
        times: fillers.count,
        why: `Filler words · ${fillers.perHundredWords} per 100 words`,
        when: 'this meeting',
        colour: 'k4',
        fresh: false,
        filler: true
      });
    }
    return rows;
  };

  let view = 'corrections';
  let correctionsSignature = null;
  const correctionRow = row => {
    const item = node('li', `cr ${row.colour}${row.fresh ? ' new' : ''}${row.filler ? ' filler' : ''}`);
    const words = node('div');
    words.append(node('span', 'said', row.said));
    if (row.times) words.append(node('span', 'times', `×${row.times}`));
    words.append(node('span', 'arrow', '→'), node('span', 'better', row.better));
    const meta = node('div', 'meta');
    meta.append(node('span', '', row.why));
    if (row.id != null) {
      const dismiss = node('a', 'dismiss', 'Not a mistake');
      dismiss.href = '#';
      dismiss.dataset.correctionId = String(row.id);
      dismiss.setAttribute('aria-label', `Not a mistake: ${row.said}`);
      meta.append(dismiss);
    }
    meta.append(node('span', 'when', row.when));
    item.setAttribute('aria-label', `${row.said}, better: ${row.better}${row.times ? `, ${row.times} times` : ''}`);
    item.append(words, meta);
    return item;
  };

  const renderCorrections = snapshot => {
    const rows = correctionRows(snapshot);
    const count = rows.filter(row => !row.filler).length;
    const badge = el('ws-tab-count');
    badge.hidden = count === 0;
    badge.textContent = count ? String(count) : '';
    const signature = rows.map(row => [row.id, row.said, row.better, row.times, row.why, row.when, row.fresh].join(SEP)).join(`${SEP}${SEP}`);
    if (signature === correctionsSignature) return;
    correctionsSignature = signature;
    const list = el('ws-fixes');
    const focused = list.contains(document.activeElement) ? document.activeElement.dataset?.correctionId : undefined;
    list.replaceChildren(...(rows.length ? rows.map(correctionRow) : [node('li', 'empty', 'Corrections show up here as you speak. Only you can see them.')]));
    if (focused !== undefined) [...list.querySelectorAll?.('[data-correction-id]') || []].find(link => link.dataset.correctionId === focused)?.focus({ preventScroll: true });
  };

  const setView = next => {
    view = next === 'transcript' ? 'transcript' : 'corrections';
    if (currentSnapshot) render(currentSnapshot);
  };

  const renderView = snapshot => {
    const meeting = !!snapshot.meeting;
    const showList = meeting && view === 'corrections';
    el('ws-tabs').hidden = !meeting;
    el('ws-fixes').hidden = !showList;
    el('ws-pad').hidden = showList;
    el('ws-key').hidden = showList || keyRules === 0;
    for (const [id, name] of [['ws-tab-corrections', 'corrections'], ['ws-tab-transcript', 'transcript']]) {
      const tab = el(id);
      const selected = view === name;
      tab.setAttribute('aria-selected', String(selected));
      tab.tabIndex = selected ? 0 : -1;
    }
    if (meeting) renderCorrections(snapshot);
  };

  window.OfficeKitCoachWorkspace = Object.freeze({ layoutInlineFixes, ruleKey, correctionRows, ageText });

  const render = snapshot => {
    const now = Date.now();
    const transcript = snapshot.parts.map(part => part.text).join('');
    if (transcript !== lastTranscript) lastGrowth = now;
    lastTranscript = transcript;
    currentSnapshot = snapshot;
    el('ws-state').textContent = snapshot.meeting && snapshot.state !== 'checking'
      ? (snapshot.state === 'unavailable' ? 'Coaching this meeting · pace and pitch only' : 'Coaching this meeting')
      : stateText[snapshot.state] || stateText.listening;
    const note = appleNotes[snapshot.appleStatus];
    el('ws-warning').hidden = !note || !snapshot.checksAvailable;
    el('ws-warning-text').textContent = note || '';
    el('ws-apple-link').hidden = snapshot.appleStatus !== 'off';
    el('ws-clear').hidden = snapshot.wordCount === 0;
    // A meeting is never auto-cleared: its corrections are saved with the meeting's coaching when it ends.
    el('ws-note').textContent = snapshot.meeting
      ? 'Hidden from screen sharing · saved privately with this meeting'
      : el('ws-auto-clear').value === '0'
        ? 'Stays on this Mac · cleared when you press Clear or close'
        : 'Stays on this Mac · cleared by Clear, selected timer or close';
    const pace = el('ws-pace');
    pace.hidden = snapshot.paceWpm == null;
    pace.textContent = snapshot.paceWpm == null ? '' : `Pace ${snapshot.paceWpm} WPM`;
    el('ws-bars').classList.toggle('speaking', now - lastGrowth < SPEAKING_MS && snapshot.wordCount > 0);
    renderTranscript(snapshot, transcript);
    renderView(snapshot);
    const copy = el('ws-copy');
    // The copied text is the corrected text; the label stays short.
    copy.textContent = 'Copy';
    copy.title = snapshot.checksAvailable ? 'Copy the corrected text' : 'Copy the text';
    copy.disabled = snapshot.wordCount === 0;
    if (!copyTimer) {
      // Never claim "0 mistakes" when nothing was checked: no count unless checks ran and found something.
      const count = snapshot.meeting ? (snapshot.corrections || []).length : snapshot.fixes.length;
      const noun = snapshot.meeting ? ['correction', 'corrections'] : ['improvement', 'improvements'];
      el('ws-summary').textContent = snapshot.checksAvailable && count ? `${count} ${count === 1 ? noun[0] : noun[1]}` : '';
    }
    syncAutoClear(snapshot);
  };

  // Auto-clear starts at 2 minutes (approved 2026-12-05). A choice someone already saved is kept; only a missing value uses the default.
  const AUTO_CLEAR_DEFAULT = '2';
  const savedAutoClearMinutes = () => {
    try {
      const value = window.localStorage.getItem(AUTO_CLEAR_KEY);
      return ['0', '2', '5', '10'].includes(value) ? value : AUTO_CLEAR_DEFAULT;
    } catch { return AUTO_CLEAR_DEFAULT; }
  };
  el('ws-auto-clear').value = savedAutoClearMinutes();

  const cancelAutoClear = () => {
    if (autoClearTimer) clearTimeout(autoClearTimer);
    autoClearTimer = 0;
    autoClearDeadline = 0;
  };

  const clearWorkspace = async () => {
    const epoch = ++snapshotEpoch;
    try {
      const snapshot = await invoke('coach_workspace_clear');
      if (epoch === snapshotEpoch) render(snapshot);
    } catch { if (epoch === snapshotEpoch) await refresh(); }
  };

  function syncAutoClear(snapshot) {
    const duration = Number(el('ws-auto-clear').value) * 60_000;
    if (!duration || !snapshot.wordCount || snapshot.meeting) { cancelAutoClear(); return; }
    const deadline = lastGrowth + duration;
    if (deadline === autoClearDeadline) return;
    cancelAutoClear();
    autoClearDeadline = deadline;
    autoClearTimer = setTimeout(async () => {
      autoClearTimer = 0;
      autoClearDeadline = 0;
      await clearWorkspace();
    }, Math.max(0, deadline - Date.now()));
  }

  const refresh = async () => {
    const epoch = snapshotEpoch;
    try {
      const snapshot = await invoke('coach_workspace_snapshot');
      if (epoch === snapshotEpoch) render(snapshot);
    } catch { /* the panel is closing */ }
  };

  const dismissFix = async fixId => {
    const epoch = ++snapshotEpoch;
    try {
      const snapshot = await invoke('coach_workspace_dismiss', { fixId });
      if (epoch === snapshotEpoch) render(snapshot);
    } catch { if (epoch === snapshotEpoch) await refresh(); }
  };

  const say = message => {
    el('ws-summary').textContent = message;
    clearTimeout(copyTimer);
    copyTimer = setTimeout(() => { copyTimer = 0; void refresh(); }, 2000);
  };

  el('ws-copy').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(await invoke('coach_workspace_corrected_text'));
      say('Copied');
    } catch { say('Copy failed'); }
  });

  el('ws-clear').addEventListener('click', () => { void clearWorkspace(); });
  // Clear and Auto-clear live in the ⋯ menu (approved 2026-12-05), so the footer keeps two buttons.
  const setMoreMenu = open => {
    el('ws-menu').hidden = !open;
    el('ws-more').setAttribute('aria-expanded', String(open));
  };
  el('ws-more').addEventListener('click', () => setMoreMenu(el('ws-menu').hidden));
  document.addEventListener('click', event => {
    if (!event.target.closest('#ws-more, #ws-menu')) setMoreMenu(false);
    if (openFixId != null && !event.target.closest('#ws-pop, .fx')) closePopover(false);
  });
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    if (openFixId != null) closePopover(true);
    else if (!el('ws-menu').hidden) setMoreMenu(false);
  });

  el('ws-box').addEventListener('scroll', () => {
    const box = el('ws-box');
    following = box.scrollHeight - box.scrollTop - box.clientHeight < FOLLOW_SLACK_PX;
    if (openFixId != null) placePopover();
  });
  el('ws-key').addEventListener('scroll', syncKeyFade);
  el('ws-tab-corrections').addEventListener('click', () => setView('corrections'));
  el('ws-tab-transcript').addEventListener('click', () => setView('transcript'));
  el('ws-tabs').addEventListener('keydown', event => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    setView(view === 'corrections' ? 'transcript' : 'corrections');
    el(view === 'corrections' ? 'ws-tab-corrections' : 'ws-tab-transcript').focus();
  });
  // "Not a mistake" on a row drops it here, from the saved list and from the pad, and shows that pattern less.
  el('ws-fixes').addEventListener('click', event => {
    const link = event.target.closest('.dismiss');
    if (!link) return;
    event.preventDefault();
    const id = Number(link.dataset.correctionId);
    el('ws-fixes').focus();
    if (Number.isFinite(id)) void dismissFix(id);
  });
  el('ws-pop-dismiss').addEventListener('click', event => {
    event.preventDefault();
    const fixId = openFixId;
    closePopover(false);
    el('ws-box').focus();
    if (fixId != null) void dismissFix(fixId);
  });

  el('ws-auto-clear').addEventListener('change', event => {
    try { window.localStorage.setItem(AUTO_CLEAR_KEY, event.currentTarget.value); } catch { /* The choice still applies until the workspace closes. */ }
    autoClearDeadline = 0;
    if (currentSnapshot) syncAutoClear(currentSnapshot);
  });

  el('ws-apple-link').addEventListener('click', async event => {
    event.preventDefault();
    try { await invoke('coach_workspace_open_apple_intelligence'); } catch { say('System Settings did not open'); }
  });

  el('ws-done').addEventListener('click', async () => {
    try { await invoke('coach_workspace_done'); } catch { /* already closed */ }
  });

  void refresh();
  setInterval(refresh, POLL_MS);
})();
