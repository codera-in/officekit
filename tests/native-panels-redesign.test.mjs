// Phase I: the native Swift panels draw with the redesign prototype's values (OfficeKitPanelSpec in
// src-tauri/macos-glass-logic.swift, asserted in tests/macos-glass-logic-tests.swift). Pixel parity is checked by eye.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const read = file => fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');

test('Clipboard and Snippets: one 680 pt panel, 18 pt corners, 19 pt search, 46 pt rows, accent selection', () => {
  const panel = read('src-tauri/macos-global.swift');
  assert.match(panel, /isLauncher \? OfficeKitPanelSpec\.Launcher\.width : OfficeKitPanelSpec\.Picker\.width/);
  assert.match(panel, /isLauncher \? OfficeKitPanelSpec\.Launcher\.radius : OfficeKitPanelSpec\.Picker\.radius/);
  assert.equal(panel.match(/search\.font = \.systemFont\(ofSize: CGFloat\(OfficeKitPanelSpec\.Picker\.searchFont\)\)/g)?.length, 2);
  assert.match(panel, /table\.rowHeight = CGFloat\(globalLauncherRowHeight\)\n\s*table\.style = \.plain/);
  assert.match(panel, /func tableView\(_ tableView: NSTableView, rowViewForRow row: Int\) -> NSTableRowView\? \{ PickerRowView\(\) \}/);
  assert.match(panel, /OfficeKitGlassInk\.accentSoft\.setFill\(\)/, 'the selected row is the accent wash');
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

test('dictation HUD: 44 pt capsule, 8 pt live dot, 6 pt pace track, flat stop and close buttons', () => {
  const dictation = read('src-tauri/macos-dictation.swift');
  const capsule = read('src-tauri/macos-dictation-capsule.swift');
  assert.match(capsule, /DictationSpring\(Spec\.height/);
  assert.match(capsule, /setAccessibilityLabel\("Cancel dictation"\)/);
  assert.doesNotMatch(capsule, /Timer\(|scheduledTimer|asyncAfter/, 'only the display link moves the capsule');
  assert.match(dictation, /let dictationOverlayDotSize = CGFloat\(OfficeKitPanelSpec\.HUD\.dot\)/);
  assert.match(dictation, /let live = officeKitGlassColor\(OfficeKitPanelSpec\.HUD\.live\)/);
  assert.match(dictation, /let dictationCoachTrackHeight: CGFloat = 6/);
  assert.doesNotMatch(dictation, /bezelStyle = \.circular/, 'no system round bezels on the HUD');
  assert.doesNotMatch(dictation, /systemPink/);
  assert.match(dictation, /cancel\.setAccessibilityLabel\("Cancel dictation"\)/, 'labels unchanged');
});

test('Desktops: 320 pt drawer, accent-wash current row with 7 pt corners, 22 pt semibold banner, no system accent', () => {
  const desktops = read('src-tauri/macos-desktops.swift');
  assert.match(desktops, /private let desktopsDrawerWidth = CGFloat\(OfficeKitPanelSpec\.Desktops\.drawerWidth\)/);
  assert.match(desktops, /tinted\.layer\?\.backgroundColor = officeKitGlassCGColor\(OfficeKitGlassInk\.accentSoft, in: tinted\)/);
  assert.match(desktops, /name\.font = \.systemFont\(ofSize: CGFloat\(OfficeKitPanelSpec\.Desktops\.bannerFont\), weight: \.semibold\)/);
  assert.match(desktops, /card\.layer\?\.cornerRadius = CGFloat\(OfficeKitPanelSpec\.Desktops\.bannerRadius\)/);
  assert.doesNotMatch(desktops, /controlAccentColor/, 'the prototype accent, not the system accent');
  assert.match(desktops, /button\.setAccessibilityLabel\("Go to \\\(name\)"\)/, 'labels unchanged');
});
