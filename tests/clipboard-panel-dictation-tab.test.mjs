import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const rust = readFileSync(new URL('../src-tauri/src/global_clipboard.rs', import.meta.url), 'utf8');
const lib = readFileSync(new URL('../src-tauri/src/lib.rs', import.meta.url), 'utf8');
const logic = readFileSync(new URL('../src-tauri/macos-global-logic.swift', import.meta.url), 'utf8');
const panel = readFileSync(new URL('../src-tauri/macos-global.swift', import.meta.url), 'utf8');
const wire = readFileSync(new URL('../ui/wire/audio.js', import.meta.url), 'utf8');

// The new window's hand-over (ui/wire/audio.js syncPanel, 1.0.190's syncDictationPanel), cut out and run.
function panelSync({ entries, unlocked = true, desktop = true }) {
  const source = wire.match(/\n  function syncPanel\(\)\{[\s\S]*?\n    Promise\.resolve\(f\('global_panel_set_dictations',\{items\}\)\)\.catch\(\(\)=>\{\}\); \}/)?.[0];
  assert.ok(source, 'syncPanel is in ui/wire/audio.js');
  const calls = [];
  const invoke = async (command, args) => { calls.push([command, JSON.parse(JSON.stringify(args))]); };
  vm.runInNewContext(`${source}\nsyncPanel();`, { native: () => (desktop ? invoke : null), unlocked: () => unlocked, histList: () => entries, Date, String, Promise });
  return calls;
}

test('the main window hands transcripts to the panel in memory only', () => {
  const entries = [
    { id: 7, text: 'first words', createdAt: '2026-12-04T09:00:00.000Z', source: 'push-to-talk', steps: { heard: 'x' } },
    { id: 'b', text: '   ', createdAt: '2026-12-04T09:00:00.000Z' },
    { id: 'c', text: 'no date', createdAt: 'never' },
    ...Array.from({ length: 60 }, (_, i) => ({ id: `n${i}`, text: `t${i}`, createdAt: '2026-12-04T09:00:00.000Z' })),
  ];
  const calls = panelSync({ entries });
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], 'global_panel_set_dictations');
  const { items } = calls[0][1];
  assert.equal(items.length, 50, 'the panel gets the newest 50');
  assert.deepEqual(items[0], { id: '7', text: 'first words', createdAt: Date.parse('2026-12-04T09:00:00.000Z') }, 'only the id, the text and the time');
  assert.deepEqual(items[1], { id: 'c', text: 'no date', createdAt: 0 }, 'an empty transcript is left out');
  assert.deepEqual(panelSync({ entries, unlocked: false }), [], 'a locked Mac sends nothing');
  assert.deepEqual(panelSync({ entries, desktop: false }), [], 'nothing outside the desktop app');
  // Every change to the History (save, remove, clear) hands the list over again.
  assert.ok((wire.match(/syncPanel\(\)/g) || []).length >= 5);
  assert.equal((lib.match(/global_clipboard::global_panel_set_dictations,/g) || []).length, 2);
  assert.match(rust, /static PANEL_DICTATIONS: std::sync::Mutex<Vec<PanelDictation>>/);
  // Transcripts never reach the clipboard database through the sidecar.
  assert.doesNotMatch(rust, /"\/api\/clipboard\/clips"[^;]*dictation/i);
});

test('the clipboard panel adds a read-only Dictation chip and pastes rows verbatim', () => {
  assert.match(rust, /add_dictations\(&mut panel, &mut entries, &held_dictations\(\), now_seconds\(\)\)/);
  assert.match(rust, /\{"id": "dictation", "label": "Dictation"\}/);
  assert.match(rust, /PanelEntry::Dictation \{ text \}, 0 \| 1\) => \{\s*self\.report_paste\(native::paste\(0, text\.as_bytes\(\), target\)\)/);
  // Pin and delete only act on clips, so a transcript row cannot be changed from the panel.
  assert.match(rust, /\(PanelEntry::Clip \{ \.\. \}, 2\)/);
  assert.match(rust, /\(PanelEntry::Clip \{ \.\. \}, 3\)/);
});

test('the native panel hides pin and delete on the Dictation tab and keeps transcripts off All', () => {
  assert.match(logic, /var readOnlyChips: \[String\] = \[\]/);
  assert.match(logic, /case "all": chipMatches = item\.kind != "dictation"/);
  // The redrawn panel (Phase I) asks canPin before ⌘P, and its hint row leaves Pin and Delete out on a read-only tab.
  assert.match(panel, /private func canPin\(_ item: GlobalPickerItem\) -> Bool \{ !isLauncher && !isSnippets && !readOnlySelected && /);
  assert.match(panel, /case "pin": if let item = selectedItem, canPin\(item\) \{ deliver\(action: 2, hide: false\) \}/);
  assert.match(panel, /case "delete": if !readOnlySelected/);
  assert.match(panel, /\+ \(canPin\(item\) \? \[\("⌘P", item\.pinned \? "Unpin" : "Pin"\)\] : \[\]\)\s+\+ \(readOnlySelected \? \[\] : \[\("⌘⌫", "Delete"\)\]\)/);
});

test('the search hint reads "Search dictation" while the Dictation tab is chosen', () => {
  // Rust sends one placeholder for the whole panel; the tab is known only in Swift, which chooses the text (1.0.190).
  assert.match(rust, /"placeholder": "Search clipboard history"/);
  assert.match(logic, /func globalPickerPlaceholder\(chip: String, placeholder: String\) -> String \{\s*chip == "dictation" \? "Search dictation" : placeholder\s*\}/);
  assert.match(panel, /private var searchHint: String \{ globalPickerPlaceholder\(chip: selectedChip, placeholder: content\.placeholder\) \}/);
  // Set once the opening tab is known, and again whenever the tab changes.
  const apply = panel.slice(panel.indexOf('private func apply(_ newContent: GlobalPickerContent, keepState: Bool)'), panel.indexOf('private func buildPanelIfNeeded()'));
  assert.ok(apply.indexOf('chosenTab = keepState') !== -1 && apply.indexOf('chosenTab = keepState') < apply.indexOf('setPlaceholder(searchHint)'), 'after the tab is chosen');
  assert.match(panel, /private func chooseTab\(_ index: Int\) \{\s*chosenTab = index\s*if field\.placeholderAttributedString\?\.string != searchHint \{ setPlaceholder\(searchHint\) \}/);
  // No call site passes the panel's own placeholder past the tab any more.
  assert.doesNotMatch(panel, /setPlaceholder\((newContent|content)\.placeholder\)/);
  assert.doesNotMatch(panel, /"Type your city" : content\.placeholder/);
});
