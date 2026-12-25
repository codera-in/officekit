// Follows the native licence state the way the old window did (legacy/index.html, officekitInitLicenseLock):
// 'checking' while the first read runs, the shell's license-state-changed event, a re-read every 60 s while the
// window is visible and on focus. No native shell, or an unreadable first read, means no gate ('none'): the
// sidecar and the native commands still enforce the licence.
(() => {
  const STATES = ['none', 'checking', 'active', 'expired', 'revoked', 'removed', 'locked'];
  // `stayed` runs when a read finds the licence still active (1.0.190 then re-read the licence record, so the overdue
  // strip appears in its last week). Returns { read } for a re-read after activation or deactivation.
  function follow({ invoke, listen, apply, stayed }) {
    let state = typeof invoke === 'function' ? 'checking' : 'none';
    apply(state);
    if (typeof invoke !== 'function') return { read: async () => state };
    const set = next => { if (next !== state) { state = next; apply(state); } };
    let reading = null;
    const read = () => reading || (reading = (async () => {
      let next = null;
      try { next = await invoke('license_state'); } catch (_) { /* unreadable: keep what was known */ }
      const kept = state === 'active' && next === 'active';
      if (STATES.includes(next)) set(next);
      else if (state === 'checking') set('none');
      if (kept && typeof stayed === 'function') stayed();
      return state;
    })().finally(() => { reading = null; }));
    if (typeof listen === 'function') {
      Promise.resolve().then(() => listen('license-state-changed', event => {
        if (STATES.includes(event && event.payload)) set(event.payload); else read();
      })).catch(() => { /* an older shell has no such event: the poll still applies */ });
    }
    read();
    window.setInterval(() => { if (document.visibilityState === 'visible') read(); }, 60_000);
    window.addEventListener('focus', () => read());
    return { read };
  }
  // A refusal for want of a licence is a state, not a fault (legacy/index.html, officekitInstallLicenseRequiredHandling):
  // a native command rejected with license_required, or the local API's 403 carrying that code, means the window is
  // behind the shell, so `read` runs at once. The response goes back to its caller untouched.
  const isRequired = error => error === 'license_required' || (typeof error === 'object' && error !== null
    && (error.message === 'license_required' || error.code === 'license_required' || !!(error.error && error.error.code === 'license_required')));
  function watchRefusals(read) {
    window.addEventListener('unhandledrejection', event => {
      if (!isRequired(event.reason)) return;
      event.preventDefault();
      read();
    });
    const plainFetch = window.fetch.bind(window);
    window.fetch = async function (...args) {
      const response = await plainFetch(...args);
      if (response.status === 403) {
        response.clone().json().then(body => { if (body && body.error && body.error.code === 'license_required') read(); }).catch(() => {});
      }
      return response;
    };
  }
  window.OfficeKitLicence = { follow, isRequired, watchRefusals };
})();
