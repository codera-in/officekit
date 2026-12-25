// Post-screenshot popup: format and compression on the card (approved 2026-12-05, docs/ui-research/2026-12-05-tools-landing-and-workspaces.md).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const swift = fs.readFileSync('src-tauri/macos-capture-bar.swift', 'utf8');
const media = fs.readFileSync('src-tauri/src/capture_bar/media.rs', 'utf8');
const logic = fs.readFileSync('src-tauri/macos-capture-bar-logic.swift', 'utf8');

test('the format row sends the same convert actions the right-click menu sends, in order PNG to HEIC', () => {
  assert.match(swift, /CaptureBarSegmentPick\(actions: \["convert:png", "convert:jpeg", "convert:webp", "convert:avif", "convert:heic"\]\)/);
  for (const action of ['convert:png', 'convert:jpeg', 'convert:webp', 'convert:avif', 'convert:heic']) {
    assert.match(media, new RegExp(`"${action}"`), `${action} is accepted natively`);
  }
});

test('the compression row sends lossless, balanced or smallest, and lossless is offered only when the format allows it', () => {
  assert.match(swift, /CaptureBarSegmentPick\(actions: \["compression:lossless", "compression:balanced", "compression:smallest"\]\)/);
  for (const action of ['compression:lossless', 'compression:balanced', 'compression:smallest']) {
    assert.match(media, new RegExp(`"${action}"`));
  }
  assert.match(swift, /compressionControl\.setEnabled\(card\.losslessAvailable, forSegment: 0\)/);
});

test('a card that is compressing locks every row and Restore, so one job cannot be started over another', () => {
  assert.match(swift, /let busy = card\.state == "compressing"/);
  assert.match(swift, /formatControl\.isEnabled = !busy/);
  assert.match(swift, /compressionControl\.isEnabled = !busy/);
  assert.match(swift, /restoreButton\.isEnabled = !busy/);
});

test('Restore original appears only when there is an original to go back to', () => {
  assert.match(swift, /restoreButton\.isHidden = card\.originalPath == nil/);
  assert.match(swift, /restoreButton = captureBarButton\("Restore original"/);
});

test('the card is 368 points tall and the rows sit in order between the details and the buttons (Mask PII mock)', () => {
  assert.match(swift, /static let detailSize = NSSize\(width: 300, height: 368\)/);
  const order = ['place(dimsLabel', 'place(formatControl', 'place(compressionControl', 'place(privacyLabel', 'place(privacyControl', 'place(copyButton', 'place(editButton', 'place(divider', 'place(legendLabel'];
  let last = -1;
  for (const call of order) {
    const at = swift.indexOf(call);
    assert.ok(at > last, `${call} comes after the previous row`);
    last = at;
  }
  // The approved mock's positions: Privacy at 280, Copy and Edit at 310, divider at 346, legend at 352.
  assert.match(swift, /place\(formatControl, x: 10, top: 224, width: 280, height: 22\)/);
  assert.match(swift, /place\(compressionControl, x: 10, top: 252, width: 280, height: 22\)/);
  assert.match(swift, /place\(privacyLabel, x: 16, top: 283, width: 46, height: 16\)/);
  assert.match(swift, /place\(privacyControl, x: 62, top: 280, width: 228, height: 22\)/);
  assert.match(swift, /place\(copyButton, x: 10, top: 310, width: 136, height: CGFloat\(OfficeKitPanelSpec\.Capture\.buttonHeight\)\)/);
  assert.match(swift, /place\(editButton, x: 154, top: 310, width: 136, height: CGFloat\(OfficeKitPanelSpec\.Capture\.buttonHeight\)\)/);
  assert.match(swift, /place\(divider, x: 10, top: 346, width: 280, height: 1\)/);
  assert.match(swift, /place\(legendLabel, x: 10, top: 352, width: 280, height: 14\)/);
});

test('the card shows one line of shortcuts, and the full list stays in the right-click menu', () => {
  assert.match(logic, /let captureBarLegendText = "⌘C copy · ⌘E edit · ⌘M mask · right-click for more"/);
  assert.match(swift, /string: captureBarLegendText/);
  assert.match(swift, /menu\.addItem\(m\.item\("Dismiss", "dismiss", key: "\\u\{7F\}"\)\)/);
});

test('the Privacy row sends privacy:off or privacy:mask, and the right-click menu gains no privacy item', () => {
  assert.match(logic, /let captureBarPrivacyActions = \["privacy:off", "privacy:mask"\]/);
  assert.match(swift, /privacyPick = CaptureBarSegmentPick\(actions: captureBarPrivacyActions\)/);
  assert.match(swift, /NSSegmentedControl\(labels: \["Off", "Mask PII"\]/);
  assert.match(swift, /privacyLabel = captureBarLabel\("Privacy"/);
  assert.match(swift, /privacyControl\.setAccessibilityLabel\("Privacy"\)/);
  assert.match(swift, /privacyControl\.selectedSegment = captureBarPrivacySegmentIndex\(privacy: card\.privacy\)/);
  assert.match(swift, /privacyControl\.isEnabled = !busy/);
  assert.doesNotMatch(swift, /m\.item\([^)]*"privacy:/, 'the owner chose the row only, no menu item');
  for (const action of ['privacy:mask', 'privacy:off']) {
    assert.match(media, new RegExp(`"${action}"`), `${action} is accepted natively`);
  }
});

test('⌘M toggles the Privacy row on a hovered card', () => {
  // ⌘M depends on the card; every other hover key comes from captureBarHoverKeys (macos-capture-bar-logic.swift).
  assert.match(swift, /action = key == "m" \? captureBarPrivacyToggleAction\(privacy: card\.privacy\) : captureBarHoverKeyAction\(key\)/);
});

test('while masking, the card says so on the preview and the meta line', () => {
  assert.match(swift, /overlay\.text = captureBarWorkingText\(masking: masking\)/);
  assert.match(swift, /detailOverlay = CaptureBarWorkingOverlay\(text: captureBarWorkingText\(masking: true\)/);
  assert.match(swift, /captureBarScanningText/);
  assert.match(swift, /let maskSummary: CaptureBarMaskSummary\?/);
  assert.match(swift, /let privacy: String\?/);
  assert.match(swift, /let masking: Bool\?/);
});

test('the hover card still has exactly 2 counted buttons: Copy and Edit (AGENTS.md button limit)', () => {
  // A counted button is a filled one; × (dismiss) and Restore original (a text link) are not counted, and the
  // Privacy row is a segmented toggle.
  // On glass (2026-12-11) Edit's fill is the glass clear fill, set per appearance in applyGlassLayerColors.
  const made = [...swift.matchAll(/(\w+) = captureBarButton\("([^"]+)", fill: (nil|0x[0-9a-fA-F]+)/g)].map(([, name, title, fill]) => ({ name, title, fill }));
  const glassFilled = new Set([...swift.matchAll(/(\w+)\.layer\?\.backgroundColor = officeKitGlassCGColor\(OfficeKitGlassInk\.clearFill/g)].map(([, name]) => name));
  const counted = button => button.fill !== 'nil' || glassFilled.has(button.name);
  assert.deepEqual(made.filter(counted).map(button => button.title), ['Copy', 'Edit']);
  assert.deepEqual(made.filter(button => !counted(button)).map(button => button.title), ['×', 'Restore original']);
  assert.doesNotMatch(swift, /NSButton\(title:[^)]*\)(?![\s\S]{0,40}isBordered = false)/, 'no other buttons');
  assert.equal([...swift.matchAll(/NSButton\(/g)].length, 1, 'every button comes from captureBarButton');
});

test('a card chooses the format and compression the person last picked, and keeps no choice on disk', () => {
  assert.match(swift, /private var compressionChoice = "balanced"/);
  assert.match(swift, /onChoose = \{ \[weak self\] index in/);
  assert.doesNotMatch(swift, /UserDefaults|FileManager.*compression/);
});

test('every new control has an accessible name', () => {
  assert.match(swift, /formatControl\.setAccessibilityLabel\("Format"\)/);
  assert.match(swift, /compressionControl\.setAccessibilityLabel\("Compression"\)/);
});
