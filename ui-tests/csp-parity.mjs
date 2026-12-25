// The packaged Content-Security-Policy, applied in the browser (ui-tests/csp-parity.spec.mjs).
// The Tauri shell sends the policy of src-tauri/tauri.conf.json with every page it serves. The UI test server sends none,
// so here every HTML answer of the test origin gets the same policy as a response header, read from that file.
import { readFile } from 'node:fs/promises';

const CONF = JSON.parse(await readFile(new URL('../src-tauri/tauri.conf.json', import.meta.url), 'utf8'));
export const PACKAGED = CONF.app.security.csp;
// The header Tauri writes for an object-form policy: `name value; name value`.
export const policy = (change = {}) => Object.entries({ ...PACKAGED, ...change }).filter(([, v]) => v !== null).map(([k, v]) => `${k} ${v}`).join('; ');

// Every page and frame of the test origin is answered with the policy; what the browser refuses is collected.
// Returns { violations, problems }: the `securitypolicyviolation` events of every frame, and page errors and console errors.
export async function underCsp(page, header = policy()) {
  const violations = [], problems = [], served = [];
  await page.exposeFunction('__okCspReport', line => { violations.push(line); });
  await page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', e => {
      window.__okCspReport(`${e.effectiveDirective || e.violatedDirective} refused ${e.blockedURI || 'inline'} (${(e.sourceFile || '').split('/').pop()}:${e.lineNumber || 0}) in ${location.pathname}`);
    });
  });
  page.on('pageerror', e => problems.push(`pageerror: ${e.message}`));
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) problems.push(`console: ${m.text()}`); });
  await page.route(url => /(\/|\.html)$/.test(url.pathname) && !url.pathname.startsWith('/api/'), async route => {
    const response = await route.fetch();
    served.push(new URL(route.request().url()).pathname);
    await route.fulfill({ response, headers: { ...response.headers(), 'content-security-policy': header } });
  });
  return { violations, problems, served };
}
