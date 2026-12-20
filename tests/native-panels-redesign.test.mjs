// Phase I: the native Swift panels draw with the redesign prototype's values (OfficeKitPanelSpec in
// src-tauri/macos-glass-logic.swift, asserted in tests/macos-glass-logic-tests.swift). Pixel parity is checked by eye.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const read = file => fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');

test('launcher, Clipboard and Snippets: one 680 pt panel, 18 pt corners, 19 pt search, 46 pt rows, accent selection', () => {
  const panel = read('src-tauri/macos-global.swift');
  assert.match(panel, /private var panelWidth: CGFloat \{ CGFloat\(OfficeKitPanelSpec\.Picker\.width\) \}/);
  assert.match(panel, /effect\.layer\?\.cornerRadius = CGFloat\(OfficeKitPanelSpec\.Picker\.radius\)/);
  assert.equal(panel.match(/search\.font = \.systemFont\(ofSize: CGFloat\(OfficeKitPanelSpec\.Picker\.searchFont\)\)/g)?.length, 2);
  assert.match(panel, /table\.rowHeight = CGFloat\(globalLauncherRowHeight\)\n\s*table\.style = \.plain/);
  assert.match(panel, /func tableView\(_ tableView: NSTableView, rowViewForRow row: Int\) -> NSTableRowView\? \{ PickerRowView\(\) \}/);
  assert.match(panel, /OfficeKitGlassInk\.accentSoft\.setFill\(\)/, 'the selected row is the accent wash');
  assert.match(panel, /globalOutlineSymbol\(glyph\.symbol\)/, 'tool glyphs are outlines in a plain well');
  assert.doesNotMatch(panel, /squareIcon\(/, 'no coloured category squares left');
});

test('capture bar: glass resting card with the screenshot inset 6 pt, 14 pt corners, pill bottom left, accent Copy', () => {
  const capture = read('src-tauri/macos-capture-bar.swift');
  assert.match(capture, /private let captureBarShotInset = CGFloat\(OfficeKitPanelSpec\.Capture\.padding\)/);
  assert.match(capture, /restingGlass\.frame = bounds[\s\S]*?let shot = bounds\.insetBy\(dx: captureBarShotInset, dy: captureBarShotInset\)/);
  assert.match(capture, /pill\.frame = NSRect\(x: shot\.minX \+ 8, y: shot\.minY \+ 9/);
  assert.match(capture, /captureBarButton\("Copy", fill: 0x4f49df/);
  assert.match(read('src-tauri/macos-capture-bar-logic.swift'), /return \("Copy", 0x4f49df\)/);
});
