import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

// Intel Mac support: the published list of turned-off features must be the one the app serves.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const table = JSON.parse(read('platform-features.json'));
const features = table.x86_64.unavailable;

test('the feature list page names every masked feature once, in the table\'s order', () => {
  const page = read('docs/FEATURE-LIST.md');
  const section = page.slice(page.indexOf('## Which Macs run what'), page.indexOf('## Video'));
  const rows = section.split('\n').filter(line => /^\| (?!Feature|---)/.test(line));
  assert.equal(rows.length, features.length);
  rows.forEach((row, index) => {
    const name = row.split('|')[1].trim();
    // The table label may carry a parenthetical (the OCR one); the page uses the plain name.
    assert.equal(features[index].label.startsWith(name), true, `${name} is row ${index}`);
  });
  assert.match(section, /Apple silicon Macs \(macOS 14 or later\)/);
  assert.match(section, /Intel Macs \(macOS 15 or later\)/);
  assert.match(section, /these six features/);
});

test('the README lists the same features and the same macOS versions', () => {
  const readme = read('README.md');
  const line = readme.split('\n').find(text => text.startsWith('**Supported Macs:**'));
  assert.ok(line);
  assert.match(line, /six features/i);
  assert.equal(features.length, 6);
  for (const word of ['Dictation', 'Meeting Notes', 'Speech Coach', 'Parakeet and Qwen3', 'RapidOCR']) {
    assert.ok(line.includes(word), word);
  }
  assert.match(line, /macOS 14 or later/);
  assert.match(line, /macOS 15 or later/);
});

test('the Intel minimum macOS is the same in the bundle config and the overview', () => {
  const config = JSON.parse(read('src-tauri/tauri.x64.conf.json'));
  assert.equal(config.bundle.macOS.minimumSystemVersion, '15.0');
  assert.match(read('assets/officekit-system-overview.js'), /INTEL_MIN_MACOS = 15;/);
  assert.match(read('package.json'), /--max-macos 15/);
});
