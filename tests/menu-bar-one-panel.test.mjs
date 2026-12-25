import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

// One panel under the menu bar at a time (review finding 2026-12-25). The rule itself (`MenuBarPanels`) is run in
// tests/macos-drawers-logic-tests.swift; here, that each of the three panels says when it opens and when it closed.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = name => fs.readFileSync(path.join(root, 'src-tauri', name), 'utf8');
const drawers = read('macos-drawers.swift');
const desktops = read('macos-desktops.swift');
const body = (source, start) => {
  const from = source.indexOf(start);
  assert.notEqual(from, -1, `${start} is in the source`);
  return source.slice(from, source.indexOf('\n    }\n', from));
};

test('a stats drawer closes Desktops and Quick controls before it opens, and says when it closed', () => {
  const toggle = body(drawers, '@objc private func toggle(_ sender: NSStatusBarButton)');
  assert.match(toggle, /MenuBarPanels\.shared\.opening\("drawer"\) \{ \[weak self\] in self\?\.closePopover\(\) \}/);
  assert.ok(toggle.indexOf('MenuBarPanels.shared.opening("drawer")') < toggle.indexOf('popover.showUnderMenuBar(sender)'), 'before the drawer is shown');
  assert.match(body(drawers, 'private func resetDrawerState()'), /MenuBarPanels\.shared\.closed\("drawer"\)/);
});

test('Quick controls closes the other panels before it opens, and says when it closed', () => {
  const show = body(drawers, 'func show(_ window: NSWindow, underIcon: Bool, outside: @escaping () -> Void)');
  assert.match(show, /MenuBarPanels\.shared\.opening\("quick-controls"\) \{ \[weak self\] in self\?\.hide\(\) \}/);
  assert.ok(show.indexOf('MenuBarPanels.shared.opening("quick-controls")') < show.indexOf('panel.orderFrontRegardless()'), 'before the panel is shown');
  assert.match(body(drawers, 'func hide() {\n        clicks.stop()'), /panel\?\.orderOut\(nil\)\s+MenuBarPanels\.shared\.closed\("quick-controls"\)/);
});

test('Desktops closes the other panels before it opens, and an old popover closing late does not report the new one closed', () => {
  const toggle = body(desktops, '@objc private func toggle(_ sender: Any?)');
  assert.match(toggle, /MenuBarPanels\.shared\.opening\("desktops"\) \{ \[weak self\] in self\?\.closePopover\(\) \}/);
  assert.ok(toggle.indexOf('MenuBarPanels.shared.opening("desktops")') < toggle.indexOf('popover.showUnderMenuBar(button)'), 'before the drawer is shown');
  const closed = body(desktops, 'func popoverDidClose(_ notification: Notification)');
  assert.match(closed, /closed !== current \{ return \}[\s\S]*MenuBarPanels\.shared\.closed\("desktops"\)/);
});

test('no other code hangs a panel from the menu bar without going through the rule', () => {
  const sources = fs.readdirSync(path.join(root, 'src-tauri')).filter(name => /^macos-.*\.swift$/.test(name));
  const shows = sources.flatMap(name => [...read(name).matchAll(/\.showUnderMenuBar\(/g)].map(() => name));
  assert.deepEqual(shows.sort(), ['macos-desktops.swift', 'macos-drawers.swift'], 'a new menu bar popover joins MenuBarPanels and this list');
});
