import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const drawers = fs.readFileSync(path.join(root, 'src-tauri/macos-drawers.swift'), 'utf8');

test('an in-place refresh that changes the height resizes the host and the content together', () => {
  // Resizing only the content and then letting the popover resize the host moved the top-pinned content up by the
  // growth twice: the rings were clipped at the top and a blank band was left at the bottom (Network, after a check).
  const update = drawers.match(/func update\(with next: NSView, in popover: NSPopover\?\) -> Bool \{[\s\S]*?\n    \}\n/)?.[0] || '';
  assert.match(update, /fit\(shown, to: size, in: popover\)/, 'the refresh sizes through fit');
  assert.doesNotMatch(update, /shown\.setFrameSize/, 'the content is never resized on its own');
  const fit = drawers.match(/private func fit\(_ shown: NSView, to size: NSSize, in popover: NSPopover\?\) \{[\s\S]*?\n    \}\n/)?.[0] || '';
  assert.match(fit, /view\.setFrameSize\(size\)/, 'the host takes the new size first');
  assert.match(fit, /shown\.frame = NSRect\(origin: \.zero, size: size\)/, 'the content fills the host from its origin');
  assert.ok(fit.indexOf('view.setFrameSize') < fit.indexOf('shown.frame ='), 'host first, then content');
  assert.match(fit, /popover\?\.contentSize = size/, 'the popover follows');
});

test('every drawer is 300 pt wide and stops at about 540 pt (prototype), scrolling the rest inside (UI item 10)', () => {
  assert.match(drawers, /private let drawerContentWidth = CGFloat\(menuDrawerContentWidthValue\)/);
  assert.match(drawers, /stack\.widthAnchor\.constraint\(equalToConstant: CGFloat\(menuDrawerWidth\)\)\.isActive = true/);
  const build = drawers.match(/private func makeViewController\(_ model: MenuDrawerModel\) -> NSViewController \{[\s\S]*?\n    \}\n/)?.[0] || '';
  assert.match(build, /if menuDrawerScrolls\(Double\(size\.height\)\) \{[\s\S]*?NSScrollView\(frame: NSRect\(x: 0, y: 0, width: size\.width, height: CGFloat\(menuDrawerFittedHeight/);
  assert.match(build, /scroll\.documentView = stack/);
  const update = drawers.match(/func update\(with next: NSView, in popover: NSPopover\?\) -> Bool \{[\s\S]*?\n    \}\n/)?.[0] || '';
  assert.match(update, /\(content is NSScrollView\) == \(next is NSScrollView\)/, 'a drawer that starts or stops scrolling is rebuilt, not merged');
});

test('fact lines on glass: a primary semibold value with the tone as a dot, and the popover pinned to the system appearance', () => {
  const line = drawers.match(/private func lineView\([\s\S]*?\n    \}\n/)?.[0] || '';
  assert.match(line, /let value = label\(line\.value, size: 12\.5, weight: \.semibold, color: OfficeKitGlassInk\.primary, digits: true\)/);
  assert.match(line, /if !dot, let tint \{ views\.append\(DrawerDotView\(tint\)\) \}\s*views\.append\(value\)/, 'the tone dot sits before the value');
  assert.match(drawers, /popover\.appearance = NSAppearance\(named: officeKitGlassIsDark\(NSApp\.effectiveAppearance\) \? \.darkAqua : \.aqua\)/, 'glass and text resolve under the same appearance');
});

test('the footer is one line of links as wide as the rows: no bordered buttons in a drawer outside the quit prompt', () => {
  const footer = drawers.match(/private func footerView\(_ model: MenuDrawerModel\) -> NSView \{[\s\S]*?\n    \}\n/)?.[0] || '';
  assert.match(footer, /menuDrawerFooterLinks\(/);
  assert.match(footer, /horizontal\(views, spacing: 12\)/);
  assert.match(drawers, /private func horizontal\([\s\S]*?row\.widthAnchor\.constraint\(equalToConstant: drawerContentWidth\)\.isActive = true/);
  const link = drawers.match(/private func linkButton\([\s\S]*?\n    \}\n/)?.[0] || '';
  assert.match(link, /button\.isBordered = false/);
  // A glass link colour: `.linkColor` stayed light-mode dark blue on dark glass (owner report 2026-12-11).
  assert.match(link, /button\.contentTintColor = OfficeKitGlassInk\.link/);
  assert.doesNotMatch(drawers, /(textColor =|foregroundColor:|contentTintColor =|color:) (NSColor)?\.(linkColor|secondaryLabelColor|tertiaryLabelColor)/, 'drawer text uses the glass ink roles');
  // System status colours fail contrast as text on light glass (systemYellow is about 1:1); fills and dots keep them.
  assert.doesNotMatch(drawers, /(textColor =|foregroundColor:|contentTintColor =)[^\n]*(NSColor)?\.system(Red|Green|Yellow|Orange|Blue|Teal|Gray|Pink)\b/, 'status words on glass use the good, warn and bad inks');
  assert.match(drawers, /\.foregroundColor: meter\.tintsValue \? drawerTextInk\(meter\.tone\) : OfficeKitGlassInk\.primary/);
  assert.match(drawers, /quitError == nil \? OfficeKitGlassInk\.secondary : OfficeKitGlassInk\.bad/);
  const bezels = drawers.match(/bezelStyle = \.rounded/g) || [];
  assert.equal(bezels.length, 2, 'only Cancel and Quit in the quit confirmation are bordered buttons');
  assert.doesNotMatch(drawers, /Cloudflare Speed Test/, 'the approved Network footer is Check again, Settings and Activity Monitor');
});

test('drawers draw with the redesign prototype values (Phase I)', () => {

  const meter = drawers.match(/private final class DrawerMeterView[\s\S]*?\n}\n/)?.[0] || '';
  assert.match(meter, /let height = CGFloat\(spec\.trackHeight\)/, 'meters use the 4 pt prototype track');
  assert.match(meter, /OfficeKitGlassInk\.track\.setFill\(\)/);
  assert.match(meter, /drawerColor\(meter\.tone\) \?\? OfficeKitGlassInk\.accentFill/, 'an untoned meter takes the accent');
  assert.match(drawers, /layer\?\.cornerRadius = CGFloat\(OfficeKitPanelSpec\.Drawer\.rowRadius\)/, 'rows get the 6 pt prototype corner');
  assert.doesNotMatch(drawers, /systemBlue/, 'no system blue left: the accent is the prototype indigo');
});
