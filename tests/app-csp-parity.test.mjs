import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';

// The content security policy the desktop app ships, and the pages it ships under it (the old page's tests were
// legacy/tests/ui-csp.mjs and index-inline-scripts.mjs). The old window carried three inline scripts and the policy
// listed their hashes; the redesigned window and its side windows carry none, so the policy is `script-src 'self'`
// and these tests hold both halves: the policy as committed, and that no shipped page needs more than it allows.
// dist-ui/ is what Tauri packages (tauri.conf.json frontendDist); `npm test` rebuilds it first.
const ROOT = new URL('..', import.meta.url).pathname;
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const config = JSON.parse(read('src-tauri/tauri.conf.json'));
const csp = config.app?.security?.csp;

// Every page the app opens in a webview: the window, Quick controls, and the side windows beside the bundle.
const PAGES = ['index.html', 'quick-controls.html', ...fs.readdirSync(path.join(ROOT, 'dist-ui/assets')).filter(name => name.endsWith('.html')).sort().map(name => `assets/${name}`)];
const page = name => read(path.join('dist-ui', name));
const scripts = html => [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)].map(([, attrs, body]) => ({ src: /\bsrc="([^"]*)"/.exec(attrs)?.[1] ?? null, body }));
const links = html => [...html.matchAll(/<link\b[^>]*\bhref="([^"]*)"/gi)].map(match => match[1]);
const local = (name, ref) => path.join(ROOT, 'dist-ui', path.dirname(name), ref.replace(/[?#].*$/, ''));

test('the desktop CSP takes scripts from the app alone, connects to this Mac alone and embeds nothing', () => {
  assert.ok(csp && typeof csp === 'object', 'the production CSP is on');
  assert.equal(csp['default-src'], "'self' customprotocol: asset:");
  assert.equal(csp['script-src'], "'self'", 'no inline script is allowed by hash, nonce or unsafe-inline');
  assert.deepEqual(csp['connect-src'].split(' '), ['ipc:', 'http://ipc.localhost', 'http://127.0.0.1:*']);
  assert.equal(csp['object-src'], "'none'");
  assert.equal(csp['frame-src'], "'self' blob:", 'an invoice PDF preview may frame bytes made on this Mac only');
  assert.equal(csp['base-uri'], "'self'");
  for (const [directive, value] of Object.entries(csp)) {
    assert.doesNotMatch(value, /https?:\/\/(?!127\.0\.0\.1:\*|ipc\.localhost|asset\.localhost)/, `${directive} names no remote origin`);
    assert.doesNotMatch(value, /unsafe-eval|\*(?!$)\s|^\*$/, `${directive} allows no eval and no wildcard origin`);
    if (directive !== 'style-src') assert.doesNotMatch(value, /unsafe-inline/, directive);
  }
  assert.equal(config.build.frontendDist, '../dist-ui');
});

test('the pages under test are the pages that ship', () => {
  assert.deepEqual(PAGES, ['index.html', 'quick-controls.html', 'assets/coach-workspace.html', 'assets/ergonomics-companion.html', 'assets/meeting-result.html', 'assets/officekit-intro.html']);
  // The window and Quick controls are packaged byte for byte from the files the other tests read.
  for (const name of ['index.html', 'quick-controls.html']) assert.equal(page(name), read(name), `dist-ui/${name} is ${name}`);
  for (const name of ['coach-workspace.html', 'ergonomics-companion.html', 'meeting-result.html']) assert.equal(page(`assets/${name}`), read(`assets/${name}`), name);
  assert.equal(page('assets/officekit-intro.html'), read('ui/intro/intro.html'));
});

test('no shipped page has an inline script, an inline handler or a javascript: address, so script-src self is enough', () => {
  for (const name of PAGES) {
    const html = page(name), found = scripts(html);
    assert.ok(found.length >= 1, `${name} loads its script`);
    for (const { src, body } of found) {
      assert.ok(src, `${name}: every script is a file`);
      assert.equal(body.trim(), '', `${name}: a script that names a file has no body`);
    }
    assert.doesNotMatch(html, /<[a-zA-Z][^<>]*\son[a-z]+\s*=/i, `${name}: actions are wired by listeners, never on* attributes`);
    assert.doesNotMatch(html, /(?:href|src|action)\s*=\s*["']?\s*javascript:/i, name);
    assert.doesNotMatch(html, /<(?:object|embed|base)\b/i, name);
    // The one frame is the first-open film, an empty frame the app points at its own packaged page (frame-src 'self').
    const frames = html.match(/<iframe\b[^>]*>/gi) || [];
    assert.deepEqual(frames, name === 'index.html' ? ['<iframe class="intro" id="intro" title="First open" hidden>'] : [], name);
  }
});

test('every script, stylesheet and image a shipped page names is a packaged local file, and every script parses', () => {
  let checked = 0;
  for (const name of PAGES) {
    const html = page(name);
    const refs = [...scripts(html).map(s => s.src), ...links(html), ...[...html.matchAll(/<(?:img|source|audio|video)\b[^>]*\bsrc="([^"]*)"/gi)].map(m => m[1])];
    for (const ref of refs) {
      assert.doesNotMatch(ref, /^(?:[a-z][a-z0-9+.-]*:)?\/\//i, `${name}: ${ref} is not remote`);
      assert.doesNotMatch(ref, /^(?:https?|data|blob):/i, `${name}: ${ref}`);
      const file = local(name, ref);
      assert.ok(file.startsWith(path.join(ROOT, 'dist-ui')), `${name}: ${ref} stays inside the package`);
      assert.ok(fs.existsSync(file) && fs.statSync(file).size > 0, `${name}: ${ref} is packaged`);
      checked++;
    }
    for (const { src } of scripts(html)) {
      assert.doesNotThrow(() => new vm.Script(fs.readFileSync(local(name, src), 'utf8'), { filename: src }), `${name}: ${src} is valid JavaScript, so one bad edit cannot leave the page dead`);
    }
  }
  assert.ok(checked >= 14, `${checked} references checked`);
});

test('no packaged stylesheet or script reaches for a remote font, style or script', () => {
  const assets = fs.readdirSync(path.join(ROOT, 'dist-ui/assets')).filter(name => /\.(css|js|html)$/.test(name));
  assert.ok(assets.length > 40);
  for (const name of assets) {
    const text = read(path.join('dist-ui/assets', name));
    assert.doesNotMatch(text, /@import\s+(?:url\()?["']?https?:/i, name);
    assert.doesNotMatch(text, /url\(\s*["']?(?:https?:)?\/\//i, name);
    assert.doesNotMatch(text, /fonts\.googleapis|fonts\.gstatic|cdn\.tailwindcss|cdnjs|unpkg\.com|jsdelivr/i, name);
  }
});

test('each font file in the package has its licence beside it', () => {
  const fonts = fs.readdirSync(path.join(ROOT, 'dist-ui/assets/fonts')).filter(name => name.endsWith('.woff2'));
  assert.ok(fonts.length >= 2);
  for (const font of fonts) {
    assert.ok(fs.statSync(path.join(ROOT, 'dist-ui/assets/fonts', font)).size > 1000, font);
    const licence = path.join(ROOT, 'dist-ui/assets/licenses', `${font.replace(/-latin-wght-normal\.woff2$/, '')}.txt`);
    assert.ok(fs.existsSync(licence) && fs.statSync(licence).size > 0, `${font} ships with ${path.basename(licence)}`);
  }
  assert.ok(fs.statSync(path.join(ROOT, 'dist-ui/assets/licenses/tailwindcss.txt')).size > 0);
  assert.match(read('dist-ui/assets/licenses/tinyasr.txt'), /Apache License/);
  assert.match(read('dist-ui/assets/licenses/silero-vad.txt'), /MIT License[\s\S]*Silero Team/);
});
