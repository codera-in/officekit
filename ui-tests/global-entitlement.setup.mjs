// Playwright global setup: push an entitlement to the test sidecar the way the native shell does,
// so paid API routes are reachable. The licence gate itself stays on.
// The pushed entitlement lives for `valid_for_seconds` on the sidecar's monotonic clock. A full run of
// every spec on both projects takes well over an hour, so the setup re-pushes the same entitlement every
// RENEW_EVERY_MS from the runner process (which lives for the whole run) and stops in the returned
// teardown. Without the renewal, every paid route answers 403 `license_required` after the first hour
// (QA-5b), which reads like dozens of product failures in the second project.
const VALID_FOR_SECONDS = 3600;
const RENEW_EVERY_MS = 20 * 60 * 1000;

export async function pushEntitlement() {
  const apiPort = process.env.OFFICEKIT_UI_TEST_API_PORT || '19873';
  const response = await fetch(`http://127.0.0.1:${apiPort}/api/license/entitlement`, {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${process.env.OFFICEKIT_UI_TEST_TOKEN}`,
      'Content-Type': 'application/json',
      'X-OfficeKit-Native-Grant': process.env.OFFICEKIT_UI_TEST_NATIVE_GRANT_TOKEN,
    },
    body: JSON.stringify({
      activation_id: 'uiTestActivationId0001',
      edition: 'paid',
      features: [],
      valid_for_seconds: VALID_FOR_SECONDS,
    }),
  });
  if (response.status !== 204) {
    throw new Error(`UI test entitlement push failed with HTTP ${response.status}.`);
  }
}

export default async function installUiTestEntitlement() {
  await pushEntitlement();
  const timer = setInterval(() => {
    pushEntitlement().catch(error => console.error(`UI test entitlement renewal failed: ${error.message}`));
  }, RENEW_EVERY_MS);
  timer.unref();
  return async () => clearInterval(timer);
}
