// Post-screenshot popup: format and compression on the card (approved 2026-12-05, docs/ui-research/2026-12-05-tools-landing-and-workspaces.md).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const swift = fs.readFileSync('src-tauri/macos-capture-bar.swift', 'utf8');
const media = fs.readFileSync('src-tauri/src/capture_bar/media.rs', 'utf8');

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

test('a card that is compressing locks both rows and Restore, so one job cannot be started over another', () => {
  assert.match(swift, /let busy = card\.state == "compressing"/);
  assert.match(swift, /formatControl\.isEnabled = !busy/);
  assert.match(swift, /compressionControl\.isEnabled = !busy/);
  assert.match(swift, /restoreButton\.isEnabled = !busy/);
});

test('Restore original appears only when there is an original to go back to', () => {
  assert.match(swift, /restoreButton\.isHidden = card\.originalPath == nil/);
  assert.match(swift, /restoreButton = captureBarButton\("Restore original"/);
});

test('the card is 340 points tall and the rows sit in order between the details and the buttons', () => {
  assert.match(swift, /static let detailSize = NSSize\(width: 300, height: 340\)/);
  const order = ['place(dimsLabel', 'place(formatControl', 'place(compressionControl', 'place(copyButton', 'place(editButton', 'place(divider', 'place(legendLabel'];
  let last = -1;
  for (const call of order) {
    const at = swift.indexOf(call);
    assert.ok(at > last, `${call} comes after the previous row`);
    last = at;
  }
});

test('the card shows one line of shortcuts, and the full list stays in the right-click menu', () => {
  assert.match(swift, /string: "⌘C copy · ⌘E edit · right-click for more"/);
  assert.match(swift, /menu\.addItem\(m\.item\("Dismiss", "dismiss", key: "\\u\{7F\}"\)\)/);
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
