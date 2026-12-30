import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const vendor = path.resolve(import.meta.dirname, '../src-tauri/vendor/tinyasr');
const object = (type, body) => createHash('sha1').update(`${type} ${body.length}\0`).update(body);
const blob = file => object('blob', readFileSync(file));
// The id git gives a folder of plain files: the same id means the same names and contents.
function tree(folder) {
  const entries = readdirSync(folder, { withFileTypes: true }).filter(e => e.name !== '.DS_Store').map(e => {
    const at = path.join(folder, e.name), dir = e.isDirectory();
    return { sort: dir ? `${e.name}/` : e.name, body: Buffer.concat([Buffer.from(`${dir ? '40000' : '100644'} ${e.name}\0`), (dir ? tree(at) : blob(at)).digest()]) };
  });
  return object('tree', Buffer.concat(entries.sort((a, b) => Buffer.compare(Buffer.from(a.sort), Buffer.from(b.sort))).map(e => e.body)));
}

test('the vendored TinyASR source and licence are exactly those of the commit OFFICEKIT_VENDOR.md names', () => {
  const note = readFileSync(path.join(vendor, 'OFFICEKIT_VENDOR.md'), 'utf8');
  const recorded = name => new RegExp(`\\| \`${name}\` \\| \`([0-9a-f]{40})\` \\|`).exec(note)?.[1];
  assert.equal(tree(path.join(vendor, 'src')).digest('hex'), recorded('src'));
  assert.equal(blob(path.join(vendor, 'LICENSE')).digest('hex'), recorded('LICENSE'));
});
