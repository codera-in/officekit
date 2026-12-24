// The events the native shell sends the main window, as the 1.0.190 page answered them (assets/officekit-workspace.js
// officekitBindQuickAccess, legacy/index.html, assets/officekit-global-desktop.js, assets/officekit-media.js). Each
// payload is checked here as it was there, then handed to one named handler; ui/wire/native.js says what each does in
// the new window. After every listener is in place the window tells the shell it answers Quit (quit_guard.rs).
(() => {
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const pid = x => Number.isInteger(x.pid);
  const osVersion = v => (typeof v === 'string' && /^\d{1,3}(?:\.\d{1,3}){0,2}$/.test(v) ? v : 'unknown');
  const message = (v, fallback) => (typeof v === 'string' && v.trim() ? v.slice(0, 200) : fallback);
  const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/heic', 'image/tiff', 'image/gif', 'image/webp'];

  // The menu-bar menu (workspace_native.rs), its drawers, Quick controls' "All settings", Desktops and the Storage notice.
  const QUICK = {
    transcribe: h => h.transcribe(),
    screenshot: h => h.capture(),
    'system-stats': h => h.view('start'),
    open: h => h.view('tools'),
    settings: h => h.settings('general'),
    quit: h => h.quit(),
    'drawer-quit': (h, x) => pid(x) && h.drawerQuit(x.pid),
    'drawer-quit-cancel': (h, x) => pid(x) && h.drawerQuitCancel(x.pid),
    'drawer-open': (h, x) => x.tool === 'storage' && h.tool('storage_analyzer'),
    'network-check': h => h.networkCheck(),
    'report-desktops': (h, x) => h.reportDesktops(osVersion(x.osVersion)),
  };
  const EVENTS = {
    'quick-access': (h, x) => typeof x.action === 'string' && own(QUICK, x.action) && QUICK[x.action](h, x),
    'quick-access-recording': (h, x) => h.recording(x.recording === true),
    'menu-stats-changed': (h, x) => h.menuStats(x),
    'menu-stats-tick': (h, x) => h.menuTick(x.power === true),
    'screenshot-requested': h => h.capture(),
    'capture-bar-edit': (h, x) => typeof x.image === 'string' && x.image && h.editImage({
      image: x.image,
      name: typeof x.name === 'string' && x.name.trim() ? x.name.slice(0, 255) : 'Screenshot.png',
      mime: IMAGE_TYPES.includes(x.mime) ? x.mime : 'image/png',
      tool: x.tool === 'crop' ? 'crop' : 'edit',
    }),
    'capture-bar-settings': h => h.settings('screenshots'),
    'launcher-open-tool': (h, x) => typeof x.toolId === 'string' && /^[a-z0-9_-]{1,128}$/i.test(x.toolId) && h.tool(x.toolId),
    'launcher-open-setting': (h, x) => typeof x.settingId === 'string' && /^[a-z0-9.-]{1,80}$/.test(x.settingId) && h.setting(x.settingId),
    'global-desktop-notice': (h, x) => h.notice(message(x.message, 'OfficeKit could not finish that.')),
    // A press on the meeting card goes back to the card that made it (assets/officekit-meeting-card.js act()).
    'meeting-result-action': (h, x) => typeof x.id === 'string' && x.id.length <= 128 && /^(open-(notes|transcript|coaching|recorder)|copy|retry|close|stop-recording|keep-recording)$/.test(x.action)
      && h.meeting({ id: x.id, action: x.action }),
    'release-feed-open': h => h.whatsNew(),
    'officekit-media-file-drop': (h, x) => typeof x.id === 'string' && x.id && h.mediaDrop(x),
    'officekit-media-file-drop-error': (h, x) => h.notice(message(x.message, 'The dropped files could not be authorized.')),
    'officekit-media-clipboard-hotkey': h => h.mediaClipboard(),
  };

  async function bind({ listen, emit }, handlers) {
    for (const [name, route] of Object.entries(EVENTS)) {
      try {
        await listen(name, event => {
          const payload = event && event.payload && typeof event.payload === 'object' ? event.payload : {};
          route(handlers, payload);
        });
      } catch (_) { /* an older shell without this event: the rest still work */ }
    }
    try { await emit('officekit-quit-guard-ready'); } catch (_) { /* the shell then quits at once, as before */ }
  }

  window.OfficeKitNative = { EVENTS: Object.keys(EVENTS), QUICK: Object.keys(QUICK), bind };
})();
