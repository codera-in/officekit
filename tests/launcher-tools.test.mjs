import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { launcherTools, target, text } from '../scripts/build-launcher-tools.mjs';
import { FOLD, PAGES } from '../ui/look/catalog.mjs';

test('the launcher list is in step with the catalogue (node scripts/build-launcher-tools.mjs)', () => {
  assert.equal(readFileSync(target, 'utf8'), text());
});

test('every tool has a name, a group and a drawing whose colours the panel can fill in', () => {
  const list = launcherTools(), known = ['paper', 'edge', 'gray', 'accent', 'soft', 'cut', 'ink', 'ink2', 'faint', 'p1', 'p2', 'p3', 'p4', 'p5'];
  const panel = readFileSync(new URL('../src-tauri/macos-launcher.swift', import.meta.url), 'utf8');
  for (const name of known) assert.ok(panel.includes(`"${name}":`), `the panel has no colour for ${name}`);
  for (const p of PAGES) assert.ok(list.tools[p.id].name && list.tools[p.id].group && list.art[list.tools[p.id].art], p.id);
  for (const id of Object.keys(FOLD)) assert.ok(list.same[id] || list.art[list.tools[id].art], id);
  for (const [id, svg] of Object.entries(list.art)) {
    assert.doesNotMatch(svg, /class=|style=|href|<script|undefined|NaN/, id);
    for (const [, name] of svg.matchAll(/"@(\w+)"/g)) assert.ok(known.includes(name), `${id}: ${name}`);
  }
  assert.equal(list.start.length, 8);
  assert.equal(new Set(PAGES.map(p => list.tools[p.id].name)).size, PAGES.length, 'no two tools share a name away from their group');
});
