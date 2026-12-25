// What a removal shows while it runs and what it says at the end (Clean up storage, Applications). The page must follow
// the engine item by item, and nothing moved is never a success.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const asset = f => fs.readFileSync(new URL(`../assets/${f}`, import.meta.url), 'utf8');
function scope(files, names, extra = {}) {
  const noop = () => {};
  return vm.runInNewContext(`${files.map(asset).join('\n')}\n({${names.join(',')}})`, { console, setTimeout, clearTimeout, window: {}, document: { getElementById: () => null }, ...extra, noop });
}
const cache = (id, group, sizeBytes) => ({ id, group, sizeBytes, method: 'delete', unit: id, name: id, path: `/x/${id}`, eligible: true });

test('the cleanup follows the engine: current item, bytes inside it, finished items, per group', () => {
  const S = scope(['officekit-storage.js'], ['officekitStorageWork', 'officekitStorageWorkReport', 'officekitStorageWorkGroups']);
  const items = [cache('a', 'xcode', 100), cache('b', 'xcode', 100), cache('c', 'app-caches', 200)];
  const work = S.officekitStorageWork(items, 1000);
  assert.deepEqual([work.done, work.total, work.freed, work.percent], [0, 3, 0, 0]);
  S.officekitStorageWorkReport(work, { done: 1, movedBytes: 140, currentId: 'b', currentBytes: 50, phase: 'working', items: [{ id: 'a', status: 'deleted', sizeBytes: 90 }] });
  assert.deepEqual([work.done, work.freed, work.currentId, work.phase], [1, 140, 'b', 'working']);
  assert.equal(work.percent, 50, 'one of three done and half of the second');
  let [xcode, caches] = S.officekitStorageWorkGroups(work);
  assert.deepEqual([xcode.id, xcode.state, xcode.done, xcode.total, xcode.freed], ['xcode', 'run', 1, 2, 140]);
  assert.deepEqual([caches.id, caches.state], ['app-caches', 'wait']);
  S.officekitStorageWorkReport(work, { done: 2, movedBytes: 90, currentId: 'c', currentBytes: 0, phase: 'checking', items: [{ id: 'a', status: 'deleted', sizeBytes: 90 }, { id: 'b', status: 'skipped', sizeBytes: 0 }] });
  [xcode, caches] = S.officekitStorageWorkGroups(work);
  assert.deepEqual([xcode.state, xcode.freed, caches.state], ['done', 90, 'run']);
  S.officekitStorageWorkReport(work, null);
  S.officekitStorageWorkReport(work, { done: 1 });
  assert.equal(work.done, 2, 'an old or empty answer never goes backwards');
});

test('a second batch counts on from the first', () => {
  const S = scope(['officekit-storage.js'], ['officekitStorageWork', 'officekitStorageWorkReport', 'officekitStorageWorkBatch']);
  const work = S.officekitStorageWork([cache('a', 'xcode', 100), cache('b', 'xcode', 100)], 1000);
  S.officekitStorageWorkBatch(work, [{ id: 'a', status: 'deleted', sizeBytes: 100 }]);
  assert.deepEqual([work.done, work.freed], [1, 100]);
  S.officekitStorageWorkReport(work, { done: 0, movedBytes: 40, currentId: 'b', currentBytes: 40, phase: 'working', items: [] });
  assert.deepEqual([work.done, work.freed, work.percent], [1, 140, 70]);
});

test('a cleanup that removed nothing says so', () => {
  const S = scope(['officekit-storage.js'], ['officekitStorageDoneTitle']);
  assert.deepEqual({ ...S.officekitStorageDoneTitle({ count: 0, freedBytes: 0, trashBytes: 0 }) }, { ok: false, title: 'Nothing was cleaned up' });
  assert.deepEqual({ ...S.officekitStorageDoneTitle({ count: 0, freedBytes: 0, trashBytes: 0, stopped: 4 }) }, { ok: false, title: 'Stopped. Nothing was cleaned up' });
  assert.equal(S.officekitStorageDoneTitle({ count: 2, freedBytes: 2e9, trashBytes: 0, stopped: 4 }).title, 'Stopped. 2 GB freed');
  assert.equal(S.officekitStorageDoneTitle({ count: 2, freedBytes: 2e9, trashBytes: 0 }).ok, true);
});

const app = (status, reason, extra = {}) => ({ name: 'Notes', moved: status === 'moved', movedBytes: status === 'moved' ? 5 : 0, reason, ...extra });
test('an app that stayed is never reported as moved', () => {
  const A = scope(['officekit-system-tools.js', 'officekit-applications.js'], ['officekitAppsDoneTitle', 'officekitAppsNextStep']);
  const none = A.officekitAppsDoneTitle({ apps: [app('failed', 'app-management')], movedBytes: 0, orphanCount: 0, orphansMoved: 0 });
  assert.deepEqual({ ...none }, { tone: 'bad', title: 'Notes was not moved' });
  assert.equal(A.officekitAppsDoneTitle({ apps: [app('failed', 'admin'), app('failed', 'open')], movedBytes: 0, orphanCount: 0, orphansMoved: 0 }).title, 'Nothing was moved');
  const some = A.officekitAppsDoneTitle({ apps: [app('moved', ''), app('failed', 'open')], movedBytes: 5e6, orphanCount: 0, orphansMoved: 0 });
  assert.equal(some.tone, 'part');
  assert.match(some.title, /^1 of 2 apps moved to the Trash/);
  assert.equal(A.officekitAppsDoneTitle({ apps: [app('moved', '')], movedBytes: 5e6, orphanCount: 0, orphansMoved: 0 }).tone, 'ok');
  assert.equal(A.officekitAppsNextStep('app-management'), 'settings');
  for (const reason of ['admin', 'locked', 'failed']) assert.equal(A.officekitAppsNextStep(reason), 'finder');
  assert.equal(A.officekitAppsNextStep('running'), '');
});
