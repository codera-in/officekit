// Follows the native licence state the way the old window did (legacy/index.html, officekitInitLicenseLock):
// 'checking' while the first read runs, the shell's license-state-changed event, a re-read every 60 s while the
// window is visible and on focus. No native shell, or an unreadable first read, means no gate ('none'): the
// sidecar and the native commands still enforce the licence.
(() => {
  const STATES = ['none', 'checking', 'active', 'expired', 'revoked', 'removed', 'locked'];
  function follow({ invoke, listen, apply }) {
    let state = typeof invoke === 'function' ? 'checking' : 'none';
    apply(state);
    if (typeof invoke !== 'function') return;
    const set = next => { if (next !== state) { state = next; apply(state); } };
    let reading = null;
    const read = () => reading || (reading = (async () => {
      let next = null;
      try { next = await invoke('license_state'); } catch (_) { /* unreadable: keep what was known */ }
      if (STATES.includes(next)) set(next);
      else if (state === 'checking') set('none');
    })().finally(() => { reading = null; }));
    if (typeof listen === 'function') {
      Promise.resolve().then(() => listen('license-state-changed', event => {
        if (STATES.includes(event && event.payload)) set(event.payload); else read();
      })).catch(() => { /* an older shell has no such event: the poll still applies */ });
    }
    read();
    window.setInterval(() => { if (document.visibilityState === 'visible') read(); }, 60_000);
    window.addEventListener('focus', () => read());
  }
  window.OfficeKitLicence = { follow };
})();
