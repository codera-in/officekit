// Where the redesigned app's data comes from. The app always reads the real API and native state. The prototype's
// sample data (`fixture`) is only for the parity tests, which open the page in a browser with ?fixture=prototype;
// inside the Tauri app the query is ignored.
(function (window) {
  'use strict';
  const api = window.OfficeKitApi;
  const fixture = !api.isTauri() && new URLSearchParams(window.location.search).get('fixture') === 'prototype';

  // The native licence state (index.html officekitLicenseState) as the prototype draws it. `none` means the state
  // could not be read and nothing is gated; `checking` waits and never denies.
  const LIC = ['active', 'checking', 'expired', 'revoked', 'removed', 'locked', 'none'];
  function licenceView(state) {
    const lic = LIC.includes(state) ? state : 'locked';
    return { lic, unlocked: lic === 'active' || lic === 'none', pending: lic === 'checking' };
  }

  window.OfficeKitData = Object.freeze({ source: fixture ? 'fixture' : 'real', licenceView });
})(window);
