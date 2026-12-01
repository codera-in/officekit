import test from 'node:test';
import assert from 'node:assert/strict';
import installUiTestEntitlement from '../ui-tests/global-entitlement.setup.mjs';

// A full UI run lasts longer than the pushed entitlement (3600 s). The setup must keep renewing it
// until teardown, or the second project sees 403 license_required on every paid route.
function stubFetch(status = 204) {
  const calls = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), body: JSON.parse(init.body) });
    return { status };
  };
  return { calls, restore: () => { globalThis.fetch = original; } };
}

test('UI test setup renews the entitlement before it lapses and stops at teardown', async t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const fetchStub = stubFetch();
  t.after(fetchStub.restore);

  const teardown = await installUiTestEntitlement();
  assert.equal(fetchStub.calls.length, 1, 'pushes once at start');
  const { valid_for_seconds: validFor } = fetchStub.calls[0].body;

  t.mock.timers.tick(20 * 60 * 1000);
  t.mock.timers.tick(20 * 60 * 1000);
  t.mock.timers.tick(20 * 60 * 1000);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(fetchStub.calls.length, 4, 'renews every 20 minutes');
  assert.ok(20 * 60 < validFor, 'each renewal lands before the previous entitlement lapses');

  await teardown();
  t.mock.timers.tick(60 * 60 * 1000);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(fetchStub.calls.length, 4, 'no renewals after teardown');
});

test('UI test setup fails loudly when the first push is rejected', async t => {
  const fetchStub = stubFetch(403);
  t.after(fetchStub.restore);
  await assert.rejects(installUiTestEntitlement(), /entitlement push failed with HTTP 403/);
});
