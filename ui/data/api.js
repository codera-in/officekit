// The local-API client, moved unchanged from the old page (index.html officekitApiUrl / officekitInstallApiAuth).
// In the Tauri app every /api/ request goes to the loopback sidecar with the bearer token the shell hands out;
// it fails closed when the token or the address is not what the shell should return.
(function (window) {
  'use strict';
  // `tauri dev` serves the page over http://127.0.0.1, so the address alone misses it; Tauri's internals don't.
  const isTauri = () => window.location.protocol === 'tauri:' || window.location.hostname === 'tauri.localhost' || !!window.__TAURI_INTERNALS__;
  const url = path => `${isTauri() ? 'http://127.0.0.1:8000' : ''}${path}`;

  let tokenPromise = null;
  let originPromise = null;
  const plainFetch = window.fetch.bind(window);
  // WebKit now and then sends a just-chosen file with no bytes in it. The size of the files goes along, the local API
  // refuses a request that is shorter (425) before any tool reads it, and it is sent again: up to three times in all.
  const fileBytes = body => (window.FormData && body instanceof window.FormData ? [...body.values()].reduce((n, v) => n + (typeof v === 'string' ? 0 : v.size), 0) : 0);
  async function originalFetch(input, init) {
    const bytes = fileBytes(init.body);
    if (!bytes || !new URL(typeof input === 'string' ? input : input.url, window.location.href).pathname.startsWith('/api/')) return plainFetch(input, init);
    const headers = new Headers(init.headers);
    headers.set('X-OfficeKit-Upload-Bytes', String(bytes));
    for (let left = 2; ; left--) {
      const response = await plainFetch(input, { ...init, headers });
      if (response.status !== 425 || !left) return response;
    }
  }
  window.fetch = async function (input, init = {}) {
    const requestUrl = new URL(typeof input === 'string' ? input : input.url, window.location.href);
    if (!isTauri() || requestUrl.hostname !== '127.0.0.1' || !requestUrl.pathname.startsWith('/api/')) {
      return originalFetch(input, init);
    }
    // Read before anything is awaited: it belongs to the press that is happening now.
    const followed = window.OfficeKitHelper.follow();
    if (!window.__TAURI__ || !window.__TAURI__.core || typeof window.__TAURI__.core.invoke !== 'function') {
      throw new Error('OfficeKit could not establish its authenticated local API connection.');
    }
    if (!tokenPromise) {
      tokenPromise = window.__TAURI__.core.invoke('officekit_api_token').then(token => {
        if (typeof token !== 'string' || token.length < 32 || token.length > 128 || /\s/.test(token)) {
          throw new Error('OfficeKit returned an invalid local API credential.');
        }
        return token;
      }).catch(error => { tokenPromise = null; throw error; });
    }
    const token = await tokenPromise;
    if (!originPromise) {
      originPromise = window.__TAURI__.core.invoke('officekit_api_origin').then(origin => {
        const parsed = new URL(origin);
        if (parsed.protocol !== 'http:' || parsed.hostname !== '127.0.0.1' || parsed.pathname !== '/') {
          throw new Error('OfficeKit returned an invalid local API address.');
        }
        return parsed.origin;
      }).catch(error => { originPromise = null; throw error; });
    }
    const apiOrigin = await originPromise;
    const targetUrl = new URL(`${requestUrl.pathname}${requestUrl.search}`, apiOrigin);
    const headers = new Headers(input instanceof Request ? input.headers : undefined);
    for (const [name, value] of new Headers(init.headers)) headers.set(name, value);
    headers.set('Authorization', `Bearer ${token}`);
    const targetInput = input instanceof Request ? new Request(targetUrl.href, input) : targetUrl.href;
    return followed(originalFetch(targetInput, { ...init, headers }));
  };

  // JSON from the API with a bounded wait. An HTTP error rejects with the API's `detail` and the status.
  async function json(path, { timeoutMs = 15000, ...init } = {}) {
    const controller = new AbortController();
    let stop;
    const timeout = new Promise((_, reject) => {
      stop = window.OfficeKitHelper.limit(timeoutMs, () => { controller.abort(); reject(new Error('OfficeKit local API request timed out.')); });
    });
    try {
      const response = await Promise.race([window.fetch(url(path), { ...init, signal: controller.signal }), timeout]);
      const body = await response.json().catch(() => null);
      if (!response.ok) {
        const detail = body && (typeof body.detail === 'string' ? body.detail : body.detail && body.detail.code);
        const error = new Error(detail || `OfficeKit local API returned ${response.status}.`);
        error.status = response.status;
        throw error;
      }
      return body;
    } finally {
      stop();
    }
  }

  window.OfficeKitApi = Object.freeze({ url, json, isTauri });
})(window);
