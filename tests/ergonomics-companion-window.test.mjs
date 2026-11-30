import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const source = readFileSync(new URL('../src-tauri/src/ergonomics.rs', import.meta.url), 'utf8');

test('the reminder companion window takes the first click without activating OfficeKit first', () => {
  const builder = source.slice(source.indexOf('tauri::WebviewWindowBuilder::new('), source.indexOf('.map_err(|_| "Cannot create reminder companion")'));
  assert.match(builder, /"ergonomics"/);
  assert.match(builder, /\.accept_first_mouse\(true\)/, 'without it the first click only activates the app and a button needs two clicks');
  assert.match(source, /orderFrontRegardless/, 'the bubble is still shown without stealing focus');
});

test('the companion is click-through outside the areas its page reports, and fails open', () => {
  const companion = readFileSync(new URL('../assets/ergonomics-companion.js', import.meta.url), 'utf8');
  assert.match(companion, /invoke\('ergonomics_companion_hit_areas'/, 'the page reports its bubble, Close button and mascot');
  assert.match(source, /set_ignore_cursor_events\(ignore\)/, 'the native side toggles mouse pass-through only when the answer changes');
  assert.match(source, /companion_should_ignore\(companion_cursor\(&window\), rects\.as_deref\(\)\)/);
  assert.match(source, /if !usable\(cursor_scale\) \|\| !usable\(origin_scale\) \{\s*return None;/, 'a bad display scale leaves the window clickable');
});
