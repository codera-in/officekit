import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

// Dropped files' paths stay in Rust (src-tauri/vendor/tauri/OFFICEKIT_PATCH.md). A dependency update to a Tauri version
// the patch was not refreshed for leaves the build on the stock crate, which sends the paths to the page: fail then.
const read = f => fs.readFileSync(new URL(`../src-tauri/${f}`, import.meta.url), 'utf8');

test('the build uses the patched Tauri, at the version it was patched for', () => {
  const lock = read('Cargo.lock');
  assert.doesNotMatch(lock, /\[\[patch\.unused\]\]/, 'a patched crate is not being used: refresh src-tauri/vendor/tauri (OFFICEKIT_PATCH.md)');
  const entry = /\[\[package\]\]\nname = "tauri"\nversion = "([^"]+)"\n(.*)/.exec(lock);
  assert.doesNotMatch(entry[2], /^source/, 'Tauri comes from the registry, not from vendor/tauri');
  assert.match(read('vendor/tauri/Cargo.toml'), new RegExp(`\\nname = "tauri"\\nversion = "${entry[1].replaceAll('.', '\\.')}"`));
  assert.ok(read('vendor/tauri/OFFICEKIT_PATCH.md').includes(`Tauri ${entry[1]}`));
});

// The guard above reads the lockfile, which is written after the fact. The exact pin makes Cargo itself refuse:
// with `=2.13.0` asked for and only vendor/tauri allowed to supply `tauri`, no other version can be resolved.
test('Cargo.toml asks for exactly the vendored Tauri, everywhere it asks for Tauri', () => {
  const vendored = /\nname = "tauri"\nversion = "([^"]+)"/.exec(read('vendor/tauri/Cargo.toml'))[1];
  const manifest = read('Cargo.toml');
  const asked = [...manifest.matchAll(/^tauri = (.*)$/gm)].map(match => match[1]);
  const pins = asked.filter(line => !line.includes('path = '));
  assert.equal(pins.length, 2, 'dependencies and dev-dependencies');
  for (const line of pins) assert.ok(line.includes(`version = "=${vendored}"`), `tauri must be pinned to =${vendored}: ${line}`);
  assert.deepEqual(asked.filter(line => line.includes('path = ')), ['{ path = "vendor/tauri" }'], 'the [patch.crates-io] entry');
});

test('the patched managers never give the page a dropped path or a file scope', () => {
  for (const file of ['window', 'webview']) {
    const source = read(`vendor/tauri/src/manager/${file}.rs`);
    assert.equal(source.match(/paths: None,/g).length, 3, file); // Enter, Over and Drop
    assert.doesNotMatch(source, /Some\(paths\)|allow_file|allow_directory/, file);
  }
});
