import { test, expect } from '@playwright/test';
import { routeAuthenticatedApi, waitForAppReady } from './authenticated-app.mjs';

// Intel Mac support (approved 2026-12-09, docs/ui-research/2026-12-09-approved-intel-mac-support.md).
// The backend is the real local API; only the answers that depend on this Mac's processor are replaced.
const FEATURES = [
  { id: 'dictation', label: 'Dictation', tool_ids: ['voice_transcription'] },
  { id: 'meeting_notes', label: 'Meeting Notes', tool_ids: ['meeting_notes'] },
  { id: 'speech_coach', label: 'Speech Coach', tool_ids: ['speech_coach'] },
  { id: 'neural_speech_models', label: 'Parakeet and Qwen3 speech models', tool_ids: [] },
  { id: 'hardware_sensors', label: 'Power and temperature readings', tool_ids: [] },
  { id: 'rapidocr', label: 'RapidOCR text recognition (Apple Vision is used instead)', tool_ids: [] },
];
const MASKED = new Set(['voice_transcription', 'meeting_notes', 'speech_coach']);

async function openAsIntel(page) {
  await routeAuthenticatedApi(page);
  const backend = process.env.OFFICEKIT_UI_TEST_API_PORT || '19873';
  const real = async (route, change) => {
    const url = new URL(route.request().url());
    const response = await page.request.get(`http://127.0.0.1:${backend}${url.pathname}${url.search}`, {
      headers: { authorization: `Bearer ${process.env.OFFICEKIT_UI_TEST_TOKEN}` },
    });
    return route.fulfill({ json: change(await response.json()) });
  };
  await page.route(url => url.pathname === '/api/release', route => real(route, data => ({ ...data, unavailable_features: FEATURES })));
  await page.route(url => url.pathname === '/api/tools/search', route => real(route, data => ({
    tools: data.tools.map(tool => ({ ...tool, unavailable: MASKED.has(tool.id) })),
  })));
  await page.route(url => url.pathname === '/api/system/info', route => real(route, data => ({ ...data, architecture: 'x86_64', os_version: '15.5' })));
  await page.goto('/');
  await waitForAppReady(page);
  await expect(page.locator('#tool-gallery-status')).not.toHaveText('Loading tools…');
}

const countedButtons = page => page.locator('#tab-system').evaluate(root => [...root.querySelectorAll('button')]
  .filter(button => button.getClientRects().length && getComputedStyle(button).visibility !== 'hidden')
  .filter(button => !button.matches('.ok-text-link, .ok-segment, .ok-row-action, [role="tab"]'))
  .map(button => button.textContent.trim()));

for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
  test(`System overview lists the six features that need Apple silicon, with at most three buttons, at ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await openAsIntel(page);
    await page.evaluate(() => switchTab('system'));
    await expect(page.locator('#tab-system')).toHaveAttribute('data-loaded', 'true', { timeout: 8000 });
    const card = page.locator('#system-suggestions [data-suggestion="unavailable-features"]');
    await expect(card).toContainText('6 features need Apple silicon');
    await expect(card.locator('li')).toHaveText(FEATURES.map(feature => feature.label));
    await expect(card).toContainText('Everything else works on this Mac.');
    await expect(page.locator('#system-suggestions [data-suggestion="compatibility"]')).toContainText('macOS 15.5 · Intel');
    expect((await countedButtons(page)).length).toBeLessThanOrEqual(3);
    const size = await page.evaluate(() => ({ page: document.documentElement.scrollWidth, viewport: window.innerWidth }));
    expect(size.page).toBeLessThanOrEqual(size.viewport);
  });
}

test('a search for Speech Coach shows it as needing Apple silicon, with no star, and it opens nothing', async ({ page }) => {
  await openAsIntel(page);
  await page.evaluate(() => switchTab('tools'));
  await page.locator('#tool-gallery-search').fill('speech coach');
  const tile = page.locator('#tool-gallery-results [data-card-tool="speech_coach"]');
  await expect(tile).toBeVisible();
  await expect(tile).toContainText('Needs Apple silicon');
  await expect(tile.locator('[data-favorite-tool]')).toHaveCount(0);
  await tile.click({ force: true });
  await expect(page.locator('#tab-dictate')).toBeHidden();
});

test('browsing the Tools page without a search leaves the speech tools out', async ({ page }) => {
  await openAsIntel(page);
  await page.evaluate(() => switchTab('tools'));
  await expect(page.locator('#tool-gallery-results [data-card-tool="pdf_merge"]')).toBeVisible();
  for (const id of MASKED) await expect(page.locator(`#tool-gallery-results [data-card-tool="${id}"]`)).toHaveCount(0);
});

test('the Dictation page cannot be opened on an Intel Mac', async ({ page }) => {
  await openAsIntel(page);
  await page.evaluate(() => switchTab('dictate'));
  await expect(page.locator('#tab-dictate')).toBeHidden();
});
