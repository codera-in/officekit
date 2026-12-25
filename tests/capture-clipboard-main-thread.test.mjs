// Regression guard for the 2026-12-04 crash (EXC_BAD_ACCESS in -[NSPasteboard _updateTypeCacheIfNeeded] on the
// officekit-capture-clipboard thread): NSPasteboard is not thread-safe, and the capture bar's Rust loop calls this
// bridge from a background thread while the clipboard-history watcher reads the pasteboard on the main thread.
// Every pasteboard access in the bridge must therefore sit inside an onMainSync { ... } closure.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const source = await readFile(new URL('../src-tauri/macos-capture-clipboard.swift', import.meta.url), 'utf8');

/** Code with comments and string literals blanked out, so braces and names in them are ignored. */
function codeOnly(text) {
  return text
    .replace(/\/\/[^\n]*/g, match => ' '.repeat(match.length))
    .replace(/"(?:\\.|[^"\\])*"/g, match => `"${' '.repeat(match.length - 2)}"`);
}

/** [start, end) ranges of every onMainSync { ... } or onMainSync({ ... }) closure body. */
function mainThreadRanges(code) {
  const ranges = [];
  const pattern = /onMainSync\s*\(?\s*\{/g;
  let match;
  while ((match = pattern.exec(code))) {
    const open = match.index + match[0].length - 1;
    let depth = 0;
    for (let index = open; index < code.length; index += 1) {
      if (code[index] === '{') depth += 1;
      else if (code[index] === '}') {
        depth -= 1;
        if (depth === 0) {
          ranges.push([open, index + 1]);
          break;
        }
      }
    }
  }
  return ranges;
}

test('every NSPasteboard.general access in the capture-bar bridge runs on the main thread', () => {
  const code = codeOnly(source);
  const ranges = mainThreadRanges(code);
  const accesses = [...code.matchAll(/NSPasteboard\.general/g)].map(match => match.index);
  assert.ok(accesses.length >= 6, 'the bridge still reads and writes the pasteboard');
  const offMain = accesses.filter(at => !ranges.some(([start, end]) => at > start && at < end));
  const lines = offMain.map(at => code.slice(0, at).split('\n').length);
  assert.deepEqual(lines, [], `NSPasteboard.general used off the main thread at line(s) ${lines.join(', ')}`);
});

test('every exported bridge function that touches the pasteboard goes through onMainSync', () => {
  const code = codeOnly(source);
  const exported = code.split('@_cdecl(').slice(1);
  assert.equal(exported.length, 7, 'seven bridge functions are exported');
  for (const body of exported) {
    const name = body.match(/func\s+(\w+)/)?.[1];
    if (name === 'officekitFileIconPng') { assert.doesNotMatch(body.split('\n}')[0], /NSPasteboard/); continue; } // draws an icon only
    assert.match(body, /onMainSync/, `${name} must hop to the main thread`);
  }
});

test('the guard itself catches an off-main access', () => {
  const broken = codeOnly('func f() { let p = NSPasteboard.general }\nfunc g() { onMainSync { NSPasteboard.general.changeCount } }');
  const ranges = mainThreadRanges(broken);
  const accesses = [...broken.matchAll(/NSPasteboard\.general/g)].map(match => match.index);
  const offMain = accesses.filter(at => !ranges.some(([start, end]) => at > start && at < end));
  assert.equal(offMain.length, 1);
});
