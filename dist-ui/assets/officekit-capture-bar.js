// Capture bar settings, shown as a card in Settings › Screenshots; its Trim copied text switch renders in Settings ›
// Clipboard & snippets (#clipboard-trim-row). Only the master switch shows until the bar is on. Every switch and select saves as soon as it changes
// through the native settings commands; the settings that come back are what the section shows. On a failed
// save the control goes back to the last saved value and the error appears under the section. Nothing is logged.
(function (global) {
  'use strict';

  const ROOT_ID = 'screenshot-capture-bar-settings';
  const STATUS_ID = 'screenshot-capture-bar-status';
  const TRIM_SLOT_ID = 'clipboard-trim-row';
  const FOLDER_FALLBACK = 'your screenshot folder';
  const SAVE_FALLBACK = 'That change could not be saved. Nothing was changed.';

  const CONVERT_FORMATS = [['jpeg', 'JPEG'], ['webp', 'WebP'], ['avif', 'AVIF'], ['heic', 'HEIC']];
  // Seconds a ready preview stays open (approved 2026-12-05): 3, 6 and 10 seconds were too short to read.
  const CLOSE_OPTIONS = [[30, '30 seconds'], [60, '1 minute'], [120, '2 minutes'], [300, '5 minutes'], [0, 'Never — until dismissed']];
  const KEEP_OPTIONS = [[7, '7 days'], [1, '1 day'], [30, '30 days']];
  const CORNERS = [['top-left', '↖', 'Top left'], ['top-right', '↗', 'Top right'], ['bottom-left', '↙', 'Bottom left'], ['bottom-right', '↘', 'Bottom right']];
  // Mask PII styles (approved mock 2026-12-10). The values are the native MaskStyle names.
  const MASK_STYLES = [['partial', 'Partial (p•••@acme.com)'], ['box', 'Black box'], ['pixelate', 'Pixelate'], ['blur', 'Blur']];
  // A settings object from a build before Mask PII has no privacy block; these are the native defaults.
  const PRIVACY_DEFAULTS = { maskStyle: 'partial', maskFaces: true, maskBarcodes: true, maskNew: false };
  const privacyOf = settings => ({ ...PRIVACY_DEFAULTS, ...(settings?.privacy || {}) });

  // The capture shortcut is chosen in the Screenshot screen's "Screenshot shortcut" select; its label names the key.
  function shortcutHelp() {
    const option = byId('screenshot-shortcut')?.selectedOptions?.[0];
    const label = option && option.value !== '0' ? option.textContent.trim() : '';
    return label ? `${label} opens the preview instead of the main window` : 'Your capture shortcut opens the preview instead of the main window';
  }

  // Each switch's value and the partial update that changes it. Only the changed field is sent.
  const SWITCHES = {
    enabled: { label: 'Show the capture bar', help: 'A floating preview in the corner after each screenshot', read: s => s.enabled, write: v => ({ enabled: v }) },
    shortcut: { label: 'OfficeKit capture shortcut', help: shortcutHelp, read: s => s.sources.shortcut, write: v => ({ sources: { shortcut: v } }) },
    folder: { label: 'macOS screenshots (⌘⇧3 / 4 / 5)', help: '', read: s => s.sources.folder, write: v => ({ sources: { folder: v } }) },
    clipboard: { label: 'Images copied to the clipboard', help: 'Compresses and puts the smaller image back on the clipboard', read: s => s.sources.clipboard, write: v => ({ sources: { clipboard: v } }) },
    trimCopiedText: { label: 'Trim copied text', help: 'Removes spaces, tabs and blank lines from the start and end of text you copy. Spaces inside the text are kept.', read: s => s.trimCopiedText, write: v => ({ trimCopiedText: v }) },
    maskFaces: { label: 'Also mask faces', help: 'Found with Apple Vision on this Mac', read: s => privacyOf(s).maskFaces, write: v => ({ privacy: { maskFaces: v } }) },
    maskBarcodes: { label: 'Also mask QR codes and barcodes', help: 'They often hold links, names or account numbers', read: s => privacyOf(s).maskBarcodes, write: v => ({ privacy: { maskBarcodes: v } }) },
    maskNew: { label: 'Mask every new screenshot', help: 'Runs before auto-compress. Restore original still undoes it', read: s => privacyOf(s).maskNew, write: v => ({ privacy: { maskNew: v } }) },
  };
  const SWITCH_KEYS = Object.keys(SWITCHES);

  const state = { settings: null, folder: FOLDER_FALLBACK, pipelines: [], seq: 0, reveal: false };

  // Rows come from the shared settings-row builder (assets/officekit-settings-row.js, loaded first).
  const ui = () => global.OfficeKitSettingsRow;
  const invoke = () => global.__TAURI__?.core?.invoke;
  const byId = id => document.getElementById(id);
  const section = () => byId(ROOT_ID);
  const visible = () => !byId('tab-settings')?.classList.contains('hidden');
  const errorText = error => (typeof error === 'string' ? error : (error?.message || SAVE_FALLBACK));

  // The auto-compress select holds one value per action: compress, convert:<format>, pipeline:<id> or off.
  function autoValue(action) {
    if (action?.kind === 'convert') return `convert:${action.format}`;
    if (action?.kind === 'pipeline') return `pipeline:${action.pipelineId}`;
    return action?.kind || 'compress';
  }

  function autoFromValue(value) {
    if (value.startsWith('convert:')) return { kind: 'convert', format: value.slice('convert:'.length) };
    if (value.startsWith('pipeline:')) return { kind: 'pipeline', pipelineId: value.slice('pipeline:'.length) };
    return { kind: value };
  }

  function autoOptions(action) {
    const options = [
      ['compress', 'Compress, keep format'],
      ...CONVERT_FORMATS.map(([format, name]) => [`convert:${format}`, `Compress and convert to ${name}`]),
      ...state.pipelines.map(pipeline => [`pipeline:${pipeline.id}`, `Run pipeline: ${pipeline.name}`]),
      ['off', 'Off — just show the preview'],
    ];
    const value = autoValue(action);
    const listed = options.some(([option]) => option === value);
    // A saved pipeline that is not in the list (its request failed, or it was deleted) still shows as the saved choice.
    if (value.startsWith('pipeline:') && !listed) options.splice(options.length - 1, 0, [value, 'Run pipeline: saved pipeline']);
    // A convert choice saved before a format was dropped from the list still shows as the saved choice.
    if (value.startsWith('convert:') && !listed) options.splice(options.length - 1, 0, [value, `Compress and convert to ${value.slice('convert:'.length).toUpperCase()}`]);
    return options;
  }

  // A switch row whose copy is the <label for> of the toggle, with the help read through aria-describedby. Not the
  // builder's switchRow: that wraps copy and toggle in one .ok-gs-tool label, which this card has never used.
  function switchRow(key) {
    const spec = SWITCHES[key];
    const help = typeof spec.help === 'function' ? spec.help() : spec.help;
    const toggle = `<input${ui().attrs({ id: `cb-${key}`, class: 'toggle', type: 'checkbox', 'data-cb-switch': key, 'aria-label': spec.label, 'aria-describedby': `cb-${key}-help` })}>`;
    return ui().row({
      rowAttrs: { 'data-cb-row': key },
      copy: ui().copy({ tag: 'label', htmlFor: `cb-${key}`, label: spec.label, note: help, noteId: `cb-${key}-help` }),
      controls: toggle,
    });
  }

  // The copy is a <span> and the select is named by aria-label (the builder's selectRow uses a <label for>).
  function selectRow(key, label, help, options) {
    return ui().row({
      rowAttrs: { 'data-cb-row': key },
      copy: ui().copy({ label, note: help, noteId: `cb-${key}-help` }),
      controls: ui().select({ options, className: 'select select-sm', attrs: { id: `cb-${key}`, 'data-cb-select': key, 'aria-label': label, 'aria-describedby': `cb-${key}-help` } }),
    });
  }

  // The corner buttons are plain buttons in .ok-segmented (styled by .ok-capture-bar .ok-segmented button), not the
  // builder's .ok-segment buttons, so the group is built here from escaped attributes.
  function cornerRow() {
    const buttons = CORNERS.map(([value, arrow, name]) => `<button${ui().attrs({ type: 'button', 'data-cb-corner': value, 'aria-label': name, 'aria-pressed': 'false' })}>${ui().escape(arrow)}</button>`).join('');
    return ui().row({
      rowAttrs: { 'data-cb-row': 'corner' },
      copy: ui().copy({ label: 'Corner', labelId: 'cb-corner-label' }),
      controls: `<div class="ok-segmented" role="group"${ui().attrs({ 'aria-labelledby': 'cb-corner-label' })}>${buttons}</div>`,
    });
  }

  function rowsMarkup() {
    return [
      switchRow('enabled'),
      '<div id="cb-details" class="ok-capture-bar__details grid gap-2" hidden>',
      ui().subHeading('Show it for'),
      switchRow('folder'),
      switchRow('shortcut'),
      switchRow('clipboard'),
      ui().subHeading('Behaviour'),
      selectRow('autoAction', 'Auto-compress', 'Runs as soon as the screenshot lands', autoOptions(null)),
      selectRow('closeAfterSeconds', 'Close the preview after', 'Hovering or right-clicking pauses it', CLOSE_OPTIONS.map(([value, text]) => [String(value), text])),
      selectRow('keepOriginalsDays', 'Keep originals', 'For Restore original. Stored privately in OfficeKit\'s app data', KEEP_OPTIONS.map(([value, text]) => [String(value), text])),
      cornerRow(),
      ui().subHeading('Privacy'),
      selectRow('maskStyle', 'Mask style', 'How Mask PII covers what it finds', MASK_STYLES),
      switchRow('maskFaces'),
      switchRow('maskBarcodes'),
      switchRow('maskNew'),
      '</div>',
    ].join('');
  }

  function applyUpdate(settings, update) {
    const next = JSON.parse(JSON.stringify(settings));
    for (const [field, value] of Object.entries(update)) {
      // sources and privacy are groups, so their fields merge; every other field is replaced whole.
      if (field === 'sources') next.sources = { ...next.sources, ...value };
      else if (field === 'privacy') next.privacy = { ...privacyOf(next), ...value };
      else next[field] = value;
    }
    return next;
  }

  function setStatus(text, error = false) {
    const slot = byId(STATUS_ID);
    if (!slot) return;
    if (!text) { global.officekitOutcome?.clear(slot); return; }
    if (global.officekitOutcome) global.officekitOutcome.show(slot, { state: error ? 'error' : 'info', text });
    else slot.textContent = text;
  }

  // Writes the saved settings into the controls that already exist, so focus stays where the user left it.
  function render() {
    const settings = state.settings;
    if (!settings) return;
    const on = settings.enabled === true;
    byId('cb-folder-help').textContent = `Watches ${state.folder} (from Screenshot.app › Options › Save to)`;
    byId('cb-shortcut-help').textContent = shortcutHelp();
    for (const key of SWITCH_KEYS) {
      const input = byId(`cb-${key}`);
      if (!input) continue;
      input.checked = SWITCHES[key].read(settings) === true;
      // Trim copied text is a clipboard setting (Settings › Clipboard & snippets); it works with the bar off.
      input.disabled = !on && key !== 'enabled' && key !== 'trimCopiedText';
    }
    const auto = byId('cb-autoAction');
    auto.innerHTML = autoOptions(settings.autoAction).map(([value, text]) => `<option value="${ui().escape(value)}">${ui().escape(text)}</option>`).join('');
    auto.value = autoValue(settings.autoAction);
    auto.disabled = !on;
    byId('cb-closeAfterSeconds').value = String(settings.closeAfterSeconds);
    byId('cb-closeAfterSeconds').disabled = !on;
    byId('cb-keepOriginalsDays').value = String(settings.keepOriginalsDays);
    byId('cb-keepOriginalsDays').disabled = !on;
    byId('cb-maskStyle').value = privacyOf(settings).maskStyle;
    byId('cb-maskStyle').disabled = !on;
    for (const button of section().querySelectorAll('[data-cb-corner]')) {
      button.setAttribute('aria-pressed', String(button.dataset.cbCorner === settings.corner));
      button.disabled = !on;
    }
    // Every row except the master switch is hidden while the bar is off, so the card stays one row long.
    byId('cb-details').hidden = !on;
  }

  // Shows the new value at once, saves it, then takes the saved settings back. A failed save restores the last saved values.
  async function change(update) {
    if (!state.settings || !invoke()) return;
    const previous = state.settings;
    const seq = ++state.seq;
    state.settings = applyUpdate(previous, update);
    render();
    setStatus('');
    try {
      const saved = await invoke()('capture_bar_settings_save', { update });
      if (seq === state.seq && saved) { state.settings = saved; render(); }
    } catch (error) {
      if (seq === state.seq) { state.settings = previous; render(); }
      setStatus(errorText(error), true);
    }
  }

  async function loadPipelines() {
    try {
      const list = await (await global.officekitDirectFetch('/api/media-pipelines')).json();
      if (!Array.isArray(list)) return [];
      return list
        .filter(pipeline => pipeline && pipeline.media === 'image' && typeof pipeline.id === 'string')
        .map(pipeline => ({ id: pipeline.id, name: String(pipeline.name || 'Untitled') }));
    } catch (_) {
      return [];
    }
  }

  function setVisible(on) {
    const root = section();
    if (root) root.hidden = !on;
    const trim = byId(TRIM_SLOT_ID);
    if (trim) trim.hidden = !on;
  }

  // No native app (browser preview) or a failed read: the section stays hidden.
  async function load() {
    const call = invoke();
    if (!call) { setVisible(false); return; }
    let settings;
    try { settings = await call('capture_bar_settings'); } catch (_) { setVisible(false); return; }
    if (!settings || typeof settings !== 'object') { setVisible(false); return; }
    let folder = FOLDER_FALLBACK;
    try {
      const info = await call('capture_bar_screenshot_folder');
      if (typeof info?.displayPath === 'string' && info.displayPath) folder = info.displayPath;
    } catch (_) { /* keep the fallback wording */ }
    state.pipelines = await loadPipelines();
    state.folder = folder;
    state.settings = settings;
    setStatus('');
    setVisible(true);
    render();
    if (state.reveal) { state.reveal = false; section().scrollIntoView({ block: 'start' }); }
  }

  // The capture bar's settings live in Settings (owner decision 2026-12-01). The editor link and the bar's own
  // Settings item open that tab; the card is scrolled into view now if it is shown, and again once it has loaded.
  function openSettings() {
    if (typeof global.officekitOpenSettings === 'function') {
      if (global.officekitOpenSettings('screenshots', '#screenshot-capture-bar-settings') === false) return;
    } else if (typeof global.switchTab !== 'function' || global.switchTab('settings') === false) return;
    state.reveal = true;
    const root = section();
    if (root && !root.hidden) root.scrollIntoView({ block: 'start' });
  }
  global.officekitOpenCaptureBarSettings = openSettings;

  // Turning the bar on with no source on also turns on macOS screenshots, so ⌘⇧4 shows the bar straight away
  // (owner decision 2026-12-01). The other sources stay as they are.
  function switchUpdate(key, checked) {
    const update = SWITCHES[key].write(checked);
    const sources = state.settings?.sources || {};
    if (key === 'enabled' && checked && !sources.shortcut && !sources.folder && !sources.clipboard) update.sources = { folder: true };
    return update;
  }

  function onChange(event) {
    const target = event.target;
    const switchKey = target.dataset?.cbSwitch;
    if (switchKey) { change(switchUpdate(switchKey, target.checked)); return; }
    if (target.dataset?.cbSelect === 'autoAction') change({ autoAction: autoFromValue(target.value) });
    else if (target.dataset?.cbSelect === 'closeAfterSeconds') change({ closeAfterSeconds: Number(target.value) });
    else if (target.dataset?.cbSelect === 'keepOriginalsDays') change({ keepOriginalsDays: Number(target.value) });
    else if (target.dataset?.cbSelect === 'maskStyle' && MASK_STYLES.some(([style]) => style === target.value)) change({ privacy: { maskStyle: target.value } });
  }

  function onClick(event) {
    const corner = event.target.closest?.('[data-cb-corner]');
    if (corner && !corner.disabled) change({ corner: corner.dataset.cbCorner });
  }

  function start() {
    const root = section();
    const rows = byId('screenshot-capture-bar-rows');
    if (!root || !rows) return;
    rows.innerHTML = rowsMarkup();
    root.addEventListener('change', onChange);
    root.addEventListener('click', onClick);
    // Trim copied text is stored with the capture bar but shown in Settings › Clipboard & snippets.
    const trim = byId(TRIM_SLOT_ID);
    if (trim) {
      trim.innerHTML = switchRow('trimCopiedText');
      trim.addEventListener('change', onChange);
    }
    byId('screenshot-shortcut')?.addEventListener('change', () => { if (byId('cb-shortcut-help')) byId('cb-shortcut-help').textContent = shortcutHelp(); });
    global.document.addEventListener('officekit:tab-shown', () => { if (visible()) load(); });
    if (visible()) load();
  }

  if (global.document.readyState === 'loading') global.document.addEventListener('DOMContentLoaded', start);
  else start();
})(window);
