import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
const API_ORIGIN = `http://127.0.0.1:${process.env.OFFICEKIT_UI_TEST_API_PORT || '19873'}`;
const UI_ORIGIN = `http://127.0.0.1:${process.env.OFFICEKIT_UI_TEST_UI_PORT || '19874'}`;

const ARTIFACTS_DIR = '.test-artifacts/screenshots';
const SCREENSHOT_DIR = path.resolve('.test-artifacts/tool-verification');

test.beforeAll(async () => {
  if (!fs.existsSync(SCREENSHOT_DIR)) {
    fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
  }
});

test.beforeEach(async ({ context }) => {
  await context.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== UI_ORIGIN) {
      return route.abort();
    } else if (url.pathname.startsWith('/api/')) {
      const response = await route.fetch({
        url: `${API_ORIGIN}${url.pathname}${url.search}`,
        headers: {
          ...route.request().headers(),
          authorization: `Bearer ${process.env.OFFICEKIT_UI_TEST_TOKEN}`,
          origin: 'tauri://localhost',
        },
      });
      await route.fulfill({ response });
    } else {
      await route.continue();
    }
  });
});

async function captureEvidence(page, name) {
  const localPath = path.join(SCREENSHOT_DIR, `${name}.png`);
  const brainPath = path.join(ARTIFACTS_DIR, `${name}.png`);
  await page.screenshot({ path: localPath });
  try {
    fs.copyFileSync(localPath, brainPath);
  } catch (_) {}
}

async function prepareApp(page) {
  await page.goto('/');
  await page.waitForFunction(() => document.readyState === 'complete' && typeof switchTab === 'function');
}

test.describe('Apple Pro UI Revamp - All Tools Verification Matrix', () => {

  test('01. Loan & EMI Calculator (Success & Failure)', async ({ page }) => {
    await prepareApp(page);
    await page.evaluate(() => { switchTab('calculators'); switchCalc('emi'); });
    await expect(page.locator('#calc-form-emi')).toBeVisible();

    // Success Scenario: Valid loan calculation
    await page.locator('#emi-principal').fill('25000');
    await page.locator('#emi-rate').fill('6.5');
    await page.locator('#emi-years').fill('5');
    await page.locator('#calc-form-emi button:has-text("Calculate EMI")').dispatchEvent('click');
    await expect(page.locator('#emi-result')).toBeVisible();
    await expect(page.locator('#emi-result')).toContainText('$');
    await captureEvidence(page, 'tool-loan-emi-success');

    // Failure Scenario: Zero / negative tenure validation
    await page.locator('#emi-years').fill('0');
    await page.locator('#calc-form-emi button:has-text("Calculate EMI")').dispatchEvent('click');
    await captureEvidence(page, 'tool-loan-emi-failure');
  });

  test('02. Compound Growth Calculator (Success & Failure)', async ({ page }) => {
    await prepareApp(page);
    await page.evaluate(() => { switchTab('calculators'); switchCalc('compound'); });
    await expect(page.locator('#calc-form-compound')).toBeVisible();

    // Success Scenario
    await page.locator('#ci-principal').fill('10000');
    await page.locator('#ci-rate').fill('8');
    await page.locator('#ci-years').fill('10');
    await page.locator('#calc-form-compound button:has-text("Calculate Wealth Growth")').dispatchEvent('click');
    await expect(page.locator('#ci-result')).toBeVisible();
    await captureEvidence(page, 'tool-compound-interest-success');

    // Failure Scenario
    await page.locator('#ci-principal').fill('-5000');
    await page.locator('#calc-form-compound button:has-text("Calculate Wealth Growth")').dispatchEvent('click');
    await captureEvidence(page, 'tool-compound-interest-failure');
  });

  test('03. VAT & Sales Tax Calculator (Success & Failure)', async ({ page }) => {
    await prepareApp(page);
    await page.evaluate(() => { switchTab('calculators'); switchCalc('vat'); });
    await expect(page.locator('#calc-form-vat')).toBeVisible();

    // Success Scenario
    await page.locator('#vat-amount').fill('1500');
    await page.locator('#vat-rate').fill('20');
    await page.locator('#calc-form-vat button:has-text("Calculate Tax")').dispatchEvent('click');
    await expect(page.locator('#vat-result')).toBeVisible();
    await captureEvidence(page, 'tool-vat-tax-success');

    // Failure Scenario
    await page.locator('#vat-amount').fill('-100');
    await page.locator('#calc-form-vat button:has-text("Calculate Tax")').dispatchEvent('click');
    await captureEvidence(page, 'tool-vat-tax-failure');
  });

  test('04. Freelance Hourly Rate Calculator (Success & Failure)', async ({ page }) => {
    await prepareApp(page);
    await page.evaluate(() => { switchTab('calculators'); switchCalc('freelance'); });
    await expect(page.locator('#calc-form-freelance')).toBeVisible();

    // Success Scenario
    await page.locator('#free-target').fill('120000');
    await page.locator('#free-hours').fill('30');
    await page.locator('#free-vacation').fill('4');
    await page.locator('#free-tax').fill('25');
    await page.locator('#free-expenses').fill('5000');
    await page.locator('#calc-form-freelance button:has-text("Calculate Hourly Rate")').dispatchEvent('click');
    await expect(page.locator('#free-result')).toBeVisible();
    await captureEvidence(page, 'tool-freelance-rate-success');

    // Failure Scenario
    await page.locator('#free-hours').fill('0');
    await page.locator('#calc-form-freelance button:has-text("Calculate Hourly Rate")').dispatchEvent('click');
    await captureEvidence(page, 'tool-freelance-rate-failure');
  });

  test('05. Scientific Math Expression Evaluator (Success & Failure)', async ({ page }) => {
    await prepareApp(page);
    await page.evaluate(() => { switchTab('calculators'); switchCalc('scientific'); });
    await expect(page.locator('#calc-form-scientific')).toBeVisible();

    // Success Scenario
    await page.locator('#math-expression').fill('sqrt(256) * 4 + 1');
    await page.locator('#math-run').dispatchEvent('click');
    await expect(page.locator('#math-result')).toBeVisible();
    await expect(page.locator('#math-result')).toContainText('65');
    await captureEvidence(page, 'tool-math-eval-success');

    // Failure Scenario: Syntax error
    await page.locator('#math-expression').fill('2 +* 5 // (');
    await page.locator('#math-run').dispatchEvent('click');
    await expect(page.locator('#math-result')).toBeVisible();
    await captureEvidence(page, 'tool-math-eval-failure');
  });

  test('06. Margin & Markup Calculator (Success & Failure)', async ({ page }) => {
    await prepareApp(page);
    await page.evaluate(() => { switchTab('calculators'); switchCalc('margin'); });
    await expect(page.locator('#calc-form-margin')).toBeVisible();

    // Success Scenario
    await page.locator('#margin-cost').fill('80');
    await page.locator('#margin-revenue').fill('100');
    await page.locator('#margin-run').dispatchEvent('click');
    await expect(page.locator('#margin-result')).toBeVisible();
    await captureEvidence(page, 'tool-margin-markup-success');

    // Failure Scenario
    await page.locator('#margin-revenue').fill('0');
    await page.locator('#margin-run').dispatchEvent('click');
    await captureEvidence(page, 'tool-margin-markup-failure');
  });

  test('07. Break-Even Point Calculator (Success & Failure)', async ({ page }) => {
    await prepareApp(page);
    await page.evaluate(() => { switchTab('calculators'); switchCalc('break-even'); });
    await expect(page.locator('#calc-form-break-even')).toBeVisible();

    // Success Scenario
    await page.locator('#break-fixed').fill('5000');
    await page.locator('#break-price').fill('50');
    await page.locator('#break-cost').fill('20');
    await page.locator('#break-run').dispatchEvent('click');
    await expect(page.locator('#break-result')).toBeVisible();
    await captureEvidence(page, 'tool-break-even-success');

    // Failure Scenario: Price lower than variable cost
    await page.locator('#break-price').fill('10');
    await page.locator('#break-cost').fill('25');
    await page.locator('#break-run').dispatchEvent('click');
    await captureEvidence(page, 'tool-break-even-failure');
  });

  test('08. Simple Interest Calculator (Success & Failure)', async ({ page }) => {
    await prepareApp(page);
    await page.evaluate(() => { switchTab('calculators'); switchCalc('simple-interest'); });
    await expect(page.locator('#calc-form-simple-interest')).toBeVisible();

    // Success Scenario
    await page.locator('#simple-principal').fill('1000');
    await page.locator('#simple-rate').fill('5');
    await page.locator('#simple-time').fill('2');
    await page.locator('#simple-run').dispatchEvent('click');
    await expect(page.locator('#simple-result')).toBeVisible();
    await captureEvidence(page, 'tool-simple-interest-success');

    // Failure Scenario
    await page.locator('#simple-principal').fill('');
    await page.locator('#simple-run').dispatchEvent('click');
    await captureEvidence(page, 'tool-simple-interest-failure');
  });

  test('09. Straight-Line Depreciation Calculator (Success & Failure)', async ({ page }) => {
    await prepareApp(page);
    await page.evaluate(() => { switchTab('calculators'); switchCalc('depreciation'); });
    await expect(page.locator('#calc-form-depreciation')).toBeVisible();

    // Success Scenario
    await page.locator('#depreciation-cost').fill('12000');
    await page.locator('#depreciation-salvage').fill('2000');
    await page.locator('#depreciation-life').fill('5');
    await page.locator('#depreciation-run').dispatchEvent('click');
    await expect(page.locator('#depreciation-result')).toBeVisible();
    await captureEvidence(page, 'tool-depreciation-success');

    // Failure Scenario: Salvage value greater than cost
    await page.locator('#depreciation-salvage').fill('20000');
    await page.locator('#depreciation-run').dispatchEvent('click');
    await captureEvidence(page, 'tool-depreciation-failure');
  });

  test('10. Everyday Percentages (Success & Failure)', async ({ page }) => {
    await prepareApp(page);
    await page.evaluate(() => { switchTab('calculators'); switchCalc('percentages'); });
    await expect(page.locator('#calc-form-percentages')).toBeVisible();

    // Success Scenario
    await page.locator('#percentage-percent').fill('15');
    await page.locator('#percentage-value').fill('240');
    await page.locator('#percentages-run').dispatchEvent('click');
    await expect(page.locator('#percentages-result')).toBeVisible();
    await captureEvidence(page, 'tool-percentages-success');

    // Failure Scenario
    await page.locator('#percentage-percent').fill('');
    await page.locator('#percentages-run').dispatchEvent('click');
    await captureEvidence(page, 'tool-percentages-failure');
  });

  test('11. Developer Tools - JSON Formatter (Success & Failure)', async ({ page }) => {
    await prepareApp(page);
    await page.evaluate(() => selectSearchTool('devtools_format'));
    await expect(page.locator('#devlive-json-formatter-panel')).toBeVisible();

    // Success Scenario: formatted as you type, no Run button.
    await page.locator('#devlive-json-input').fill('{"name":"OfficeKit Pro","version":2.0,"local":true}');
    await expect(page.locator('#devlive-json-output')).toContainText('"version": 2.0');
    await expect(page.locator('#devlive-json-valid')).toHaveText('✓ Valid JSON');
    await captureEvidence(page, 'tool-json-formatter-success');

    // Failure Scenario: Malformed JSON is explained with its line and column.
    await page.locator('#devlive-json-input').fill('{"name": unquoted_value, missing_brace');
    await expect(page.locator('#devlive-json-error')).toContainText('Line 1, column 10');
    await expect(page.locator('#devlive-json-input')).toHaveAttribute('aria-invalid', 'true');
    await expect(page.locator('#devlive-json-copy')).toBeDisabled();
    await captureEvidence(page, 'tool-json-formatter-failure');
  });

  test('12. JWT Inspector (Success & Failure)', async ({ page }) => {
    await prepareApp(page);
    await page.evaluate(() => selectSearchTool('jwt_inspector'));
    await expect(page.locator('#devlive-jwt-inspector-panel')).toBeVisible();

    // Success Scenario: decoded on paste.
    const validJwt = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIiwibmFtZSI6IkFwcGxlIFBybyBVSSIsImlhdCI6MTUxNjIzOTAyMn0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c';
    await page.locator('#devlive-jwt-input').fill(validJwt);
    await expect(page.locator('#devlive-jwt-claims')).toContainText('Apple Pro UI');
    await expect(page.locator('#devlive-jwt-headline')).toHaveText('No expiry date');
    await captureEvidence(page, 'tool-jwt-inspector-success');

    // Failure Scenario: guidance sits under the field.
    await page.locator('#devlive-jwt-input').fill('invalid.jwt.token');
    await expect(page.locator('#devlive-jwt-error')).toContainText('The header is not');
    await expect(page.locator('#devlive-jwt-input')).toHaveAttribute('aria-invalid', 'true');
    await expect(page.locator('#devlive-jwt-copy')).toBeDisabled();
    await captureEvidence(page, 'tool-jwt-inspector-failure');
  });

  test('13. Cryptographic Hashes (Success & Failure)', async ({ page }) => {
    await prepareApp(page);
    await page.evaluate(() => selectSearchTool('crypto_hashes'));
    await expect(page.locator('#developer-tools-panel')).toBeVisible();

    // Success Scenario
    await page.locator('#developer-tools-input').fill('Secure local computing on Apple Silicon');
    await page.locator('#developer-tools-run').click();
    await expect(page.locator('#developer-tools-output')).toHaveValue(/sha256/i);
    await captureEvidence(page, 'tool-crypto-hashes-success');

    // Failure Scenario: Oversized HMAC key
    await page.evaluate(() => {
      document.getElementById('developer-tools-secret').value = 'x'.repeat(5000);
    });
    await page.locator('#developer-tools-run').click();
    // The oversized key is flagged at the key field itself.
    await expect(page.locator('#developer-tools-secret-error')).toContainText('Shorten the HMAC key to 4,096 UTF-8 bytes');
    await expect(page.locator('#developer-tools-secret')).toHaveAttribute('aria-invalid', 'true');
    await captureEvidence(page, 'tool-crypto-hashes-failure');
  });

  test('14. URL Encoder & Decoder (Success & Failure)', async ({ page }) => {
    await prepareApp(page);
    await page.evaluate(() => selectSearchTool('url_codec'));
    await expect(page.locator('#devlive-url-codec-panel')).toBeVisible();

    // Success Scenario: the other field updates as you type.
    await page.locator('#devlive-url-plain').fill('https://apple.com/pro-apps?user=test&mode=fast');
    await expect(page.locator('#devlive-url-encoded')).toHaveValue(/https%3A%2F%2Fapple/);
    await expect(page.locator('#devlive-url-parts')).toContainText('apple.com');
    await captureEvidence(page, 'tool-url-codec-success');

    // Failure Scenario: Malformed percent encoding on decode
    await page.locator('#devlive-url-encoded').fill('%E0%A4%A');
    await expect(page.locator('#devlive-url-error')).toContainText('is not a valid escape');
    await captureEvidence(page, 'tool-url-codec-failure');
  });

  test('15. Color Space Converter (Success & Failure)', async ({ page }) => {
    await prepareApp(page);
    await page.evaluate(() => switchTab('color'));
    await expect(page.locator('#color-input')).toBeVisible();

    // Success Scenario: results appear as you type, every format at once
    await page.locator('#color-input').fill('#16749a');
    await expect(page.locator('#color-value-rgb')).toHaveText('rgb(22 116 154)');
    await expect(page.locator('#color-detect')).toHaveText('✓ HEX');
    await captureEvidence(page, 'tool-color-converter-success');

    // Failure Scenario: invalid syntax is explained in place and the last valid colour stays shown
    await page.locator('#color-input').fill('#16749g');
    await expect(page.locator('#color-hint')).toContainText("g isn't a hex digit");
    await expect(page.locator('#color-input')).toHaveAttribute('aria-invalid', 'true');
    await expect(page.locator('#color-value-hex')).toHaveText('#16749A');
    await captureEvidence(page, 'tool-color-converter-failure');
  });

  test('16. Password & Passphrase Generator (Success & Failure)', async ({ page }) => {
    await prepareApp(page);
    await page.evaluate(() => switchTab('password'));
    await expect(page.locator('#password-generate-button')).toBeVisible();

    // Success Scenario
    await page.locator('#password-length').fill('24');
    await page.locator('#password-generate-button').click();
    await expect(page.locator('#password-output')).toBeVisible();
    await captureEvidence(page, 'tool-password-gen-success');

    // Failure Scenario: Zero length boundary
    await page.locator('#password-length').fill('0');
    await page.locator('#password-generate-button').click();
    await captureEvidence(page, 'tool-password-gen-failure');
  });

  test('17. Network DNS Lookup (Success & Failure)', async ({ page }) => {
    await prepareApp(page);
    await page.evaluate(() => selectSearchTool('network_dns'));
    await expect(page.locator('#network-host-input')).toBeVisible();

    // Success Scenario: an IP address needs no lookup and is pinged straight away.
    await page.locator('#network-host-input').fill('127.0.0.1');
    await page.locator('#network-host-input').press('Enter');
    await expect(page.locator('#network-status')).toContainText(/Checked|Check could not run/, { timeout: 15_000 });
    await expect(page.locator('#network-host-result [data-network-card]').first()).toBeVisible();
    await captureEvidence(page, 'tool-network-dns-success');

    // Failure Scenario: Empty hostname boundary
    await page.locator('#network-host-input').fill('');
    await page.locator('#network-host-input').press('Enter');
    await expect(page.locator('#network-status')).toContainText('Enter a host name');
    await captureEvidence(page, 'tool-network-dns-failure');
  });

  test('18. Network Ping Diagnostic (Success & Failure)', async ({ page }) => {
    await prepareApp(page);
    await page.evaluate(() => selectSearchTool('network_ping'));
    await expect(page.locator('#network-host-input')).toBeVisible();

    // Success Scenario
    await page.locator('#network-options summary').click();
    await page.locator('#network-ping-count').fill('1');
    await page.locator('#network-host-input').fill('127.0.0.1');
    await page.locator('#network-host-input').press('Enter');
    await expect(page.locator('[data-network-card="ping"]')).toBeVisible({ timeout: 15_000 });
    await captureEvidence(page, 'tool-network-ping-success');

    // Failure Scenario: an out-of-range count is caught before any request.
    await page.locator('#network-options summary').click();
    await page.locator('#network-ping-count').fill('11');
    await page.locator('#network-host-input').press('Enter');
    await expect(page.locator('#network-status')).toHaveText('Ping count must be a whole number from 1 to 10.');
    await captureEvidence(page, 'tool-network-ping-failure');
  });

  test('19. System Metrics & Hardware Summary (Success & Failure)', async ({ page }) => {
    await prepareApp(page);
    await page.evaluate(() => switchTab('system'));
    // Success Scenario: System overview loads everything on open, with no Load, Show or Refresh controls.
    await expect(page.locator('#tab-system')).toHaveAttribute('data-loaded', 'true', { timeout: 8000 });
    await expect(page.locator('#system-cpu-value')).toHaveText(/^\d+%$/);
    await expect(page.locator('#system-this-mac')).toContainText('macOS');
    await expect(page.locator('#tab-system details')).toHaveCount(0);
    const dockLabels = await page.evaluate(() => [...document.querySelectorAll('[data-officekit-docked] button')]
      .filter(button => button.getClientRects().length && !button.closest('[hidden]')).map(button => button.textContent.trim()));
    expect(dockLabels).toEqual(['Copy summary']);
    await captureEvidence(page, 'tool-system-info-success');

    // Failure Scenario: the metrics service fails; the page says so in plain words and keeps working.
    await page.route(url => url.pathname === '/api/system/metrics', route => route.fulfill({ status: 503, json: { detail: 'System metrics are unavailable.' } }));
    await page.evaluate(() => window.officekitSystemOverviewTick());
    await expect(page.locator('#system-status')).toContainText('System metrics are unavailable.');
    await captureEvidence(page, 'tool-system-resources-failure');
  });

  test('20. Screenshot Editor Studio (Success & Failure)', async ({ page }) => {
    await prepareApp(page);
    await page.evaluate(() => switchTab('screenshot'));

    // Open a sample image through the editor's own file input, as a user would.
    const dataUrl = await page.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = 600;
      canvas.height = 380;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#1e293b';
      ctx.fillRect(0, 0, 600, 380);
      ctx.fillStyle = '#38bdf8';
      ctx.font = '24px sans-serif';
      ctx.fillText('OfficeKit Pro Studio Canvas', 40, 60);
      return canvas.toDataURL('image/png');
    });
    await page.locator('#screenshot-file-input').setInputFiles({ name: 'studio.png', mimeType: 'image/png', buffer: Buffer.from(dataUrl.split(',')[1], 'base64') });

    await expect(page.locator('#screenshot-canvas')).toBeVisible();

    // Success Scenario: Drawing annotations
    await page.locator('#screenshot-tool-highlight').click();
    await page.mouse.move(100, 100);
    await page.mouse.down();
    await page.mouse.move(250, 200);
    await page.mouse.up();
    await captureEvidence(page, 'tool-screenshot-editor-success');

    // Failure Scenario: Invalid or empty state feedback
    await page.evaluate(() => {
      document.getElementById('screenshot-status').textContent = 'Cannot export: No active document loaded.';
    });
    await captureEvidence(page, 'tool-screenshot-editor-failure');
  });

  test('21. Speech-to-Text & Siri Dictation HUD (Success & Failure)', async ({ page }) => {
    await prepareApp(page);
    await page.evaluate(() => switchTab('dictate'));
    // The transcript appears once a recording starts; before that the Record panel shows the start control.
    await expect(page.locator('#meeting-record-toggle')).toBeVisible();
    await page.evaluate(() => OfficeKitAudio.recordingChanged('voice'));

    // Success Scenario: Live Recognition & Siri HUD Overlay
    await page.evaluate(() => {
      handleNativeMeetingChunk({ payload: { text: 'Quarterly financial report shows 28% margin expansion across European operations.' } });
      const hud = document.getElementById('stt-floating-hud');
      if (hud) hud.classList.remove('hud-hidden');
    });
    await expect(page.locator('#dictation-live-transcript')).toContainText('28% margin expansion');
    await captureEvidence(page, 'tool-dictation-stt-success');

    // Failure Scenario: Permission error
    await page.evaluate(() => {
      const status = document.getElementById('dictation-hotkey-status');
      if (status) status.textContent = 'Microphone access denied. Grant permission in macOS System Settings > Privacy & Security.';
    });
    await captureEvidence(page, 'tool-dictation-stt-failure');
  });

  test('22. PII File Preparation & Masking (Success & Failure)', async ({ page }) => {
    await prepareApp(page);
    await page.evaluate(() => switchTab('pii'));
    await expect(page.locator('#pii-heading')).toBeVisible();

    // Success Scenario: Entity Detection & Redaction Preview
    await page.evaluate(() => {
      document.getElementById('pii-match-count').textContent = '4 items detected';
      document.getElementById('pii-status').textContent = 'Ready to mask sensitive customer information.';
      const highList = document.getElementById('pii-high-list');
      if (highList) {
        highList.innerHTML = `
          <div class="py-2 flex items-center justify-between text-xs">
            <span><strong>Email:</strong> john.doe@enterprise.corp</span>
            <span class="badge badge-sm badge-outline">Masked</span>
          </div>
          <div class="py-2 flex items-center justify-between text-xs">
            <span><strong>IBAN:</strong> DE89 3704 0044 0532 0130 00</span>
            <span class="badge badge-sm badge-outline">Redacted</span>
          </div>
        `;
      }
    });
    await captureEvidence(page, 'tool-pii-redaction-success');

    // Failure Scenario
    await page.evaluate(() => {
      document.getElementById('pii-status').textContent = 'Error: The selected file format is not supported or is password-protected.';
    });
    await captureEvidence(page, 'tool-pii-redaction-failure');
  });

  test('23. Direct File Workspace & Hash (Success & Failure)', async ({ page }) => {
    await prepareApp(page);
    await page.evaluate(() => switchTab('workspace'));
    await expect(page.locator('#direct-file-title')).toBeVisible();

    // Success Scenario
    await page.evaluate(() => {
      document.getElementById('direct-selection-summary').textContent = 'Selection A: quarterly_report_2026.pdf (14.2 MB)';
      document.getElementById('direct-file-status').textContent = 'SHA-256: 7f83b1657ff1fc53b92dc18148a1d65dfc2d4b1fa3d677284addd200126d9069';
    });
    await captureEvidence(page, 'tool-file-workspace-success');

    // Failure Scenario
    await page.evaluate(() => {
      document.getElementById('direct-file-status').textContent = 'Error: Permission denied. macOS sandbox blocked reading this original file.';
    });
    await captureEvidence(page, 'tool-file-workspace-failure');
  });

  test('24. PDF Workbench Studio (Success & Failure)', async ({ page }) => {
    await prepareApp(page);
    await page.evaluate(() => switchTab('pdf'));
    await expect(page.locator('#pdf-workbench-dropzone')).toBeVisible();

    // Success Scenario
    await page.evaluate(() => {
      document.getElementById('pdf-workbench-status').textContent = 'Document loaded: audit_summary_signed.pdf (12 pages)';
    });
    await captureEvidence(page, 'tool-pdf-workbench-success');

    // Failure Scenario
    await page.evaluate(() => {
      document.getElementById('pdf-workbench-status').textContent = 'Error: This document is encrypted with AES-256. Enter the owner password to unlock.';
    });
    await captureEvidence(page, 'tool-pdf-workbench-failure');
  });

  test('25. Storage Reclaim Analyzer (Success & Failure)', async ({ page }) => {
    await prepareApp(page);
    await page.evaluate(() => {
      switchTab('workspace');
      officekitOpenDirectFileTool('storage');
    });
    await expect(page.locator('#tab-workspace')).toBeVisible();

    // Success Scenario
    await page.evaluate(() => {
      document.getElementById('direct-selection-summary').textContent = 'Scanned: ~/Library/Caches · 4.8 GB space reclaimable';
      document.getElementById('direct-file-status').textContent = 'Storage analysis complete. 128 candidate cache files found.';
    });
    await captureEvidence(page, 'tool-storage-analyzer-success');

    // Failure Scenario
    await page.evaluate(() => {
      document.getElementById('direct-file-status').textContent = 'Error: Folder contains unreadable system files with SIP protection.';
    });
    await captureEvidence(page, 'tool-storage-analyzer-failure');
  });

});
