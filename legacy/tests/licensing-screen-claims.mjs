import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const html = fs.readFileSync('index.html', 'utf8');
const screen = html.match(/<section id="tab-pricing"[\s\S]*?<\/section>/)?.[0];

test('licensing screen offers checkout and activation without inventing product claims', () => {
  assert.ok(screen, 'licensing screen exists');
  assert.match(screen, /Your OfficeKit license/);
  assert.match(screen, /Buy a license on officekit\.app, or activate a key you already have\./);
  assert.match(screen, /Unlock every tool/);
  assert.match(screen, /Early adopter pricing, limited slots\. One-time payment; your key arrives by email right after checkout\./);
  // Starts hidden: the license renderer shows it once the app knows it is unlicensed.
  assert.match(screen, /<button type="button" id="license-buy-now" data-officekit-buy data-officekit-click="openCheckoutPage\(\)" class="hidden [^>]*>Buy now/);
  assert.match(screen, /data-officekit-click="openLicenseModal\(\)"/);
  assert.equal((screen.match(/<button/g) || []).length, 3, 'the licence page shows at most three buttons');
  assert.doesNotMatch(screen, /mockCheckout|\$19|\$199|\$299|QBO|OFX|Turbo Server|Unlimited Bank Statement|OCR priority|Save 75%/i);
  assert.doesNotMatch(html, /function mockCheckout\s*\(/);
});

test('the locked notice links to checkout through the delegated click handler', () => {
  const notices = html.match(/const OFFICEKIT_LICENSE_NOTICES = Object\.freeze\(\{[\s\S]*?\n        \}\);/)?.[0];
  assert.ok(notices, 'lock notices exist');
  assert.match(notices, /locked: \{[\s\S]*?keep: '[^']*openCheckoutPage\(\)[^']*'/);
  assert.match(html, /'openCheckoutPage',/, 'openCheckoutPage is on the delegated action allowlist');
  assert.match(html, /function openCheckoutPage\(\)/);
});

test('the Activate dialog offers an in-text Buy now link under its actions, keeping three buttons (owner-approved)', () => {
  const dialog = html.match(/<div id="license-modal"[\s\S]*?id="license-modal-buy"[\s\S]*?<\/p>/)?.[0];
  assert.ok(dialog, 'the dialog carries the buy line');
  assert.match(dialog, /<p id="license-modal-buy" data-officekit-buy class="hidden [^"]*">No license key yet\? <a href="#" class="ok-lock-notice__link" data-officekit-click="openCheckoutPage\(\)">Buy now /);
  assert.equal((dialog.match(/<button/g) || []).length, 3, 'close, Activate license and Cancel only');
});

test('the native shell exposes the checkout page command and the lib.rs URL is the approved one', () => {
  const lib = fs.readFileSync('src-tauri/src/lib.rs', 'utf8');
  assert.match(lib, /const CHECKOUT_PAGE_URL: &str = "https:\/\/officekit\.app\/buy";/);
  assert.match(lib, /fn open_checkout_page\(app: tauri::AppHandle\)/);
  assert.equal((lib.match(/open_checkout_page,/g) || []).length, 2, 'registered in both generate_handler lists');
});
