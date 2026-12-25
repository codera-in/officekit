(() => {
  const invoke = window.__TAURI__?.core?.invoke;
  const statusNode = document.getElementById('quick-control-status');
  const pauseLink = document.getElementById('quick-controls-pause-all');
  const pauseNote = document.getElementById('quick-pause-note');
  const recordLink = document.getElementById('quick-meeting-record');
  const settingsLink = document.getElementById('quick-controls-all-settings');
  const controls = [...document.querySelectorAll('.quick-control-row')];
  const switches = controls.filter(row => row.querySelector('input'));
  const names = {
    speechCoach: 'Speech Coach',
    listenIn: 'Listen In',
    speechToText: 'Speech to text',
    windowManager: 'Window Manager',
    clipboardHistory: 'Clipboard history',
    ergonomics: 'Ergonomics',
    meetingRecorder: 'Meeting Recorder',
    menuCpu: 'CPU in the menu bar',
    menuRam: 'RAM in the menu bar',
    menuStorage: 'Storage in the menu bar',
    menuNetwork: 'Network in the menu bar',
    menuGpu: 'GPU in the menu bar',
    menuTemperature: 'Temperature in the menu bar',
    menuBattery: 'Battery in the menu bar',
    menuBluetooth: 'Bluetooth in the menu bar',
    desktops: 'Desktops'
  };
  // The access a switch depends on. A switch whose access is missing says so instead of failing silently.
  const access = {
    windowManager: 'accessibility', clipboardHistory: 'accessibility',
    speechToText: 'microphone', speechCoach: 'microphone', listenIn: 'microphone', meetingRecorder: 'microphone'
  };
  const accessCommands = {
    accessibility: { label: 'App control', status: 'dictation_accessibility_permission', request: 'dictation_request_accessibility_permission' },
    microphone: { label: 'Microphone', status: 'dictation_microphone_permission', request: 'dictation_request_microphone_permission' }
  };
  const modifierSymbols = [['Option', '⌥'], ['Command', '⌘'], ['Control', '⌃'], ['Shift', '⇧']];
  let snapshot = null;
  let missing = {};
  // Why a switch did not turn on, by tool: said under its own name until it is tried again.
  let trouble = {};
  let busy = false;

  // The menu bar items show the faces they wear in the menu bar (ui/data/menubar.js draws both).
  for (const slot of document.querySelectorAll('[data-face]')) {
    const id = slot.dataset.face;
    slot.innerHTML = window.OfficeKitMenuBar?.icon(id) || '';
  }

  /** "Right Option" reads "Right ⌥", as in the menu bar. */
  function shortcutText(label) {
    if (typeof label !== 'string' || !label.trim()) return '';
    return modifierSymbols.reduce((text, [word, symbol]) => text.replace(word, symbol), label.trim()).slice(0, 40);
  }

  /** A reason short enough for the row. `setup` is the setting a second tap opens; null leaves the text to the line below. */
  function rowTrouble(text) {
    if (/speech model/i.test(text)) return { text: 'Add a model', setup: 'dictation.model' };
    if (/^Connect a microphone/.test(text)) return { text: 'No microphone' };
    return null;
  }

  function failed(key, error, fallback) {
    const text = errorText(error, fallback);
    trouble[key] = rowTrouble(text);
    statusNode.className = ''; statusNode.textContent = trouble[key] ? '' : text;
  }

  /** True when the tap goes to the missing part's setting instead of trying the switch again. */
  async function openedSetup(key) {
    const setup = trouble[key]?.setup;
    trouble = {};
    if (!setup) return false;
    try { await invoke('quick_controls_open_setting', { settingId: setup }); }
    catch (error) { statusNode.className = ''; statusNode.textContent = errorText(error, 'Settings could not be opened.'); }
    return true;
  }

  /**
   * The grey subtitle after a tool's name. It appears only when it says something the switch does not:
   * the shortcut, the practice mode, the current desktop, a recording in progress, or missing access.
   * It never just says "Enabled".
   */
  function subtitle(key, enabled, blocked) {
    if (trouble[key] && !enabled) return trouble[key].text;
    if (blocked) return `Needs ${accessCommands[access[key]].label}`;
    if (key.startsWith('menu')) return enabled ? 'In menu bar' : 'Off';
    if (key === 'meetingRecorder') return enabled ? 'Press to stop' : 'Call or in person';
    if (key === 'listenIn') return enabled ? 'Listening' : 'Solo practice';
    if (!enabled) return 'Off';
    if (key === 'speechCoach') return 'Tips';
    if (key === 'speechToText') return snapshot.speechToTextShortcut ? `Hold ${shortcutText(snapshot.speechToTextShortcut)}` : 'On';
    if (key === 'desktops') return snapshot.desktopsCurrent ? String(snapshot.desktopsCurrent) : 'On';
    return 'On';
  }

  async function refreshAccess() {
    const next = {};
    for (const [name, command] of Object.entries(accessCommands)) {
      try { next[name] = (await invoke(command.status))?.permission !== 'granted'; }
      catch (_) { next[name] = false; }
    }
    missing = next;
  }

  function pausedUntil() {
    const until = snapshot?.pausedUntil;
    return typeof until === 'number' && Number.isFinite(until) && until > Date.now() ? until : null;
  }

  function render() {
    if (!snapshot) return;
    for (const row of controls) {
      const key = row.dataset.tool;
      // A desktop Mac has no battery, so its switch is not offered.
      row.hidden = key === 'menuBattery' && snapshot.hasBattery === false;
      const enabled = Boolean(snapshot[key]);
      const input = row.querySelector('input');
      if (input) {
        input.checked = enabled;
        input.disabled = false;
      }
      row.dataset.enabled = String(enabled);
      const needs = access[key];
      const blocked = Boolean(needs && missing[needs] && !enabled);
      row.querySelector('[data-state]').textContent = subtitle(key, enabled, blocked);
      row.dataset.needsAccess = String(blocked || Boolean(trouble[key] && !enabled));
    }
    const recording = Boolean(snapshot.meetingRecorder);
    recordLink.setAttribute('aria-label', recording ? 'Stop the meeting recording' : 'Start a meeting recording');
    const until = pausedUntil();
    pauseLink.textContent = until ? 'Resume now' : 'Pause all for 1 hour';
    pauseNote.hidden = !until;
    pauseNote.textContent = until
      ? `Paused until ${new Date(until).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })} · back on by itself`
      : '';
    document.getElementById('quick-controls-hud-position').value = snapshot.hudPosition || 'top_center';
  }

  function errorText(error, fallback) {
    if (error === 'license_required') return 'Quick controls work once OfficeKit is activated.';
    return typeof error === 'string' ? error : (error?.message || fallback);
  }

  async function refresh() {
    if (!invoke) {
      statusNode.className = ''; statusNode.textContent = 'Quick controls require the OfficeKit desktop app.';
      return;
    }
    try {
      snapshot = await invoke('quick_controls_status');
      await refreshAccess();
      render();
    } catch (error) {
      statusNode.className = ''; statusNode.textContent = errorText(error, 'Tool states could not be loaded.');
    }
  }

  async function requestAccessFor(key) {
    const needs = access[key];
    if (needs && missing[needs]) {
      try { await invoke(accessCommands[needs].request); } catch (_) {}
      await refreshAccess();
    }
  }

  for (const row of switches) {
    const input = row.querySelector('input');
    input.addEventListener('change', async () => {
      const key = row.dataset.tool;
      input.disabled = true;
      if (input.checked && await openedSetup(key)) { input.checked = false; input.disabled = false; render(); return; }
      statusNode.className = 'sr-only'; statusNode.textContent = (input.checked ? 'Enabling ' : 'Disabling ') + names[key] + '…';
      try {
        if (input.checked) await requestAccessFor(key);
        snapshot = await invoke('quick_controls_set_tool', { tool: key, enabled: input.checked });
        render();
        statusNode.className = 'sr-only'; statusNode.textContent = key.startsWith('menu')
          ? names[key] + (input.checked ? ' is on.' : ' is off.')
          : key === 'listenIn' && input.checked
            ? 'Listen In is on. Speak naturally; coaching stays on this Mac.'
          : names[key] + (input.checked ? ' enabled.' : ' disabled.');
      } catch (error) {
        input.checked = !input.checked;
        input.disabled = false;
        failed(key, error, names[key] + ' could not be changed.');
        await refresh();
      }
    });
  }

  /** Runs one link action at a time; the link reads as unavailable while it runs. */
  async function runLink(link, action) {
    if (busy || !invoke) return;
    busy = true;
    link.setAttribute('aria-disabled', 'true');
    try { await action(); }
    finally {
      busy = false;
      link.removeAttribute('aria-disabled');
    }
  }

  // Meeting Recorder is a "Record" link, not a switch that starts recording when brushed.
  recordLink.addEventListener('click', event => {
    event.preventDefault();
    void runLink(recordLink, async () => {
      const start = !snapshot?.meetingRecorder;
      if (start && await openedSetup('meetingRecorder')) { render(); return; }
      statusNode.className = 'sr-only'; statusNode.textContent = start ? 'Starting the meeting recording…' : 'Stopping the meeting recording…';
      try {
        if (start) await requestAccessFor('meetingRecorder');
        snapshot = await invoke('quick_controls_set_tool', { tool: 'meetingRecorder', enabled: start });
        render();
        statusNode.className = 'sr-only'; statusNode.textContent = start ? 'Meeting recording has started on this Mac.' : 'Meeting recording stopped and saved.';
      } catch (error) {
        failed('meetingRecorder', error, 'Meeting Recorder could not be changed.');
        await refresh();
      }
    });
  });

  // "Pause all for 1 hour" replaces Disable all: everything goes off and comes back on by itself an hour later.
  pauseLink.addEventListener('click', event => {
    event.preventDefault();
    void runLink(pauseLink, async () => {
      const resume = Boolean(pausedUntil());
      statusNode.className = 'sr-only'; statusNode.textContent = resume ? 'Turning your tools back on…' : 'Pausing tools and safely finalizing active work…';
      try {
        snapshot = await invoke(resume ? 'quick_controls_resume_all' : 'quick_controls_pause_all');
        render();
        // While paused, the line under the title says until when; the status line stays free for errors.
        statusNode.className = 'sr-only'; statusNode.textContent = resume ? 'Your tools are back on.' : '';
      } catch (error) {
        statusNode.className = ''; statusNode.textContent = errorText(error, 'Some tools could not be changed. Check each state below.');
        await refresh();
      }
    });
  });

  // "Shortcuts" on a row opens Settings at that row, so the bindings are one click away (Window Manager, 2026-12-05).
  // The link sits beside the switch, so it never toggles the feature.
  document.querySelectorAll('[data-open-setting]').forEach(link => link.addEventListener('click', event => {
    event.preventDefault();
    event.stopPropagation();
    void runLink(link, async () => {
      try { await invoke('quick_controls_open_setting', { settingId: link.dataset.openSetting }); }
      catch (error) { statusNode.className = ''; statusNode.textContent = errorText(error, 'Settings could not be opened.'); }
    });
  }));

  // The update row (approved 2026-12-05): shown only when the latest release is newer than this build.
  // Its "What's new" opens the list in the main window; the row is hidden when the check fails.
  async function refreshUpdateRow() {
    const row = document.getElementById('quick-update-row');
    if (!row || !invoke || !window.OfficeKitReleaseFeed) return;
    try {
      const installed = await invoke('app_version');
      const feed = window.OfficeKitReleaseFeed.parseFeed(await invoke('release_feed_fetch'));
      const newer = feed ? window.OfficeKitReleaseFeed.newerThan(feed, installed) : [];
      row.hidden = newer.length === 0;
      if (newer.length) document.getElementById('quick-update-text').textContent = `OfficeKit ${newer[0].version} is available`;
    } catch {
      row.hidden = true;
    }
  }
  document.getElementById('quick-update-open')?.addEventListener('click', event => {
    event.preventDefault();
    void invoke('quick_controls_open_whats_new').catch(() => {});
  });
  void refreshUpdateRow();

  settingsLink.addEventListener('click', event => {
    event.preventDefault();
    void runLink(settingsLink, async () => {
      try { await invoke('quick_controls_open_settings'); }
      catch (error) { statusNode.className = ''; statusNode.textContent = errorText(error, 'Settings could not be opened.'); }
    });
  });

  // The app's own Quit: it asks first when something is unsaved or recording.
  const quitLink = document.getElementById('quick-controls-quit');
  quitLink.addEventListener('click', event => {
    event.preventDefault();
    void runLink(quitLink, async () => {
      try { await invoke('quick_controls_quit'); }
      catch (error) { statusNode.className = ''; statusNode.textContent = errorText(error, 'OfficeKit could not quit.'); }
    });
  });

  document.getElementById('quick-controls-hud-position').addEventListener('change', async event => {
    const select = event.currentTarget;
    select.disabled = true;
    try {
      snapshot = await invoke('quick_controls_set_hud_position', { placement: select.value });
      render();
      statusNode.className = 'sr-only'; statusNode.textContent = 'Speech Coach HUD position saved.';
    } catch (error) {
      statusNode.className = ''; statusNode.textContent = errorText(error, 'HUD position could not be saved.');
      await refresh();
    } finally {
      select.disabled = false;
    }
  });

  // The panel does not listen for app events (dictation text travels on them). It polls the bounded
  // status command while visible, and refreshes when shown. A poll is skipped while a change is in
  // flight, so a stale snapshot cannot overwrite a switch the user has just flipped.
  const POLL_MS = 2000;
  function changeInFlight() {
    return busy || switches.some(row => row.querySelector('input').disabled);
  }
  setInterval(() => {
    if (!document.hidden && !changeInFlight()) void refresh();
  }, POLL_MS);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) void refresh();
  });

  void refresh();
})();
