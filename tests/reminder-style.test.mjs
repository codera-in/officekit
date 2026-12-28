// Regression guards for the reminder presentation: full screen, side panel or corner card, and the
// microphone rule. The Rust side is covered by unit tests in src-tauri/src/ergonomics.rs and call_detect.rs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (path) => readFileSync(join(root, path), 'utf8');

test('the companion page takes its presentation from the snapshot and sets it on the root', () => {
  const source = read('assets/ergonomics-companion.js');
  assert.match(source, /root\.dataset\.style = next\.presentation \|\| 'corner';/);
});

test('full screen reports the whole window as click areas, so the dim takes clicks (the tiles are tested in ergonomics-hit-tiles.test.mjs)', () => {
  const source = read('assets/ergonomics-companion.js');
  assert.match(source, /root\.dataset\.style === 'full'\s*\?\s*global\.OfficeKitHitTiles\.fullScreen\(global\.innerWidth, global\.innerHeight\)/);
});

test('the full and side presentations have their own rules, and the corner card keeps its existing ones', () => {
  const css = read('ui/side-windows.css');
  assert.match(css, /\.companion\[data-style=full\]\{[^}]*background:rgb\(17 17 21 \/ \.72\)/);
  assert.match(css, /\.companion\[data-style=side\]/);
  assert.match(css, /\.companion\[data-corner\^=top\]\{justify-content:flex-start\}/);
});

test('the reminder settings save the style and the microphone choice, under the names Rust reads', () => {
  const settings = read('ui/wire/settings.js');
  assert.match(settings, /if\(key==='erg\.style'\)\{ E\.save\(s=>\{ s\.reminderStyle=el\.dataset\.sv; \}\); return; \}/);
  assert.match(settings, /if\(key==='erg\.mic'\)\{ E\.save\(s=>\{ s\.micUse=el\.dataset\.sv; \}\); return; \}/);
  assert.match(settings, /\['full','side','corner'\]\.indexOf\(S\.reminderStyle\)/);
  assert.match(settings, /S\.micUse==='off'\?1:0/);
});

test('both settings rows are listed in the Companion group, next to where the corner is set', () => {
  const spec = read('ui/proto/parity-settings.js');
  const corner = spec.indexOf("['corner','Where it appears'");
  const style = spec.indexOf("['rstyle','Reminder style'");
  const mic = spec.indexOf("['micuse','While the microphone is in use'");
  assert.ok(corner > 0 && style > corner && mic > style, 'rows are in order after the corner row');
});

test('the Rust side names the same settings and the same full-screen rule', () => {
  const rust = read('src-tauri/src/ergonomics.rs');
  assert.match(rust, /pub reminder_style: String/);
  assert.match(rust, /pub mic_use: String/);
  assert.match(rust, /pub static MIC_BUSY: std::sync::atomic::AtomicBool/);
  // The native answer is Option<bool>: a known state sets MIC_BUSY, an unknown one sets MIC_UNKNOWN (never "free").
  assert.match(rust, /match call_detect::microphone_in_use\(\) \{/);
  assert.match(rust, /MIC_UNKNOWN\.store\(true, Ordering::Relaxed\);/);
});
