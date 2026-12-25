// Serves the built UI (dist-ui) to the Playwright UI tests.
// Replaces `python -m http.server`, whose listen queue holds only 5 connections: when a page loads its ~100
// scripts and styles at once it resets the rest (285 of 455 requests in a local burst; ConnectionResetError and
// BrokenPipeError in CI), so a random test failed with part of the page missing. On a cold macOS runner its
// first start could also take longer than the 60 s web-server wait; Node is already warm there.
// Usage: node scripts/ui-test-static-server.mjs <root> <port> [fixture-root]
// Under /fixture/ it serves the parity tests' fixture build (scripts/build-app-ui.mjs, fixture: true; default
// .build/ui-fixture) over <root>: its officekit-app.js has the sample data and the review harness the shipped one lacks.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json', '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
  '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.wasm': 'application/wasm',
};
// Matches the kernel's usual somaxconn; Python's server used 5.
const BACKLOG = 511;

export function resolveFile(root, requestUrl) {
  let pathname;
  try { pathname = decodeURIComponent(new URL(requestUrl, 'http://localhost').pathname); } catch { return null; }
  let file = path.join(root, pathname);
  if (file !== root && !file.startsWith(root + path.sep)) return null;
  try {
    if (fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
    return fs.statSync(file).isFile() ? file : null;
  } catch { return null; }
}

export function createServer(root, fixtureRoot = null) {
  const base = path.resolve(root), overlay = fixtureRoot && path.resolve(fixtureRoot);
  return http.createServer((request, response) => {
    if (request.method !== 'GET' && request.method !== 'HEAD') { response.writeHead(405, { allow: 'GET, HEAD' }); response.end(); return; }
    const fixture = overlay && /^\/fixture(\/|$)/.test(request.url) ? request.url.slice('/fixture'.length) || '/' : null;
    const file = fixture !== null ? resolveFile(overlay, fixture) || resolveFile(base, fixture) : resolveFile(base, request.url);
    if (!file) { response.writeHead(404); response.end(); return; }
    response.writeHead(200, { 'content-type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream', 'cache-control': 'no-store' });
    if (request.method === 'HEAD') { response.end(); return; }
    fs.createReadStream(file).on('error', () => response.destroy()).pipe(response);
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const [root = 'dist-ui', port = '19874', fixtureRoot = '.build/ui-fixture'] = process.argv.slice(2);
  createServer(root, fixtureRoot).listen({ port: Number(port), host: '127.0.0.1', backlog: BACKLOG }, () => {
    console.log(`UI test server on http://127.0.0.1:${port} serving ${root}`);
  });
}
