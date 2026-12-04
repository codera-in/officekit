import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const drawers = fs.readFileSync(path.join(root, 'src-tauri/macos-drawers.swift'), 'utf8');
const workspace = fs.readFileSync(path.join(root, 'assets/officekit-workspace.js'), 'utf8');

const healthViews = drawers.match(/private func networkHealthViews\(_ model: MenuDrawerModel\) -> \[NSView\] \{[\s\S]*?\n    \}\n/)?.[0] || '';

test('network health is one line: a coloured dot, the verdict and the check time (UI item 10)', () => {
  assert.ok(healthViews, 'networkHealthViews exists');
  assert.match(healthViews, /DrawerDotView\(tint, size: 7\), verdict, DrawerSpacer\(\)/, 'dot and verdict on one line');
  assert.match(healthViews, /"checked \\\(checked\)"/, 'the check time sits on the right');
  assert.match(healthViews, /health\?\.headline \?\? "Not checked yet"/, 'before a check the line says so');
  assert.doesNotMatch(drawers, /DrawerBannerView/, 'the large tinted banner is gone');
});

test('the explanation shows only when something is wrong, then the router and internet latencies are coloured values', () => {
  assert.match(healthViews, /health\.tone == "orange" \|\| health\.tone == "red"/);
  assert.match(healthViews, /MenuDrawerLine\(label: "Router", value: health\.router, tone: health\.routerTone\)/);
  assert.match(healthViews, /MenuDrawerLine\(label: "Internet", value: health\.internet, tone: health\.internetTone\)/);
  assert.match(healthViews, /menuDrawerVisibleLines\(latencies\)\.map \{ lineView\(\$0, dot: false\) \}/, 'unavailable latencies are hidden');
  assert.doesNotMatch(healthViews, /"Connection"/, 'the connection moves to the line under the header, so health is not said twice');
});

test('the check time is hours and minutes', () => {
  assert.match(workspace, /checked: new Date\(result\.checked_at\)\.toLocaleTimeString\(\[\], \{ hour: 'numeric', minute: '2-digit' \}\)/);
});

test('the history strip clears each frame and draws bars, which fixes the Network bleed-through artefact', () => {
  const history = drawers.match(/private final class DrawerHistoryView: NSView, DrawerAdoptable \{[\s\S]*?\n\}\n/)?.[0] || '';
  assert.match(history, /bounds\.fill\(using: \.copy\)/);
  assert.match(history, /heightAnchor\.constraint\(equalToConstant: CGFloat\(menuDrawerStripHeight\)\)/);
  assert.doesNotMatch(history, /lineChart/);
});
