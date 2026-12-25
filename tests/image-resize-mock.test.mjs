// The approved resize workbench mock (design/mocks/image-resize-workbench.html). The one-image resize client it was
// drawn for is gone: resizing is a step of Resize, convert & compress (ui/wire/images.js, tests/app-images.test.mjs).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const mock = fs.readFileSync(path.join(root, 'design/mocks/image-resize-workbench.html'), 'utf8');

test('image resize mock describes the dimensions, preservation and download behavior', () => {
  for (const text of ['Before · generic converter', 'After · resize workbench', 'Maximum width (px)', 'Maximum height (px)', 'never enlarges smaller images', 'Up to 50 images', '64 MiB total', 'ZIP', 'originals remain unchanged']) assert.ok(mock.includes(text), text);
  const [, script] = mock.match(/<script>([\s\S]*?)<\/script>/) ?? [];
  assert.ok(script);
  assert.doesNotThrow(() => new vm.Script(script));
  assert.doesNotMatch(script, /fetch\s*\(|XMLHttpRequest|FileReader/);
});
