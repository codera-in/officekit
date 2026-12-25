import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

// Find similar photos, from legacy/tests/similar-images-ui.mjs. The page those tests were written for (pick copies,
// set a threshold, read a report) was already retired in 1.0.190 (assets/officekit-files.js: "The Fast Duplicate Finder
// and Find Similar Images pages are gone (UI/UX item 9)"): the tool opens the storage results on Similar photos. What
// is left to hold is that it still opens there, and that a photo's name is drawn as text.
const read = p => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const storage = read('ui/wire/storage.js');
const SPECS = {};
vm.runInNewContext(read('ui/specs/specs-files.js'), { SPEC: s => { SPECS[s.id] = s; } });

test('Find similar photos is found by "burst" and opens the storage results on Similar photos, where nothing moves by itself', () => {
  const registry = read('officekit/engines/engine_comms.py');
  assert.match(registry, /"id": "similar_images"/);
  assert.match(registry, /"similar_images": \[[^\]]*burst/);
  const spec = SPECS.similar_images;
  assert.equal(spec.custom, 'storage');
  assert.equal(spec.openOn, 'Similar photos');
  assert.match(spec.lede, /Nothing moves until you press the button\./);
  // The page turns that name into the group it opens.
  const group = vm.runInNewContext(`${storage.split('\n').find(l => l.startsWith('  const GROUP='))}\nGROUP`);
  assert.equal(group[spec.openOn], 'similar');
  assert.match(storage, /if\(spec&&spec\.custom==='storage'&&fresh\) STO\.group=GROUP\[spec\.openOn\]\|\|null;/);
  // The page that took a threshold and a list of copies is not in the new window.
  assert.doesNotMatch(read('scripts/build-app-ui.mjs') + storage + read('ui/wire/files.js'), /similar-image-reports/);
});

test('a set of similar photos draws hostile names as text and says what is suggested', () => {
  const at = storage.indexOf('  function stoSimilar(g){');
  const source = storage.slice(at, storage.indexOf('\n  }\n', at) + 4);
  assert.ok(at > 0 && source.endsWith('\n  }'), 'stoSimilar in ui/wire/storage.js');
  const esc = read('ui/proto/core.js').split('\n').find(l => l.startsWith('const esc='));
  const evil = '<img src=x onerror=alert(1)>';
  const items = [{ id: 's1', setId: 'bb', name: evil, sizeBytes: 10 }, { id: 's2', setId: 'bb', name: 'photo "2".jpg', sizeBytes: 12 }];
  const selected = new Set();
  const context = {
    SS: { similarIndex: 0, seenSets: new Set(), selected, report: {} },
    S: { keepers: () => new Map([['bb', 's1']]), setSelection: (list, on) => list.forEach(i => { if (i.id !== 's1' && on) selected.add(i.id); }),
      count: (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`, bytes: n => `${n} bytes`, sum: list => list.reduce((a, b) => a + b.sizeBytes, 0) },
  };
  const html = vm.runInNewContext(`${esc}\n${source}\nstoSimilar(g)`, { ...context, g: { units: [{ key: 'bb', size: 22, items }] } });
  assert.doesNotMatch(html, /<img src=x/);
  assert.match(html, /title="Sharpest · keep" aria-label="&lt;img src=x onerror=alert\(1\)&gt;, best, kept"/);
  assert.match(html, /aria-label="photo &quot;2&quot;\.jpg, selected to move to Trash"/);
  assert.match(html, /<b>Set 1 of 1 · 2 photos<\/b>/);
  assert.match(html, /We suggest keeping the sharpest one and removing 1\. Click a photo to keep it or remove it\./);
  assert.deepEqual([...selected], ['s2'], 'the sharpest is never ticked');
});
