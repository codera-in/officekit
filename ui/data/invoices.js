// Invoices' pure half (Phase D6b): the launcher preset each Invoices entry opens with (read from 1.0.190's own slice
// destinations, OfficeKitInvoiceCode.destinations) and the deps 1.0.190's workbench is created with, as its open() built
// them: the local API through the page's fetch, the shell's invoke (refused outside the desktop app with 1.0.190's
// message), Download through the app's save, localStorage, timers and object URLs. No DOM, no network of its own;
// invoice records pass through and are never kept or logged here.
(function (window) {
  'use strict';
  function presetFor(id, destinations) {
    const preset = destinations && Object.hasOwn(destinations, id) && destinations[id].preset;
    return preset ? JSON.parse(JSON.stringify(preset)) : null;
  }
  // "Create a packing slip" for the packing slip tool; the start card says what the person came for.
  function startTitle(id, destinations) {
    const kind = (presetFor(id, destinations) || {}).newKind, name = kind === 'proforma' ? 'proforma invoice' : String(kind || '').replaceAll('_', ' ');
    return name ? `Create ${/^[aeiou]/.test(name) ? 'an' : 'a'} ${name}` : 'Start invoicing';
  }
  function deps(o = {}) {
    const invoke = o.invoke;
    return {
      document: o.document,
      fetch: (...args) => o.fetch(...args),
      apiUrl: path => o.apiUrl(path),
      invoke: async (command, args) => {
        if (typeof invoke !== 'function') throw new Error('Folder access requires the OfficeKit desktop app.');
        return invoke(command, args);
      },
      download: (blob, name) => o.save(blob, name),
      uuid: () => (o.uuid ? o.uuid() : globalThis.crypto.randomUUID()),
      storage: o.storage,
      now: () => (o.today ? o.today() : new Date().toLocaleDateString('en-CA')),
      clock: () => Date.now(),
      objectUrl: blob => URL.createObjectURL(blob),
      revokeUrl: url => URL.revokeObjectURL(url),
      openEmail: url => o.openEmail(url),
      setTimer: (callback, delay) => setTimeout(callback, delay),
      clearTimer: id => clearTimeout(id),
      goToTools: () => o.goToTools(),
    };
  }
  window.OfficeKitInvoiceData = Object.freeze({ presetFor, startTitle, deps });
})(window);
