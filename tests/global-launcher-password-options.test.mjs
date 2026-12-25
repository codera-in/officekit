import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

// The native half of the launcher's password options, which ships unchanged. The two fields and what they save are
// now Settings rows (ui/wire/settings.js), tested in tests/app-password-parity.test.mjs (docs/parity/test-migration).
const [rust, panel, swift] = await Promise.all([
  readFile(new URL('../src-tauri/src/global_desktop.rs', import.meta.url), 'utf8'),
  readFile(new URL('../src-tauri/src/global_clipboard.rs', import.meta.url), 'utf8'),
  readFile(new URL('../src-tauri/macos-global-logic.swift', import.meta.url), 'utf8'),
]);

test('Global Launcher keeps the password length and symbols and hands them to the generator', () => {
  assert.match(rust, /quick_password_length: u8/);
  assert.match(rust, /quick_password_symbols: String/);
  assert.match(panel, /"passwordLength": options\.password_length/);
  assert.match(panel, /"passwordSymbols": options\.password_symbols/);
  assert.match(swift, /symbols: switches\.passwordSymbols/);
  assert.match(swift, /words\.count > 1 \? Int\(words\[1\]\) \?\? 0 : switches\.passwordLength/);
});
