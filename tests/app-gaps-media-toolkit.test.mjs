import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { mediaCodeSource } from '../scripts/build-app-ui.mjs';

// The Media Toolkit behaviours of 1.0.190 that the redesigned window had lost and that were put back on 2026-12-25
// (ledger: docs/parity/test-migration/node-media-images-dictation.md › Gaps › Media, audio and meetings: preset zones,
// saved pipelines, the Windows drop target, "Latest outcome"). The page is ui/wire/media.js, one closure inside the
// bundle's start-up, so each function tested here is cut out of that file by name and run on the real rules (cut by the
// build from assets/officekit-media.js) and the real wording (ui/data/media.js). A function that is renamed or moved
// fails its cut by name.
const read = path => fs.readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const wire = read('ui/wire/media.js');
const cut = (pattern, what) => { const found = wire.match(pattern)?.[0]; assert.ok(found, `${what} is in ui/wire/media.js`); return found; };
const fn = name => cut(new RegExp(`\\n  (?:async )?function ${name}\\([^)]*\\)\\{[\\s\\S]*?\\n  \\}`), name);
const line = (start, what) => cut(new RegExp(`\\n  ${start.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[^\\n]*`), what);
const plain = x => JSON.parse(JSON.stringify(x));

const MC = vm.runInNewContext(`${mediaCodeSource(read('assets/officekit-media.js'))}\nOfficeKitMediaCode`, {});
const mediaWindow = {};
vm.runInNewContext(read('ui/data/media.js'), { window: mediaWindow });
const M = mediaWindow.OfficeKitMedia;

/* ── the window's drop target: Windows counts in physical pixels ── */
// The whole drop-target block (its helpers and syncDrop), on a page whose Prepare area is where the test says.
function dropTarget({ platform = 'MacIntel', userAgent = 'Mozilla/5.0 (Macintosh)', ratio = 2, box = { left: 10.5, top: 20, width: 800, height: 600 }, tab = 'Prepare', running = false, zones = [], view = { left: 0, top: 0, right: 4000, bottom: 4000 } } = {}) {
  const calls = [], R = { tab, running, dropOn: null }, screen = { devicePixelRatio: ratio };
  const block = cut(/\n  \/\* ── the window's drop target[\s\S]*?\n  function syncDrop\(\)\{[\s\S]*?\n  \}/, 'the drop target block');
  const rect = b => ({ ...b, right: b.left + b.width, bottom: b.top + b.height });
  const syncDrop = vm.runInNewContext(`(() => { ${block}\nreturn syncDrop; })()`, {
    R, Math, Promise, JSON,
    navigator: { platform, userAgent }, window: screen,
    nativeInvoke: () => async (command, args) => { calls.push([command, plain(args)]); },
    unlocked: () => true, here: () => true,
    $: selector => selector === '#scroll' ? { getBoundingClientRect: () => view } : { getBoundingClientRect: () => rect(box) },
    $$: () => zones.map(z => ({ dataset: { zoneId: z.id }, classList: { contains: () => z.on !== false }, getBoundingClientRect: () => rect(z.box) })),
  });
  return { syncDrop, calls, R, screen };
}

test('the drop target is sent in physical pixels on Windows and in points on macOS and Linux', () => {
  const mac = dropTarget();
  mac.syncDrop();
  assert.deepEqual(mac.calls, [['media_toolkit_drop_set_enabled', { enabled: true, x: 10.5, y: 20, width: 800, height: 600, targets: [] }]]);

  const windows = dropTarget({ platform: 'Win32', userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', ratio: 1.5 });
  windows.syncDrop();
  assert.deepEqual(windows.calls[0][1], { enabled: true, x: 15.75, y: 30, width: 1200, height: 900, targets: [] }, 'the rectangle times the pixel ratio');

  // WebView2 names Windows in the user agent even when the platform string is empty.
  const agentOnly = dropTarget({ platform: '', userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Edg/120', ratio: 2 });
  agentOnly.syncDrop();
  assert.deepEqual([agentOnly.calls[0][1].x, agentOnly.calls[0][1].width], [21, 1600]);

  const noRatio = dropTarget({ platform: 'Win32', ratio: 0 });
  noRatio.syncDrop();
  assert.equal(noRatio.calls[0][1].width, 800, 'a missing pixel ratio counts as 1');

  const linux = dropTarget({ platform: 'Linux x86_64', userAgent: 'Mozilla/5.0 (X11; Linux x86_64)', ratio: 2 });
  linux.syncDrop();
  assert.equal(linux.calls[0][1].width, 800);
});

test('the same drop target is not sent twice, a new pixel ratio sends it again, and a running job turns it off', () => {
  const page = dropTarget({ platform: 'Win32', ratio: 1 });
  page.syncDrop(); page.syncDrop();
  assert.equal(page.calls.length, 1);
  // The window moves to a display with another scale: the same CSS rectangle is other pixels.
  page.screen.devicePixelRatio = 2;
  page.syncDrop();
  assert.equal(page.calls.length, 2, 'what was sent for another scale is not taken for the current one');
  assert.deepEqual([page.calls[1][1].x, page.calls[1][1].width], [21, 1600]);
  const busy = dropTarget({ running: true });
  busy.R.dropOn = 'something';
  busy.syncDrop();
  assert.deepEqual(busy.calls, [['media_toolkit_drop_set_enabled', { enabled: false, x: null, y: null, width: null, height: null, targets: [] }]]);
});

/* ── "Latest outcome" on Automatic ── */
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const latestCard = R => vm.runInNewContext(`(() => { ${line('const latestHTML=', 'latestHTML')}\nreturn latestHTML(); })()`, { R, esc });

test('Latest outcome says that nothing ran yet, then what the last job did, with its name written as text', () => {
  assert.equal(latestCard({ latest: '' }), '<div class="card mt-ac"><h2>Latest outcome</h2><p class="mt-p" data-mt="latest">No preparation run in this session yet. Results appear after you prepare files.</p></div>');
  assert.match(latestCard({ latest: '14:05 · Optimize image · 2 of 3 files · partial. Detailed results are shown in Prepare.' }), /<p class="mt-p" data-mt="latest">14:05 · Optimize image · 2 of 3 files · partial\. Detailed results are shown in Prepare\.<\/p>/);
  // The job's name is an operation label from the service or a pipeline's saved name: never markup.
  const hostile = latestCard({ latest: '14:05 · </p><img src=x onerror=alert(1)> · 1 of 1 files · ready.' });
  assert.ok(!hostile.includes('<img'), 'a name is not read as markup');
  assert.ok(hostile.includes('&lt;/p&gt;&lt;img src=x onerror=alert(1)&gt;'));
  assert.match(cut(/\n  function autoHTML\(\)\{[\s\S]*?\n  \}/, 'autoHTML'), /\$\{latestHTML\(\)\}/, 'the card is on the Automatic tab');
});
