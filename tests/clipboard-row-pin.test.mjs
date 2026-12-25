import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const panel = readFileSync(new URL('../src-tauri/macos-global.swift', import.meta.url), 'utf8');
const list = readFileSync(new URL('../src-tauri/macos-launcher.swift', import.meta.url), 'utf8');
const logic = readFileSync(new URL('../src-tauri/macos-global-logic.swift', import.meta.url), 'utf8');

test('only text and link clips can be pinned from the panel', () => {
  assert.match(logic, /func globalPickerCanPin\(kind: String\) -> Bool \{\s*kind == "text" \|\| kind == "link"\s*\}/);
  assert.match(panel, /case "pin": if let item = selectedItem, canPin\(item\)/);
  assert.match(panel, /!isLauncher && !isSnippets && !readOnlySelected && globalPickerCanPin\(kind: item\.kind\)/);
});

test('a pinned row shows a filled pin, and a click on the chosen row\u2019s pin toggles it and leaves the panel open', () => {
  assert.match(list, /item\.pinned \? "pin\.fill" : "pin"/);
  assert.match(list, /item\.pinned \? LauncherInk\.accent : LauncherInk\.faint/, 'no amber');
  assert.match(panel, /onPin = \{ \[weak self\] in self\?\.deliver\(action: 2, hide: false\) \}/);
});
