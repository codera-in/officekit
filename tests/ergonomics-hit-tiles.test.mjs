// Runs the real assets/ergonomics-hit-tiles.js (not its text) and checks the full-screen click areas it makes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';

const here = dirname(fileURLToPath(import.meta.url));
const source = readFileSync(join(here, '..', 'assets', 'ergonomics-hit-tiles.js'), 'utf8');
const sandbox = {};
vm.runInNewContext(source, sandbox);
const { side, fullScreen } = sandbox.OfficeKitHitTiles;
// The native check in ergonomics.rs (MAX_HIT_AREAS and MAX_HIT_SIDE).
const NATIVE_MAX_AREAS = 16;
const NATIVE_MAX_SIDE = 2000;

const displays = [
  ['a 2560 × 1440 display', 2560, 1440],
  ['a 6016 × 3384 display', 6016, 3384],
  ['an 8K display, 7680 × 4320', 7680, 4320],
  ['a window of exactly 2000 × 2000', 2000, 2000],
];

for (const [name, width, height] of displays) {
  test(`the full window on ${name} is covered by tiles the native check accepts`, () => {
    const tiles = fullScreen(width, height);
    assert.equal(side, NATIVE_MAX_SIDE);
    assert.ok(tiles.length <= NATIVE_MAX_AREAS, `${tiles.length} tiles`);
    for (const tile of tiles) {
      assert.ok(tile.width > 0 && tile.width <= NATIVE_MAX_SIDE, JSON.stringify(tile));
      assert.ok(tile.height > 0 && tile.height <= NATIVE_MAX_SIDE, JSON.stringify(tile));
      assert.ok(tile.x >= 0 && tile.x + tile.width <= width, JSON.stringify(tile));
      assert.ok(tile.y >= 0 && tile.y + tile.height <= height, JSON.stringify(tile));
    }
    // The tiles do not overlap, so their areas add up to the whole window: no point is left uncovered.
    const area = tiles.reduce((sum, tile) => sum + tile.width * tile.height, 0);
    assert.equal(area, width * height);
  });
}

test('a window narrower than one tile is one tile, the size of the window', () => {
  assert.equal(JSON.stringify(fullScreen(1100, 900)), JSON.stringify([{ x: 0, y: 0, width: 1100, height: 900 }]));
});

test('an empty viewport has no click areas', () => {
  assert.equal(JSON.stringify(fullScreen(0, 900)), '[]');
  assert.equal(JSON.stringify(fullScreen(1100, 0)), '[]');
});
